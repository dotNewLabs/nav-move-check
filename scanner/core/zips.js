// @ts-check
// Opens dropped .zip files so the lists inside them are read like any other dropped file.
//
// Like the rest of scanner/core this never touches the page, the network or the clock.
import { unzipSync } from "../vendor/fflate.js";
import { extOf, baseName } from "./text.js";
import { isSkipped } from "./fileset.js";

/** @typedef {import("./types.js").ScanFile} ScanFile */

/** Zip entries bigger than this are skipped: an exported list is never this large once zipped apart. */
const MAX_ZIP_ENTRY = 8 * 1024 * 1024;

/**
 * Opens any dropped .zip and returns its files alongside the rest. A zip inside a zip is left alone.
 * @param {ScanFile[]} files
 * @param {string[]} notes Plain-English notes for the visitor; a zip that will not open adds one.
 * @param {(path: string) => boolean} [skip] Which folders to leave unopened.
 * @returns {Promise<ScanFile[]>}
 */
export async function expandZips(files, notes, skip = isSkipped) {
  /** @type {ScanFile[]} */
  const out = [];
  for (const f of files) {
    if (extOf(f.path) !== ".zip") { out.push(f); continue; }
    try {
      const entries = unzipSync(await f.read(), {
        filter: (e) => !e.name.endsWith("/") && !skip(e.name) && e.originalSize <= MAX_ZIP_ENTRY,
      });
      const prefix = files.length > 1 ? baseName(f.path).replace(/\.zip$/i, "") + "/" : "";
      for (const [name, bytes] of Object.entries(entries)) out.push({ path: prefix + name, size: bytes.length, read: async () => bytes });
    } catch {
      notes.push(`${baseName(f.path)} could not be opened as a zip file, so it was skipped.`);
    }
  }
  return out;
}
