// @ts-check
// Turns a list of findings into the finished report: ids, order, the readiness score, the top
// risks, and the Markdown and JSON downloads.
//
// This is the free scan's stand-in for the paid Passport's "summary" step. There, an AI model writes
// the front page from checked findings and a gate verifies every citation. Here the front page
// is assembled by fixed rules, and the same promise holds: every top risk points at findings,
// every finding points at evidence.
import { shorten, redactSecrets } from "./text.js";

/** @typedef {import("./types.js").Finding} Finding */
/** @typedef {import("./types.js").Score} Score */
/** @typedef {import("./types.js").ScorePart} ScorePart */
/** @typedef {import("./types.js").Report} Report */
/** @typedef {import("./types.js").TopRisk} TopRisk */
/** @typedef {import("./types.js").Evidence} Evidence */

/** A finding before the report gives it an id. @typedef {Omit<Finding, "id">} DraftFinding */

/**
 * The parts of the score and the most each can take off. They add up to 100, so an app that
 * maxes out every part scores 0. Screens weigh most because rebuilding screens is where most of
 * the work in a real move goes.
 * @type {Record<"screens" | "platform" | "logic" | "data" | "security" | "size", { label: string, max: number }>}
 */
export const SCORE_PARTS = {
  screens: { label: "Screens and reports to rebuild", max: 30 },
  platform: { label: "Ties to the old platform", max: 20 },
  logic: { label: "Logic to carry over", max: 15 },
  data: { label: "Data and database access", max: 15 },
  security: { label: "Security to fix on the way", max: 12 },
  size: { label: "Size", max: 8 },
};

const SEVERITY_ORDER = { high: 0, medium: 1, low: 2, info: 3 };

/**
 * Orders findings most serious first and numbers them F1, F2, ... The scan numbers them, the
 * same way the paid Passport numbers findings after its gate, so ids are stable and unique.
 * @param {DraftFinding[]} drafts
 * @returns {Finding[]}
 */
export function numberFindings(drafts) {
  const sorted = [...drafts].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.penalty - a.penalty || a.title.localeCompare(b.title));
  // Last gate before a report: no quoted line leaves with a password value in it, whichever
  // reader or rule produced it.
  return sorted.map((f, i) => ({ ...f, id: `F${i + 1}`, evidence: f.evidence.map((e) => (e.text === undefined ? e : { ...e, text: redactSecrets(e.text) })) }));
}

/**
 * Numbers findings for the two data checks. Same ids as numberFindings, but within a severity
 * the order the check produced is kept: missing records before changed fields, the first list
 * before the second. (No password gate here: the evidence is rows of a ledger, not lines of code.)
 * @param {DraftFinding[]} drafts
 * @returns {Finding[]}
 */
export function numberInOrder(drafts) {
  const sorted = drafts.map((f, i) => ({ f, i })).sort((a, b) => SEVERITY_ORDER[a.f.severity] - SEVERITY_ORDER[b.f.severity] || a.i - b.i).map((x) => x.f);
  return sorted.map((f, i) => ({ ...f, id: `F${i + 1}` }));
}

/**
 * The findings a decision-maker should read first in a data check: the high ones, up to five.
 * @param {Finding[]} findings Already ordered.
 * @returns {TopRisk[]}
 */
export function pickHighFindings(findings) {
  return findings.filter((f) => f.severity === "high").slice(0, 5).map((f) => ({ title: f.title, why: firstSentences(f.detail, 2), findingIds: [f.id] }));
}

/**
 * The readiness score: 100 minus what each part lost, with each part capped so one noisy area
 * can't drown the rest.
 * @param {Pick<Finding, "penalty" | "part">[]} findings
 * @returns {Score}
 */
export function makeScore(findings) {
  /** @type {ScorePart[]} */
  const parts = /** @type {(keyof typeof SCORE_PARTS)[]} */ (Object.keys(SCORE_PARTS)).map((key) => {
    const raw = findings.filter((f) => f.part === key).reduce((n, f) => n + f.penalty, 0);
    return { key, label: SCORE_PARTS[key].label, max: SCORE_PARTS[key].max, lost: Math.min(SCORE_PARTS[key].max, Math.round(raw)) };
  });
  const value = Math.max(0, 100 - parts.reduce((n, p) => n + p.lost, 0));
  /** @type {"Straightforward" | "Moderate" | "Hard" | "Very hard"} */
  const band = value >= 80 ? "Straightforward" : value >= 60 ? "Moderate" : value >= 40 ? "Hard" : "Very hard";
  const meaning = {
    Straightforward: "Mostly mechanical work. A capable developer can plan it from this report.",
    Moderate: "A real project with a few things that need decisions before work starts.",
    Hard: "Large parts are rebuilt, not upgraded. Plan it in stages and test old against new.",
    "Very hard": "A rebuild in all but name. Move it in slices, each one proven before the next.",
  }[band];
  const tone = /** @type {const} */ ({ Straightforward: "ok", Moderate: "warn", Hard: "hard", "Very hard": "bad" })[band];
  return { value, band, tone, meaning, parts };
}

/**
 * Picks the three to five findings a decision-maker should read first.
 * @param {Finding[]} findings Already ordered.
 * @returns {TopRisk[]}
 */
export function pickTopRisks(findings) {
  const serious = findings.filter((f) => f.severity === "high" || (f.severity === "medium" && f.penalty >= 3));
  return serious.slice(0, 5).map((f) => ({ title: f.title, why: firstSentences(f.detail, 2), findingIds: [f.id] }));
}

/**
 * Where one sentence ends and the next begins: after a full stop, "!" or "?" (and a closing quote
 * or bracket, if there is one), then a space, then something a sentence can start with.
 *
 * A full stop alone is not enough, because these findings are full of them: ".NET Framework 4.6.1",
 * "web.config", "*.rpt", ".env", "the same No. in bc-customers.csv". None of those has a space
 * after the stop and a sentence start after the space, except "No." and a few short forms, which
 * are named here. A sentence may itself start with a stop (".NET 10 is ...").
 */
const SENTENCE_BREAK = /(?<!\b(?:No|e\.g|i\.e|vs)\.)(?<=[.!?]["')\]]?)\s+(?=[A-Z0-9"'(\[]|\.[A-Za-z])/;

/**
 * The first n sentences of a text, word for word. The result is always the start of the text, so a
 * "Top risks" line can never begin or end in the middle of a sentence.
 * @param {string} s @param {number} n
 */
export function firstSentences(s, n) {
  return s.trim().split(SENTENCE_BREAK).slice(0, n).join(" ");
}

/**
 * How many places are left unlisted after showing `shown` of a finding's evidence. Evidence is
 * capped at 40 per finding while `count` stays exact, so past the cap the true count is used.
 * @param {Pick<Finding, "count" | "evidence">} f @param {number} shown
 */
export function moreCount(f, shown) {
  const listed = Math.min(shown, f.evidence.length);
  const total = f.evidence.length >= 40 && f.count > f.evidence.length ? f.count : f.evidence.length;
  return Math.max(0, total - listed);
}

/** Evidence as "file:line". @param {Evidence} e */
export function where(e) { return e.line ? `${e.file}:${e.line}` : e.file; }

const EFFORT_WORDS = { S: "under half a day", M: "1 to 3 days", L: "more than 3 days", XL: "weeks" };

/** "M (1 to 3 days)". @param {import("./types.js").Effort} e */
export function effortText(e) { return `${e} (${EFFORT_WORDS[e]})`; }

/**
 * The report as Markdown, for people who want to paste it into a ticket or a wiki.
 * @param {Report} r
 * @param {string} dateText A date line passed in by the caller, so the core never reads the clock.
 * @returns {string}
 */
export function reportToMarkdown(r, dateText) {
  /** @type {string[]} */
  const out = [];
  // The two data checks bring their own headings (r.wording); the modernization scan uses the ones written here.
  const w = r.wording;
  if (w) {
    out.push(`# ${w.tool}: ${r.name}`, "", `${r.subtitle}  `, `Checked ${dateText} with the free AI Ready Studio ${w.tool} by dotNew Labs. The check ran in the browser; no file left the device.`, "");
    out.push(`## ${w.scoreWord}: ${r.score.value}${w.scoreSuffix ?? "%"} (${r.score.band})`, "", r.score.meaning, "", r.headline, "", r.overview, "");
    if (r.score.parts.length) { out.push(`| ${r.score.partsTitle ?? "Parts"} | |`, "| --- | --- |"); for (const p of r.score.parts) out.push(`| ${p.label} | ${p.text ?? `${p.lost} of ${p.max}`} |`); }
  } else {
    out.push(`# Passport Scan: ${r.name}`, "", `${r.subtitle}  `, `Scanned ${dateText} with the free AI Ready Studio Passport Scan by dotNew Labs. The scan ran in the browser; no file left the device.`, "");
    out.push(`## Readiness: ${r.score.value} / 100 (${r.score.band})`, "", r.score.meaning, "", r.headline, "", r.overview, "");
    out.push("| Where the points went | Lost | Of |", "| --- | ---: | ---: |");
    for (const p of r.score.parts) out.push(`| ${p.label} | ${p.lost} | ${p.max} |`);
  }
  out.push("", "## What is in it", "");
  for (const i of r.inventory) out.push(`- **${i.label}:** ${i.value}`);
  if (r.topRisks.length) {
    out.push("", "## Top risks", "");
    r.topRisks.forEach((t, i) => out.push(`${i + 1}. **${t.title}** (${t.findingIds.join(", ")}). ${t.why}`));
  }
  out.push("", `## ${w?.pathTitle ?? "Recommended path"}`, "");
  for (const o of r.options) out.push(`- ${o.recommended ? "**Recommended:** " : ""}${o.name}. ${o.why}`);
  out.push("");
  r.steps.forEach((s, i) => out.push(`${i + 1}. ${s}`));
  if (r.decisions.length) { out.push("", "## Decisions only you can make", ""); for (const d of r.decisions) out.push(`- ${d}`); }
  out.push("", "## Findings", "");
  for (const f of r.findings) {
    out.push(`### ${f.id}. ${f.title}`, "", `Severity: ${f.severity} · Area: ${f.category}${f.effort ? ` · Effort: ${effortText(f.effort)}` : ""} · Seen: ${f.count}`, "", f.detail, "", `**What to do:** ${f.recommendation}`, "");
    if (f.evidence.length) {
      out.push("Evidence:");
      for (const e of f.evidence.slice(0, 15)) out.push(`- \`${where(e)}\`${e.text ? " " + shorten(e.text, 160).replace(/\|/g, "\\|") : ""}`);
      if (moreCount(f, 15)) out.push(`- and ${moreCount(f, 15)} more`);
      out.push("");
    }
  }
  for (const t of r.tables) {
    out.push(`## ${t.title}`, "", `| ${t.columns.join(" | ")} |`, `| ${t.columns.map(() => "---").join(" | ")} |`);
    for (const row of t.rows) out.push(`| ${row.map((c) => c.replace(/\|/g, "\\|")).join(" | ")} |`);
    out.push("");
  }
  out.push(`## ${w?.limitsTitle ?? "What this scan can't see"}`, "");
  for (const n of r.notCovered) out.push(`- ${n}`);
  out.push("", "---", w?.closing ?? "Want it moved and proven? dotNew Labs does the move with AI Ready Studio and tests the old system against the new one before go-live: https://dotnewlabs.ai/contact", "");
  return out.join("\n");
}

/**
 * The report as plain data (functions and file builders left out), for tools and for tests.
 * @param {Report} r
 */
export function reportToJson(r) {
  return {
    tool: `AI Ready Studio ${r.wording?.tool ?? "Passport Scan"}`,
    kind: r.kind, name: r.name, subtitle: r.subtitle,
    score: r.score, headline: r.headline, overview: r.overview,
    inventory: r.inventory, topRisks: r.topRisks, findings: r.findings,
    options: r.options, steps: r.steps, decisions: r.decisions,
    outputs: r.outputs.map((o) => ({ id: o.id, title: o.title, fileName: o.fileName, leftForAPerson: o.leftForAPerson })),
    tables: r.tables, notCovered: r.notCovered,
  };
}

/** One CSV cell, quoted when it needs to be. @param {unknown} v */
export function csvCell(v) {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Findings as a CSV checklist a team can track in a spreadsheet. @param {Report} r */
export function findingsToCsv(r) {
  const rows = [["Id", "Title", "Severity", "Area", "Effort", "Seen", "What was found", "What to do", "First place seen", "Done"]];
  for (const f of r.findings) rows.push([f.id, f.title, f.severity, f.category, f.effort ?? "", String(f.count), f.detail, f.recommendation, f.evidence[0] ? where(f.evidence[0]) : "", ""]);
  return rows.map((r2) => r2.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
