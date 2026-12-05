// Tests for the spreadsheet readers the two data checks share: CSV, Excel .xlsx, and the rules
// that make values from two systems comparable. Everything here is made-up data in memory.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { detectDelimiter, parseCsv } from "../scanner/core/tables/csv.js";
import { readXlsx, isDateFormat, serialToDate } from "../scanner/core/tables/xlsx.js";
import { parseNumber, parseDate, detectDayFirst, decideType, isCodeColumn, plainHeader, money } from "../scanner/core/tables/values.js";
import { findHeaderRow, toTable, readTables, findColumn } from "../scanner/core/tables/table.js";
import { filesFrom, makeXlsx } from "./helpers.mjs";

test("CSV: the separator is worked out from the file", () => {
  assert.equal(detectDelimiter("No.,Name,Balance\n1,Acme,10\n"), ",");
  assert.equal(detectDelimiter("No.;Name;Balance\n1;Acme;10,50\n2;Birch;1,25\n"), ";");
  assert.equal(detectDelimiter("No.\tName\tBalance\n1\tAcme, Inc.\t10\n"), "\t");
  // Commas inside quotes do not count as separators.
  assert.equal(detectDelimiter('No.;Name\n1;"Acme, Inc., Ltd, Co"\n'), ";");
});

test("CSV: quotes, doubled quotes, line breaks in a cell, and blank lines", () => {
  const rows = parseCsv('No.,Name,Note\r\n1,"Acme, Inc.","said ""hello"""\r\n\r\n2,Birch,"two\nlines"\r\n3,,\r\n');
  assert.deepEqual(rows, [["No.", "Name", "Note"], ["1", "Acme, Inc.", 'said "hello"'], ["2", "Birch", "two\nlines"], ["3", "", ""]]);
  assert.deepEqual(parseCsv("a,b\n1,2"), [["a", "b"], ["1", "2"]], "a last line without a line break is still read");
});

test("numbers are read the way a person reads them", () => {
  const cases = /** @type {[string, number | null][]} */ ([
    ["1,234.56", 1234.56], ["1.234,56", 1234.56], ["1234.5", 1234.5], ["1,234", 1234], ["1,234,567", 1234567], ["12,5", 12.5], ["1.234.567", 1234567],
    ["(45.00)", -45], ["45.00-", -45], ["-45", -45], ["$1,200.00", 1200], ["-$5", -5], ["€ 99,90", 99.9], ["12%", 12], ["1 234,50", 1234.5], ["0", 0], ["1.5E+3", 1500],
    ["", null], ["abc", null], ["12 Main St", null], ["1,2,3", null], ["1.2.3", null], ["-", null], ["10/12", null],
  ]);
  for (const [text, want] of cases) assert.equal(parseNumber(text), want, text);
});

test("dates are read into one form, whatever the system wrote", () => {
  assert.equal(parseDate("2026-01-31", false), "2026-01-31");
  assert.equal(parseDate("2026-01-31T10:15:00Z", false), "2026-01-31");
  assert.equal(parseDate("01/31/2026", false), "2026-01-31");
  assert.equal(parseDate("31.01.2026", true), "2026-01-31");
  assert.equal(parseDate("31-Jan-2026", false), "2026-01-31");
  assert.equal(parseDate("Jan 31, 2026", false), "2026-01-31");
  assert.equal(parseDate("1/5/26", false), "2026-01-05");
  assert.equal(parseDate("03/04/2026", false), "2026-03-04");
  assert.equal(parseDate("03/04/2026", true), "2026-04-03");
  assert.equal(parseDate("01/01/1753", false), "", "NAV's stand-in for 'no date' reads as blank");
  assert.equal(parseDate("02/31/2026", false), null, "31 February is not a date");
  assert.equal(parseDate("hello", false), null);
  assert.equal(parseDate("10000", false), null);
});

test("day-first or month-first is settled by the column, not the cell", () => {
  assert.equal(detectDayFirst(["03/04/2026", "25/04/2026"]), true);
  assert.equal(detectDayFirst(["03/04/2026", "04/25/2026"]), false);
  assert.equal(detectDayFirst(["03/04/2026", "05/06/2026"]), false, "slashes with nothing to settle it: month first");
  assert.equal(detectDayFirst(["03.04.2026", "05.06.2026"]), true, "dots with nothing to settle it: day first");
});

test("a column's type is decided from all its values", () => {
  assert.equal(decideType(["1,234.50", "20.00", ""], ["1234.5", "20"], "Balance (LCY)").type, "number");
  assert.equal(decideType(["01/31/2026", "02/01/2026"], ["2026-01-31", "2026-02-01"], "Due Date").type, "date");
  assert.equal(decideType(["Yes", "No"], ["true", "false"], "Blocked").type, "yesno");
  assert.equal(decideType(["Acme", "Birch"], ["Acme", "Birch"], "Name").type, "text");
  // A code is text even when it looks like a number: "10000" and "010000" are different customers.
  assert.equal(decideType(["10000", "10010"], ["10000", "10010"], "No.").type, "text");
  assert.equal(decideType(["30301", "02134"], ["30301", "2134"], "Postal").type, "text", "leading zeros mean a code, not a number");
  assert.equal(decideType(["12", "abc", "13"], ["12", "13"], "Mixed").type, "text");
});

test("code columns are recognised by the last word of the header", () => {
  for (const h of ["No.", "Customer No.", "paymentTermsCode", "Gen. Bus. Posting Group", "G/L Account", "Phone No.", "customerno", "id", "Post Code"]) assert.ok(isCodeColumn(h), h);
  for (const h of ["Amount", "Amount Paid", "Balance (LCY)", "Inventory", "Name", "Unit Cost", "Piano"]) assert.ok(!isCodeColumn(h), h);
  assert.equal(plainHeader("Balance (LCY)"), "balancelcy");
  assert.equal(plainHeader("customerPostingGroup"), "customerpostinggroup");
  assert.equal(money(1234.5), "1,234.50");
  assert.equal(money(-0.001), "0.00", "a rounding crumb is not shown as minus zero");
});

test("the header row is found under title lines", () => {
  const raw = [["Customer List"], ["Printed 4 Dec"], ["No.", "Name", "Balance"], ["1", "Acme", "10"], ["2", "Birch", "20"], ["", "", ""]];
  assert.equal(findHeaderRow(raw), 2);
  const t = toTable("customers.csv", "customers.csv", raw);
  assert.deepEqual(t?.headers, ["No.", "Name", "Balance"]);
  assert.equal(t?.rows.length, 2, "blank rows at the end are dropped");
  assert.equal(t?.firstRow, 4, "the first record sits on spreadsheet row 4");
  assert.equal(toTable("x", "x", [["only a title"]]), null);
  // Two columns with one header stay apart; a column with no header is left out.
  const twin = toTable("x", "x", [["No.", "Name", "", "Name"], ["1", "a", "junk", "b"]]);
  assert.deepEqual(twin?.headers, ["No.", "Name", "Name (2)"]);
  assert.deepEqual(twin?.rows[0], ["1", "a", "b"]);
  assert.equal(findColumn(/** @type {NonNullable<typeof twin>} */ (twin), ["name"]), 1);
});

test("Excel: text, numbers, dates, booleans, gaps and several sheets", () => {
  const bytes = makeXlsx({
    Customers: [["No.", "Name", "Balance", "Since", "Blocked"], ["10000", "Acme & <Sons>", 1234.5, { date: 46053 }, false], ["10010", { inline: "Inline text" }, null, null, true]],
    Blank: [],
    Items: [["No.", "Cost"], ["A-1", 0.1 + 0.2]],
  });
  const sheets = readXlsx(bytes);
  assert.deepEqual(sheets.map((s) => s.name), ["Customers", "Items"], "a sheet with nothing in it is left out");
  assert.deepEqual(sheets[0].rows[1], ["10000", "Acme & <Sons>", "1234.5", "2026-01-31", "FALSE"]);
  assert.deepEqual(sheets[0].rows[2], ["10010", "Inline text", "", "", "TRUE"]);
  assert.deepEqual(sheets[1].rows[1], ["A-1", "0.3"], "binary noise in a stored number is cleaned off");
  assert.throws(() => readXlsx(new Uint8Array([1, 2, 3])));
});

test("Excel: a workbook written by a real spreadsheet library reads correctly", () => {
  const bytes = new Uint8Array(readFileSync(fileURLToPath(new URL("./fixtures/made-up-lists.xlsx", import.meta.url))));
  const sheets = readXlsx(bytes);
  assert.deepEqual(sheets.map((s) => s.name), ["Customers", "Items"]);
  const rows = sheets[0].rows;
  assert.deepEqual(rows[1], ["No.", "Name", "Balance (LCY)", "Last Invoice Date", "Blocked", "Notes"]);
  assert.deepEqual(rows[2], ["10000", "Harbor & Sons <Marine>", "1234.5", "2026-01-31", "FALSE", 'Pays late; "net 45"']);
  assert.deepEqual(rows[3].slice(0, 5), ["10010", "Cedar Supply Co.", "0.3", "2026-11-05 14:05", "TRUE"]);
  assert.equal(rows[4][0], "010020", "a number stored as text keeps its leading zero");
  assert.equal(rows[4][1], "Résumé Café");
  assert.equal(rows[4][5], "line one\nline two");
  assert.equal(sheets[1].rows[1][7], "far cell");
});

test("Excel: date formats and day numbers", () => {
  assert.ok(isDateFormat("yyyy-mm-dd"));
  assert.ok(isDateFormat("d/m/yy h:mm"));
  assert.ok(!isDateFormat("#,##0.00"));
  assert.ok(!isDateFormat('0.00 "days"'), "letters inside quotes are not a date format");
  assert.ok(!isDateFormat("[Red]0.00"));
  assert.equal(serialToDate(46053, false), "2026-01-31");
  assert.equal(serialToDate(46053.5, false), "2026-01-31 12:00");
  assert.equal(serialToDate(1, false), "1899-12-31");
});

test("files that can't be read are named, not dropped silently", async () => {
  /** @type {string[]} */
  const notes = [];
  const tables = await readTables(filesFrom({
    "customers.csv": "No.,Name\n1,Acme\n",
    "old.xls": new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]),
    "photo.png": "not a table",
    "empty.csv": "just one line\n",
    "book.xlsx": makeXlsx({ A: [["No.", "Name"], ["1", "x"]], B: [["Code", "Text"], ["c", "y"]] }),
    "broken.xlsx": new Uint8Array([0x50, 0x4b, 0x03, 0x04, 9, 9, 9, 9, 9]),
  }), notes);
  assert.deepEqual(tables.map((t) => t.name), ["customers.csv", "book.xlsx · A", "book.xlsx · B"]);
  assert.ok(notes.some((n) => /old\.xls is in the old Excel format/.test(n)));
  assert.ok(notes.some((n) => /photo\.png is not a CSV or Excel file/.test(n)));
  assert.ok(notes.some((n) => /empty\.csv has no header row/.test(n)));
  assert.ok(notes.some((n) => /broken\.xlsx could not be opened/.test(n)));
});
