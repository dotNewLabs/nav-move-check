// @ts-check
// Makes values from two different systems comparable.
//
// The old system writes "1,234.56", "01/31/2026" and "DOMESTIC"; the new one writes 1234.56,
// "2026-01-31" and "Domestic". None of that is a difference worth a person's time. These helpers
// reduce each value to one plain form so that only real differences are left.
//
// Nothing here guesses silently about a single cell: the type of a column (number, date, yes/no
// or text) is decided once, from all its values, in decideType().

/**
 * Business Central's API and OData feeds write some characters as codes: a blank "Blocked" comes
 * out as "_x0020_" and "Credit Memo" as "Credit_x0020_Memo". Excel files already have these turned
 * back by the reader; a CSV saved from the API still has them. @param {string} s
 */
function unescapeOdata(s) { return s.indexOf("_x") < 0 ? s : s.replace(/_x([0-9a-fA-F]{4})_/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16))); }

/** A blank cell, or one of the stand-ins systems write for "no value". @param {string} s */
export function isBlank(s) { return s === "" || unescapeOdata(s).trim() === ""; }

/** Text with outer spaces removed and inner runs of spaces made one. @param {string} s */
export function tidy(s) { return unescapeOdata(s).normalize("NFC").replace(/\s+/g, " ").trim(); }

/**
 * A column header reduced to letters and digits: "Balance (LCY)" -> "balancelcy",
 * "customerPostingGroup" -> "customerpostinggroup", "No_" -> "no".
 * @param {string} header
 */
export function plainHeader(header) { return header.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, ""); }

/**
 * Reads a number the way a person would: "1,234.56", "1.234,56", "(45.00)", "45.00-", "$1,200",
 * "12%". Returns null when the text is not a number.
 * @param {string} raw
 * @param {boolean} [decimalComma] True when the file writes numbers the European way (see
 *   detectDecimalComma). Then "1.500" is fifteen hundred and "350,594" is 350.594, which a single
 *   value can't tell on its own.
 * @returns {number | null}
 */
export function parseNumber(raw, decimalComma = false) {
  let s = raw.trim();
  if (s === "") return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  s = s.replace(/[\s '’]/g, "").replace(/^[$€£¥]|[$€£¥%]$/g, "");
  if (s.endsWith("-")) { negative = !negative; s = s.slice(0, -1); }
  else if (s.startsWith("-")) { negative = !negative; s = s.slice(1); }
  else if (s.startsWith("+")) s = s.slice(1);
  s = s.replace(/^[$€£¥]/, "");
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) {
    // Scientific notation turns up when Excel has been at a long number.
    if (/^\d+(\.\d+)?[eE][+-]?\d+$/.test(s)) { const n = Number(s); return Number.isFinite(n) ? (negative ? -n : n) : null; }
    return null;
  }
  const lastDot = s.lastIndexOf("."), lastComma = s.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    // Both present: whichever comes last is the decimal mark.
    s = lastDot > lastComma ? s.replace(/,/g, "") : s.replace(/\./g, "").replace(",", ".");
  } else if (lastComma >= 0) {
    // Only commas. "1,234" and "1,234,567" are thousands; "12,5" and "1234,56" are decimals.
    // In a European file one comma is always the decimal mark: "350,594" is 350.594.
    if (decimalComma) s = s.split(",").length === 2 ? s.replace(",", ".") : "x";
    else s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : (s.split(",").length === 2 ? s.replace(",", ".") : "x");
  } else if (lastDot >= 0 && decimalComma && /^\d{1,3}(\.\d{3})+$/.test(s)) {
    // In a European file "1.500" is fifteen hundred.
    s = s.replace(/\./g, "");
  } else if (lastDot >= 0 && s.split(".").length > 2) {
    // Several dots: "1.234.567" is thousands, anything else is not a number.
    s = /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, "") : "x";
  }
  if (!/^\d*\.?\d*$/.test(s) || s === "" || s === ".") return null;
  const n = Number(s);
  return Number.isFinite(n) ? (negative ? -n : n) : null;
}

/**
 * Works out whether a file writes numbers the European way (1.234,56) or the English way
 * (1,234.56). Only values that can be read one way are counted: "1.500" and "350,594" could be
 * either, but "4.000,00", "0,125" and "12,5" can't. The majority decides; a tie means English.
 * @param {string[][]} rows
 */
export function detectDecimalComma(rows) {
  let comma = 0, dot = 0;
  for (const row of rows) for (const raw of row) {
    const v = raw.trim().replace(/^[-+(]|[-)]$/g, "").replace(/^[$€£¥]|[$€£¥%]$/g, "");
    if (v.length > 20 || !/^[\d.,]+$/.test(v)) continue;
    if (/\d\.\d{3},\d+$/.test(v) || /^\d+,(\d{1,2}|\d{4,})$/.test(v) || /^0,\d+$/.test(v)) comma++;
    else if (/\d,\d{3}\.\d+$/.test(v) || /^\d+\.(\d{1,2}|\d{4,})$/.test(v) || /^0\.\d+$/.test(v)) dot++;
  }
  return comma > dot;
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/** @param {number} y @param {number} m @param {number} d */
function iso(y, m, d) {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  if (y < 100) y += y < 70 ? 2000 : 1900;
  // Dates before 1800 are how old systems store "no date" (NAV uses 1 January 1753).
  if (y < 1800) return "";
  // Catches 31 February and the like.
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCMonth() !== m - 1) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * Reads a date into "2026-01-31". Returns "" for a system's "no date" value and null when the
 * text is not a date. Times are dropped: a move check compares days.
 * @param {string} raw
 * @param {boolean} dayFirst For 03/04/2026: true reads it as 3 April, false as March 4.
 * @returns {string | null}
 */
export function parseDate(raw, dayFirst) {
  const s = raw.trim();
  if (s === "") return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s) ?? /^(\d{4})\/(\d{1,2})\/(\d{1,2})(?:[T ].*)?$/.exec(s);
  if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})([/.\-])(\d{1,2})\2(\d{2}|\d{4})(?:[T ,].*)?$/.exec(s);
  if (m) {
    const a = Number(m[1]), b = Number(m[3]);
    return dayFirst ? iso(Number(m[4]), b, a) : iso(Number(m[4]), a, b);
  }
  // "31-Jan-2026", "31 January 2026", "Jan 31, 2026"
  m = /^(\d{1,2})[ \-]([A-Za-z]{3,9})\.?[ \-,]+(\d{2}|\d{4})$/.exec(s);
  if (m) { const mo = MONTHS[/** @type {keyof typeof MONTHS} */ (m[2].slice(0, 3).toLowerCase())]; return mo ? iso(Number(m[3]), mo, Number(m[1])) : null; }
  m = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/.exec(s);
  if (m) { const mo = MONTHS[/** @type {keyof typeof MONTHS} */ (m[1].slice(0, 3).toLowerCase())]; return mo ? iso(Number(m[3]), mo, Number(m[2])) : null; }
  return null;
}

/**
 * Works out whether a column of dates like 03/04/2026 puts the day first. A value over 12 in
 * the first place settles it one way, in the second place the other way. When nothing settles
 * it, dots mean day first (the European habit) and slashes mean month first (the American one).
 * @param {string[]} values
 * @returns {boolean}
 */
export function detectDayFirst(values) {
  let dots = 0, slashes = 0;
  for (const v of values) {
    const m = /^\s*(\d{1,2})([/.\-])(\d{1,2})\2\d{2,4}/.exec(v);
    if (!m) continue;
    if (Number(m[1]) > 12) return true;
    if (Number(m[3]) > 12) return false;
    if (m[2] === ".") dots++; else slashes++;
  }
  return dots > slashes;
}

/**
 * True when some value in the column settles whether the day comes first (a number over 12 in
 * either place). False when every value could be read both ways (01/03/2026 only).
 * @param {string[]} values
 */
export function dayOrderSettled(values) {
  for (const v of values) {
    const m = /^\s*(\d{1,2})([/.\-])(\d{1,2})\2\d{2,4}/.exec(v);
    if (m && (Number(m[1]) > 12 || Number(m[3]) > 12)) return true;
  }
  return false;
}

const YES = new Set(["yes", "true", "y", "1", "x"]);
const NO = new Set(["no", "false", "n", "0", ""]);

/** @typedef {"number" | "date" | "yesno" | "text"} ValueType */

const CODE_WORDS = new Set(["no", "number", "nr", "code", "group", "id", "key", "ref", "reference", "zip", "postcode", "phone", "fax", "gtin", "ean", "upc", "iban", "swift", "account"]);

/**
 * True for a column whose name says it holds a code or a reference, never an amount. "10000"
 * and "010000" are different customer numbers, so these are compared as text even when they look
 * numeric. The last word of the header decides: "Phone No.", "paymentTermsCode", "G/L Account".
 * @param {string} header The header as written in the file.
 */
export function isCodeColumn(header) {
  const words = header.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const last = words[words.length - 1] ?? "";
  if (CODE_WORDS.has(last)) return true;
  // Headers written as one lowercase word ("customerno", "postinggroup"). "no" on its own is too
  // common an ending ("piano", "casino"), so it only counts after a word that takes a number.
  return words.length === 1 && (/.(code|number|group)$/.test(last) || /(customer|vendor|item|document|entry|account|invoice|order|phone|fax|line|serial|lot|check|batch|registration)no$/.test(last));
}

/**
 * Decides what a column holds, from the values on both sides.
 * @param {string[]} oldValues
 * @param {string[]} newValues
 * @param {string} header The column's header, for the code-column rule.
 * @param {boolean} [oldComma] The old file writes numbers the European way.
 * @param {boolean} [newComma] The new file does.
 * @returns {{ type: ValueType, oldDayFirst: boolean, newDayFirst: boolean }}
 */
export function decideType(oldValues, newValues, header, oldComma = false, newComma = false) {
  const filled = (/** @type {string[]} */ list) => list.filter((v) => !isBlank(v));
  const a = filled(oldValues), b = filled(newValues);
  const oldDayFirst = detectDayFirst(a), newDayFirst = detectDayFirst(b);
  const none = { type: /** @type {ValueType} */ ("text"), oldDayFirst, newDayFirst };
  if (a.length === 0 && b.length === 0) return none;
  /** Share of a side's values that pass a test. A side with no values does not get a vote. */
  const share = (/** @type {string[]} */ list, /** @type {(v: string) => boolean} */ test) => (list.length === 0 ? 1 : list.filter(test).length / list.length);

  if (share(a, (v) => parseDate(v, oldDayFirst) !== null) >= 0.98 && share(b, (v) => parseDate(v, newDayFirst) !== null) >= 0.98) return { ...none, type: "date" };

  const words = (/** @type {string[]} */ list) => list.every((v) => YES.has(v.trim().toLowerCase()) || NO.has(v.trim().toLowerCase()));
  const hasWord = (/** @type {string[]} */ list) => list.some((v) => /^(yes|no|true|false|y|n|x)$/i.test(v.trim()));
  if (words(a) && words(b) && (hasWord(a) || hasWord(b))) return { ...none, type: "yesno" };

  if (!isCodeColumn(header)) {
    const leadingZero = (/** @type {string} */ v) => /^0\d/.test(v.trim());
    const numeric = (/** @type {boolean} */ comma) => (/** @type {string} */ v) => parseNumber(v, comma) !== null;
    if (share(a, numeric(oldComma)) >= 0.98 && share(b, numeric(newComma)) >= 0.98 && !a.some(leadingZero) && !b.some(leadingZero)) return { ...none, type: "number" };
  }
  return none;
}

/** Yes/no in any spelling -> "yes" or "no". @param {string} raw */
export function parseYesNo(raw) { return YES.has(raw.trim().toLowerCase()) ? "yes" : "no"; }

/**
 * An amount for people to read: "1,234.56", or "-45.00".
 * @param {number} n
 * @param {number} [digits]
 */
export function money(n, digits = 2) {
  const rounded = Math.abs(n) < 0.5 / 10 ** digits ? 0 : n;
  return rounded.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** Whole cents, so sums of thousands of amounts do not drift. @param {number} n */
export function cents(n) { return Math.round(n * 100); }
