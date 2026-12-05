// @ts-check
// Draws one finished report on the page: front page, risks, path, downloads, findings, tables.
//
// The report object is the whole truth; this file only lays it out. Nothing here decides
// anything, so the same report always looks the same.
import { h, append, icon, saveFile } from "./dom.js";
import { moreCount, where, effortText, reportToMarkdown, reportToJson } from "../core/report.js";

/** @typedef {import("../core/types.js").Report} Report */
/** @typedef {import("../core/types.js").Finding} Finding */
/** @typedef {import("../core/types.js").AutoOutput} AutoOutput */

const KIND_LABEL = { dotnet: ".NET application", access: "Access database", "classic-asp": "Classic ASP site", vb6: "Visual Basic 6 program", "move-check": "Old system against new", deductions: "Customer deductions", "ship-ready": "Web app built with AI" };
const SEVERITY_LABEL = { high: "High", medium: "Medium", low: "Low", info: "Note" };
const AREA_LABEL = { blocker: "Blocker", security: "Security", data: "Data", ui: "Screens", logic: "Logic", platform: "Platform", reporting: "Reports", quality: "Code quality", records: "Records", values: "Fields", totals: "Totals", setup: "Setup", money: "Money", timing: "Timing", secrets: "Keys", access: "Access", database: "Database", input: "Input", errors: "Errors", tests: "Tests", packages: "Packages", config: "Settings", recovery: "Recovery" };
/** File-name ending for the copies a visitor saves. */
const FILE_TAG = { dotnet: "passport-scan", access: "passport-scan", "classic-asp": "passport-scan", vb6: "passport-scan", "move-check": "move-check", deductions: "deductions-check", "ship-ready": "ship-ready-check" };

/**
 * @param {Report} r
 * @param {{ dateText: string }} ctx
 * @returns {HTMLElement}
 */
export function renderReport(r, ctx) {
  const root = h("div.report");
  // The two data checks bring their own headings; the modernization scan uses the ones written here.
  const w = r.wording;
  // append() from dom.js skips the nulls; the browser's own root.append(null) would print the word "null".
  append(root, [
    front(r),
    section("What is in it", null, null, inventory(r)),
    r.topRisks.length ? section("Read these first", "Top risks", null, risks(r)) : null,
    section(w?.pathEyebrow ?? "Recommended path", w?.pathTitle ?? "How to move it", w?.pathHint ?? "The routes worth considering, the steps in order, and the choices only you can make.", path(r)),
    r.outputs.length ? section("Start now", w?.outputsTitle ?? "What the scan already did for you", w?.outputsHint ?? "These files are made in your browser when you press the button. Each one says plainly what it leaves for a person.", outputs(r)) : null,
    section("Findings", `${r.findings.length} ${r.findings.length === 1 ? "finding" : "findings"}, each with its evidence`, w?.findingsHint ?? "Nothing is claimed that the scan can't point at. Open a finding to see where it was seen.", findings(r)),
    r.tables.length ? section("Detail", "The lists behind the numbers", null, tables(r)) : null,
    section("Limits", w?.limitsTitle ?? "What this scan can't see", null, h("ul.cant", null, ...r.notCovered.map((n) => h("li", null, n)))),
    exportBar(r, ctx),
  ]);
  return root;
}

/**
 * @param {string} eyebrow
 * @param {string | null} title
 * @param {string | null} hint
 * @param {...(Node | null)} body
 */
function section(eyebrow, title, hint, ...body) {
  return h("section.sec", null, h("span.eyb.o", null, eyebrow), title ? h("h2", null, title) : null, hint ? h("p.hint", null, hint) : null, ...body);
}

/** @param {Report} r */
function front(r) {
  const unit = r.score.unit ?? "out of 100";
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 160 160");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `${r.wording?.scoreWord ?? "Readiness"} ${r.score.value} ${unit}, ${r.score.band}`);
  const radius = 64, around = 2 * Math.PI * radius;
  /** @param {string} cls */
  const circle = (cls) => { const c = document.createElementNS(NS, "circle"); c.setAttribute("cx", "80"); c.setAttribute("cy", "80"); c.setAttribute("r", String(radius)); c.setAttribute("class", cls); return c; };
  const arc = circle(`arc s-${r.score.tone}`);
  arc.setAttribute("transform", "rotate(-90 80 80)");
  arc.setAttribute("stroke-dasharray", String(around));
  arc.setAttribute("stroke-dashoffset", String(around * (1 - r.score.value / 100)));
  /** @param {string} cls @param {number} y @param {string} text */
  const label = (cls, y, text) => { const t = document.createElementNS(NS, "text"); t.setAttribute("x", "80"); t.setAttribute("y", String(y)); t.setAttribute("text-anchor", "middle"); t.setAttribute("class", cls); t.textContent = text; return t; };
  svg.append(circle("track"), arc, label("num", 92, String(r.score.value)), label("of", 112, unit));

  const parts = h("div.parts", null, ...r.score.parts.map((p) => {
    const bar = h("i");
    bar.style.width = `${Math.round((p.lost / p.max) * 100)}%`;
    return h("div.part", null, h("span", null, p.label), h("span.pv", null, p.text ?? `-${p.lost} of ${p.max}`), h("span.pb", null, bar));
  }));

  return h("div.card.front", null,
    h("div", null,
      h("div.kindl", null, h("span.badge", null, KIND_LABEL[r.kind]), h("span.eyb", null, r.wording?.tool ?? "Passport Scan")),
      h("h2", null, r.name),
      h("p.subt", null, r.subtitle),
      h("p.headline", null, r.headline),
      h("p.over", null, r.overview),
    ),
    h("div.dial", null, svg, h("span", { class: `band b-${r.score.tone}` }, r.score.band), h("p.mean", null, r.score.meaning),
      r.score.parts.length ? h("p.subh", null, r.score.partsTitle ?? "Where the points went") : null, parts),
  );
}

/** @param {Report} r */
function inventory(r) {
  return h("dl.inv", null, ...r.inventory.map((i) => h("div", null, h("dt", null, i.label), h("dd", null, i.value))));
}

/** @param {Report} r */
function risks(r) {
  return h("div.risks", null, ...r.topRisks.map((t) => h("div.risk", null, h("b", null, t.title, ...t.findingIds.map((id) => h("span.fid", null, id))), h("p", null, t.why))));
}

/** @param {Report} r */
function path(r) {
  return h("div.two", null,
    h("div.card", null,
      r.options.length ? h("p.subh", null, "The routes") : null,
      r.options.length ? h("div.opts", null, ...r.options.map((o) => h(o.recommended ? "div.opt.rec" : "div.opt", null,
        h("span.on", null, o.recommended ? h("span.recb", null, "Recommended") : null, o.name), h("p", null, o.why)))) : null,
      h("p.subh", null, r.wording?.stepsTitle ?? "The steps, in order"),
      h("ol.steps", null, ...r.steps.map((s) => h("li", null, s))),
    ),
    h("div.card", null,
      h("p.subh", null, "Decisions only you can make"),
      r.decisions.length ? h("ul.dec", null, ...r.decisions.map((d) => h("li", null, d))) : h("p", null, "None stood out from the files."),
    ),
  );
}

/** @param {Report} r */
function outputs(r) {
  return h("div.outs", null, ...r.outputs.map((o, i) => outputCard(o, i === 0 && r.outputs.length > 1)));
}

/**
 * @param {AutoOutput} o
 * @param {boolean} main
 */
function outputCard(o, main) {
  const error = h("p.err", { hidden: true, role: "alert" });
  const button = h(main ? "button.btn.o.sm" : "button.btn.g.sm", { type: "button" }, icon("download"), "Download");
  button.addEventListener("click", async () => {
    button.setAttribute("disabled", "");
    error.hidden = true;
    try {
      // A paint first, so the button shows it is working before a large file is built.
      await new Promise((resolve) => setTimeout(resolve, 30));
      saveFile(await o.build(), o.fileName, o.mime);
    } catch {
      error.textContent = "This file could not be built from what was dropped. The report above is unaffected.";
      error.hidden = false;
    } finally {
      button.removeAttribute("disabled");
    }
  });
  return h(main ? "div.out.main" : "div.out", null,
    h("h3", null, icon(o.mime === "application/zip" ? "box" : "sheet"), o.title),
    h("p", null, o.description),
    h("p.left", null, h("b", null, "Left for a person: "), o.leftForAPerson),
    h("span.mono", null, o.fileName),
    button, error,
  );
}

/** @param {Report} r */
function findings(r) {
  const list = h("div.fl");
  /** @type {Map<string, HTMLElement[]>} */
  const bySeverity = new Map();
  for (const f of r.findings) {
    const el = findingCard(f);
    list.append(el);
    bySeverity.set(f.severity, [...(bySeverity.get(f.severity) ?? []), el]);
  }
  const order = /** @type {Finding["severity"][]} */ (["high", "medium", "low", "info"]).filter((s) => bySeverity.has(s));
  /** @type {HTMLElement[]} */
  const chips = [];
  /** @param {string} which */
  const show = (which) => {
    for (const [sev, els] of bySeverity) for (const el of els) el.hidden = which !== "all" && which !== sev;
    for (const c of chips) c.setAttribute("aria-pressed", String(c.dataset.sev === which));
  };
  /** @param {string} sev @param {string} label */
  const chip = (sev, label) => { const c = h("button.chipb", { type: "button", "data-sev": sev, "aria-pressed": String(sev === "all"), onclick: () => show(sev) }, label); chips.push(c); return c; };
  const expand = h("button.chipb", { type: "button", onclick: () => { const open = !list.querySelector("details[open]"); list.querySelectorAll("details").forEach((d) => { d.open = open; }); expand.textContent = open ? "Close all" : "Open all"; } }, "Open all");
  return h("div", null,
    h("div.filters", null, chip("all", `All ${r.findings.length}`), ...order.map((s) => chip(s, `${SEVERITY_LABEL[s]} ${bySeverity.get(s)?.length}`)), expand),
    list,
  );
}

/** @param {Finding} f */
function findingCard(f) {
  const SHOWN = 8;
  const evidence = f.evidence.slice(0, SHOWN);
  const rest = f.evidence.slice(SHOWN);
  const list = h("ul.ev", null, ...evidence.map(evidenceItem));
  /** @type {HTMLElement | null} */
  let more = null;
  if (rest.length || moreCount(f, f.evidence.length)) {
    const unlisted = moreCount(f, f.evidence.length);
    more = h("p.more");
    if (rest.length) {
      const button = h("button.linkb", { type: "button" }, `Show ${rest.length} more`);
      button.addEventListener("click", () => { list.append(...rest.map(evidenceItem)); button.remove(); if (!unlisted && more) more.remove(); });
      more.append(button);
    }
    if (unlisted) more.append(rest.length ? " · " : "", `${unlisted.toLocaleString("en-US")} further places are counted but not listed.`);
  }
  return h("details.f", null,
    h("summary", null,
      h("span.id", null, f.id), h("span", { class: `sev sev-${f.severity}` }, SEVERITY_LABEL[f.severity]), h("span.ti", null, f.title),
      h("span.meta", null, f.effort ? `${AREA_LABEL[f.category]} · effort ${f.effort}` : [AREA_LABEL[f.category], f.tag].filter(Boolean).join(" · "))),
    h("div.fbody", null,
      h("p", null, f.detail),
      h("p.todo", null, h("b", null, "What to do:"), f.recommendation),
      f.effort ? h("p.more", null, `Effort: ${effortText(f.effort)}. Takes ${f.penalty} off the score.`) : null,
      f.evidence.length ? h("span.evh", null, "Where it was seen") : null,
      f.evidence.length ? list : null,
      more,
    ),
  );
}

/** @param {import("../core/types.js").Evidence} e */
function evidenceItem(e) {
  return h("li", null, h("span.w", null, where(e)), e.text ? h("span.t", null, e.text) : null);
}

/** @param {Report} r */
function tables(r) {
  return h("div", null, ...r.tables.map((t) => h("details.t", null,
    h("summary", null, `${t.title} (${t.rows.length})`),
    h("div.tbl", null, h("table", null,
      h("thead", null, h("tr", null, ...t.columns.map((c) => h("th", { scope: "col" }, c)))),
      h("tbody", null, ...t.rows.map((row) => h("tr", null, ...row.map((c) => h("td", null, c))))),
    )),
  )));
}

/**
 * @param {Report} r
 * @param {{ dateText: string }} ctx
 */
function exportBar(r, ctx) {
  const base = r.name.replace(/\.(mdb|accdb|mde|accde)$/i, "").replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "report";
  const encode = (/** @type {string} */ s) => new TextEncoder().encode(s);
  return h("section.sec.noprint", null,
    h("span.eyb.o", null, "Keep it"),
    h("div.card", null,
      h("h3", null, "Take the report with you"),
      h("p.hint", null, "The report exists only in this browser tab. Close the tab and it is gone, so save a copy if you want one."),
      h("div.acts2", null,
        h("button.btn.g.sm", { type: "button", onclick: () => window.print() }, icon("print"), "Print or save as PDF"),
        h("button.btn.g.sm", { type: "button", onclick: () => saveFile(encode(reportToMarkdown(r, ctx.dateText)), `${base}-${FILE_TAG[r.kind]}.md`, "text/markdown") }, icon("download"), "Markdown"),
        h("button.btn.g.sm", { type: "button", onclick: () => saveFile(encode(JSON.stringify(reportToJson(r), null, 2)), `${base}-${FILE_TAG[r.kind]}.json`, "application/json") }, icon("download"), "JSON"),
      ),
    ),
  );
}
