// @ts-check
// Turns the comparisons into the move check's report: the share of records that line up, a
// finding for each kind of difference with the records it is about, and the list to hand over.
//
// Same promise as the modernization scan: nothing is claimed that the check can't point at.
// Every finding carries the file and the row it was seen on.
import { plural, shorten } from "../text.js";
import { money, parseNumber, tidy } from "../tables/values.js";
import { csvCell } from "../report.js";
import { lineOf } from "../tables/table.js";

/** @typedef {import("./compare.js").Comparison} Comparison */
/** @typedef {import("./compare.js").Diff} Diff */
/** @typedef {import("../tables/table.js").DataTable} DataTable */
/** @typedef {import("../types.js").Report} Report */
/** @typedef {import("../types.js").Finding} Finding */
/** @typedef {import("../types.js").Evidence} Evidence */
/** @typedef {Omit<Finding, "id">} DraftFinding */

/** Evidence lists stop here; the finding's count stays exact. */
const MAX_EVIDENCE = 40;

/** Columns that say how much money a record carries, most telling first. */
const MONEY_COLUMNS = ["balance", "remainingamount", "amount", "balanceatdate", "netchange", "inventory"];

/** @param {number} n */
const count = (n) => n.toLocaleString("en-US");

/** A signed amount: "+45.00" or "-45.00". @param {number} n */
const signed = (n) => (n > 0 ? "+" : "") + money(n);

/**
 * A figure with as many decimals as it needs: "1,234.50", but "0.0042" for a unit cost that a
 * two-decimal print would show as 0.00 on both sides of a difference.
 * @param {number} n
 * @param {boolean} [sign] Put "+" in front of a positive number.
 */
function exact(n, sign = false) {
  const r = Math.round(n * 1e9) / 1e9;
  const decimals = Math.abs(r * 100 - Math.round(r * 100)) < 1e-6 ? 2 : Math.min(9, (String(r).split(".")[1] ?? "").length);
  return (sign && r > 0 ? "+" : "") + money(r, Math.max(2, decimals));
}

/**
 * Helpers bound to one comparison, so the rules below read like sentences.
 * @param {Comparison} c
 * @param {boolean} several True when the report covers more than one list, so titles name the list.
 */
function words(c, several) {
  const nameColumn = c.columns.find((col) => !col.isKey && (col.name === "name" || col.name === "description"));
  const moneyColumn = MONEY_COLUMNS.map((n) => c.columns.find((col) => col.name === n && col.type === "number")).find(Boolean);
  const keyColumns = c.key.map((n) => c.columns.find((col) => col.name === n)).filter((col) => col !== undefined);
  return {
    prefix: several ? `${c.kind.label}: ` : "",
    moneyColumn,
    /** "38 customers" @param {number} n */
    records: (n) => plural(n, c.kind.one, c.kind.many),
    /** "No. 10420 · Harbor Supply" for a row of the old list. @param {number} row */
    oldLabel: (row) => `${c.keyLabel} ${keyColumns.map((k) => c.old.rows[row][k.oldIndex]).join(" / ")}${nameColumn && c.old.rows[row][nameColumn.oldIndex] ? " · " + shorten(c.old.rows[row][nameColumn.oldIndex], 50) : ""}`,
    /** The same for a row of the new list. @param {number} row */
    newLabel: (row) => `${keyColumns.map((k) => k.newHeader).join(" + ")} ${keyColumns.map((k) => c.neu.rows[row][k.newIndex]).join(" / ")}${nameColumn && c.neu.rows[row][nameColumn.newIndex] ? " · " + shorten(c.neu.rows[row][nameColumn.newIndex], 50) : ""}`,
    /** @param {number} row @param {string} text @returns {Evidence} */
    oldEvidence: (row, text) => ({ file: c.old.name, line: lineOf(c.old, row), text }),
    /** @param {number} row @param {string} text @returns {Evidence} */
    newEvidence: (row, text) => ({ file: c.neu.name, line: lineOf(c.neu, row), text }),
  };
}

/**
 * True when most of the old list's columns found no partner, so a clean result says little.
 * @param {Comparison} c
 */
function isThin(c) { return c.key.length > 0 && c.oldOnly.length > c.columns.filter((col) => !col.isKey).length; }

/** A value as it will be shown: shortened, and "(blank)" when there is nothing. @param {string} v */
function show(v) { const t = tidy(v); return t === "" ? "(blank)" : shorten(t, 60); }

/**
 * The findings for one pair of lists.
 * @param {Comparison} c
 * @param {boolean} several
 * @returns {DraftFinding[]}
 */
export function findingsFor(c, several) {
  const w = words(c, several);
  /** @type {DraftFinding[]} */
  const out = [];
  /** @param {Omit<DraftFinding, "penalty">} f */
  const add = (f) => out.push({ ...f, penalty: 0, evidence: f.evidence.slice(0, MAX_EVIDENCE) });

  if (c.key.length === 0) {
    add({
      rule: "no-key", severity: "high", category: "setup", count: 1, tag: "not compared",
      title: `${w.prefix}no column identifies each record, so the lists could not be lined up`,
      detail: `To compare record by record, the two lists need a column they share whose value is different on every row, like a customer number. None of the ${c.columns.length} shared columns is. Only the row counts were compared: ${count(c.old.rows.length)} rows in the old list, ${count(c.neu.rows.length)} in the new one.`,
      recommendation: "Export both lists again with the record number in them (in NAV and Business Central, the No. column). If the number is there under two different names, rename one header to match the other and run again.",
      evidence: [{ file: c.old.name, text: `Columns: ${c.old.headers.join(", ")}` }, { file: c.neu.name, text: `Columns: ${c.neu.headers.join(", ")}` }],
    });
    return out;
  }

  if (c.missing.length) {
    const mc = w.moneyColumn;
    const carried = mc ? c.missing.reduce((sum, r) => sum + (parseNumber(c.old.rows[r][mc.oldIndex], mc.oldComma) ?? 0), 0) : 0;
    add({
      rule: "missing", severity: "high", category: "records", count: c.missing.length, tag: w.records(c.missing.length),
      title: `${w.prefix}${w.records(c.missing.length)} ${c.missing.length === 1 ? "is" : "are"} in the old system but not in the new one`,
      detail: `Each of these has a row in ${c.old.name} and no row with the same ${c.keyLabel} in ${c.neu.name}.${mc && Math.abs(carried) >= 0.005 ? ` Together they carry ${money(carried)} in ${mc.oldHeader}.` : ""}`,
      recommendation: "Ask whoever ran the move why each one was left out. Closed or blocked records are sometimes left behind on purpose; if so, get that in writing and tick them off. Anything else is a record to move.",
      evidence: c.missing.map((r) => w.oldEvidence(r, w.oldLabel(r) + (mc ? ` · ${mc.oldHeader} ${show(c.old.rows[r][mc.oldIndex])}` : ""))),
    });
  }
  if (c.extra.length) {
    add({
      rule: "extra", severity: "medium", category: "records", count: c.extra.length, tag: w.records(c.extra.length),
      title: `${w.prefix}${w.records(c.extra.length)} ${c.extra.length === 1 ? "is" : "are"} in the new system but not in the old one`,
      detail: `Each of these has a row in ${c.neu.name} and no row with the same ${c.keyLabel} in ${c.old.name}.`,
      recommendation: "Check where each came from: created in the new system after the old one was exported, left over from a test, or an old record that was given a new number.",
      evidence: c.extra.map((r) => w.newEvidence(r, w.newLabel(r))),
    });
  }
  for (const side of /** @type {const} */ (["new", "old"])) {
    const dups = side === "new" ? c.newDuplicates : c.oldDuplicates;
    if (!dups.length) continue;
    const t = side === "new" ? c.neu : c.old;
    add({
      rule: `duplicates-${side}`, severity: side === "new" ? "high" : "medium", category: "records", count: dups.length, tag: `${count(dups.length)} repeated`,
      title: `${w.prefix}${plural(dups.length, `${c.keyLabel} value is`, `${c.keyLabel} values are`)} used by more than one row in the ${side} list`,
      detail: `A ${c.keyLabel} should belong to one ${c.kind.one}. In ${t.name}, ${dups.length === 1 ? "one is" : `${count(dups.length)} are`} on two or more rows. Only the first row of each was compared; the others were not checked against anything.${side === "new" ? " In a move, this often means a list was loaded twice." : ""}`,
      recommendation: side === "new" ? "Find out whether the same data was loaded twice or two old records were merged under one number, and fix it before the next test move." : "If the export is a list of entries or lines, the record number is not enough to tell rows apart. Export with the entry or line number as well and run again.",
      evidence: dups.map((d) => ({ file: t.name, line: lineOf(t, d.rows[0]), text: `${c.keyLabel} ${d.key} is on rows ${d.rows.slice(0, 6).map((r) => lineOf(t, r)).join(", ")}${d.rows.length > 6 ? " and more" : ""}` })),
    });
  }
  if (c.totalLines.old || c.totalLines.new) {
    const n = c.totalLines.old + c.totalLines.new;
    add({
      rule: "total-lines", severity: "info", category: "records", count: n, tag: `${count(n)} rows`,
      title: `${w.prefix}${plural(n, "total line was", "total lines were")} left out`,
      detail: `${count(c.totalLines.old)} in the old list and ${count(c.totalLines.new)} in the new one: rows with no ${c.keyLabel} and a word like Total in them. They add up other rows, so counting them would double the totals.`,
      recommendation: "Nothing to do.",
      evidence: [],
    });
  }
  if (c.oldBlankKeys || c.newBlankKeys) {
    add({
      rule: "blank-keys", severity: "medium", category: "records", count: c.oldBlankKeys + c.newBlankKeys, tag: `${count(c.oldBlankKeys + c.newBlankKeys)} rows`,
      title: `${w.prefix}${plural(c.oldBlankKeys + c.newBlankKeys, "row has", "rows have")} no ${c.keyLabel}, so ${c.oldBlankKeys + c.newBlankKeys === 1 ? "it" : "they"} could not be matched`,
      detail: `${count(c.oldBlankKeys)} in the old list and ${count(c.newBlankKeys)} in the new one. These are often total lines or notes at the bottom of an export, but a real record without a number would hide here too.`,
      recommendation: "Open both files and look at the rows without a number. If they are totals or notes, ignore this.",
      evidence: [],
    });
  }
  const reformatted = c.matched.filter((m) => m.reformatted);
  if (reformatted.length) {
    const keyColumn = c.columns.find((col) => col.isKey);
    add({
      rule: "key-format", severity: "medium", category: "records", count: reformatted.length, tag: w.records(reformatted.length),
      title: `${w.prefix}${plural(reformatted.length, `${c.keyLabel} value`, `${c.keyLabel} values`)} changed format on the way over`,
      detail: `These records were matched anyway, because only leading zeros or punctuation differ. The number itself is not the same text in the two systems any more.`,
      recommendation: "Anything that stores these numbers somewhere else (printed documents, integrations, saved filters, a web shop) needs the same change. If the format change was not planned, it is usually a spreadsheet dropping leading zeros during the load.",
      evidence: reformatted.map((m) => w.oldEvidence(m.oldRow, `${c.old.rows[m.oldRow][keyColumn?.oldIndex ?? 0]} → ${c.neu.rows[m.newRow][keyColumn?.newIndex ?? 0]}`)),
    });
  }

  const gaps = c.totals.filter((t) => Math.abs(t.newTotal - t.oldTotal) >= 0.005);
  if (gaps.length) {
    const first = gaps[0], firstColumn = c.columns[first.column];
    add({
      rule: "totals", severity: "high", category: "totals", count: gaps.length, tag: gaps.length === 1 ? signed(first.newTotal - first.oldTotal) : `${gaps.length} totals`,
      title: gaps.length === 1
        ? `${w.prefix}the ${firstColumn.oldHeader} total is off by ${money(Math.abs(first.newTotal - first.oldTotal))}`
        : `${w.prefix}${gaps.length} of ${c.totals.length} totals do not tie between old and new`,
      detail: `Every balance, amount and quantity column was added up on both sides. ${gaps.length === 1 ? "This one does" : "These do"} not come to the same figure. Each gap is split below by where it comes from: records that are missing, records that are extra, and values that changed.${c.kind.kind === "gl-accounts" && gaps.some((t) => Math.abs(t.oldTotal) < 0.005) ? " The old trial balance nets to zero, as it should. The new one does not." : ""}`,
      recommendation: "Clear the record findings in this report and the totals follow. A move should not go live on a total that does not tie.",
      evidence: gaps.map((t) => ({ file: c.neu.name, text: `${c.columns[t.column].oldHeader}: old ${money(t.oldTotal)}, new ${money(t.newTotal)}, gap ${signed(t.newTotal - t.oldTotal)} (missing records ${signed(-t.fromMissing)}, extra records ${signed(t.fromExtra)}, changed values ${signed(t.fromChanged)})` })),
    });
  }

  // One finding per column and kind of difference, so "Balance differs on 14 customers" is one
  // line to read, not fourteen.
  /** @type {Map<string, Diff[]>} */
  const groups = new Map();
  for (const d of c.diffs) { const k = `${d.column}:${d.kind}`; const list = groups.get(k); if (list) list.push(d); else groups.set(k, [d]); }
  for (const [, list] of groups) {
    const col = c.columns[list[0].column], kind = list[0].kind, n = list.length;
    const header = col.oldHeader;
    // Amounts are printed the same way on both sides, so the eye lands on the figure, not the format.
    const value = (/** @type {string} */ v, /** @type {boolean} */ comma) => { const n = col.type === "number" ? parseNumber(v, comma) : null; return n === null ? show(v) : exact(n); };
    const lines = list.map((d) => w.oldEvidence(d.oldRow, `${w.oldLabel(d.oldRow)}: ${value(d.oldValue, col.oldComma)} → ${value(d.newValue, col.newComma)}${col.type === "number" ? ` (${exact(d.delta, true)})` : ""}`));
    if (kind === "changed" && col.type === "number") {
      const net = list.reduce((sum, d) => sum + d.delta, 0);
      add({
        rule: "changed-number", severity: "high", category: "values", count: n, tag: `net ${exact(net, true)}`,
        title: `${w.prefix}${header} differs on ${w.records(n)}`,
        detail: `The figure in the new system is not the figure in the old one. Amounts are compared to the cent and unit costs, prices and weights to every decimal, whatever the number format. Net effect: ${exact(net, true)}.`,
        recommendation: "Send these to whoever ran the move. For balances, the usual causes are entries posted after the export, an entry that did not come over, or a rounding or currency rule that differs.",
        evidence: lines,
      });
    } else if (kind === "changed") {
      add({
        rule: col.type === "date" ? "changed-date" : "changed-text", severity: "medium", category: "values", count: n, tag: w.records(n),
        title: `${w.prefix}${header} differs on ${w.records(n)}`,
        detail: col.type === "date" ? "The date in the new system is a different day from the date in the old one. Date formats are allowed for (01/31/2026 and 2026-01-31 are the same day)." : "The value in the new system is not the value in the old one. Upper and lower case and extra spaces are ignored.",
        recommendation: "Go through the list with whoever ran the move. Some of these may be clean-up done on purpose; the rest are differences to fix on the next test move.",
        evidence: lines,
      });
    } else if (kind === "emptied") {
      add({
        rule: "emptied", severity: "high", category: "values", count: n, tag: w.records(n),
        title: `${w.prefix}${header} is blank on ${w.records(n)} that had a value`,
        detail: `The old system holds a value here and the new one holds nothing. Blank fields do not raise errors, so nobody notices until a document posts wrongly or a report comes out short.`,
        recommendation: "Find out why the value did not come over: a code that does not exist in the new system, a field that was not mapped, or a value the load rejected.",
        evidence: lines,
      });
    } else if (kind === "cut") {
      const lengths = new Set(list.map((d) => tidy(d.newValue).length));
      add({
        rule: "cut-short", severity: "medium", category: "values", count: n, tag: w.records(n),
        title: `${w.prefix}${header} was cut short on ${w.records(n)}`,
        detail: `The new value is the beginning of the old one, with the end missing.${lengths.size === 1 ? ` Every one stops at ${[...lengths][0]} characters, which points at a field that is shorter in the new system.` : ""}`,
        recommendation: "Decide whether the short form is acceptable. If not, the field needs to be longer, or the long values need a second field, before the next test move.",
        evidence: lines,
      });
    } else if (kind === "filled") {
      add({
        rule: "filled", severity: "low", category: "values", count: n, tag: w.records(n),
        title: `${w.prefix}${header} has a value on ${w.records(n)} where the old system had none`,
        detail: "The new system often fills an empty field with a default. That is usually fine, and it is still a value nobody chose for this record. These do not count against the match.",
        recommendation: "Check that the default is the one you want. A default posting group or payment term on the wrong records is hard to find later.",
        evidence: lines,
      });
    }
  }
  /** @type {Map<number, typeof c.renames>} */
  const renamesByColumn = new Map();
  for (const r of c.renames) { const list = renamesByColumn.get(r.column); if (list) list.push(r); else renamesByColumn.set(r.column, [r]); }
  for (const [ci, list] of renamesByColumn) {
    const total = list.reduce((sum, r) => sum + r.count, 0);
    add({
      rule: "renamed", severity: "medium", category: "values", count: total, tag: plural(list.length, "code"),
      title: `${w.prefix}${plural(list.length, "code was", "codes were")} renamed in ${c.columns[ci].oldHeader} (${w.records(total)})`,
      detail: `Every record with the old code has the same new code, so this looks like a planned change, not ${total} separate mistakes. It is not counted against the match. A free check can't know whether anyone agreed to it.`,
      recommendation: "If the rename was planned, keep this list with your move records and have finance confirm it. If nobody planned it, treat every record as a difference.",
      evidence: list.map((r) => ({ file: c.neu.name, text: `${show(r.from)} → ${show(r.to)} on ${plural(r.count, "record")}` })),
    });
  }

  const caseColumns = c.columns.map((col, i) => ({ col, n: c.caseOnly[i] })).filter((x) => x.n > 0);
  if (caseColumns.length) {
    const total = caseColumns.reduce((sum, x) => sum + x.n, 0);
    add({
      rule: "case-only", severity: "info", category: "values", count: total, tag: `${count(total)} values`,
      title: `${w.prefix}${plural(total, "value differs", "values differ")} only in upper and lower case`,
      detail: "NAV stores codes in capitals; Business Central and spreadsheets often do not. These are not counted as differences.",
      recommendation: "Nothing to do, unless something outside the system matches on these values exactly.",
      evidence: caseColumns.map((x) => ({ file: c.old.name, text: `${x.col.oldHeader}: ${plural(x.n, "value")}` })),
    });
  }
  if (c.oldOnly.length && isThin(c)) {
    add({
      rule: "few-columns", severity: "high", category: "setup", count: c.oldOnly.length, tag: "not compared",
      title: `${w.prefix}most columns could not be compared: only ${plural(c.columns.length, "column")} of ${c.columns.length + c.oldOnly.length + c.ignored.length} found a partner`,
      detail: `${plural(c.oldOnly.length, "column")} of ${c.old.name} have no column with a matching name in ${c.neu.name}, so a clean result here says almost nothing. This usually means the two exports were taken in different languages (Nr., Saldo (MW) against No., Balance (LCY)) or from different screens.`,
      recommendation: "Export both lists in the same language, or rename the headers of one file to match the other, and run again.",
      evidence: c.oldOnly.map((h) => ({ file: c.old.name, text: h })),
    });
  } else if (c.oldOnly.length) {
    add({
      rule: "old-only-columns", severity: "medium", category: "setup", count: c.oldOnly.length, tag: "not compared",
      title: `${w.prefix}${plural(c.oldOnly.length, "column")} of the old list ${c.oldOnly.length === 1 ? "was" : "were"} not compared`,
      detail: `${c.oldOnly.length === 1 ? "This column has" : "These columns have"} no column with a matching name in ${c.neu.name}, so nothing is known about whether the data came over.`,
      recommendation: "If the data matters, add the column to the new export, or rename a header so the two match, and run again.",
      evidence: c.oldOnly.map((h) => ({ file: c.old.name, text: h })),
    });
  }
  if (c.ignored.length) {
    add({
      rule: "audit-columns", severity: "info", category: "setup", count: c.ignored.length, tag: "left out",
      title: `${w.prefix}${plural(c.ignored.length, "column")} left out on purpose, because a move always changes ${c.ignored.length === 1 ? "it" : "them"}`,
      detail: "These are change stamps (the new system marks each record with the day it was loaded) or the system's own entry numbers (re-posted entries are numbered afresh). Comparing them would call every record different, so they were not compared.",
      recommendation: "Nothing to do. If one of these holds real business data, rename its header in both files and run again.",
      evidence: c.ignored.map((h) => ({ file: c.old.headers.includes(h) ? c.old.name : c.neu.name, text: h })),
    });
  }
  if (c.newOnly.length) {
    add({
      rule: "new-only-columns", severity: "info", category: "setup", count: c.newOnly.length, tag: "not compared",
      title: `${w.prefix}${plural(c.newOnly.length, "column")} of the new list ${c.newOnly.length === 1 ? "has" : "have"} no partner in the old one`,
      detail: "New systems add fields (ids, timestamps, new settings). They were left out of the comparison.",
      recommendation: "Nothing to do, unless one of these is an old column under a new name. Then rename a header so the two match and run again.",
      evidence: c.newOnly.map((h) => ({ file: c.neu.name, text: h })),
    });
  }
  return out;
}

/**
 * Every difference as one CSV line: the list to hand to whoever is running the move.
 * @param {Comparison[]} comparisons
 * @returns {string}
 */
export function differencesCsv(comparisons) {
  /** @type {string[][]} */
  const rows = [["List", "Record", "What", "Field", "Old value", "New value", "Old file", "Old row", "New file", "New row", "Fixed on test move"]];
  for (const c of comparisons) {
    if (c.key.length === 0) continue;
    const keyOf = (/** @type {DataTable} */ t, /** @type {number} */ row, /** @type {"oldIndex" | "newIndex"} */ side) => c.columns.filter((col) => col.isKey).map((col) => t.rows[row][col[side]]).join(" / ");
    for (const r of c.missing) rows.push([c.kind.label, keyOf(c.old, r, "oldIndex"), "Missing from the new system", "", "", "", c.old.name, String(lineOf(c.old, r)), c.neu.name, "", ""]);
    for (const r of c.extra) rows.push([c.kind.label, keyOf(c.neu, r, "newIndex"), "Only in the new system", "", "", "", c.old.name, "", c.neu.name, String(lineOf(c.neu, r)), ""]);
    const what = { changed: "Value differs", emptied: "Blank in the new system", filled: "Filled in the new system", cut: "Cut short", renamed: "Code renamed (confirm)" };
    for (const d of c.diffs) rows.push([c.kind.label, keyOf(c.old, d.oldRow, "oldIndex"), what[d.kind], c.columns[d.column].oldHeader, d.oldValue, d.newValue, c.old.name, String(lineOf(c.old, d.oldRow)), c.neu.name, String(lineOf(c.neu, d.newRow)), ""]);
  }
  rows.push([], ["Made in your browser by the free AI Ready Studio move check from dotNew Labs. No data left your device."], ["Want it done and proven? Talk to us: https://dotnewlabs.ai/contact"]);
  // The leading mark makes Excel open the file as UTF-8, so names with accents survive.
  return "﻿" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/**
 * Builds the report for a whole check.
 * @param {Comparison[]} comparisons
 * @param {{ name: string, oldAlone: DataTable[], newAlone: DataTable[] }} ctx
 * @returns {Omit<Report, "findings" | "topRisks"> & { drafts: DraftFinding[] }}
 */
export function buildMoveReport(comparisons, ctx) {
  const several = comparisons.length > 1;
  /** @type {DraftFinding[]} */
  const drafts = [];
  for (const c of comparisons) drafts.push(...findingsFor(c, several));
  for (const [side, alone] of /** @type {const} */ ([["old", ctx.oldAlone], ["new", ctx.newAlone]])) {
    if (!alone.length) continue;
    drafts.push({
      rule: `unpaired-${side}`, severity: "medium", category: "setup", count: alone.length, penalty: 0, tag: "not compared",
      title: `${plural(alone.length, "list")} from the ${side} system had no partner to compare with`,
      detail: `No list on the other side shares enough column names with ${alone.length === 1 ? "this one" : "these"}, so ${alone.length === 1 ? "it was" : "they were"} left out.`,
      recommendation: "Drop the matching export from the other system. If it is there under very different column names, rename the headers of the record number and the main columns so they match.",
      evidence: alone.map((t) => ({ file: t.name, text: `${count(t.rows.length)} rows · columns: ${shorten(t.headers.join(", "), 140)}` })),
    });
  }

  const usable = comparisons.filter((c) => c.key.length > 0);
  const records = usable.reduce((sum, c) => sum + c.records, 0);
  const clean = usable.reduce((sum, c) => sum + c.clean, 0);
  const missing = usable.reduce((sum, c) => sum + c.missing.length, 0);
  const extra = usable.reduce((sum, c) => sum + c.extra.length, 0);
  const differing = usable.reduce((sum, c) => sum + (c.matched.length - c.clean), 0);
  const gaps = usable.flatMap((c) => c.totals.filter((t) => Math.abs(t.newTotal - t.oldTotal) >= 0.005).map((t) => ({ c, t })));
  const renames = usable.reduce((sum, c) => sum + c.renames.length, 0);
  const blocked = comparisons.length - usable.length;
  // A list where most of the old columns found no partner was hardly compared ("Name" alone, say,
  // when one side has German captions). Records can't be said to line up on that.
  const thin = usable.filter(isThin);
  // Rows of the new list that repeat a record number: only the first was compared, so the rest
  // are unchecked records, and a list loaded twice is not a move that lines up.
  const repeated = usable.reduce((sum, c) => sum + c.newDuplicates.reduce((n, d) => n + d.rows.length - 1, 0), 0);

  // Rounded down, so the dial only says 100 when every record lines up.
  const value = records === 0 ? 0 : Math.min(thin.length ? 50 : 100, Math.floor((clean / (records + repeated)) * 100));
  const allClean = records > 0 && clean === records && gaps.length === 0 && blocked === 0 && thin.length === 0 && repeated === 0;
  /** @type {Report["score"]} */
  const score = {
    value,
 band: allClean ? "Lines up" : thin.length ? "Not checked" : value >= 99 ? "Nearly there" : value >= 95 ? "Gaps to close" : "Not ready",
 tone: allClean ? "ok" : thin.length ? "bad" : value >= 99 ? "warn" : value >= 95 ? "hard" : "bad",
    meaning: records === 0
      ? "No records could be lined up. See the first finding."
      : `${count(clean)} of ${count(records)} records are the same on every compared field. Planned-looking code renames, upper and lower case, and number and date formats are allowed for.`,
    unit: "% line up",
    partsTitle: "By list",
    parts: comparisons.map((c) => ({
      key: c.old.name, label: several || c.kind.kind !== "other" ? c.kind.label : c.old.name,
      lost: c.key.length ? c.records - c.clean : c.records, max: Math.max(1, c.records),
      text: c.key.length ? `${count(c.records - c.clean)} of ${count(c.records)} to look at` : "not compared",
    })),
  };

  const biggest = gaps.sort((x, y) => Math.abs(y.t.newTotal - y.t.oldTotal) - Math.abs(x.t.newTotal - x.t.oldTotal))[0];
  const headline = records === 0
    ? "The lists could not be lined up record by record."
    : allClean
      ? `Everything lines up: all ${count(records)} records are the same on every compared field, and every total ties.`
      : `${count(clean)} of ${count(records)} records line up${thin.length ? " on the few columns that could be compared" : ""}. ${[missing ? `${count(missing)} ${missing === 1 ? "is" : "are"} missing from the new system` : "", extra ? `${count(extra)} ${extra === 1 ? "is" : "are"} extra` : "", differing ? `${count(differing)} ${differing === 1 ? "has" : "have"} a field that changed` : "", repeated ? `${count(repeated)} ${repeated === 1 ? "row repeats" : "rows repeat"} a record already in the new list` : "", gaps.length && !missing && !extra && !differing && !repeated ? `but ${plural(gaps.length, "total does", "totals do")} not tie` : "", thin.length ? "most columns had no partner in the other list" : ""].filter(Boolean).join(", ").replace(/^./, (ch) => ch.toUpperCase())}.`;
  const overview = [
    `Compared ${plural(comparisons.length, "list")}: ${comparisons.map((c) => `${c.kind.label} (${count(c.old.rows.length)} old, ${count(c.neu.rows.length)} new)`).join("; ")}.`,
    biggest ? `The largest money gap is ${biggest.c.columns[biggest.t.column].oldHeader} in ${biggest.c.kind.label}: off by ${money(Math.abs(biggest.t.newTotal - biggest.t.oldTotal))}.` : (usable.some((c) => c.totals.length) ? "Every balance, amount and quantity column adds up to the same total on both sides." : ""),
    renames ? `${plural(renames, "code")} changed the same way on every record and ${renames === 1 ? "is" : "are"} listed for you to confirm, not counted as differences.` : "",
  ].filter(Boolean).join(" ");

  /** @type {string[]} */
  const steps = [];
  if (blocked || ctx.oldAlone.length || ctx.newAlone.length) steps.push("Fix the exports first: every list needs its partner from the other system and a record number column, then run the check again.");
  if (!allClean && records > 0) steps.push("Download the differences list and send it to whoever is running the move. Each line names the record, the field and both values.");
  if (missing) steps.push("Get a reason for each missing record. \"Left out on purpose\" is a fine answer once somebody has put their name to it.");
  if (renames) steps.push(`Write the ${plural(renames, "code rename")} down as planned changes and have finance confirm them.`);
  if (gaps.length) steps.push("Do not accept a total that does not tie. The record findings explain each gap; clear them and check the total again.");
  steps.push("After the next test move, export both sides at the same cut-off and run this check again. The list should be shorter, and nothing that was fixed should come back.");
  steps.push("Before go-live, run it on the final move with the trial balance and the open customer and vendor entries included.");

  return {
    kind: "move-check",
    name: ctx.name,
    subtitle: `${plural(comparisons.length, "list")} · ${count(comparisons.reduce((sum, c) => sum + c.old.rows.length, 0))} old rows against ${count(comparisons.reduce((sum, c) => sum + c.neu.rows.length, 0))} new rows`,
    inventory: [
      { label: "Lists compared", value: comparisons.map((c) => c.kind.label).join(", ") || "None" },
      { label: "Records that line up", value: records ? `${count(clean)} of ${count(records)}` : "None" },
      { label: "Missing · extra", value: `${count(missing)} missing from the new system · ${count(extra)} only in the new system` },
      { label: "Fields compared", value: usable.map((c) => `${c.kind.label}: ${c.columns.filter((col) => !col.isKey).length}`).join(" · ") || "None" },
      { label: "Matched on", value: usable.map((c) => `${c.kind.label}: ${c.keyLabel}`).join(" · ") || "Nothing" },
      { label: "Totals", value: usable.some((c) => c.totals.length) ? (gaps.length ? `${plural(gaps.length, "total does", "totals do")} not tie` : "Every total ties") : "No balance or amount columns" },
    ],
    score, headline, overview, drafts,
    options: [],
    steps,
    decisions: [
      "Which differences are planned changes, and who puts their name to each one.",
      "How many open differences are acceptable at go-live. On money fields, most finance teams say none.",
      "The cut-off. Both exports have to be taken at the same moment, or everything posted in between shows up as a difference.",
    ],
    outputs: records > 0 && !allClean ? [{
      id: "differences", title: "The differences list",
      description: "Every missing record, extra record and changed field as one spreadsheet line, with the row it sits on in each file and a column to tick when it is fixed.",
      leftForAPerson: "Deciding which differences were planned, and getting the rest fixed and checked again on the next test move.",
      fileName: "move-check-differences.csv", mime: "text/csv",
      build: async () => new TextEncoder().encode(differencesCsv(comparisons)),
    }] : [],
    notCovered: [
      "It compares the two exports you dropped, not the two systems. A list or a column that was not exported was not checked.",
      "It can't tell a planned change from a mistake. Renamed codes and filled-in defaults are listed for a person to confirm.",
      "Money is compared to the cent; unit costs, prices and weights to every decimal; dates by day. Times of day are ignored.",
      "Posted documents, open orders line by line, reports, permissions, integrations and add-ons are outside it.",
      "There is no history across test moves, no owner per difference and no signed record. Those are what the full Move it & Prove it check adds.",
    ],
    tables: [
      {
        title: "Lists compared",
        columns: ["List", "Old file", "New file", "Old rows", "New rows", "Matched on", "Line up", "Missing", "Extra", "With a changed field"],
        rows: comparisons.map((c) => [c.kind.label, c.old.name, c.neu.name, count(c.old.rows.length), count(c.neu.rows.length), c.keyLabel || "(nothing)", count(c.clean), count(c.missing.length), count(c.extra.length), count(c.matched.length - c.clean)]),
      },
      ...usable.map((c) => ({
        title: `Columns: ${c.kind.label}`,
        columns: ["Old column", "New column", "Compared as", "Differences", "Notes"],
        rows: c.columns.map((col, i) => {
          const diffs = c.diffs.filter((d) => d.column === i);
          const real = diffs.filter((d) => d.kind === "changed" || d.kind === "emptied" || d.kind === "cut").length;
          const notes = [col.isKey ? "used to match records" : "", c.caseOnly[i] ? `${count(c.caseOnly[i])} differ in case only` : "", diffs.some((d) => d.kind === "renamed") ? `${count(diffs.filter((d) => d.kind === "renamed").length)} renamed` : "", diffs.some((d) => d.kind === "filled") ? `${count(diffs.filter((d) => d.kind === "filled").length)} filled in` : ""].filter(Boolean).join("; ");
          return [col.oldHeader, col.newHeader, { number: "Number", date: "Date", yesno: "Yes / no", text: "Text" }[col.type], col.isKey ? "" : count(real), notes];
        }),
      })),
      ...usable.filter((c) => c.totals.length).map((c) => ({
        title: `Totals: ${c.kind.label}`,
        columns: ["Column", "Old total", "New total", "Gap"],
        rows: c.totals.map((t) => [c.columns[t.column].oldHeader, money(t.oldTotal), money(t.newTotal), Math.abs(t.newTotal - t.oldTotal) < 0.005 ? "Ties" : signed(t.newTotal - t.oldTotal)]),
      })),
    ],
    wording: {
      tool: "NAV move check", scoreWord: "Records that line up",
      pathEyebrow: "Next steps", pathTitle: "What to do with this",
      pathHint: "A move is ready when the list of differences is empty, or every line left on it has a name against it.",
      stepsTitle: "In order",
      outputsTitle: "The list to hand over", outputsHint: "Made in your browser when you press the button. It never leaves your device unless you send it.",
      findingsHint: "Every finding lists the records it is about, with the file and the row. Open one to see them.",
      limitsTitle: "What this check can't see",
      closing: "Want it done and proven? dotNew Labs runs the full Move it & Prove it check: both systems read directly, every difference given an owner, and one dated record to sign before go-live. https://dotnewlabs.ai/contact",
    },
  };
}
