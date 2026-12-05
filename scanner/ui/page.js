// @ts-check
// What the free-check pages share: the site header, the proof that the page is locked, the
// progress bar, the notes, and the area a finished report is drawn in.
//
// Each page (Passport Scan, NAV move check, Deductions check) has its own small script that
// knows what to do with the files. Everything around that lives here, so the pages cannot drift
// apart in how they behave.
import { renderReport } from "./render.js";
import { h, clear } from "./dom.js";

/** @typedef {import("../core/types.js").Report} Report */

/** @template {HTMLElement} T @param {string} id @returns {T} */
export const $ = (id) => /** @type {T} */ (document.getElementById(id));

/** Lets the browser paint before a long piece of work starts. */
export const paint = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

/** "1,204 files" with the right plural. @param {number} n @param {string} one @param {string} [many] */
export const countOf = (n, one, many) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many ?? one + "s"}`;

/**
 * Sets up the header menu and the lock check. Call once per page.
 */
export function initPage() {
  // ---- Proof that the page is locked ------------------------------------------------------------
  // One harmless request to this site is attempted. The page's security policy should refuse it,
  // and the browser tells us when it does. Only then is the "checked just now" line shown, so the
  // page never claims a protection it has not just seen working.
  document.addEventListener("securitypolicyviolation", (e) => {
    if (/connect-src/.test(e.effectiveDirective || e.violatedDirective)) $("netcheck").hidden = false;
  });
  try { fetch("scanner/network-check", { method: "HEAD", cache: "no-store" }).catch(() => {}); } catch { /* Refused before it started: also fine. */ }

  // ---- Site header: same behaviour as the other pages -------------------------------------------
  const nav = $("nav");
  const onScroll = () => nav.classList.toggle("scrolled", scrollY > 8);
  addEventListener("scroll", onScroll, { passive: true });
  onScroll();
  const menu = nav.querySelector(".menu");
  if (menu) {
    /** @param {boolean} open */
    const set = (open) => { nav.classList.toggle("open", open); menu.setAttribute("aria-expanded", String(open)); };
    menu.addEventListener("click", () => set(!nav.classList.contains("open")));
    nav.querySelectorAll("nav a").forEach((a) => a.addEventListener("click", () => set(false)));
    addEventListener("keydown", (e) => { if (e.key === "Escape") set(false); });
    document.addEventListener("click", (e) => { if (!nav.contains(/** @type {Node} */ (e.target))) set(false); });
  }
}

/**
 * Shows the progress card in place of the drop area.
 * @param {string} title
 * @returns {{ progress: (done: number, total: number, what: string) => void }}
 */
export function startBusy(title) {
  $("drop").hidden = true;
  $("result").hidden = true;
  $("notes").hidden = true;
  $("busy").hidden = false;
  $("busy-title").textContent = title;
  const bar = $("busy-bar"), what = $("busy-what");
  bar.style.width = "4%";
  what.textContent = "";
  let last = 0;
  return {
    progress: (done, total, text) => {
      // Updating the page for every file would cost more than the work itself.
      const t = performance.now();
      if (t - last < 60 && done < total) return;
      last = t;
      bar.style.width = `${Math.max(4, Math.round((done / Math.max(1, total)) * 100))}%`;
      what.textContent = text;
    },
  };
}

/** Hides the progress card. @param {{ showDrop: boolean }} opts */
export function endBusy(opts) {
  $("busy").hidden = true;
  if (opts.showDrop) $("drop").hidden = false;
}

/** Plain sentences about the drop itself, shown above the report. @param {string[]} list */
export function showNotes(list) {
  const notes = $("notes");
  clear(notes);
  for (const n of list) notes.append(h("p.note", null, n));
  notes.hidden = list.length === 0;
}

/**
 * Draws the finished reports, one tab each when there are several.
 * @param {Report[]} reports
 * @param {string} statText The small line beside the tabs: what was read and how long it took.
 * @param {{ scroll?: boolean }} [opts]
 */
export function showReports(reports, statText, opts = {}) {
  const tabs = $("tabs"), host = $("report"), result = $("result");
  const dateText = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  clear(tabs);
  /** @type {HTMLElement[]} */
  const buttons = [];
  /** @param {number} i */
  const select = (i) => {
    buttons.forEach((b, n) => b.setAttribute("aria-selected", String(n === i)));
    clear(host);
    host.append(renderReport(reports[i], { dateText }));
  };
  reports.forEach((r, i) => {
    const b = h("button.tab", { type: "button", role: "tab", "aria-selected": "false", onclick: () => select(i) }, h("span.nm", null, r.name), h("span.sc", null, String(r.score.value)));
    buttons.push(b);
    if (reports.length > 1) tabs.append(b);
  });
  $("stat").textContent = statText;
  result.hidden = false;
  select(0);
  if (opts.scroll !== false) result.scrollIntoView({ behavior: "smooth", block: "start" });
}

/** Seconds for the small print: "0.4 s" or "12 s". @param {number} milliseconds */
export function seconds(milliseconds) {
  const s = milliseconds / 1000;
  return `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
}

/**
 * Wires the "start over" button: hides the report and brings the drop area back.
 * @param {() => void} [also]
 */
export function onAgain(also) {
  $("again").addEventListener("click", () => {
    $("result").hidden = true;
    $("notes").hidden = true;
    clear($("report"));
    $("drop").hidden = false;
    also?.();
    $("drop").scrollIntoView({ behavior: "smooth", block: "center" });
  });
}
