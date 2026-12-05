// @ts-check
// A "slot" is one of the two boxes on the data-check pages: "old system" and "new system" on
// the move check, "deductions" and "invoices" on the deductions check. A visitor drops files on
// a slot or picks them, sees them listed, and can take one out again.
//
// The files stay where they are, on the visitor's device. A slot only remembers which ones were
// chosen and hands them to the check when the button is pressed.
import { fromDrop, fromInput } from "./files.js";
import { h, clear } from "./dom.js";

/** @typedef {import("../core/types.js").ScanFile} ScanFile */

/**
 * @typedef {object} Slot
 * @property {() => ScanFile[]} files The files chosen so far.
 * @property {(files: ScanFile[]) => void} add
 * @property {() => void} clear
 * @property {HTMLElement} element
 */

/** "12 KB" or "3.4 MB". @param {number} bytes */
function sizeText(bytes) { return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`; }

/**
 * Brings one slot to life. The slot's HTML is already on the page: a button (.pick), a hidden
 * file input, and an empty list (.files).
 * @param {HTMLElement} element
 * @param {() => void} onChange Called whenever the chosen files change.
 * @returns {Slot}
 */
export function makeSlot(element, onChange) {
  /** @type {ScanFile[]} */
  let chosen = [];
  const list = /** @type {HTMLElement} */ (element.querySelector(".files"));
  const input = /** @type {HTMLInputElement} */ (element.querySelector("input[type=file]"));
  const draw = () => {
    clear(list);
    for (const f of chosen) {
      const name = f.path.slice(f.path.lastIndexOf("/") + 1);
      list.append(h("li", null,
        h("span.fn", null, name), h("span.fs", null, sizeText(f.size)),
        h("button.rm", { type: "button", "aria-label": `Remove ${name}`, onclick: () => { chosen = chosen.filter((x) => x !== f); draw(); onChange(); } }, "×")));
    }
    element.classList.toggle("has", chosen.length > 0);
  };
  /** @param {ScanFile[]} files */
  const add = (files) => {
    // The same file dropped twice is listed once.
    for (const f of files) if (f.size > 0 && !chosen.some((x) => x.path === f.path && x.size === f.size)) chosen.push(f);
    draw();
    onChange();
  };
  /** @type {HTMLElement} */ (element.querySelector(".pick")).addEventListener("click", () => input.click());
  input.addEventListener("change", () => { const files = fromInput(input.files); input.value = ""; add(files); });
  for (const type of ["dragenter", "dragover"]) element.addEventListener(type, (e) => { e.preventDefault(); e.stopPropagation(); element.classList.add("over"); });
  element.addEventListener("dragleave", () => element.classList.remove("over"));
  element.addEventListener("drop", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    element.classList.remove("over");
    add(await fromDrop(/** @type {DragEvent} */ (e).dataTransfer));
  });
  return { files: () => chosen, add, clear: () => { chosen = []; draw(); onChange(); }, element };
}

/**
 * Stops the browser from opening a file that misses both slots, and puts it in the first slot
 * that is still empty: most people drop the old system's files first.
 * @param {Slot[]} slots
 */
export function catchStrayDrops(slots) {
  for (const type of ["dragenter", "dragover"]) window.addEventListener(type, (e) => e.preventDefault());
  window.addEventListener("drop", async (e) => {
    e.preventDefault();
    const target = slots.find((s) => s.files().length === 0) ?? slots[slots.length - 1];
    if (!target.element.closest("[hidden]")) target.add(await fromDrop(/** @type {DragEvent} */ (e).dataTransfer));
  });
}

/**
 * Turns { "name.csv": "text" } from a sample into files a slot can hold.
 * @param {Record<string, string>} map
 * @returns {ScanFile[]}
 */
export function sampleFiles(map) {
  const encoder = new TextEncoder();
  return Object.entries(map).map(([path, text]) => { const bytes = encoder.encode(text); return { path, size: bytes.length, read: async () => bytes }; });
}
