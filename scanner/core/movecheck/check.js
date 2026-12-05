// @ts-check
// The NAV move check, start to finish: read the two sets of exports, pair the lists, compare
// them, and hand back one report.
//
// Like the rest of scanner/core this never touches the page, the network or the clock. The
// page passes in the files and a clock; tests pass in made-up files and no clock.
import { expandZips } from "../zips.js";
import { readTables } from "../tables/table.js";
import { pairTables, compareTables } from "./compare.js";
import { buildMoveReport } from "./report.js";
import { numberInOrder, pickHighFindings } from "../report.js";

/** @typedef {import("../types.js").ScanFile} ScanFile */
/** @typedef {import("../types.js").Report} Report */
/** @typedef {import("./compare.js").Comparison} Comparison */

/**
 * One compared list, as the page needs it to offer "match on a different column".
 * @typedef {object} ListSetup
 * @property {string} id The old file's name: stable between runs, so a choice can be passed back in.
 * @property {string} label "Customers"
 * @property {string[]} key Shared names of the columns records were matched on.
 * @property {{ name: string, label: string }[]} choices Every column the two lists share.
 */

/**
 * @typedef {object} MoveCheckResult
 * @property {Report | null} report Null when there was nothing to compare; `notes` says why.
 * @property {Comparison[]} comparisons
 * @property {ListSetup[]} lists
 * @property {string[]} notes
 * @property {number} tablesRead
 * @property {number} rowsRead
 * @property {number} milliseconds
 */

/**
 * @param {ScanFile[]} oldFiles Exports from the old system.
 * @param {ScanFile[]} newFiles Exports from the new system.
 * @param {{ name?: string, keys?: Record<string, string[]>, now?: () => number }} [opts]
 *   keys: for a list (by old file name), the columns to match records on instead of the ones the check picks.
 * @returns {Promise<MoveCheckResult>}
 */
export async function moveCheck(oldFiles, newFiles, opts = {}) {
  const started = opts.now?.() ?? 0;
  /** @type {string[]} */
  const notes = [];
  const oldTables = await readTables(await expandZips(oldFiles, notes), notes);
  const newTables = await readTables(await expandZips(newFiles, notes), notes);
  const done = () => ({ notes, tablesRead: oldTables.length + newTables.length, rowsRead: [...oldTables, ...newTables].reduce((n, t) => n + t.rows.length, 0), milliseconds: opts.now ? opts.now() - started : 0 });

  if (oldTables.length === 0 || newTables.length === 0) {
    notes.push(oldTables.length === 0 && newTables.length === 0
      ? "No list could be read on either side. Drop CSV or Excel (.xlsx) exports: one set from the old system, one from the new."
      : `No list could be read from the ${oldTables.length === 0 ? "old" : "new"} system. Drop a CSV or Excel (.xlsx) export on that side too.`);
    return { report: null, comparisons: [], lists: [], ...done() };
  }
  const { pairs, oldAlone, newAlone } = pairTables(oldTables, newTables);
  if (pairs.length === 0) {
    notes.push("The old and new lists have no column names in common, so nothing could be compared. Check that both sides are exports of the same kind of list, each with a header row.");
    return { report: null, comparisons: [], lists: [], ...done() };
  }
  const comparisons = pairs.map((p) => compareTables(p.old, p.neu, { key: opts.keys?.[p.old.name] }));
  const built = buildMoveReport(comparisons, { name: opts.name || (comparisons.length === 1 ? comparisons[0].kind.label : "Old system against new system"), oldAlone, newAlone });
  const { drafts, ...rest } = built;
  const findings = numberInOrder(drafts);
  /** @type {Report} */
  const report = { ...rest, findings, topRisks: pickHighFindings(findings) };
  const lists = comparisons.map((c) => ({
    id: c.old.name, label: c.kind.label, key: c.key,
    choices: c.columns.map((col) => ({ name: col.name, label: col.oldHeader === col.newHeader ? col.oldHeader : `${col.oldHeader} / ${col.newHeader}` })),
  }));
  return { report, comparisons, lists, ...done() };
}
