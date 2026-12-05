// @ts-check
// Reads a CSV (or tab- or semicolon-separated) export into rows of text.
//
// Exports from accounting systems are not tidy: Excel in Europe writes semicolons, SQL tools
// write tabs, names contain commas inside quotes, and some cells hold line breaks. This reader
// handles those, and nothing else: it does not guess types. Turning "1,234.56" into a number is
// the job of values.js, where the whole column can be looked at.

/**
 * Picks the separator by counting candidates in the first lines, outside quotes. The winner is
 * the one that appears on every line the same number of times; ties go to the more common one.
 * @param {string} text
 * @returns {string}
 */
export function detectDelimiter(text) {
  const candidates = [",", ";", "\t", "|"];
  /** @type {Record<string, number[]>} */
  const perLine = { ",": [], ";": [], "\t": [], "|": [] };
  let inQuotes = false, lines = 0;
  /** @type {Record<string, number>} */
  let counts = { ",": 0, ";": 0, "\t": 0, "|": 0 };
  let lineHasText = false;
  for (let i = 0; i < text.length && lines < 12; i++) {
    const ch = text[i];
    if (ch === '"') { inQuotes = !inQuotes; lineHasText = true; continue; }
    if (inQuotes) continue;
    if (ch === "\n") {
      if (lineHasText) { for (const c of candidates) perLine[c].push(counts[c]); lines++; }
      counts = { ",": 0, ";": 0, "\t": 0, "|": 0 };
      lineHasText = false;
      continue;
    }
    if (ch !== "\r") lineHasText = true;
    if (ch in counts) counts[ch]++;
  }
  if (lineHasText && lines < 12) for (const c of candidates) perLine[c].push(counts[c]);

  let best = ",", bestScore = -1;
  for (const c of candidates) {
    const list = perLine[c];
    if (list.length === 0 || list[0] === 0) continue;
    const steady = list.filter((n) => n === list[0]).length / list.length;
    // A separator that splits every line the same way is far more likely than one that happens to appear often.
    const score = steady * 1000 + list[0];
    if (score > bestScore) { best = c; bestScore = score; }
  }
  return best;
}

/**
 * Splits delimited text into rows of cells. Quoted cells may contain the separator, doubled
 * quotes and line breaks. Fully empty lines are dropped.
 * @param {string} text
 * @param {string} [delimiter] Detected from the text when left out.
 * @param {number[]} [lines] When given, filled with the line number (from 1) each returned row
 *   starts on, counting the empty lines that are dropped, so evidence can name the row Excel shows.
 * @returns {string[][]}
 */
export function parseCsv(text, delimiter, lines) {
  const sep = delimiter ?? detectDelimiter(text);
  /** @type {string[][]} */
  const rows = [];
  /** @type {string[]} */
  let row = [];
  let cell = "", inQuotes = false, quoted = false, record = 0;
  const endRow = () => {
    row.push(cell);
    cell = ""; quoted = false;
    record++;
    if (row.length > 1 || row[0].trim() !== "") { rows.push(row); lines?.push(record); }
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else inQuotes = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && (cell === "" || quoted)) { inQuotes = true; quoted = true; continue; }
    if (ch === sep) { row.push(cell); cell = ""; quoted = false; continue; }
    if (ch === "\n") { endRow(); continue; }
    if (ch === "\r") continue;
    cell += ch;
  }
  if (cell !== "" || row.length > 0) endRow();
  return rows;
}
