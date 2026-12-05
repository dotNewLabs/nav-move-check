// @ts-check
// Turns what the visitor dropped or picked into the plain list of files the scan reads.
//
// A dropped folder arrives as a tree that has to be walked; a picked folder arrives as a flat
// list with paths. Either way the result is the same: path, size and a way to read the bytes
// later. Reading is lazy, so a big folder costs nothing until the scan opens a file.
import { isSkipped } from "../core/fileset.js";

/** @typedef {import("../core/types.js").ScanFile} ScanFile */

/** A folder with more files than this is cut off, so a wrong drop (a whole drive) can't freeze the tab. */
export const MAX_FILES = 60000;

/**
 * @param {File} file
 * @param {string} path
 * @returns {ScanFile}
 */
function toScanFile(file, path) {
  return { path: path.replace(/\\/g, "/").replace(/^\/+/, ""), size: file.size, read: async () => new Uint8Array(await file.arrayBuffer()) };
}

/**
 * Files from an <input type="file">, with or without the folder option.
 * @param {FileList | null} list
 * @param {(path: string) => boolean} [skip] When given, files in folders it names are left out here, so that
 *   50,000 files in node_modules can't use up the limit before the app's own code is reached.
 * @returns {ScanFile[]}
 */
export function fromInput(list, skip) {
  /** @type {ScanFile[]} */
  const out = [];
  let skipped = false;
  for (const f of Array.from(list ?? [])) {
    if (out.length >= MAX_FILES) break;
    const path = f.webkitRelativePath || f.name;
    if (skip?.(path.replace(/\\/g, "/"))) { skipped = true; continue; }
    out.push(toScanFile(f, path));
  }
  // One stand-in entry tells the check that something was left out, so the report can say so.
  if (skipped && out.length) out.push({ path: out[0].path.split("/")[0] + "/node_modules/(skipped)", size: 0, read: async () => new Uint8Array(0) });
  return out;
}

/**
 * Files from a drop, walking into any folders.
 * @param {DataTransfer | null} data
 * @param {(path: string) => boolean} [skip] Which folders not to walk into. The Passport Scan's list when left out.
 * @returns {Promise<ScanFile[]>}
 */
export async function fromDrop(data, skip = isSkipped) {
  /** @type {ScanFile[]} */
  const out = [];
  if (!data) return out;
  // The entries have to be collected before the first await: the browser empties the drop afterwards.
  /** @type {FileSystemEntry[]} */
  const entries = [];
  for (const item of Array.from(data.items ?? [])) {
    const entry = item.kind === "file" && typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null;
    if (entry) entries.push(entry);
  }
  if (entries.length === 0) return fromInput(data.files);
  for (const entry of entries) await walk(entry, out, skip);
  return out;
}

/**
 * @param {FileSystemEntry} entry
 * @param {ScanFile[]} out
 * @param {(path: string) => boolean} skip
 */
async function walk(entry, out, skip) {
  if (out.length >= MAX_FILES) return;
  if (entry.isFile) {
    const file = await new Promise((resolve, reject) => /** @type {FileSystemFileEntry} */ (entry).file(resolve, reject)).catch(() => null);
    if (file) out.push(toScanFile(/** @type {File} */ (file), entry.fullPath));
    return;
  }
  if (!entry.isDirectory) return;
  // Build output and package folders are never read, so there is no point walking into them.
  if (skip(entry.fullPath.replace(/^\/+/, "") + "/x")) { out.push({ path: entry.fullPath.replace(/^\/+/, "") + "/(skipped)", size: 0, read: async () => new Uint8Array(0) }); return; }
  const reader = /** @type {FileSystemDirectoryEntry} */ (entry).createReader();
  // readEntries hands back a batch at a time and an empty batch when it is done.
  for (;;) {
    /** @type {FileSystemEntry[]} */
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject)).catch(() => []);
    if (batch.length === 0) break;
    for (const child of batch) await walk(child, out, skip);
    if (out.length >= MAX_FILES) break;
  }
}
