# Vendored library

There is no build step, so the one library the check needs is checked in here as a single file.
Nothing is loaded from a CDN: the page is not allowed to make network calls at all.

| File | What it is | Version | Licence |
| --- | --- | --- | --- |
| `fflate.js` | Opens Excel .xlsx files (they are zip files inside) and dropped .zip files | fflate 0.8.3 | MIT |

The licence text is in `LICENSES.txt`.

To rebuild it, in an empty folder:

```bash
npm init -y && npm i fflate@0.8.3 esbuild
npx esbuild node_modules/fflate/esm/browser.js --bundle --format=esm --minify \
  --legal-comments=none --outfile=fflate.js
```

`npm test` runs against this file, so a bad rebuild shows up straight away.
