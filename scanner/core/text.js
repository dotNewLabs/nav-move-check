// @ts-check
// Small text helpers shared by every reader in the Passport Scan.
//
// The paid App Passport reads C# with Roslyn (the real compiler's parser). A browser has no
// Roslyn, so the free scan reads code as text. These helpers make that safe enough to trust:
// comments are blanked out before any rule runs, so commented-out code never becomes a finding,
// and every match can be traced back to a file and line.

/**
 * Turns the bytes of a source file into text. Old projects mix encodings: Visual Studio wrote
 * UTF-8 with a byte-order mark, SQL Server Management Studio saved scripts as UTF-16, and plenty
 * of VB6 and Classic ASP files are Windows-1252. We try them in that order.
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function decodeText(bytes) {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder("utf-8").decode(bytes.subarray(3));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Not UTF-8: one of the old one-byte code pages. Windows files use 1252; NAV's XMLports write
    // MS-DOS (code page 850) by default. The one whose high bytes come out as letters is the one.
    const win = new TextDecoder("windows-1252").decode(bytes);
    const dos = decodeCp850(bytes);
    return lettersAbove127(dos) > lettersAbove127(win) ? dos : win;
  }
}

/** Code page 850 (MS-DOS Western Europe), bytes 0x80-0xFF. TextDecoder has no decoder for it. */
const CP850 = "\xc7\xfc\xe9\xe2\xe4\xe0\xe5\xe7\xea\xeb\xe8\xef\xee\xec\xc4\xc5\xc9\xe6\xc6\xf4\xf6\xf2\xfb\xf9\xff\xd6\xdc\xf8\xa3\xd8\xd7\u0192\xe1\xed\xf3\xfa\xf1\xd1\xaa\xba\xbf\xae\xac\xbd\xbc\xa1\xab\xbb\u2591\u2592\u2593\u2502\u2524\xc1\xc2\xc0\xa9\u2563\u2551\u2557\u255d\xa2\xa5\u2510\u2514\u2534\u252c\u251c\u2500\u253c\xe3\xc3\u255a\u2554\u2569\u2566\u2560\u2550\u256c\xa4\xf0\xd0\xca\xcb\xc8\u0131\xcd\xce\xcf\u2518\u250c\u2588\u2584\xa6\xcc\u2580\xd3\xdf\xd4\xd2\xf5\xd5\xb5\xfe\xde\xda\xdb\xd9\xfd\xdd\xaf\xb4\xad\xb1\u2017\xbe\xb6\xa7\xf7\xb8\xb0\xa8\xb7\xb9\xb3\xb2\u25a0\xa0";

/** @param {Uint8Array} bytes */
function decodeCp850(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192)).replace(/[\x80-\xff]/g, (ch) => CP850[ch.charCodeAt(0) - 128]);
  return out;
}

/** How many characters past plain ASCII are letters. @param {string} text */
function lettersAbove127(text) { let n = 0; for (const ch of text) if (ch.charCodeAt(0) > 127 && /\p{L}/u.test(ch)) n++; return n; }

/**
 * Finds the line number of any position in a text quickly. Built once per file, because a file
 * with a thousand matches would otherwise count newlines a thousand times.
 */
export class LineIndex {
  /** @param {string} text */
  constructor(text) {
    /** @type {number[]} Position where each line starts. */
    this.starts = [0];
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) this.starts.push(i + 1);
    this.text = text;
  }

  /** 1-based line number of a position. @param {number} index */
  lineOf(index) {
    let lo = 0, hi = this.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.starts[mid] <= index) lo = mid; else hi = mid - 1;
    }
    return lo + 1;
  }

  /** The text of a 1-based line, trimmed and shortened so it fits in a report row. @param {number} line */
  lineText(line) {
    const start = this.starts[line - 1] ?? 0;
    const end = line < this.starts.length ? this.starts[line] - 1 : this.text.length;
    return shorten(this.text.slice(start, end).trim(), 180);
  }

  get lineCount() { return this.starts.length; }
}

/** Cuts long text so one odd line can't blow up the report. @param {string} s @param {number} [max] */
export function shorten(s, max = 200) {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length <= max ? one : one.slice(0, max - 1) + "…";
}

/** A password, key or token and the value given to it, as they appear in code, config and connection strings. */
const SECRET_VALUE = /((?:pass(?:word|wd)?|pwd|secret|api[_-]?key|access[_-]?key|token)\w*["']?[ \t]*(?:={1,3}|:)[ \t]*)("[^"\n]*"|'[^'\n]*'|[^;"'\n<>]+)/gi;

/**
 * Hides the value of anything that looks like a password, key or token in a line of text:
 * `Password=Hunter2;` becomes `Password=****;`. Every piece of evidence passes through this
 * before it reaches a report, so a line quoted to show one problem (say, a hard-coded path)
 * can never carry a secret that happens to sit on the same line. It errs on the side of hiding.
 * @param {string} s
 */
export function redactSecrets(s) { return s.replace(SECRET_VALUE, (_m, lead) => lead + "****"); }

/**
 * Blanks out comments (and optionally the inside of string literals) in C#, VB or SQL, keeping
 * every character position and newline where it was. Rules then run on the result, so:
 *   - a commented-out `Session["x"]` is not counted,
 *   - a `{` inside a string does not confuse the brace matching that measures method length,
 *   - a match position still maps to the right line in the original file.
 *
 * @param {string} text
 * @param {"cs" | "vb" | "sql" | "vbs"} lang
 * @param {{ strings?: boolean }} [opts] strings: true also blanks string contents (quotes stay).
 * @returns {string} Same length as `text`.
 */
export function maskCode(text, lang, opts = {}) {
  const out = text.split("");
  const n = text.length;
  const blankStrings = opts.strings === true;
  /** @param {number} from @param {number} to */
  const blank = (from, to) => { for (let k = from; k < to && k < n; k++) if (out[k] !== "\n" && out[k] !== "\r") out[k] = " "; };
  let i = 0;
  const isVb = lang === "vb" || lang === "vbs";
  while (i < n) {
    const c = text[i], d = text[i + 1];
    if (isVb) {
      if (c === '"') {
        let j = i + 1;
        while (j < n) { if (text[j] === '"') { if (text[j + 1] === '"') { j += 2; continue; } break; } if (text[j] === "\n") break; j++; }
        if (blankStrings) blank(i + 1, j);
        i = j + 1; continue;
      }
      // VB comments: an apostrophe, or the word REM at the start of a statement.
      if (c === "'" || (/[Rr]/.test(c) && /^rem(\s|$)/i.test(text.slice(i, i + 4)) && /(^|[\n:])\s*$/.test(text.slice(Math.max(0, i - 40), i)))) {
        let j = i; while (j < n && text[j] !== "\n") j++;
        blank(i, j); i = j; continue;
      }
      i++; continue;
    }
    if (lang === "sql") {
      if (c === "-" && d === "-") { let j = i; while (j < n && text[j] !== "\n") j++; blank(i, j); i = j; continue; }
      if (c === "/" && d === "*") { let j = text.indexOf("*/", i + 2); j = j < 0 ? n : j + 2; blank(i, j); i = j; continue; }
      if (c === "'") {
        let j = i + 1;
        while (j < n) { if (text[j] === "'") { if (text[j + 1] === "'") { j += 2; continue; } break; } j++; }
        if (blankStrings) blank(i + 1, j);
        i = j + 1; continue;
      }
      i++; continue;
    }
    // C#
    if (c === "/" && d === "/") { let j = i; while (j < n && text[j] !== "\n") j++; blank(i, j); i = j; continue; }
    if (c === "/" && d === "*") { let j = text.indexOf("*/", i + 2); j = j < 0 ? n : j + 2; blank(i, j); i = j; continue; }
    if (c === '"') {
      // Verbatim strings (@"...") double their quotes instead of using a backslash.
      const verbatim = text[i - 1] === "@" || (text[i - 1] === "$" && text[i - 2] === "@") || (text[i - 1] === "@" && text[i - 2] === "$");
      let j = i + 1;
      while (j < n) {
        if (verbatim) { if (text[j] === '"') { if (text[j + 1] === '"') { j += 2; continue; } break; } }
        else { if (text[j] === "\\") { j += 2; continue; } if (text[j] === '"' || text[j] === "\n") break; }
        j++;
      }
      if (blankStrings) blank(i + 1, j);
      i = j + 1; continue;
    }
    if (c === "'") {
      // A char literal like '{' or '\''. Kept short so a stray apostrophe can't swallow the file.
      let j = i + 1;
      if (text[j] === "\\") j += 2; else j += 1;
      if (text[j] === "'") { if (blankStrings) blank(i + 1, j); i = j + 1; continue; }
      i++; continue;
    }
    i++;
  }
  return out.join("");
}

/** Lower-cased file extension with its dot, or "" when there is none. @param {string} path */
export function extOf(path) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
}

/** File name without its folder. @param {string} path */
export function baseName(path) { return path.slice(path.lastIndexOf("/") + 1); }

/** Folder part of a path ("" for a file at the top). @param {string} path */
export function dirName(path) { const i = path.lastIndexOf("/"); return i < 0 ? "" : path.slice(0, i); }

/** "1 page" / "3 pages": report text reads badly with "1 pages". @param {number} n @param {string} one @param {string} [many] */
export function plural(n, one, many) { return `${n.toLocaleString("en-US")} ${n === 1 ? one : many ?? one + "s"}`; }
