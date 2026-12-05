// @ts-check
// Decides which dropped files the scan looks at, and which it leaves alone.
import { extOf, decodeText } from "./text.js";

/** @typedef {import("./types.js").ScanFile} ScanFile */

/**
 * Folders that hold build output, downloaded packages or tool state, not the app's own code.
 * Same list as AI Ready Studio's intake stage. Old repos often commit these, and reading them
 * would make an app look far bigger than it is.
 */
const SKIP_DIRS = new Set(["bin", "obj", "packages", ".git", ".vs", ".svn", "node_modules", "testresults", "bower_components"]);

/** File types whose content the readers open. Everything else is only counted by extension. */
const TEXT_EXTS = new Set([
  ".sln", ".csproj", ".vbproj", ".config", ".cs", ".vb", ".aspx", ".ascx", ".master", ".asax", ".ashx", ".asmx", ".svc",
  ".cshtml", ".vbhtml", ".sql", ".asp", ".asa", ".inc", ".vbp", ".frm", ".bas", ".cls", ".ctl", ".dob", ".edmx", ".dbml", ".rdl", ".rdlc",
]);

/** Anything bigger is skipped as text: real source files this large are almost always generated or data. */
export const MAX_TEXT_BYTES = 3 * 1024 * 1024;

/** True when a path sits in a folder the scan ignores. @param {string} path */
export function isSkipped(path) {
  const parts = path.toLowerCase().split("/");
  for (let i = 0; i < parts.length - 1; i++) if (SKIP_DIRS.has(parts[i])) return true;
  return false;
}

/** True for a file a reader should open as text. @param {ScanFile} f */
export function isReadableSource(f) {
  return !isSkipped(f.path) && TEXT_EXTS.has(extOf(f.path)) && f.size <= MAX_TEXT_BYTES;
}

/** True for a Microsoft Access database file. @param {string} path */
export function isAccessFile(path) {
  const e = extOf(path);
  return e === ".mdb" || e === ".accdb" || e === ".mde" || e === ".accde" || e === ".accdr";
}

/**
 * Cleans the paths a browser hands over: backslashes become slashes, and when every file shares
 * one top folder (the folder that was dropped, or the zip's single root) that folder is removed
 * so the report shows "Admin/Login.aspx", not "MyApp-master/MyApp-master/Admin/Login.aspx".
 * @param {ScanFile[]} files
 * @returns {{ files: ScanFile[], root: string }} `root` is the folder name that was removed.
 */
export function normalizePaths(files) {
  const cleaned = files.map((f) => ({ ...f, path: f.path.replace(/\\/g, "/").replace(/^\.?\/+/, "") }));
  let root = "";
  for (;;) {
    const first = cleaned[0]?.path.split("/")[0];
    if (!first || cleaned.length === 0) break;
    const allUnder = cleaned.every((f) => f.path.startsWith(first + "/"));
    if (!allUnder) break;
    root = first;
    for (const f of cleaned) f.path = f.path.slice(first.length + 1);
  }
  return { files: cleaned, root };
}

/** How many files there are of each extension, ignoring skipped folders. @param {ScanFile[]} files @returns {Map<string, number>} */
export function countByExtension(files) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const f of files) {
    if (isSkipped(f.path)) continue;
    const e = extOf(f.path) || "(none)";
    counts.set(e, (counts.get(e) ?? 0) + 1);
  }
  return counts;
}

/**
 * Reads one file as text, remembering the result. Several readers look at the same file (a
 * web.config feeds intake, security and the starter kit), and decoding it once keeps the scan fast.
 */
export class TextCache {
  constructor() {
    /** @type {Map<string, string>} */
    this.cache = new Map();
    this.filesRead = 0;
    this.bytesRead = 0;
  }

  /** @param {ScanFile} f @returns {Promise<string>} */
  async text(f) {
    const hit = this.cache.get(f.path);
    if (hit !== undefined) return hit;
    let text = "";
    try {
      const bytes = await f.read();
      this.filesRead++;
      this.bytesRead += bytes.length;
      text = decodeText(bytes);
    } catch {
      text = ""; // An unreadable file must not stop the scan; it just contributes nothing.
    }
    this.cache.set(f.path, text);
    return text;
  }
}
