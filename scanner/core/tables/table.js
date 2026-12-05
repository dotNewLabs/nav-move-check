// @ts-check
// Turns dropped spreadsheet files into tables: a header row and the rows under it.
//
// Used by the two data checks (the NAV move check and the deductions check). Both start the
// same way: somebody exported a list from a system, as CSV or Excel, and dropped it here.
import { decodeText, extOf, baseName } from "../text.js";
import { parseCsv } from "./csv.js";
import { readXlsx, looksLikeZip, looksLikeOldXls, MAX_ROWS } from "./xlsx.js";
import { plainHeader, isBlank, detectDecimalComma, parseNumber, parseDate } from "./values.js";

/** @typedef {import("../types.js").ScanFile} ScanFile */

/**
 * One list read from a file.
 * @typedef {object} DataTable
 * @property {string} name What to call it in the report: the file name, plus the sheet name when a workbook has several.
 * @property {string} file The file it came from.
 * @property {string[]} headers The header row, as written.
 * @property {string[][]} rows The rows under the header. Short rows are padded, so every row has a cell per header.
 * @property {number} firstRow The spreadsheet row number of rows[0], so evidence can say "row 14".
 * @property {number[]} lines The spreadsheet row number of every row. Not always firstRow + index:
 *   empty rows in the middle of a file are left out of `rows` but still take up a row in Excel.
 * @property {boolean} [decimalComma] The file writes numbers the European way (1.234,56).
 */

/**
 * The row number a person sees in Excel for one row of a table. Use this for every "row 14" in a report.
 * @param {DataTable} table
 * @param {number} row Index into table.rows.
 */
export function lineOf(table, row) { return table.lines[row] ?? table.firstRow + row; }

/** Files bigger than this are not opened: a browser tab holds the whole file in memory, twice. */
export const MAX_TABLE_BYTES = 150 * 1024 * 1024;

const TABLE_EXTENSIONS = new Set([".csv", ".tsv", ".txt", ".xlsx", ".xlsm"]);

/** True for a file this reader will try to open. @param {string} path */
export function isTableFile(path) { return TABLE_EXTENSIONS.has(extOf(path)); }

/**
 * Finds the header row. Exports often start with a title line or two ("Customer List", a date),
 * so the header is the first row among the top ones that is about as wide as the data under it.
 * @param {string[][]} rows
 * @returns {number} Index of the header row, or -1 when there is no usable one.
 */
export function findHeaderRow(rows) {
  const filled = (/** @type {string[]} */ row) => row.filter((c) => !isBlank(c)).length;
  const top = rows.slice(0, 25).map(filled);
  const widest = Math.max(0, ...top);
  if (widest < 2) return -1;
  const wide = (/** @type {number} */ i) => top[i] >= Math.max(2, Math.ceil(widest * 0.6));
  // A header is words: no cell is a number or a date, and no two cells say the same thing. A
  // title line ("Customer List, CRONUS USA Inc., 12/05/2026") or a RapidStart package line
  // ("GOLIVE, Customer, 18") can be as wide as the header, but it has a number or a date in it.
  const words = (/** @type {number} */ i) => {
    const cells = rows[i].filter((c) => !isBlank(c)).map((c) => c.trim());
    return cells.every((c) => parseNumber(c) === null && parseDate(c, false) === null) && new Set(cells.map((c) => c.toLowerCase())).size === cells.length;
  };
  for (let i = 0; i < top.length; i++) if (wide(i) && words(i) && i + 1 < rows.length) return i;
  for (let i = 0; i < top.length; i++) if (wide(i)) return i;
  return -1;
}

/**
 * @param {string} name
 * @param {string} file
 * @param {string[][]} raw All the rows, title lines included.
 * @param {number[]} [rawLines] The file's row number for each raw row. Left out: raw has no gaps.
 * @returns {DataTable | null} Null when there is no header or no data under it.
 */
export function toTable(name, file, raw, rawLines) {
  const at = findHeaderRow(raw);
  if (at < 0 || at === raw.length - 1) return null;
  const headerRow = raw[at];
  // Columns without a header are kept out: nothing can be said about a column with no name.
  /** @type {number[]} */
  const keep = [];
  /** @type {string[]} */
  const headers = [];
  /** @type {Set<string>} */
  const seen = new Set();
  headerRow.forEach((h, i) => {
    let text = h.replace(/\s+/g, " ").trim();
    if (text === "") return;
    // Two columns with the same header: the second becomes "Name (2)" so both stay addressable.
    for (let n = 2; seen.has(text.toLowerCase()); n++) text = `${h.trim()} (${n})`;
    seen.add(text.toLowerCase());
    keep.push(i);
    headers.push(text);
  });
  const rows = raw.slice(at + 1).map((r) => keep.map((i) => (r[i] ?? "").trim()));
  // Trailing total lines and blank rows carry no record.
  while (rows.length && rows[rows.length - 1].every(isBlank)) rows.pop();
  if (rows.length === 0) return null;
  const lines = rows.map((_r, i) => rawLines?.[at + 1 + i] ?? at + 2 + i);
  return { name, file, headers, rows, firstRow: lines[0], lines, decimalComma: detectDecimalComma(rows) };
}

/**
 * Reads every spreadsheet-like file in a drop.
 * @param {ScanFile[]} files Zips already opened.
 * @param {string[]} notes Plain sentences about anything that could not be read.
 * @returns {Promise<DataTable[]>}
 */
export async function readTables(files, notes) {
  /** @type {DataTable[]} */
  const tables = [];
  for (const f of files) {
    const label = baseName(f.path);
    if (label.startsWith("~$") || label.startsWith(".")) continue;
    const ext = extOf(f.path);
    if (ext === ".xls") { notes.push(`${label} is in the old Excel format (.xls), which can't be read here. Open it in Excel, save it as .xlsx or CSV, and drop that.`); continue; }
    if (!isTableFile(f.path)) { notes.push(`${label} is not a CSV or Excel file, so it was left out.`); continue; }
    if (f.size > MAX_TABLE_BYTES) { notes.push(`${label} is larger than ${Math.round(MAX_TABLE_BYTES / (1024 * 1024))} MB, which is more than a browser tab can safely hold, so it was not opened.`); continue; }
    let bytes;
    try { bytes = await f.read(); } catch { notes.push(`${label} could not be read.`); continue; }
    if (looksLikeOldXls(bytes)) { notes.push(`${label} is in the old Excel format (.xls), which can't be read here. Open it in Excel, save it as .xlsx or CSV, and drop that.`); continue; }
    try {
      if (looksLikeZip(bytes)) {
        const sheets = readXlsx(bytes);
        const before = tables.length;
        for (const s of sheets) {
          const t = toTable(sheets.length > 1 ? `${label} · ${s.name}` : label, label, s.rows, s.lines);
          if (t) tables.push(t);
          if (s.cutOff) notes.push(`${label} · ${s.name} has more than ${MAX_ROWS.toLocaleString("en-US")} rows; only the first ${MAX_ROWS.toLocaleString("en-US")} were read.`);
        }
        if (tables.length === before) notes.push(`${label} has no sheet with a header row and data under it.`);
      } else {
        /** @type {number[]} */
        const lines = [];
        const t = toTable(label, label, parseCsv(decodeText(bytes), undefined, lines), lines);
        if (t) tables.push(t); else notes.push(`${label} has no header row with data under it.`);
      }
    } catch {
      notes.push(`${label} could not be opened. If it is an Excel file with a password, remove the password from a copy and drop that.`);
    }
  }
  return tables;
}

/**
 * Finds a column by what it is called. Each name is a plain header (see plainHeader); the first
 * name that matches a column wins, so list the most specific names first.
 * @param {DataTable} table
 * @param {string[]} names
 * @returns {number} Column index, or -1.
 */
export function findColumn(table, names) {
  const plain = table.headers.map(plainHeader);
  for (const n of names) { const i = plain.indexOf(n); if (i >= 0) return i; }
  return -1;
}
