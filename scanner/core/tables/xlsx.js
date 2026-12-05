// @ts-check
// Reads an Excel workbook (.xlsx) into rows of text, without Excel and without a library.
//
// An .xlsx file is a zip of XML files. Four of them matter here:
//   xl/workbook.xml        the sheet names, in order
//   xl/sharedStrings.xml   every piece of text in the workbook, stored once and referred to by number
//   xl/styles.xml          the number formats, which is the only place a date says it is a date
//   xl/worksheets/*.xml    the cells
// Dynamics NAV's "Send to Excel" and Business Central's "Open in Excel" both write this format,
// so this is how most people will hand the move check their two lists.
//
// Cells come out as text: numbers as plain digits ("1234.5"), dates as "2026-01-31". The compare
// step decides what a column holds by looking at the whole column, the same as for a CSV.
import { unzipSync, strFromU8 } from "../../vendor/fflate.js";

/** A sheet with more rows than this is cut off, so one runaway file can't freeze the tab. */
export const MAX_ROWS = 400000;

/** @typedef {{ name: string, rows: string[][], lines: number[], cutOff: boolean }} Sheet lines: the sheet row number (from 1) of each row, since empty rows are left out. */

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Turns XML text back into plain text. Excel also writes odd characters as _x000D_. @param {string} s */
function unescapeXml(s) {
  if (s.indexOf("&") >= 0) {
    s = s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, name) => {
      if (name[0] === "#") return String.fromCodePoint(name[1] === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10));
      return ENTITIES[/** @type {keyof typeof ENTITIES} */ (name)];
    });
  }
  if (s.indexOf("_x") >= 0) s = s.replace(/_x([0-9a-fA-F]{4})_/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
  return s;
}

/** The value of one attribute in a tag's text, or "". @param {string} tag @param {string} name */
function attrOf(tag, name) {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag);
  return m ? unescapeXml(m[1]) : "";
}

/** All the text inside one <si> or <is> block: the <t> pieces joined, phonetic hints left out. @param {string} block */
function textOf(block) {
  const clean = block.indexOf("<rPh") >= 0 ? block.replace(/<rPh[\s\S]*?<\/rPh>/g, "") : block;
  let out = "";
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
  for (let m = re.exec(clean); m; m = re.exec(clean)) out += m[1];
  return unescapeXml(out);
}

/** @param {string} xml */
function readSharedStrings(xml) {
  /** @type {string[]} */
  const out = [];
  const re = /<si>([\s\S]*?)<\/si>|<si\/>/g;
  for (let m = re.exec(xml); m; m = re.exec(xml)) out.push(m[1] ? textOf(m[1]) : "");
  return out;
}

/** Excel's built-in number formats that show a date or a time. */
const BUILT_IN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

/**
 * True when a custom format code shows a date: it has day, month, year, hour or second letters
 * once quoted text and [colour] sections are taken out.
 * @param {string} code
 */
export function isDateFormat(code) {
  const bare = code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "").replace(/\\./g, "");
  return /[dmyhs]/i.test(bare) && !/^general$/i.test(bare.trim());
}

/**
 * For each cell style in the workbook, whether it shows a date.
 * @param {string} xml styles.xml
 * @returns {boolean[]}
 */
function readDateStyles(xml) {
  /** @type {Map<number, boolean>} */
  const custom = new Map();
  const fmtRe = /<numFmt\s([^>]*)\/?>/g;
  for (let m = fmtRe.exec(xml); m; m = fmtRe.exec(xml)) custom.set(Number(attrOf(m[1], "numFmtId")), isDateFormat(attrOf(m[1], "formatCode")));
  const block = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml);
  /** @type {boolean[]} */
  const out = [];
  if (!block) return out;
  const xfRe = /<xf\s([^>]*?)\/?>/g;
  for (let m = xfRe.exec(block[1]); m; m = xfRe.exec(block[1])) {
    const id = Number(attrOf(m[1], "numFmtId") || "0");
    out.push(custom.get(id) ?? BUILT_IN_DATE_FORMATS.has(id));
  }
  return out;
}

/**
 * Excel stores a date as a count of days. Day 1 is 1 January 1900 (or 1904 in old Mac files), and
 * Excel wrongly believes 1900 was a leap year, which is why the start point below is 30 Dec 1899.
 * @param {number} serial
 * @param {boolean} date1904
 * @returns {string} "2026-01-31", with " 14:05" added when the cell also holds a time.
 */
export function serialToDate(serial, date1904) {
  const whole = Math.floor(serial);
  const ms = Date.UTC(1899, 11, 30) + (whole + (date1904 ? 1462 : 0)) * 86400000;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return String(serial);
  const pad = (/** @type {number} */ n) => String(n).padStart(2, "0");
  let text = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const minutes = Math.round((serial - whole) * 1440);
  if (minutes > 0 && minutes < 1440) text += ` ${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  return text;
}

/**
 * A number as Excel stored it, without the noise of binary fractions (0.30000000000000004).
 * @param {string} raw
 */
function cleanNumber(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return raw;
  if (Number.isInteger(n)) return String(n);
  return String(parseFloat(n.toPrecision(15)));
}

/** "BC12" -> 54 (zero-based column). @param {string} ref */
function columnOf(ref) {
  let n = 0;
  for (let i = 0; i < ref.length; i++) {
    const code = ref.charCodeAt(i);
    if (code < 65 || code > 90) break;
    n = n * 26 + (code - 64);
  }
  return n - 1;
}

/**
 * @param {string} xml One worksheet.
 * @param {string[]} strings
 * @param {boolean[]} dateStyles
 * @param {boolean} date1904
 * @returns {{ rows: string[][], lines: number[], cutOff: boolean }}
 */
function readSheet(xml, strings, dateStyles, date1904) {
  /** @type {string[][]} */
  const rows = [];
  /** @type {number[]} */
  const lines = [];
  let cutOff = false, line = 0;
  const rowRe = /<row([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
  const cellRe = /<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  for (let rm = rowRe.exec(xml); rm; rm = rowRe.exec(xml)) {
    if (rows.length >= MAX_ROWS) { cutOff = true; break; }
    // Empty rows are not kept, so each row remembers the number Excel shows beside it.
    line = Number(attrOf(rm[1], "r")) || line + 1;
    const body = rm[2];
    if (!body) continue;
    /** @type {string[]} */
    const row = [];
    let next = 0, hasValue = false;
    cellRe.lastIndex = 0;
    for (let cm = cellRe.exec(body); cm; cm = cellRe.exec(body)) {
      const attrs = cm[1], inner = cm[2] ?? "";
      const ref = attrOf(attrs, "r");
      const col = ref ? columnOf(ref) : next;
      next = col + 1;
      const type = attrOf(attrs, "t");
      let value = "";
      if (type === "inlineStr") value = textOf(inner);
      else {
        const vm = /<v>([\s\S]*?)<\/v>/.exec(inner);
        const raw = vm ? vm[1] : "";
        if (raw === "") value = "";
        else if (type === "s") value = strings[Number(raw)] ?? "";
        else if (type === "str" || type === "e") value = unescapeXml(raw);
        else if (type === "b") value = raw === "1" ? "TRUE" : "FALSE";
        else if (dateStyles[Number(attrOf(attrs, "s") || "0")]) value = serialToDate(Number(raw), date1904);
        else value = cleanNumber(raw);
      }
      if (value === "") continue;
      // Cells can be far apart (A1 then Z1); the gaps are empty cells.
      while (row.length < col) row.push("");
      row[col] = value;
      hasValue = true;
    }
    if (hasValue) { rows.push(row); lines.push(line); }
  }
  return { rows, lines, cutOff };
}

/** "<x:row r="2">" -> "<row r="2">". Attribute prefixes (r:id) are kept: the reader looks for them. @param {string} xml */
export function dropTagPrefixes(xml) { return /<\/?[A-Za-z_][\w.-]*:/.test(xml.slice(0, 2000)) ? xml.replace(/<(\/?)[A-Za-z_][\w.-]*:(?=[A-Za-z])/g, "<$1") : xml; }

/** True when the bytes start like a zip file, which every .xlsx does. @param {Uint8Array} bytes */
export function looksLikeZip(bytes) { return bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04; }

/** True for the old binary Excel format (.xls), which this reader does not open. @param {Uint8Array} bytes */
export function looksLikeOldXls(bytes) { return bytes.length > 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0; }

/**
 * Reads every sheet that has cells in it.
 * @param {Uint8Array} bytes The .xlsx file.
 * @returns {Sheet[]}
 */
export function readXlsx(bytes) {
  const parts = unzipSync(bytes, { filter: (f) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/i.test(f.name) });
  /** @param {string} name */
  // Files written with Microsoft's Open XML SDK (and tools built on it) put a prefix on every tag:
  // <x:row>, <x:c>, <x:v>. The prefix means nothing here, so it is taken off before reading.
  const text = (name) => { const key = Object.keys(parts).find((k) => k.toLowerCase() === name.toLowerCase()); return key ? dropTagPrefixes(strFromU8(parts[key])) : ""; };
  const workbook = text("xl/workbook.xml");
  if (!workbook) throw new Error("NOT_A_WORKBOOK");
  const strings = readSharedStrings(text("xl/sharedStrings.xml"));
  const dateStyles = readDateStyles(text("xl/styles.xml"));
  const date1904 = /<workbookPr[^>]*date1904="(1|true)"/.test(workbook);

  // The workbook names each sheet and points at its file through a relationship id.
  /** @type {Map<string, string>} */
  const targets = new Map();
  const relRe = /<Relationship\s([^>]*?)\/?>/g;
  const rels = text("xl/_rels/workbook.xml.rels");
  for (let m = relRe.exec(rels); m; m = relRe.exec(rels)) targets.set(attrOf(m[1], "Id"), attrOf(m[1], "Target"));

  /** @type {Sheet[]} */
  const sheets = [];
  const sheetRe = /<sheet\s([^>]*?)\/?>/g;
  let n = 0;
  for (let m = sheetRe.exec(workbook); m; m = sheetRe.exec(workbook)) {
    n++;
    const target = targets.get(attrOf(m[1], "r:id")) ?? `worksheets/sheet${n}.xml`;
    const path = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
    const xml = text(path);
    if (!xml) continue;
    const { rows, lines, cutOff } = readSheet(xml, strings, dateStyles, date1904);
    if (rows.length > 0) sheets.push({ name: attrOf(m[1], "name") || `Sheet${n}`, rows, lines, cutOff });
  }
  return sheets;
}
