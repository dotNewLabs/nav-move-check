// @ts-check
// The shapes every part of the Passport Scan shares. Types only, no code runs here.
//
// The flow mirrors AI Ready Studio's own pipeline (intake -> facts -> Passport), with one
// difference: the paid App Passport hands the facts to AI agents and an architect, while the
// free scan turns them into findings with fixed rules. Same inputs give the same report, every
// time, and nothing leaves the browser.

/**
 * One file the visitor dropped. `read` is lazy so a 200 MB folder only costs memory for the
 * files a reader actually opens.
 * @typedef {object} ScanFile
 * @property {string} path Path inside the dropped folder or zip, with forward slashes.
 * @property {number} size Size in bytes.
 * @property {() => Promise<Uint8Array>} read
 */

/**
 * Where a finding was seen. Every finding carries evidence, the same rule the paid Passport's
 * citation gate enforces: nothing is claimed that can't be pointed at.
 * @typedef {object} Evidence
 * @property {string} file
 * @property {number} [line]
 * @property {string} [text] The line itself (shortened), or a short note.
 */

/** @typedef {"high" | "medium" | "low" | "info"} Severity */
/** @typedef {"blocker" | "security" | "data" | "ui" | "logic" | "platform" | "reporting" | "quality" | "records" | "values" | "totals" | "setup" | "money" | "timing" | "secrets" | "access" | "database" | "input" | "errors" | "tests" | "packages" | "config" | "recovery"} Category */
/** @typedef {"S" | "M" | "L" | "XL"} Effort */

/**
 * One thing the scan found, in plain words.
 * @typedef {object} Finding
 * @property {string} id Stable id shown in the report, like "F7". Set when the report is assembled.
 * @property {string} rule The rule that produced it, like "webforms-pages". Stable across scans.
 * @property {string} title
 * @property {Severity} severity
 * @property {Category} category
 * @property {string} detail What was found and why it matters.
 * @property {string} recommendation What to do about it.
 * @property {Effort} [effort] Rough size of the fix: S under half a day, M 1-3 days, L more than 3 days, XL weeks. Only the modernization scan sets it.
 * @property {number} count How many places it was seen.
 * @property {Evidence[]} evidence Capped; `count` holds the true total.
 * @property {number} penalty Points this finding takes off the readiness score. 0 in the data checks, where the score is a count, not points.
 * @property {ScorePart["key"]} [part] Which part of the score it belongs to.
 * @property {string} [tag] A short note for the finding's header in the data checks, like "14 records" or "$1,240.00".
 */

/**
 * @typedef {object} ScorePart
 * @property {string} key "platform", "screens", "logic", "data", "security" or "size" in the modernization scan; a list or a rule name in the data checks; "secrets", "access" and so on in the AI App Ready Check.
 * @property {string} label
 * @property {number} lost Points lost in this part (already capped). In the data checks: records, or dollars, with something to look at.
 * @property {number} max The most this part can take off. In the data checks: all the records, or all the dollars.
 * @property {string} [text] What to print beside the bar when "-lost of max" is not the right wording.
 */

/**
 * @typedef {object} Score
 * @property {number} value 0-100. Higher means an easier, safer move (or, in the data checks, more records that line up).
 * @property {string} band A word or two for the value: "Straightforward", "Moderate", "Hard" or "Very hard" in the modernization scan.
 * @property {"ok" | "warn" | "hard" | "bad"} tone The colour of the band: green, amber, orange or red.
 * @property {string} meaning One line saying what the band means.
 * @property {ScorePart[]} parts Where the points went.
 * @property {string} [unit] The small print under the number. "out of 100" when left out.
 * @property {string} [partsTitle] The heading over the parts. "Where the points went" when left out.
 */

/**
 * @typedef {object} TopRisk
 * @property {string} title
 * @property {string} why
 * @property {string[]} findingIds
 */

/**
 * A file the browser built for the visitor: a safe, mechanical first step of the move.
 * @typedef {object} AutoOutput
 * @property {string} id
 * @property {string} title
 * @property {string} description What it is.
 * @property {string} leftForAPerson The honest part: what this file does NOT do.
 * @property {string} fileName
 * @property {string} mime
 * @property {() => Promise<Uint8Array>} build Made on click, so a big export costs nothing until asked for.
 */

/**
 * @typedef {object} PathOption
 * @property {string} name
 * @property {boolean} recommended
 * @property {string} why
 */

/**
 * The finished report for one thing that was dropped (one app, or one Access file).
 * @typedef {object} Report
 * @property {"dotnet" | "access" | "classic-asp" | "vb6" | "move-check" | "deductions" | "ship-ready"} kind
 * @property {string} name What it is called in the report (project or file name).
 * @property {string} subtitle e.g. "ASP.NET WebForms on .NET Framework 4.5.2".
 * @property {{ label: string, value: string }[]} inventory The "what's in it" numbers.
 * @property {Score} score
 * @property {string} headline One sentence: the state of it and the main thing to know.
 * @property {string} overview Three or four sentences.
 * @property {TopRisk[]} topRisks
 * @property {Finding[]} findings Ordered most serious first.
 * @property {PathOption[]} options The realistic routes, with one recommended.
 * @property {string[]} steps The recommended path, in order.
 * @property {string[]} decisions Choices only the owner can make.
 * @property {AutoOutput[]} outputs
 * @property {string[]} notCovered What a text scan can't see. Said plainly, so nobody over-trusts the score.
 * @property {{ title: string, columns: string[], rows: string[][] }[]} tables Extra detail tables (projects, packages, Access tables).
 * @property {Wording} [wording] Headings for the two data checks, where "readiness" and "scan" are the wrong words.
 */

/**
 * The words a report uses for its sections. The modernization scan uses the defaults in
 * ui/render.js; the move check and the deductions check bring their own.
 * @typedef {object} Wording
 * @property {string} tool Name of the check, like "NAV move check".
 * @property {string} scoreWord What the number is, for screen readers and the Markdown copy, like "Match".
 * @property {string} [scoreSuffix] What follows the number in the Markdown copy. "%" when left out; the AI App Ready Check says " / 100".
 * @property {string} pathEyebrow
 * @property {string} pathTitle
 * @property {string} pathHint
 * @property {string} stepsTitle
 * @property {string} outputsTitle
 * @property {string} outputsHint
 * @property {string} findingsHint
 * @property {string} limitsTitle
 * @property {string} closing The last line of the Markdown copy.
 */

/**
 * @typedef {object} ScanResult
 * @property {Report[]} reports
 * @property {number} filesSeen
 * @property {number} filesRead
 * @property {number} bytesRead
 * @property {number} milliseconds
 * @property {string[]} notes Things worth telling the visitor about the drop itself (skipped folders, unreadable files).
 */

/** @typedef {(done: number, total: number, what: string) => void} Progress */

export {};
