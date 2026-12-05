// Tests for the NAV move check. The made-up sample has an answer key (`planted`): the check has
// to find every planted difference and nothing else. The rest are small cases for each rule.
import { test } from "node:test";
import assert from "node:assert/strict";
import { moveCheck } from "../scanner/core/movecheck/check.js";
import { sharedNames, pairTables, kindOf, compareTables, isTotalColumn } from "../scanner/core/movecheck/compare.js";
import { differencesCsv } from "../scanner/core/movecheck/report.js";
import { toTable } from "../scanner/core/tables/table.js";
import { parseCsv } from "../scanner/core/tables/csv.js";
import { reportToMarkdown, reportToJson } from "../scanner/core/report.js";
import { sampleMove } from "../scanner/sample/sample-move.js";
import { filesFrom, byRule, makeXlsx } from "./helpers.mjs";

/** A table from CSV text. @param {string} name @param {string} csv */
const table = (name, csv) => /** @type {import("../scanner/core/tables/table.js").DataTable} */ (toTable(name, name, parseCsv(csv)));
/** The record numbers of rows. @param {import("../scanner/core/tables/table.js").DataTable} t @param {number[]} rows */
const keys = (t, rows) => rows.map((r) => t.rows[r][0]).sort();

test("the sample: every planted difference is found, and nothing else", async () => {
  const s = sampleMove();
  const res = await moveCheck(filesFrom(s.old), filesFrom(s.neu), { name: s.company });
  assert.deepEqual(res.notes, []);
  assert.equal(res.comparisons.length, 4);
  const [customers, items, entries, accounts] = res.comparisons;
  assert.deepEqual([customers, items, entries, accounts].map((c) => c.kind.kind), ["customers", "items", "customer-entries", "gl-accounts"]);
  assert.deepEqual([customers, items, entries, accounts].map((c) => c.keyLabel), ["No.", "No.", "Entry No.", "No."]);

  /** Record numbers with a difference of one kind in one column. @param {typeof customers} c @param {string} column @param {string} kind */
  const diffKeys = (c, column, kind) => c.diffs.filter((d) => c.columns[d.column].name === column && d.kind === kind).map((d) => c.old.rows[d.oldRow][0]).sort();
  /** Every kind of difference that counts, as "column:kind". @param {typeof customers} c */
  const kinds = (c) => [...new Set(c.diffs.filter((d) => d.kind !== "renamed").map((d) => `${c.columns[d.column].name}:${d.kind}`))].sort();

  const p = s.planted;
  assert.deepEqual(keys(customers.old, customers.missing), [...p.customers.missing].sort());
  assert.deepEqual(keys(customers.neu, customers.extra), p.customers.extra);
  assert.deepEqual(diffKeys(customers, "balance", "changed"), [...p.customers.balance].sort());
  assert.deepEqual(diffKeys(customers, "paymenttermscode", "emptied"), [...p.customers.termsBlank].sort());
  assert.deepEqual(diffKeys(customers, "name", "cut"), [...p.customers.nameCut].sort());
  assert.deepEqual(kinds(customers), ["balance:changed", "name:cut", "paymenttermscode:emptied"], "no other kind of difference in customers");
  assert.equal(customers.caseOnly[customers.columns.findIndex((c) => c.name === "name")], p.customers.caseOnly.length);
  assert.deepEqual(Object.fromEntries(customers.renames.map((r) => [r.from, r.to])), p.customers.renames);
  assert.deepEqual(customers.oldOnly, [], "the change stamp is not reported as a column that was not compared");
  assert.deepEqual(customers.ignored, ["Last Date Modified", "lastModifiedDateTime"], "both sides' change stamps are left out on purpose and said so");

  assert.deepEqual(keys(items.old, items.missing), p.items.missing);
  assert.deepEqual(diffKeys(items, "unitcost", "changed"), [...p.items.unitCost].sort());
  assert.deepEqual(diffKeys(items, "inventory", "changed"), [...p.items.inventory].sort());
  assert.deepEqual(diffKeys(items, "description", "changed"), [...p.items.description].sort());
  assert.deepEqual(kinds(items), ["description:changed", "inventory:changed", "unitcost:changed"]);
  assert.deepEqual(Object.fromEntries(items.renames.map((r) => [r.from, r.to])), p.items.renames);

  assert.deepEqual(keys(entries.old, entries.missing), p.entries.missing);
  assert.deepEqual(diffKeys(entries, "duedate", "changed"), p.entries.dueDate);
  assert.deepEqual(diffKeys(entries, "remainingamount", "changed"), p.entries.amount);
  assert.deepEqual(kinds(entries), ["duedate:changed", "remainingamount:changed"], "posting dates in two formats are the same day");

  assert.deepEqual(diffKeys(accounts, "balanceatdate", "changed"), p.accounts.balance);
  assert.equal(accounts.totals[0].oldTotal, 0, "the old trial balance nets to zero");
  assert.equal(accounts.totals[0].newTotal, -2140.25);

  const r = /** @type {NonNullable<typeof res.report>} */ (res.report);
  assert.equal(r.kind, "move-check");
  assert.equal(r.score.value, 96);
  assert.equal(r.score.tone, "hard");
  assert.match(r.headline, /^959 of 993 records line up\. 6 are missing from the new system, 1 is extra, 27 have a field that changed\.$/);
  assert.ok(r.findings.every((f) => f.id && f.title && f.detail && f.recommendation), "every finding is complete");
  assert.equal(r.topRisks.length, 5);
  assert.ok(!/\bcsv\.$/.test(r.topRisks[0].why) || r.topRisks[0].why.startsWith("Each of these"), "a file name does not cut a sentence short");
  assert.equal(r.outputs.length, 1);
});

test("the same files give the same report, every time", async () => {
  const s = sampleMove();
  const a = await moveCheck(filesFrom(s.old), filesFrom(s.neu));
  const b = await moveCheck(filesFrom(sampleMove().old), filesFrom(sampleMove().neu));
  assert.equal(JSON.stringify(reportToJson(/** @type {any} */ (a.report))), JSON.stringify(reportToJson(/** @type {any} */ (b.report))));
});

test("column names from the two systems are brought together", () => {
  assert.deepEqual(sharedNames(["No.", "Name", "Balance (LCY)", "Customer Posting Group", "Post Code", "Phone No."]), ["no", "name", "balance", "customerpostinggroup", "postcode", "phoneno"]);
  assert.deepEqual(sharedNames(["number", "displayName", "balance", "customerPostingGroup", "postalCode", "phoneNumber"]), ["no", "name", "balance", "customerpostinggroup", "postcode", "phoneno"]);
  assert.deepEqual(sharedNames(["Amount", "Amount (LCY)"]), ["amount", "amountlcy"], "when a list has both, each keeps its own name");
  assert.ok(isTotalColumn("balance") && isTotalColumn("remainingamount") && isTotalColumn("inventory"));
  assert.ok(!isTotalColumn("unitprice") && !isTotalColumn("creditlimit") && !isTotalColumn("unitcost"));
});

test("lists are paired by what they hold, and a list with no partner is reported", async () => {
  const oldTables = [table("NAV Vendors.csv", "No.,Name,Vendor Posting Group\nV1,a,DOM\n"), table("NAV Customers.csv", "No.,Name,Customer Posting Group\nC1,b,DOM\n"), table("budget.csv", "Dimension,Plan\nx,1\n")];
  const newTables = [table("bc_customers.csv", "number,displayName,customerPostingGroup\nC1,b,DOM\n"), table("bc_vendors.csv", "number,displayName,vendorPostingGroup\nV1,a,DOM\n")];
  const { pairs, oldAlone, newAlone } = pairTables(oldTables, newTables);
  assert.deepEqual(pairs.map((p) => [p.old.name, p.neu.name]), [["NAV Vendors.csv", "bc_vendors.csv"], ["NAV Customers.csv", "bc_customers.csv"]]);
  assert.deepEqual(oldAlone.map((t) => t.name), ["budget.csv"]);
  assert.deepEqual(newAlone, []);
  assert.equal(kindOf(table("whatever.csv", "No.,Net Change\n1,2\n")).kind, "gl-accounts", "a list is recognised by its columns when the file name says nothing");

  const res = await moveCheck(filesFrom({ "NAV Customers.csv": "No.,Name\nC1,b\n", "budget.csv": "Dimension,Plan\nx,1\n" }), filesFrom({ "bc_customers.csv": "number,displayName\nC1,b\n" }));
  assert.ok(byRule(/** @type {any} */ (res.report), "unpaired-old"));
});

test("formats are not differences: numbers, dates, yes/no, case, spaces, blank and zero", () => {
  const c = compareTables(
    table("old.csv", 'No.,Name,Balance,Due Date,Blocked,Credit\n1,ACME  SUPPLY,"1,234.50",01/31/2026,No,\n2, Birch Co ,"(45.00)",12/25/2026,Yes,0\n'),
    table("new.csv", "number,displayName,balance,dueDate,blocked,credit\n1,Acme Supply,1234.5,2026-01-31,false,0\n2,Birch Co,-45,2026-12-25T00:00:00Z,true,\n"),
  );
  assert.deepEqual(c.diffs, []);
  assert.equal(c.clean, 2);
  assert.equal(c.caseOnly.reduce((a, b) => a + b, 0), 1);
  // European formats on one side.
  const eu = compareTables(table("old.csv", "No.;Betrag;Datum\n1;1.234,50;31.01.2026\n2;10,00;01.02.2026\n"), table("new.csv", "No.,Betrag,Datum\n1,1234.5,2026-01-31\n2,10,2026-02-01\n"));
  assert.deepEqual(eu.diffs, []);
});

test("record numbers that only changed format are matched, and said so", async () => {
  const res = await moveCheck(filesFrom({ "customers.csv": "No.,Name\n00120,Acme\n00130,Birch\nC-200,Cedar\n" }), filesFrom({ "customers.csv": "No.,Name\n120,Acme\n130,Birch\nC200,Cedar\n" }));
  const c = res.comparisons[0];
  assert.equal(c.missing.length + c.extra.length, 0);
  assert.equal(c.matched.filter((m) => m.reformatted).length, 3);
  assert.ok(byRule(/** @type {any} */ (res.report), "key-format"));
});

test("a code renamed everywhere is one thing to confirm; a one-off change is a difference", () => {
  const rows = (/** @type {string[]} */ groups) => "No.,Group\n" + groups.map((g, i) => `${i + 1},${g}\n`).join("");
  const c = compareTables(table("old.csv", rows(["DOMESTIC", "DOMESTIC", "DOMESTIC", "FOREIGN", "FOREIGN", "EU"])), table("new.csv", rows(["DOM", "DOM", "DOM", "EXPORT", "FOREIGN", "EU"])));
  assert.deepEqual(c.renames.map((r) => [r.from, r.to, r.count]), [["DOMESTIC", "DOM", 3]]);
  assert.deepEqual(c.diffs.map((d) => d.kind), ["renamed", "renamed", "renamed", "changed"], "FOREIGN changed on one record only, so it is a difference");
  assert.equal(c.clean, 5, "renamed codes do not count against the match");
});

test("duplicates, blank record numbers and a total that does not tie", async () => {
  const res = await moveCheck(
    filesFrom({ "open entries.csv": "Entry No.,Amount\n1,100.00\n2,50.00\n3,25.00\n,175.00\n" }),
    filesFrom({ "open entries.csv": "Entry No.,Amount\n1,100.00\n2,55.00\n2,55.00\n4,10.00\n" }),
  );
  const c = res.comparisons[0], r = /** @type {NonNullable<typeof res.report>} */ (res.report);
  assert.deepEqual(c.newDuplicates.map((d) => d.key), ["2"]);
  assert.equal(c.oldBlankKeys, 1);
  assert.ok(byRule(r, "duplicates-new") && byRule(r, "blank-keys") && byRule(r, "missing") && byRule(r, "extra") && byRule(r, "changed-number"));
  const t = c.totals[0];
  assert.equal(t.oldTotal, 350);
  assert.equal(t.newTotal, 220);
  assert.equal(t.fromMissing, 25);
  assert.equal(t.fromExtra, 10);
  assert.equal(t.fromChanged, 5);
  assert.match(/** @type {any} */ (byRule(r, "totals")).title, /Amount total is off by 130\.00/);
});

test("when nothing identifies a record, the check says so and offers a choice", async () => {
  // Every row is there twice, so no column and no pair of columns tells two records apart.
  const oldCsv = "Type,Region,Amount\nA,East,1\nA,East,1\nB,West,2\nB,West,2\n", newCsv = oldCsv;
  const res = await moveCheck(filesFrom({ "list.csv": oldCsv }), filesFrom({ "list.csv": newCsv }));
  assert.deepEqual(res.comparisons[0].key, []);
  assert.ok(byRule(/** @type {any} */ (res.report), "no-key"));
  assert.equal(res.report?.score.value, 0);
  assert.deepEqual(res.lists[0].choices.map((c) => c.name), ["type", "region", "amount"]);
  // The visitor picks a column: it is used as given.
  const again = await moveCheck(filesFrom({ "list.csv": oldCsv }), filesFrom({ "list.csv": newCsv }), { keys: { "list.csv": ["amount"] } });
  assert.deepEqual(again.comparisons[0].key, ["amount"]);
  assert.ok(!byRule(/** @type {any} */ (again.report), "no-key"));
});

test("two columns together can identify a record", () => {
  const c = compareTables(table("old.csv", "Document No.,Line No.,Qty\nSO1,10000,5\nSO1,20000,6\nSO2,10000,7\n"), table("new.csv", "documentNumber,lineNumber,qty\nSO1,10000,5\nSO1,20000,9\nSO2,10000,7\n"));
  assert.deepEqual(c.key, ["documentno", "lineno"]);
  assert.equal(c.keyLabel, "Document No. + Line No.");
  assert.equal(c.diffs.length, 1);
});

test("lists that line up completely score 100 and offer nothing to download", async () => {
  const csv = "No.,Name,Balance (LCY)\n1,Acme,10.00\n2,Birch,20.00\n";
  const res = await moveCheck(filesFrom({ "customers.csv": csv }), filesFrom({ "customers.csv": "number,displayName,balance\n1,Acme,10\n2,Birch,20\n" }));
  const r = /** @type {NonNullable<typeof res.report>} */ (res.report);
  assert.equal(r.score.value, 100);
  assert.equal(r.score.band, "Lines up");
  assert.equal(r.outputs.length, 0);
  assert.match(r.headline, /^Everything lines up/);
  assert.equal(r.findings.filter((f) => f.severity === "high").length, 0);
});

test("Excel on one side and CSV on the other compare like any two lists", async () => {
  const xlsx = makeXlsx({ Customers: [["No.", "Name", "Balance (LCY)", "Last Invoice"], ["10000", "Acme", 1234.5, { date: 46053 }], ["10010", "Birch", 20, { date: 46054 }]] });
  const res = await moveCheck(filesFrom({ "nav customers.xlsx": xlsx }), filesFrom({ "bc customers.csv": "number,displayName,balance,lastInvoice\n10000,Acme,1234.50,2026-01-31\n10010,Birch,20,2026-02-02\n" }));
  const c = res.comparisons[0];
  assert.equal(c.diffs.length, 1);
  assert.equal(c.columns[c.diffs[0].column].type, "date");
});

test("nothing to compare is said plainly", async () => {
  const none = await moveCheck(filesFrom({ "a.csv": "No.,Name\n1,x\n" }), []);
  assert.equal(none.report, null);
  assert.match(none.notes.join(" "), /No list could be read from the new system/);
  const strangers = await moveCheck(filesFrom({ "a.csv": "No.,Name\n1,x\n" }), filesFrom({ "b.csv": "Colour,Size\nred,L\n" }));
  assert.equal(strangers.report, null);
  assert.match(strangers.notes.join(" "), /no column names in common/);
});

test("the differences list and the Markdown copy carry every difference and the closing line", async () => {
  const s = sampleMove();
  const res = await moveCheck(filesFrom(s.old), filesFrom(s.neu), { name: s.company });
  const csv = differencesCsv(res.comparisons);
  const lines = parseCsv(csv.slice(1));
  assert.deepEqual(lines[0].slice(0, 6), ["List", "Record", "What", "Field", "Old value", "New value"]);
  const count = (/** @type {string} */ what) => lines.filter((l) => l[2] === what).length;
  assert.equal(count("Missing from the new system"), 6);
  assert.equal(count("Only in the new system"), 1);
  assert.equal(count("Blank in the new system"), 6);
  assert.equal(count("Cut short"), 5);
  assert.equal(count("Value differs"), 16);
  assert.match(csv, /Want it done and proven\? Talk to us: https:\/\/dotnewlabs\.ai\/contact/);
  // ignoreBOM keeps the mark Excel needs at the start of the file, so the two can be compared whole.
  const built = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await /** @type {any} */ (res.report).outputs[0].build());
  assert.equal(built, csv);

  const md = reportToMarkdown(/** @type {any} */ (res.report), "4 December 2026");
  assert.match(md, /^# NAV move check: Harbor Lane Distributing/);
  assert.match(md, /## Records that line up: 96% \(Gaps to close\)/);
  assert.match(md, /no file left the device/);
  assert.match(md, /Want it done and proven\?/);
  assert.ok(!/undefined|NaN|\[object/.test(md), "nothing unfinished leaks into the copy");
});

// ---- Found by running the check on realistic NAV and Business Central exports (Dec 2026) ----

test("a perfect move scores 100: change stamps like Last Date Modified are left out on purpose", async () => {
  const res = await moveCheck(
    filesFrom({ "nav customers.csv": "No.,Name,Balance (LCY),Last Date Modified\n10000,Adatum,100.00,01/15/2019\n20000,Trey,250.00,03/02/2021\n" }),
    filesFrom({ "bc customers.csv": "No.,Name,Balance (LCY),Last Date Modified,SystemModifiedAt\n10000,Adatum,100.00,2026-11-28,2026-11-28T10:00:00Z\n20000,Trey,250.00,2026-11-28,2026-11-28T10:00:00Z\n" }));
  const c = res.comparisons[0];
  assert.equal(c.diffs.length, 0);
  assert.equal(c.clean, 2);
  assert.equal(res.report?.score.value, 100);
  assert.deepEqual(c.ignored, ["Last Date Modified", "SystemModifiedAt"]);
  assert.ok(byRule(/** @type {any} */ (res.report), "audit-columns"));
});

test("entries re-posted with new entry numbers are matched on their document number instead", async () => {
  const head = "Entry No.,Customer No.,Document No.,Remaining Amount\n";
  const res = await moveCheck(
    filesFrom({ "nav cust ledger entries.csv": head + "1000,10000,SI-1,50.00\n1003,10000,SI-2,75.00\n1006,20000,SI-3,20.00\n" }),
    filesFrom({ "bc cust ledger entries.csv": head + "1,10000,SI-1,50.00\n2,10000,SI-2,75.00\n3,20000,SI-3,20.00\n" }));
  const c = res.comparisons[0];
  assert.deepEqual(c.key, ["documentno"]);
  assert.equal(c.missing.length + c.extra.length, 0);
  assert.equal(c.diffs.length, 0, "the new entry numbers are not reported as differences");
  assert.deepEqual(c.ignored, ["Entry No."]);
});

test("entry numbers are still the key when both systems kept them", async () => {
  const head = "Entry No.,Customer No.,Document No.,Remaining Amount\n";
  const rows = "1000,10000,SI-1,50.00\n1003,10000,SI-1,75.00\n";
  const res = await moveCheck(filesFrom({ "old entries.csv": head + rows }), filesFrom({ "new entries.csv": head + rows }));
  assert.deepEqual(res.comparisons[0].key, ["entryno"]);
});

test("Business Central's API balanceDue is not compared with NAV's Balance (LCY)", async () => {
  const res = await moveCheck(
    filesFrom({ "nav customers.csv": "No.,Name,Balance (LCY),Balance Due (LCY)\n10000,Adatum,1000.00,300.00\n" }),
    filesFrom({ "bc api customers.csv": "number,displayName,balanceDue,blocked\n10000,Adatum,300.00,_x0020_\n" }));
  const c = res.comparisons[0];
  const pairOf = (/** @type {string} */ header) => c.columns.find((col) => col.oldHeader === header)?.newHeader;
  assert.equal(pairOf("Balance Due (LCY)"), "balanceDue");
  assert.equal(pairOf("Balance (LCY)"), undefined);
  assert.deepEqual(c.oldOnly, ["Balance (LCY)"]);
  assert.equal(c.diffs.length, 0, "an API blank (_x0020_) is a blank, not a value");
});

test("evidence names the row Excel shows, even with blank rows in the file", async () => {
  const xlsx = makeXlsx({ Customers: [["Customers - CRONUS USA, Inc."], [], ["No.", "Name"], ["10000", "Adatum"], [], ["20000", "Trey"], ["99999", "Extra"]] });
  const res = await moveCheck(filesFrom({ "old customers.csv": "No.,Name\n10000,Adatum\n\n20000,Trey\n" }), filesFrom({ "new customers.xlsx": xlsx }));
  const c = res.comparisons[0];
  assert.deepEqual(c.neu.lines, [4, 6, 7]);
  assert.deepEqual(c.old.lines, [2, 4]);
  const extra = byRule(/** @type {any} */ (res.report), "extra");
  assert.equal(extra?.evidence[0].line, 7);
});

// ---- Found by the second test pass (Fable 5.2) ----

/** Runs one old/new pair of CSV texts. @param {string} a @param {string} b */
const pair = async (a, b) => moveCheck(filesFrom({ "nav customers.csv": a }), filesFrom({ "bc customers.csv": b }));

test("European exports (1.234,56 with ; between fields) match a US export of the same data", async () => {
  const res = await pair("No.;Name;Balance (LCY)\n10000;Adatum;1.234,56\n20000;Trey;-50,10\n", "No.,Name,Balance (LCY)\n10000,Adatum,1234.56\n20000,Trey,-50.10\n");
  assert.equal(res.comparisons[0].diffs.length, 0);
  assert.equal(res.report?.score.value, 100);
});

test("a title line above the headers is skipped, and a total line at the bottom is left out", async () => {
  const res = await pair("Customer list - CRONUS\nNo.,Name,Balance (LCY)\n10000,Adatum,100.00\n20000,Trey,250.00\nTotal,,350.00\n", "No.,Name,Balance (LCY)\n10000,Adatum,100.00\n20000,Trey,250.00\n");
  const c = res.comparisons[0];
  assert.equal(c.keyLabel, "No.");
  assert.deepEqual([c.missing.length, c.extra.length, c.diffs.length], [0, 0, 0]);
  assert.deepEqual(c.totalLines, { old: 1, new: 0 });
});

test("a difference under one cent in a quantity or price is still a difference", async () => {
  const res = await moveCheck(filesFrom({ "nav items.csv": "No.,Description,Unit Cost\n1000,Bicycle,12.34567\n" }), filesFrom({ "bc items.csv": "No.,Description,Unit Cost\n1000,Bicycle,12.34568\n" }));
  assert.equal(res.comparisons[0].diffs.filter((d) => d.kind === "changed").length, 1);
});

test("Amount (LCY) is paired with Amount (LCY), not with Amount", async () => {
  const c = compareTables(table("old", "No.,Amount,Amount (LCY)\n1,10.00,20.00\n2,5.00,9.00\n"), table("new", "No.,Amount (LCY),Amount\n1,20.00,10.00\n2,9.00,5.00\n"));
  assert.equal(c.diffs.length, 0);
});

test("day-first dates (UK) are read as the same days, whichever side writes them which way", async () => {
  const res = await moveCheck(filesFrom({ "nav entries.csv": "Entry No.,Posting Date,Amount\n1,03/02/2026,10.00\n2,25/02/2026,5.00\n" }), filesFrom({ "bc entries.csv": "Entry No.,Posting Date,Amount\n1,2026-02-03,10.00\n2,2026-02-25,5.00\n" }));
  assert.equal(res.comparisons[0].diffs.length, 0);
});

test("a DOS-era (code page 850) export reads its accented letters right", async () => {
  // "Müller" in code page 850: ü is 0x81.
  const old = new Uint8Array([...new TextEncoder().encode("No.,Name\n10000,M"), 0x81, ...new TextEncoder().encode("ller\n")]);
  const res = await moveCheck(filesFrom({ "nav customers.csv": old }), filesFrom({ "bc customers.csv": "No.,Name\n10000,Müller\n" }));
  assert.equal(res.comparisons[0].diffs.length, 0);
});
