# NAV move check

Moving from Dynamics NAV to Business Central? Export the same lists from both systems, drop them on one page, and see record by record what is missing, what changed and which totals do not tie.

**It runs in your browser. Nothing leaves your device.** No sign-up, no upload, no AI call.

Use it now, with nothing to install: **https://dotnewlabs.ai/nav-move-check**

![The report for the made-up sample company: 959 of 993 records line up](docs/report.png)

This repository is the code behind that page, published by dotNew Labs so you can read exactly what it does with your data before you trust it.

## What it checks

| | |
| --- | --- |
| **Missing and extra records** | Records in the old list that did not arrive, and records in the new list that were never in the old one |
| **Changed fields** | Each difference names the record, the field, both values and the row in each file |
| **Totals** | Money columns are added up on both sides, and each gap is split into missing, extra and changed |
| **Blanked and cut values** | Fields that had a value and are now empty, and names cut short by a shorter field |
| **Renamed codes** | When every record with one old code has the same new code, it is listed for a person to confirm, not counted as a difference |

Number formats (`1,234.50` and `1234.5`), date formats (`01/31/2026` and `2026-01-31`) and upper and lower case are allowed for. NAV captions and Business Central field names (`Balance (LCY)` and `balance`) are matched for you. The same files always give the same answer.

It reads CSV, Excel `.xlsx` and `.zip` files of either. It is built for NAV to Business Central, and it works for any two lists that have a header row and share a column identifying each record.

## How you can tell nothing is uploaded

1. The page carries a browser rule, `Content-Security-Policy: connect-src 'none'`. Your browser refuses every network connection the page's code tries to open.
2. On load the page tests its own lock: it tries one request, and shows "Checked just now" only after the browser reports that it blocked it.
3. Nothing is loaded from anywhere else: no CDN script, no web fonts from another site, no analytics, no chat widget.
4. Every finding comes from a fixed rule in `scanner/core/`. There is no AI call.

`tests/page.test.js` and `tests/ui/move-check.test.mjs` fail if any of these stops being true. You can also open your browser's Network tab and run a check, or switch off your internet connection first. It works the same.

## Run it yourself

You need Node.js 20 or newer. There is nothing to build.

```bash
git clone https://github.com/dotnewlabs/nav-move-check.git
cd nav-move-check
npm start
```

Open the address it prints and choose "a NAV to Business Central move" to try the sample. The page is plain files, so any static host works too. Send the same policy as a header if you host it (see `serve.mjs`).

Tests:

```bash
npm test            # the rules, against the sample's answer key
npm run test:ui     # the real page in headless Chromium (skips itself if Playwright is not installed)
npm install && npm run typecheck
```

## How the code is laid out

| Path | What it is |
| --- | --- |
| `index.html`, `theme.css`, `scanner/scan.css` | The page |
| `scanner/move-app.js` | The page's glue: two file slots, the button, and "match on a different column" |
| `scanner/core/tables/` | Reads CSV and Excel into rows, and makes numbers, dates and headers from two systems comparable |
| `scanner/core/movecheck/` | Pairs an old list with a new one, picks the column that identifies a record, compares field by field, and writes the report |
| `scanner/core/` (other files) | Report shape, text helpers and zip opening. Nothing in `core/` touches the page, the network or the clock |
| `scanner/ui/` | Draws the report and makes the downloads |
| `scanner/sample/sample-move.js` | The sample, with an answer key (`planted`) the tests check against |
| `scanner/vendor/`, `scanner/fonts/` | One checked-in library (fflate, MIT) and the fonts (SIL Open Font License), each with its licence |

Some shared files carry comments about, and a little code for, the other free checks on dotnewlabs.ai. They are published as they are.

## The sample is made up

"Harbor Lane Distributing" does not exist. Every name, number and balance is generated from a fixed seed. No client data is in this repository.

## What this is not

This is the free check. It sees only the exports you drop. It does not read either system directly, find the cause of a difference, or produce a signed record. That is the Move it & Prove it service: https://dotnewlabs.ai/move-it-prove-it

## No support

This code is published as it is. **Issues and pull requests may not be answered**, and there is no promise of fixes or new features. You are welcome to fork it.

If you would like your move checked and proven for you, talk to us: https://dotnewlabs.ai/contact

## Licence

MIT. See [LICENSE](LICENSE). Third-party code and fonts keep their own licences: see `scanner/vendor/LICENSES.txt` and `scanner/fonts/`.

The dotNew Labs name and logo are not covered by the MIT licence. If you host your own copy, please replace them.
