// A tiny static server for looking at the page on your own machine, and for the browser test.
// Run with: npm start
//
// The page is plain files, so any static host works. This one exists because the page uses
// JavaScript modules, which a browser will not load from a file:// address, and because it sends
// the same no-network policy as a header that the page already carries in its meta tag.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("./", import.meta.url));
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
/** Only these are served: the page and what it loads. Tests, notes and git files are not. */
const SERVED = /^\/(?:index\.html|theme\.css|favicon\.svg|scanner\/.+)?$/;
/** The page's own policy, plus frame-ancestors, which only works as a header. */
export const POLICY = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'";

/**
 * Starts the server.
 * @param {number} [port] 0 picks any free port.
 * @returns {Promise<{ url: string, close: () => Promise<void>, requests: string[] }>}
 */
export async function serve(port = 0) {
  /** Every request received, so the browser test can prove nothing was posted. @type {string[]} */
  const requests = [];
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent((req.url ?? "/").split("?")[0]);
    requests.push(`${req.method} ${path}`);
    const file = normalize(join(ROOT, path === "/" ? "index.html" : path));
    if (!SERVED.test(path) || !file.startsWith(ROOT)) { res.writeHead(404).end("not found"); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, {
        "Content-Type": TYPES[/** @type {keyof typeof TYPES} */ (extname(file))] ?? "application/octet-stream",
        "Content-Security-Policy": POLICY,
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "Cache-Control": "no-store",
      }).end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(undefined)));
  const address = /** @type {import("node:net").AddressInfo} */ (server.address());
  return { url: `http://127.0.0.1:${address.port}`, requests, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

// Run directly: node serve.mjs [port]
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const s = await serve(Number(process.argv[2]) || 8080);
  console.log(`NAV move check is running at ${s.url}  (Ctrl+C to stop)`);
}
