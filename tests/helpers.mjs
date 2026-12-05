// Shared helpers for the tests. Everything here is made-up data held in memory:
// the tests never touch the network and never read a real client file.
import { zipSync, strToU8 } from "../scanner/vendor/fflate.js";

/** @typedef {import("../scanner/core/types.js").ScanFile} ScanFile */

/**
 * Turns { "path": "text" } into the ScanFile list the scan takes.
 * @param {Record<string, string | Uint8Array>} map
 * @returns {ScanFile[]}
 */
export function filesFrom(map) {
  return Object.entries(map).map(([path, body]) => {
    const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
    return { path, size: bytes.length, read: async () => bytes };
  });
}

/**
 * Finds a finding by its rule name.
 * @param {import("../scanner/core/types.js").Report} report
 * @param {string} rule
 */
export function byRule(report, rule) { return report.findings.find((f) => f.rule === rule); }

/**
 * Builds a small Excel workbook in memory, for tests of the .xlsx reader. Each cell is a string
 * (stored as shared text), a number, a boolean, or { date: serial } for a cell with a date format.
 * @param {Record<string, (string | number | boolean | null | { date: number } | { inline: string })[][]>} sheets Rows by sheet name.
 * @returns {Uint8Array}
 */
export function makeXlsx(sheets) {
  /** @type {string[]} */
  const strings = [];
  const esc = (/** @type {string} */ s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const colName = (/** @type {number} */ i) => { let s = ""; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
  /** @type {Record<string, Uint8Array>} */
  const files = {};
  const names = Object.keys(sheets);
  names.forEach((name, si) => {
    const rows = sheets[name].map((row, r) => {
      const cells = row.map((v, c) => {
        const ref = `${colName(c)}${r + 1}`;
        if (v === null || v === "") return "";
        if (typeof v === "number") return `<c r="${ref}"><v>${v}</v></c>`;
        if (typeof v === "boolean") return `<c r="${ref}" t="b"><v>${v ? 1 : 0}</v></c>`;
        if (typeof v === "object" && "date" in v) return `<c r="${ref}" s="1"><v>${v.date}</v></c>`;
        if (typeof v === "object") return `<c r="${ref}" t="inlineStr"><is><t>${esc(v.inline)}</t></is></c>`;
        let at = strings.indexOf(v);
        if (at < 0) { strings.push(v); at = strings.length - 1; }
        return `<c r="${ref}" t="s"><v>${at}</v></c>`;
      }).join("");
      return cells ? `<row r="${r + 1}">${cells}</row>` : "";
    }).join("");
    files[`xl/worksheets/sheet${si + 1}.xml`] = strToU8(`<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`);
  });
  files["xl/workbook.xml"] = strToU8(`<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`);
  files["xl/_rels/workbook.xml.rels"] = strToU8(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_n, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`);
  files["xl/sharedStrings.xml"] = strToU8(`<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${strings.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join("")}</sst>`);
  // Style 0 is plain; style 1 is the built-in short date format (14).
  files["xl/styles.xml"] = strToU8(`<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/></cellXfs></styleSheet>`);
  return zipSync(files);
}
