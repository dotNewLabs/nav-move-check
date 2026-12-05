// Checks on the page and the files it ships, without a browser. The promise on the page is
// "nothing leaves your device". These tests fail if a later change breaks the things that make
// that promise true: the no-network policy, no outside scripts, no outside fonts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { POLICY } from "../serve.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
/** @param {string} p */
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const html = read("index.html");

/** Every file under scanner/, which is everything the page can load. @returns {string[]} */
function shippedFiles() {
  /** @type {string[]} */
  const out = [];
  /** @param {string} dir */
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(relative(ROOT, full).replace(/\\/g, "/"));
    }
  };
  walk(join(ROOT, "scanner"));
  return out;
}

test("the page's policy refuses every network connection, and the local server sends the same one", () => {
  const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)?.[1];
  assert.ok(meta, "the page carries its policy in a meta tag");
  for (const rule of ["default-src 'self'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "connect-src 'none'", "form-action 'none'", "object-src 'none'", "base-uri 'none'"]) {
    assert.ok(meta.split(";").map((s) => s.trim()).includes(rule), `missing: ${rule}`);
  }
  assert.ok(!/unsafe-inline|unsafe-eval|\*|https?:/.test(meta), "no loosening words in the policy");
  // frame-ancestors only works as a header, so the header has that one extra rule.
  assert.equal(POLICY.replace("; frame-ancestors 'none'", ""), meta, "header and meta tag say the same thing");
});

test("the page loads nothing from another site and has no inline code or styles", () => {
  const scripts = [...html.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1]);
  assert.deepEqual(scripts, [' type="module" src="scanner/move-app.js"']);
  assert.ok(!/<style\b/.test(html), "no inline style block");
  assert.ok(!/\sstyle="/.test(html), "no inline style attributes");
  assert.ok(!/\son\w+="/.test(html), "no inline event handlers");
  for (const m of html.matchAll(/<(?:link|script|img|source|iframe)\b[^>]*\b(?:href|src)="([^"]+)"/g)) {
    // The one outside address allowed is the canonical link, which tells search engines where the hosted page is. Browsers do not load it.
    assert.ok(!/^(?:https?:)?\/\//.test(m[1]) || m[0].includes('rel="canonical"'), `loads from outside this folder: ${m[1]}`);
  }
});

test("the shipped code has one network call: the self-check that proves the lock is on", () => {
  const risky = /\bfetch\s*\(|XMLHttpRequest|\bWebSocket\b|sendBeacon|\bEventSource\b|importScripts|\.src\s*=\s*["'`]https?:|<img[^>]+src=["']https?:/g;
  /** @type {string[]} */
  const hits = [];
  for (const file of shippedFiles().filter((f) => f.endsWith(".js"))) {
    for (const m of read(file).matchAll(risky)) hits.push(`${file}: ${m[0]}`);
  }
  assert.deepEqual(hits, ["scanner/ui/page.js: fetch("]);
  assert.match(read("scanner/ui/page.js"), /securitypolicyviolation/, "the page only says 'checked' after the browser reports the block");
});

test("fonts and styles come from this folder only", () => {
  for (const sheet of ["scanner/scan.css", "theme.css"]) {
    const css = read(sheet);
    assert.ok(!/@import/.test(css));
    for (const m of css.matchAll(/url\(([^)]+)\)/g)) assert.ok(/^["']?(fonts\/|data:)/.test(m[1]), `${sheet} loads ${m[1]}`);
  }
  assert.ok(shippedFiles().filter((f) => f.endsWith(".woff2")).length >= 3);
  assert.ok(shippedFiles().some((f) => /OFL/.test(f)), "the font licences are shipped with the fonts");
});

test("the page keeps its promise in words, and names no price", () => {
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.match(text, /stays on your device/);
  assert.ok(!/\$\s?\d|\bper month\b|\bpricing\b|fixed (?:fee|price)/i.test(text), "no prices on the page");
});
