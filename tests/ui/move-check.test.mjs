// Browser test: opens the real page in headless Chromium and uses it the way a visitor would.
// Run with: npm run test:ui
//
// The unit tests prove the comparing is right. This proves what they can't:
//   - the page works under its own no-network policy, and the browser really refuses a connection,
//   - files go in through the two slots, the button wakes up, and the report draws,
//   - the download is a real CSV made in the browser, with every flagged row in it,
//   - the page fits a phone.
//
// Playwright is not a dependency here; the test skips itself, saying so, if there is none.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { serve } from "../../serve.mjs";
import { sampleMove } from "../../scanner/sample/sample-move.js";
import { parseCsv } from "../../scanner/core/tables/csv.js";

/** @type {typeof import("playwright") | undefined} */
let playwright;
try { playwright = createRequire(import.meta.url)("playwright"); } catch { /* not installed: every test below is skipped */ }
const skip = playwright ? false : "Playwright is not installed on this machine";

/** @type {Awaited<ReturnType<typeof serve>>} */
let site;
/** @type {import("playwright").Browser} */
let browser;

before(async () => {
  if (!playwright) return;
  site = await serve();
  browser = await playwright.chromium.launch();
});
after(async () => {
  await browser?.close();
  await site?.close();
});

/**
 * Opens the page and records every request it makes and every error it logs.
 * @param {string} path
 * @param {{ width?: number, height?: number }} [size]
 */
async function open(path, size = {}) {
  const context = await browser.newContext({ viewport: { width: size.width ?? 1280, height: size.height ?? 900 }, acceptDownloads: true });
  const page = await context.newPage();
  /** @type {string[]} */
  const requests = [];
  /** @type {string[]} */
  const errors = [];
  page.on("request", (r) => requests.push(r.url()));
  page.on("pageerror", (e) => errors.push(String(e)));
  // The one console error allowed is the browser reporting that it blocked the page's self-check.
  page.on("console", (m) => { if (m.type() === "error" && !/network-check|Content Security Policy|connect-src/i.test(m.text())) errors.push(m.text()); });
  await page.goto(`${site.url}${path}`);
  await page.waitForSelector("#drop");
  return { context, page, requests, errors };
}

/** The score shown in the report's dial. @param {import("playwright").Page} page */
const shownScore = async (page) => Number(await page.locator("#report .dial svg text.num").first().textContent());
/** How far the page can be scrolled sideways; 0 means it fits. @param {import("playwright").Page} page */
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
/** A made-up export as the file picker wants it. @param {Record<string, string>} map */
const asUploads = (map) => Object.entries(map).map(([name, text]) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) }));
/** Clicks the first download button and reads the file as rows. @param {import("playwright").Page} page */
async function downloadCsv(page) {
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#report button", { hasText: "Download" }).first().click()]);
  const text = await readFile(await download.path(), "utf8");
  return { name: download.suggestedFilename(), text, rows: parseCsv(text.replace(/^﻿/, "")) };
}

const PAGES = [{ path: "/", title: /^Free NAV move check: .* \| dotNew Labs$/ }];

for (const p of PAGES) {
  test(`${p.path} loads from this site only, shows the lock as checked, and refuses a connection`, { skip }, async () => {
    const { context, page, requests, errors } = await open(p.path);
    await page.locator("#netcheck").waitFor({ state: "visible" });
    for (const url of requests) assert.ok(url.startsWith(site.url), `the page asked for something outside the site: ${url}`);
    assert.deepEqual(errors, []);
    assert.match(await page.title(), p.title);
    assert.ok(await page.locator("#run").isDisabled(), "nothing to check until both slots have a file");
    const outcome = await page.evaluate(async () => {
      /** @param {string} url */
      const attempt = (url) => fetch(url, { method: "POST", body: "file contents" }).then(() => "sent", () => "blocked");
      return { outside: await attempt("https://example.com/upload"), sameSite: await attempt("/upload") };
    });
    assert.deepEqual(outcome, { outside: "blocked", sameSite: "blocked" });
    assert.ok(!requests.some((url) => url.includes("example.com")), "no request to another site left the browser");
    assert.ok(!site.requests.some((r) => r.startsWith("POST")), "nothing was posted, even to this site");
    await context.close();
  });
}

test("the NAV sample compares, the report draws, and the differences download as a CSV", { skip }, async () => {
  const { context, page, requests, errors } = await open("/");
  await page.click("#sample-move");
  await page.locator("#result").waitFor({ state: "visible" });
  assert.equal(await shownScore(page), 96);
  assert.match(await page.locator("#stat").innerText(), /^8 lists, .* Nothing left this device\.$/);
  const text = await page.locator("#report").innerText();
  assert.match(text, /959 of 993 records line up/);
  assert.match(text, /Want it done and proven\?|missing from the new system/);
  assert.ok(!/\b(?:null|undefined|NaN)\b|\[object Object\]/.test(text), "no stray null, undefined or NaN in the report");
  // A finding opens to show the records it is about.
  const finding = page.locator("#report details").first();
  await finding.locator("summary").click();
  assert.ok(await finding.evaluate((el) => /** @type {HTMLDetailsElement} */ (el).open));
  const csv = await downloadCsv(page);
  assert.equal(csv.name, "move-check-differences.csv");
  assert.ok(csv.text.startsWith("﻿"), "Excel needs the mark at the start to read accents");
  assert.ok(csv.rows.length > 30, "one row per difference");
  assert.match(csv.text, /Want it done and proven\? Talk to us: https:\/\/dotnewlabs\.ai\/contact/);
  assert.ok(!site.requests.some((r) => /\.csv\b/.test(r)), "the download did not come from a server");
  for (const url of requests) assert.ok(url.startsWith(site.url), url);
  assert.deepEqual(errors, []);
  await context.close();
});

test("a visitor's own exports go in through the two slots, and a different matching column runs it again", { skip }, async () => {
  const { context, page, errors } = await open("/");
  const s = sampleMove();
  await page.setInputFiles("#slot-old input[type=file]", asUploads({ "nav-customers.csv": s.old["nav-customers.csv"] }));
  assert.ok(await page.locator("#run").isDisabled(), "one side is not enough");
  assert.match(await page.locator("#slot-old .files").innerText(), /nav-customers\.csv/);
  await page.setInputFiles("#slot-new input[type=file]", asUploads({ "bc-customers.csv": s.neu["bc-customers.csv"] }));
  assert.ok(await page.locator("#run").isEnabled());
  await page.click("#run");
  await page.locator("#result").waitFor({ state: "visible" });
  assert.match(await page.locator("#stat").innerText(), /^2 lists, /);
  const first = await shownScore(page);
  assert.ok(first > 50 && first < 100, `the customers list has planted differences (${first})`);
  assert.match(await page.locator("#setup summary").innerText(), /Records were matched on: .* by No\./);
  // Matching on the name instead is a different comparison: the page runs it and says so.
  await page.locator("#setup summary").click();
  const select = page.locator("#setup select").first();
  const nameOption = await select.locator("option", { hasText: /^Name/ }).first().getAttribute("value");
  await select.selectOption(/** @type {string} */ (nameOption));
  await page.waitForFunction(() => /by Name/.test(document.querySelector("#setup summary")?.textContent ?? ""));
  assert.ok(await page.locator("#result").isVisible());
  // "Check other files" brings the two slots back, still holding the files, so one side can be swapped.
  await page.click("#again");
  assert.ok(await page.locator("#drop").isVisible());
  assert.ok(await page.locator("#result").isHidden());
  await page.click("#clear-new");
  assert.ok(await page.locator("#run").isDisabled());
  // A file that is not a list gets a plain note, not a blank page.
  await page.setInputFiles("#slot-new input[type=file]", [{ name: "photo.png", mimeType: "image/png", buffer: Buffer.from([137, 80, 78, 71]) }]);
  await page.click("#run");
  await page.locator("#notes").waitFor({ state: "visible" });
  assert.match(await page.locator("#notes").innerText(), /photo\.png is not a CSV or Excel file/);
  assert.deepEqual(errors, []);
  await context.close();
});

for (const p of [{ path: "/", sample: "#sample-move" }]) {
  test(`on a phone ${p.path} and its report fit the screen`, { skip }, async () => {
    const { context, page } = await open(p.path, { width: 375, height: 740 });
    assert.equal(await overflow(page), 0, "the landing page fits a 375px screen");
    const labels = await page.locator(".cmp tbody th").evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { text: el.textContent, width: r.width, height: r.height }; }));
    assert.ok(labels.length >= 3);
    for (const l of labels) assert.ok(l.width > 200 && l.height < 60, `"${l.text}" reads across, not one letter per line (${Math.round(l.width)} x ${Math.round(l.height)})`);
    await page.click(p.sample);
    await page.locator("#result").waitFor({ state: "visible" });
    assert.equal(await overflow(page), 0, "the report fits a 375px screen");
    await context.close();
  });
}
