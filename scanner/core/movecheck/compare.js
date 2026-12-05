// @ts-check
// The heart of the move check: lines up a list from the old system with the same list from the
// new one, record by record and field by field, and writes down every real difference.
//
// This is the free, in-browser cut of Move it & Prove it. The paid check reads both systems
// directly, works from a scope and a field map people sign, and tracks every difference across
// test moves. Here the only inputs are two exports, so three things are done by fixed rules:
//   1. which columns belong together ("Balance (LCY)" in NAV is "balance" in Business Central),
//   2. which column identifies a record (usually "No."),
//   3. what counts as the same value ("1,234.50" and 1234.5; "01/31/2026" and "2026-01-31").
// Everything after that is counting.
import { plainHeader, tidy, isBlank, parseNumber, parseDate, parseYesNo, decideType, cents, dayOrderSettled } from "../tables/values.js";

/** @typedef {import("../tables/table.js").DataTable} DataTable */
/** @typedef {import("../tables/values.js").ValueType} ValueType */

/**
 * Different names the two systems use for the same column. Left: a plain header (see
 * plainHeader) after "number" has been shortened to "no". Right: the one name both sides get.
 * Mostly NAV captions against the names Business Central's API and Excel exports use.
 * @type {Record<string, string>}
 */
const SAME_COLUMN = {
  displayname: "name", customername: "name", vendorname: "name",
  addressline1: "address", addressline2: "address2", street: "address",
  postalcode: "postcode", zipcode: "postcode", zip: "postcode",
  state: "county",
  country: "countryregioncode", countryregion: "countryregioncode", countrycode: "countryregioncode",
  phone: "phoneno", telephone: "phoneno", telephoneno: "phoneno",
  emailaddress: "email",
  taxregistrationno: "vatregistrationno", vatregno: "vatregistrationno",
  // Not "balancedue": NAV's Customer List shows both Balance (LCY) and Balance Due (LCY), and
  // Business Central's API balanceDue is the second one. They are different figures.
  unitofmeasure: "baseunitofmeasure", baseunitofmeasurecode: "baseunitofmeasure",
  website: "homepage",
  currency: "currencycode",
  paymentterms: "paymenttermscode", paymentmethod: "paymentmethodcode",
  salesperson: "salespersoncode",
  glaccountno: "accountno", glaccount: "accountno",
  itemdescription: "description",
  qty: "quantity", qtyonhand: "inventory", quantityonhand: "inventory",
};

/**
 * Columns that record when or by whom a row was last touched, or a system's own row id. A move
 * always changes these ("Last Date Modified" becomes the day of the load), so comparing them would
 * call every record different. They are left out on purpose and the report says so. Shared names.
 */
const AUDIT_COLUMNS = new Set([
  "lastdatemodified", "lasttimemodified", "lastdatetimemodified", "lastmodifieddatetime", "lastmodified", "lastmodifiedat", "lastmodifiedon", "lastmodifiedby",
  "modifiedat", "modifiedon", "modifiedby", "createdat", "createdon", "createdby",
  "systemmodifiedat", "systemmodifiedby", "systemcreatedat", "systemcreatedby", "systemid", "timestamp", "etag", "odataetag",
]);

/** True for a column the check leaves out on purpose (see AUDIT_COLUMNS). @param {string} name A shared name. */
export function isAuditColumn(name) { return AUDIT_COLUMNS.has(name); }

/**
 * The shared name for each column of a table. "(LCY)" is dropped ("Balance (LCY)" -> "balance")
 * unless the table also has the plain column, in which case both keep their own name.
 * @param {string[]} headers
 * @returns {string[]}
 */
export function sharedNames(headers) {
  const plain = headers.map((h) => plainHeader(h).replace(/number$/, "no"));
  const taken = new Set(plain);
  return plain.map((p) => {
    let name = p;
    if (name.length > 3 && name.endsWith("lcy") && !taken.has(name.slice(0, -3))) name = name.slice(0, -3);
    return SAME_COLUMN[name] ?? name;
  });
}

/**
 * What a list holds, worked out from its file name and headers. Only used for wording ("38
 * customers are missing") and to pair files; a list nobody recognises is still compared.
 * @typedef {{ kind: string, label: string, one: string, many: string }} ListKind
 */

/** @type {{ kind: string, label: string, one: string, many: string, file: RegExp, columns: string[] }[]} */
const KINDS = [
  { kind: "customer-entries", label: "Open customer entries", one: "customer entry", many: "customer entries", file: /cust.*(entr|ledger|open)|(\bar\b|receivable)/i, columns: [] },
  { kind: "vendor-entries", label: "Open vendor entries", one: "vendor entry", many: "vendor entries", file: /vend.*(entr|ledger|open)|(\bap\b|payable)/i, columns: [] },
  { kind: "gl-entries", label: "G/L entries", one: "G/L entry", many: "G/L entries", file: /g.?l.*entr|general.?ledger.?entr/i, columns: [] },
  { kind: "customers", label: "Customers", one: "customer", many: "customers", file: /customer|\bcust/i, columns: ["customerpostinggroup"] },
  { kind: "vendors", label: "Vendors", one: "vendor", many: "vendors", file: /vendor|supplier|\bvend/i, columns: ["vendorpostinggroup"] },
  { kind: "items", label: "Items", one: "item", many: "items", file: /item|product|sku/i, columns: ["inventorypostinggroup", "baseunitofmeasure", "unitcost"] },
  { kind: "gl-accounts", label: "G/L accounts", one: "G/L account", many: "G/L accounts", file: /trial|chart|g.?l|account/i, columns: ["netchange", "balanceatdate", "accounttype", "incomebalance"] },
];

/**
 * @param {DataTable} table
 * @returns {ListKind}
 */
export function kindOf(table) {
  const names = new Set(sharedNames(table.headers));
  const file = table.name.replace(/\.[a-z0-9]+(?= ·|$)/i, "").replace(/[_\-.]+/g, " ");
  const hit = KINDS.find((k) => k.file.test(file)) ?? KINDS.find((k) => k.columns.some((c) => names.has(c)));
  if (hit) return { kind: hit.kind, label: hit.label, one: hit.one, many: hit.many };
  return { kind: "other", label: file.trim() || table.name, one: "record", many: "records" };
}

/** Words in a file name that say which side it is, not what it holds. */
const SIDE_WORDS = /\b(nav|navision|bc|bc\d+|d365|dynamics|business|central|old|new|before|after|source|target|legacy|export|exported|list|test|move|golive|live|prod|copy|final|v\d+|\d+)\b/g;

/** @param {string} name */
function nameWords(name) {
  return new Set(name.toLowerCase().replace(/\.[a-z0-9]+(?= ·|$)/, "").replace(/[_\-.·()]+/g, " ").replace(SIDE_WORDS, " ").split(/\s+/).filter((w) => w.length > 1));
}

/**
 * Decides which old list goes with which new list. A pair scores on three things: the same kind
 * of list, column names in common, and words in common in the file names. The best-scoring
 * pairs are taken first; a list with no believable partner is reported, not forced into a pair.
 * @param {DataTable[]} oldTables
 * @param {DataTable[]} newTables
 * @returns {{ pairs: { old: DataTable, neu: DataTable }[], oldAlone: DataTable[], newAlone: DataTable[] }}
 */
export function pairTables(oldTables, newTables) {
  /** @type {{ o: number, n: number, score: number }[]} */
  const scored = [];
  oldTables.forEach((a, o) => {
    const aNames = new Set(sharedNames(a.headers)), aKind = kindOf(a).kind, aWords = nameWords(a.name);
    newTables.forEach((b, n) => {
      const bNames = sharedNames(b.headers);
      const common = bNames.filter((c) => aNames.has(c)).length;
      if (common === 0) return;
      const overlap = common / Math.min(aNames.size, bNames.length);
      const sameKind = aKind !== "other" && aKind === kindOf(b).kind;
      const bWords = nameWords(b.name);
      const words = [...aWords].filter((w) => bWords.has(w)).length / Math.max(1, Math.min(aWords.size, bWords.size));
      const only = oldTables.length === 1 && newTables.length === 1;
      if (!only && !sameKind && overlap < 0.3) return;
      scored.push({ o, n, score: (sameKind ? 2 : 0) + overlap * 2 + words });
    });
  });
  scored.sort((x, y) => y.score - x.score || x.o - y.o || x.n - y.n);
  const usedOld = new Set(), usedNew = new Set();
  /** @type {{ old: DataTable, neu: DataTable, o: number }[]} */
  const pairs = [];
  for (const s of scored) {
    if (usedOld.has(s.o) || usedNew.has(s.n)) continue;
    usedOld.add(s.o); usedNew.add(s.n);
    pairs.push({ old: oldTables[s.o], neu: newTables[s.n], o: s.o });
  }
  pairs.sort((x, y) => x.o - y.o);
  return {
    pairs: pairs.map(({ old, neu }) => ({ old, neu })),
    oldAlone: oldTables.filter((_t, i) => !usedOld.has(i)),
    newAlone: newTables.filter((_t, i) => !usedNew.has(i)),
  };
}

/**
 * One column that exists on both sides.
 * @typedef {object} ColumnPair
 * @property {string} name The shared name.
 * @property {number} oldIndex
 * @property {number} newIndex
 * @property {string} oldHeader
 * @property {string} newHeader
 * @property {ValueType} type
 * @property {boolean} oldDayFirst
 * @property {boolean} newDayFirst
 * @property {boolean} oldComma The old file writes numbers the European way.
 * @property {boolean} newComma
 * @property {boolean} isKey
 */

/**
 * @param {DataTable} old
 * @param {DataTable} neu
 * @returns {{ columns: ColumnPair[], oldOnly: string[], newOnly: string[], ignored: string[] }}
 *   ignored: headers (old side first) of the audit columns left out on purpose.
 */
export function pairColumns(old, neu) {
  const a = sharedNames(old.headers), b = sharedNames(neu.headers);
  /** @type {string[]} */
  const ignored = [];
  // Audit columns are set aside before pairing; a pair of them would only ever say "changed".
  const usedNew = new Set();
  b.forEach((name, j) => { if (AUDIT_COLUMNS.has(name)) usedNew.add(j); });
  /** @type {ColumnPair[]} */
  const columns = [];
  /** @param {number} i @param {number} j @param {string} name */
  const add = (i, j, name) => {
    usedNew.add(j);
    const oldComma = !!old.decimalComma, newComma = !!neu.decimalComma;
    const t = decideType(old.rows.map((r) => r[i]), neu.rows.map((r) => r[j]), old.headers[i], oldComma, newComma);
    columns.push({ name, oldIndex: i, newIndex: j, oldHeader: old.headers[i], newHeader: neu.headers[j], type: t.type, oldDayFirst: t.oldDayFirst, newDayFirst: t.newDayFirst, oldComma, newComma, isKey: false });
  };
  /** @type {number[]} */
  const leftOld = [];
  // Same header first, then same shared name. Without the first pass an old "Amount (LCY)" would
  // take the new "Amount" (in the entry's own currency) whenever the new list has both.
  const rawA = old.headers.map((h) => plainHeader(h).replace(/number$/, "no")), rawB = neu.headers.map((h) => plainHeader(h).replace(/number$/, "no"));
  /** @type {Map<number, number>} */
  const exact = new Map();
  rawA.forEach((raw, i) => {
    if (AUDIT_COLUMNS.has(a[i])) return;
    const j = rawB.findIndex((r, k) => r === raw && !usedNew.has(k) && ![...exact.values()].includes(k));
    if (j >= 0) exact.set(i, j);
  });
  for (const j of exact.values()) usedNew.add(j);
  a.forEach((name, i) => {
    if (AUDIT_COLUMNS.has(name)) { ignored.push(old.headers[i]); return; }
    const pinned = exact.get(i);
    if (pinned !== undefined) { add(i, pinned, name); return; }
    const j = b.findIndex((n, k) => n === name && !usedNew.has(k));
    if (j >= 0) add(i, j, name); else leftOld.push(i);
  });
  // One leftover rule: an item's "Description" in NAV is its "displayName" in Business Central.
  for (const i of [...leftOld]) {
    const partner = a[i] === "description" ? "name" : a[i] === "name" ? "description" : null;
    if (!partner) continue;
    const j = b.findIndex((n, k) => n === partner && !usedNew.has(k));
    if (j >= 0) { add(i, j, a[i]); leftOld.splice(leftOld.indexOf(i), 1); }
  }
  columns.sort((x, y) => x.oldIndex - y.oldIndex);
  for (const h of neu.headers.filter((_h, j) => AUDIT_COLUMNS.has(b[j]))) if (!ignored.includes(h)) ignored.push(h);
  return { columns, oldOnly: leftOld.map((i) => old.headers[i]), newOnly: neu.headers.filter((_h, j) => !usedNew.has(j)), ignored };
}

/** A record's identity in comparable form. @param {string} s */
function keyText(s) { return tidy(s).toUpperCase(); }

/** A looser form, for spotting numbers that only changed format: "00123" and "123", "C-100" and "C100". @param {string} k */
function looseKey(k) { return k.replace(/[\s\-./_]/g, "").replace(/^0+(?=\d)/, ""); }

/**
 * @param {DataTable} t
 * @param {number[]} indexes The key's columns.
 * @returns {string[]} One key per row; "" when any part is blank.
 */
function keysOf(t, indexes) {
  return t.rows.map((r) => {
    const parts = indexes.map((i) => keyText(r[i]));
    return parts.some((p) => p === "") ? "" : parts.join(" | ");
  });
}

/** Share of the filled keys that are different from each other: 1 means every record has its own. @param {string[]} keys */
function uniqueness(keys) {
  const filled = keys.filter((k) => k !== "");
  return filled.length === 0 ? 0 : new Set(filled).size / filled.length;
}

/** A cell that marks a total line: "Total", "Grand Total", "Subtotal", "Sum", "Total Cash". */
const TOTAL_WORD = /^(grand\s+|sub-?)?totals?\b|\btotals?:?$|^sum$|^gesamt|^summe/i;

/** Column names that usually identify a record, most likely first. */
const KEY_NAMES = ["no", "entryno", "code", "documentno", "accountno", "customerno", "vendorno", "itemno", "id"];
/** Pairs of columns that identify a record together, when no single column does. */
const KEY_PAIRS = [["documentno", "lineno"], ["customerno", "documentno"], ["vendorno", "documentno"], ["itemno", "locationcode"], ["itemno", "variantcode"]];

/**
 * Share of one side's record numbers that the other side also has: 1 when the two lists use the
 * same numbers, near 0 when one system numbered the records afresh.
 * @param {string[]} a
 * @param {string[]} b
 */
function overlapOf(a, b) {
  // Compared in the loose form, so numbers that only lost leading zeros still count as shared.
  const x = new Set(a.filter((k) => k !== "").map(looseKey)), y = new Set(b.filter((k) => k !== "").map(looseKey));
  if (x.size === 0 || y.size === 0) return 0;
  let shared = 0;
  for (const k of x) if (y.has(k)) shared++;
  return shared / Math.min(x.size, y.size);
}

/**
 * Picks the column (or pair of columns) that identifies a record on both sides.
 *
 * Being unique on each side is not enough. Business Central gives entries it re-posts during a
 * move new entry numbers, so "Entry No." is unique on both sides and still matches nothing. The
 * candidates are therefore tried in order of likelihood, and the first one whose values the two
 * lists mostly share wins. When none is shared, the candidate shared most is used, so the report
 * shows the gap instead of hiding it.
 * @param {DataTable} old
 * @param {DataTable} neu
 * @param {ColumnPair[]} columns
 * @param {string[]} [wanted] Shared names chosen by the visitor; used as given when they exist.
 * @returns {string[]} Shared names of the key columns; empty when nothing identifies a record.
 */
export function pickKey(old, neu, columns, wanted) {
  const byName = new Map(columns.map((c) => [c.name, c]));
  /** @param {string[]} names */
  const score = (names) => {
    const cols = names.map((n) => byName.get(n));
    if (cols.some((c) => !c)) return 0;
    const cs = /** @type {ColumnPair[]} */ (cols);
    return Math.min(uniqueness(keysOf(old, cs.map((c) => c.oldIndex))), uniqueness(keysOf(neu, cs.map((c) => c.newIndex))));
  };
  if (wanted && wanted.length && wanted.every((n) => byName.has(n))) return wanted;
  /** Uniqueness on the side where it is higher. @param {string} n */
  const unique1 = (n) => { const col = byName.get(n); return col ? Math.max(uniqueness(keysOf(old, [col.oldIndex])), uniqueness(keysOf(neu, [col.newIndex]))) : 0; };
  /** @param {string[]} names */
  const shared = (names) => {
    const cs = names.map((n) => /** @type {ColumnPair} */ (byName.get(n)));
    return overlapOf(keysOf(old, cs.map((c) => c.oldIndex)), keysOf(neu, cs.map((c) => c.newIndex)));
  };
  /** Every candidate that is unique enough, most likely first. Lazy, so a good first guess costs one pass. */
  function* candidates() {
    // Fully unique first, so one payment number shared by two customers doesn't make "Document
    // No." beat "Customer No. + Document No.".
    for (const n of KEY_NAMES) if (score([n]) >= 1) yield [n];
    for (const p of KEY_PAIRS) if (score(p) >= 1) yield p;
    for (const n of KEY_NAMES) if (score([n]) >= 0.98) yield [n];
    for (const c of columns) if (c.type === "text" && score([c.name]) >= 0.999) yield [c.name];
    for (const p of KEY_PAIRS) if (score(p) >= 0.98) yield p;
    const firstFew = columns.slice(0, 5).map((c) => c.name);
    for (let i = 0; i < firstFew.length; i++) for (let j = i + 1; j < firstFew.length; j++) if (score([firstFew[i], firstFew[j]]) >= 0.999) yield [firstFew[i], firstFew[j]];
    // Nothing is unique. A column that is named like a record number and is mostly unique is still
    // the record number: the repeats in it are a finding to report, not a reason to give up.
    for (const n of KEY_NAMES) if (score([n]) >= 0.6) yield [n];
    // A list loaded twice: the number is unique on one side and every value repeats on the other.
    // Still the record number; the repeats are the finding.
    for (const n of KEY_NAMES) if (unique1(n) >= 0.98 && score([n]) >= 0.3) yield [n];
  }
  /** @type {string[]} */
  let best = [];
  let bestShared = -1;
  const tried = new Set();
  for (const names of candidates()) {
    const id = names.join("+");
    if (tried.has(id)) continue;
    tried.add(id);
    const s = shared(names);
    if (s >= 0.5) return names;
    if (s > bestShared) { best = names; bestShared = s; }
  }
  return best;
}

/**
 * One difference in one field of one record.
 * @typedef {object} Diff
 * @property {number} column Index into the comparison's columns.
 * @property {number} oldRow Index into the old table's rows.
 * @property {number} newRow Index into the new table's rows.
 * @property {string} key
 * @property {"changed" | "emptied" | "filled" | "cut" | "renamed"} kind
 *   changed: both sides have a value and they differ. emptied: the new side lost a value.
 *   filled: the new side has a value the old side did not. cut: the new value is the start of
 *   the old one (a field that was too short). renamed: a code that changed the same way everywhere.
 * @property {string} oldValue
 * @property {string} newValue
 * @property {number} delta New minus old, for number columns; 0 otherwise.
 */

/**
 * @typedef {object} TotalCheck
 * @property {number} column
 * @property {number} oldTotal
 * @property {number} newTotal
 * @property {number} fromMissing What the missing records add up to (they are in the old total only).
 * @property {number} fromExtra What the extra records add up to.
 * @property {number} fromChanged Net effect of changed values on matched records.
 */

/**
 * Everything found when one old list was compared with one new list.
 * @typedef {object} Comparison
 * @property {DataTable} old
 * @property {DataTable} neu
 * @property {ListKind} kind
 * @property {ColumnPair[]} columns
 * @property {string[]} oldOnly Headers only the old list has.
 * @property {string[]} newOnly Headers only the new list has.
 * @property {string[]} ignored Audit columns (last modified and the like) left out on purpose.
 * @property {string[]} key Shared names of the key columns. Empty: nothing could be matched.
 * @property {string} keyLabel "No." or "Document No. + Line No.", as the old list writes it.
 * @property {number[]} missing Old row indexes with no partner in the new list.
 * @property {number[]} extra New row indexes with no partner in the old list.
 * @property {{ oldRow: number, newRow: number, key: string, reformatted: boolean }[]} matched
 * @property {{ key: string, rows: number[] }[]} oldDuplicates Keys used by more than one old record.
 * @property {{ key: string, rows: number[] }[]} newDuplicates
 * @property {{ old: number, new: number }} totalLines Rows with no key that say "Total": left out of everything.
 * @property {number} oldBlankKeys Old rows with no key, which cannot be matched.
 * @property {number} newBlankKeys
 * @property {Diff[]} diffs
 * @property {number[]} caseOnly Per column: values that differ only in upper and lower case. Not differences.
 * @property {{ column: number, from: string, to: string, count: number }[]} renames
 * @property {TotalCheck[]} totals One per balance, amount or quantity column.
 * @property {number} clean Matched records with no changed, emptied or cut field.
 * @property {number} records Old records plus extra new ones: everything that should line up.
 */

/**
 * Compares one pair of lists.
 * @param {DataTable} old
 * @param {DataTable} neu
 * @param {{ key?: string[] }} [opts]
 * @returns {Comparison}
 */
export function compareTables(old, neu, opts = {}) {
  const { columns, oldOnly, newOnly, ignored } = pairColumns(old, neu);
  const key = pickKey(old, neu, columns, opts.key);
  const kind = kindOf(old);
  /** @type {Comparison} */
  const c = {
    old, neu, kind, columns, oldOnly, newOnly, ignored, key, keyLabel: "",
    missing: [], extra: [], matched: [], oldDuplicates: [], newDuplicates: [], totalLines: { old: 0, new: 0 }, oldBlankKeys: 0, newBlankKeys: 0,
    diffs: [], caseOnly: columns.map(() => 0), renames: [], totals: [], clean: 0, records: Math.max(old.rows.length, neu.rows.length),
  };
  if (key.length === 0) return c;

  const keyColumns = key.map((n) => /** @type {ColumnPair} */ (columns.find((col) => col.name === n)));
  for (const k of keyColumns) k.isKey = true;
  // An entry number that is not the key is the system's own counter: a move that re-posts entries
  // numbers them afresh, so a different number on a matched entry is expected, not a difference.
  const entryNo = columns.find((col) => col.name === "entryno" && !col.isKey);
  if (entryNo) c.ignored.push(entryNo.oldHeader);
  c.keyLabel = keyColumns.map((k) => k.oldHeader).join(" + ");

  // --- Line the records up -------------------------------------------------------------------
  const oldKeys = keysOf(old, keyColumns.map((k) => k.oldIndex)), newKeys = keysOf(neu, keyColumns.map((k) => k.newIndex));
  // Report exports end with a Total line (and sometimes subtotals). It has no record number and
  // adds up the rows above it, so it is neither a record nor part of a total.
  /** @param {DataTable} t @param {string[]} keys */
  const totalRows = (t, keys) => new Set(keys.flatMap((k, i) => ((k === "" || TOTAL_WORD.test(k.trim())) && t.rows[i].some((v) => TOTAL_WORD.test(v.trim())) ? [i] : [])));
  const oldTotalRows = totalRows(old, oldKeys), newTotalRows = totalRows(neu, newKeys);
  c.totalLines = { old: oldTotalRows.size, new: newTotalRows.size };
  /** @param {string[]} keys @param {Set<number>} skip */
  const index = (keys, skip) => {
    /** @type {Map<string, number[]>} */
    const map = new Map();
    let blank = 0;
    keys.forEach((k, i) => { if (skip.has(i)) return; if (k === "") { blank++; return; } const list = map.get(k); if (list) list.push(i); else map.set(k, [i]); });
    return { map, blank };
  };
  const o = index(oldKeys, oldTotalRows), n = index(newKeys, newTotalRows);
  c.oldBlankKeys = o.blank; c.newBlankKeys = n.blank;
  for (const [k, rows] of o.map) if (rows.length > 1) c.oldDuplicates.push({ key: k, rows });
  for (const [k, rows] of n.map) if (rows.length > 1) c.newDuplicates.push({ key: k, rows });

  /** @type {string[]} */
  const missingKeys = [];
  for (const [k, rows] of o.map) {
    const partner = n.map.get(k);
    if (partner) c.matched.push({ oldRow: rows[0], newRow: partner[0], key: k, reformatted: false }); else missingKeys.push(k);
  }
  /** @type {string[]} */
  let extraKeys = [...n.map.keys()].filter((k) => !o.map.has(k));

  // A second pass for numbers that only changed format ("00123" became "123"). Only when the
  // looser form is unambiguous on both sides, so two different records are never merged.
  if (missingKeys.length && extraKeys.length) {
    /** @param {string[]} keys */
    const loose = (keys) => { /** @type {Map<string, string[]>} */ const m = new Map(); for (const k of keys) { const l = looseKey(k); const list = m.get(l); if (list) list.push(k); else m.set(l, [k]); } return m; };
    const lo = loose(missingKeys), ln = loose(extraKeys);
    const rematched = new Set(), rematchedNew = new Set();
    for (const [l, olds] of lo) {
      const news = ln.get(l);
      if (!news || olds.length !== 1 || news.length !== 1) continue;
      c.matched.push({ oldRow: /** @type {number[]} */ (o.map.get(olds[0]))[0], newRow: /** @type {number[]} */ (n.map.get(news[0]))[0], key: olds[0], reformatted: true });
      rematched.add(olds[0]); rematchedNew.add(news[0]);
    }
    extraKeys = extraKeys.filter((k) => !rematchedNew.has(k));
    for (const k of missingKeys) if (!rematched.has(k)) c.missing.push(/** @type {number[]} */ (o.map.get(k))[0]);
  } else {
    for (const k of missingKeys) c.missing.push(/** @type {number[]} */ (o.map.get(k))[0]);
  }
  c.extra = extraKeys.map((k) => /** @type {number[]} */ (n.map.get(k))[0]);
  c.matched.sort((x, y) => x.oldRow - y.oldRow);
  c.missing.sort((x, y) => x - y);
  c.extra.sort((x, y) => x - y);
  c.records = o.map.size + c.extra.length;

  // --- Dates that could be read either way -------------------------------------------------------
  // A column of 01/03/2026-style dates that never has a day over 12 can't say whether it is day
  // first (UK, Europe) or month first (US). The other list usually can, so each reading is tried
  // against the matched records and the one that agrees more often is kept.
  for (const col of columns) {
    if (col.type !== "date") continue;
    for (const side of /** @type {const} */ (["old", "new"])) {
      const t = side === "old" ? old : neu, i = side === "old" ? col.oldIndex : col.newIndex;
      if (dayOrderSettled(t.rows.map((r) => r[i]))) continue;
      const agree = (/** @type {boolean} */ dayFirst) => c.matched.filter((m) => {
        const a = parseDate(old.rows[m.oldRow][col.oldIndex], side === "old" ? dayFirst : col.oldDayFirst);
        const b = parseDate(neu.rows[m.newRow][col.newIndex], side === "new" ? dayFirst : col.newDayFirst);
        return a !== null && a !== "" && a === b;
      }).length;
      const current = side === "old" ? col.oldDayFirst : col.newDayFirst;
      if (agree(!current) > agree(current)) { if (side === "old") col.oldDayFirst = !current; else col.newDayFirst = !current; }
    }
  }

  // --- Compare field by field ----------------------------------------------------------------
  /** For each text column: old value -> new value -> how many records. Used to spot renamed codes. @type {Map<string, Map<string, number>>[]} */
  const moves = columns.map(() => new Map());
  const dirty = new Set();
  columns.forEach((col, ci) => {
    if (col.isKey || col === entryNo) return;
    for (const m of c.matched) {
      const a = old.rows[m.oldRow][col.oldIndex], b = neu.rows[m.newRow][col.newIndex];
      const d = compareValues(a, b, col);
      if (col.type === "text") {
        const from = tidy(a).toUpperCase(), to = tidy(b).toUpperCase();
        if (from !== "") { let inner = moves[ci].get(from); if (!inner) { inner = new Map(); moves[ci].set(from, inner); } inner.set(to, (inner.get(to) ?? 0) + 1); }
      }
      if (d === "same") continue;
      if (d === "case") { c.caseOnly[ci]++; continue; }
      c.diffs.push({ column: ci, oldRow: m.oldRow, newRow: m.newRow, key: m.key, kind: d.kind, oldValue: a, newValue: b, delta: d.delta });
    }
  });

  // --- Renamed codes -------------------------------------------------------------------------
  // "DOMESTIC" became "DOM" on every one of 412 customers: that is one decision to confirm, not
  // 412 differences. The rule: at least three records, and every record with the old value got
  // the same new value.
  columns.forEach((col, ci) => {
    if (col.type !== "text") return;
    for (const [from, tos] of moves[ci]) {
      if (tos.size !== 1) continue;
      const [to, count] = /** @type {[string, number]} */ (tos.entries().next().value);
      if (to === from || to === "" || count < 3) continue;
      c.renames.push({ column: ci, from, to, count });
    }
  });
  if (c.renames.length) {
    const renamed = new Set(c.renames.map((r) => `${r.column}\u0000${r.from}`));
    for (const d of c.diffs) if ((d.kind === "changed" || d.kind === "cut") && renamed.has(`${d.column}\u0000${tidy(d.oldValue).toUpperCase()}`)) d.kind = "renamed";
    // Show each rename with the spelling the files use, not the upper-cased form used to count.
    for (const r of c.renames) {
      const sample = c.diffs.find((d) => d.column === r.column && d.kind === "renamed" && tidy(d.oldValue).toUpperCase() === r.from);
      if (sample) { r.from = tidy(sample.oldValue); r.to = tidy(sample.newValue); }
    }
    c.renames.sort((x, y) => y.count - x.count);
  }

  for (const d of c.diffs) if (d.kind === "changed" || d.kind === "emptied" || d.kind === "cut") dirty.add(d.oldRow);
  c.clean = c.matched.filter((m) => !dirty.has(m.oldRow)).length;

  // --- Totals --------------------------------------------------------------------------------
  // Controllers tie totals before anything else. Each balance, amount or quantity column is added
  // up on both sides, in whole cents so thousands of amounts do not drift, and any gap is split by where it came from.
  columns.forEach((col, ci) => {
    if (col.type !== "number" || col.isKey || !isTotalColumn(col.name)) return;
    const sum = (/** @type {DataTable} */ t, /** @type {number} */ i, /** @type {number[]} */ rows) => rows.reduce((total, r) => total + cents(parseNumber(t.rows[r][i], t.decimalComma) ?? 0), 0);
    const all = (/** @type {DataTable} */ t) => t.rows.map((_r, i) => i).filter((i) => !(t === old ? oldTotalRows : newTotalRows).has(i));
    c.totals.push({
      column: ci,
      oldTotal: sum(old, col.oldIndex, all(old)) / 100,
      newTotal: sum(neu, col.newIndex, all(neu)) / 100,
      fromMissing: sum(old, col.oldIndex, c.missing) / 100,
      fromExtra: sum(neu, col.newIndex, c.extra) / 100,
      fromChanged: c.diffs.filter((d) => d.column === ci).reduce((total, d) => total + cents(d.delta), 0) / 100,
    });
  });
  return c;
}

/**
 * True for a number column whose total means something: balances, amounts, quantities. A total
 * of unit prices or credit limits is not a figure anyone signs, so those are compared record by
 * record only.
 * @param {string} name The column's shared name.
 */
export function isTotalColumn(name) {
  return /(balance|amount|netchange|inventory|quantity|debit|credit|total|remaining|outstanding|value)/.test(name) && !/(limit|price|unitcost|rate|percent|pct)/.test(name);
}

/**
 * Compares one value with its partner.
 * @param {string} a Old value.
 * @param {string} b New value.
 * @param {ColumnPair} col
 * @returns {"same" | "case" | { kind: Diff["kind"], delta: number }}
 */
export function compareValues(a, b, col) {
  if (col.type === "number") {
    const x = parseNumber(a, col.oldComma), y = parseNumber(b, col.newComma);
    // A blank amount and a zero are the same thing. Text in a number column falls through to the text rule.
    if ((x !== null || isBlank(a)) && (y !== null || isBlank(b))) {
      const dx = x ?? 0, dy = y ?? 0;
      // Money is compared to the cent. Unit costs, prices and weights can carry more decimals
      // (a screw at 0.0042), so those are compared as they are, allowing only for float noise.
      const same = isTotalColumn(col.name) ? cents(dx) === cents(dy) : Math.abs(dx - dy) <= 1e-9 * Math.max(1, Math.abs(dx), Math.abs(dy));
      return same ? "same" : { kind: "changed", delta: dy - dx };
    }
  } else if (col.type === "date") {
    const x = isBlank(a) ? "" : parseDate(a, col.oldDayFirst), y = isBlank(b) ? "" : parseDate(b, col.newDayFirst);
    if (x !== null && y !== null) {
      if (x === y) return "same";
      return { kind: x === "" ? "filled" : y === "" ? "emptied" : "changed", delta: 0 };
    }
  } else if (col.type === "yesno") {
    return parseYesNo(a) === parseYesNo(b) ? "same" : { kind: "changed", delta: 0 };
  }
  const x = tidy(a), y = tidy(b);
  if (x === y) return "same";
  if (x === "") return { kind: "filled", delta: 0 };
  if (y === "") return { kind: "emptied", delta: 0 };
  const lx = x.toLowerCase(), ly = y.toLowerCase();
  if (lx === ly) return "case";
  // The new value is the start of the old one: the classic sign of a field that was too short.
  if (ly.length >= 8 && lx.length > ly.length && lx.startsWith(ly)) return { kind: "cut", delta: 0 };
  return { kind: "changed", delta: 0 };
}
