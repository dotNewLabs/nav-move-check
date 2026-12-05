// @ts-check
// Small helpers for building the page with DOM calls.
//
// Everything a report shows (file names, lines of code, table names) comes from files a stranger
// wrote, so nothing is ever put on the page as HTML text. Elements are created one by one and
// text is set as text, which makes injected markup harmless.

/**
 * Creates an element.
 * @param {string} tag Tag name, optionally with classes: "div.card.sec".
 * @param {Record<string, string | number | boolean | undefined | ((e: Event) => void)> | null} [attrs]
 *   Attributes. A function value is added as an event listener ("onclick" -> "click").
 * @param {...(Node | string | number | null | undefined | false)} children
 * @returns {HTMLElement}
 */
export function h(tag, attrs, ...children) {
  const [name, ...classes] = tag.split(".");
  const el = document.createElement(name);
  if (classes.length) el.className = classes.join(" ");
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === false) continue;
      if (typeof value === "function") el.addEventListener(key.replace(/^on/, ""), value);
      else if (value === true) el.setAttribute(key, "");
      else el.setAttribute(key, String(value));
    }
  }
  append(el, children);
  return el;
}

/**
 * @param {Element} el
 * @param {(Node | string | number | null | undefined | false)[]} children
 */
export function append(el, children) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === "number" ? String(c) : c);
  }
}

/** Removes everything inside an element. @param {Element} el */
export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }

/**
 * An icon from the sprite at the top of the page.
 * @param {string} id Symbol id without the "ic-" prefix.
 * @returns {SVGSVGElement}
 */
export function icon(id) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "ico");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(NS, "use");
  use.setAttribute("href", `#ic-${id}`);
  svg.append(use);
  return svg;
}

/**
 * Hands the visitor a file made in the browser. No network is involved: the bytes become a
 * temporary local link, the browser saves it, and the link is released.
 * @param {Uint8Array} bytes
 * @param {string} fileName
 * @param {string} mime
 */
export function saveFile(bytes, fileName, mime) {
  const url = URL.createObjectURL(new Blob([/** @type {BlobPart} */ (bytes)], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
