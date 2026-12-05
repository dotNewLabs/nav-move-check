// @ts-check
// The made-up company behind the move check's "try a sample" button: Harbor Lane Distributing,
// moving from Dynamics NAV to Business Central. Nothing here is real. Every name, number and
// balance is generated from a fixed seed, so the sample is the same every time.
//
// The old side is written the way NAV exports look (captions like "Balance (LCY)", dates as
// 01/31/2026, amounts as 1,234.50). The new side is written the way Business Central's lists
// look (customerPostingGroup, 2026-01-31, 1234.5). Then differences are planted on purpose, and
// `planted` lists every one of them. The tests use that list as the answer key: the check has
// to find each planted difference and nothing else.

/** A small seeded random number generator (mulberry32), so the sample never changes. @param {number} seed */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = ["Harbor", "Cedar", "Summit", "Lakeside", "Granite", "Prairie", "Juniper", "Copper", "Meadow", "Tidewater", "Birch", "Canyon", "Foxglove", "Ironwood", "Marlow", "Quarry", "Redfern", "Saltmarsh", "Thistle", "Windrow"];
const SECOND = ["Hardware", "Supply", "Marine", "Outfitters", "Building Products", "Tool & Fastener", "Farm Stores", "Paint & Glass", "Industrial", "Garden Centers", "Lumber", "Electric"];
const ENDING = ["Inc.", "LLC", "Co.", "Corp.", "Group"];
const CITIES = [["Savannah", "GA", "31401"], ["Macon", "GA", "31201"], ["Greenville", "SC", "29601"], ["Chattanooga", "TN", "37402"], ["Mobile", "AL", "36602"], ["Tallahassee", "FL", "32301"], ["Asheville", "NC", "28801"], ["Columbus", "GA", "31901"]];
const ITEM_KINDS = ["Deck Screw", "Hex Bolt", "Lag Screw", "Wood Glue", "Caulk", "Paint Roller", "Drill Bit Set", "Shop Towels", "Work Gloves", "Extension Cord", "Hinge", "Padlock", "Tarp", "Rope", "Sandpaper", "Utility Knife"];
const ITEM_SIZES = ["#8 x 2 in", "#10 x 3 in", "1/4 in", "3/8 in", "1/2 in", "10 oz", "9 in", "12 pc", "Large", "50 ft", "3-1/2 in", "40 mm", "8 x 10 ft", "100 ft", "120 grit", "Heavy Duty"];

/** "1,234.50" the way NAV prints an amount. @param {number} n */
const navAmount = (n) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** 1234.5 the way a Business Central export holds it. @param {number} n */
const bcAmount = (n) => String(Math.round(n * 100) / 100);
/** @param {number} n */
const pad = (n) => String(n).padStart(2, "0");
/** A date as [NAV text, Business Central text]. @param {number} dayOffset Days after 1 July 2026. */
function dates(dayOffset) {
  const d = new Date(Date.UTC(2026, 6, 1) + dayOffset * 86400000);
  return [`${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${d.getUTCFullYear()}`, `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`];
}
/** One CSV line. @param {(string | number)[]} cells */
const line = (cells) => cells.map((c) => { const s = String(c); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(",");

/**
 * @returns {{
 *   company: string,
 *   old: Record<string, string>,
 *   neu: Record<string, string>,
 *   planted: {
 *     customers: { missing: string[], extra: string[], balance: string[], termsBlank: string[], nameCut: string[], caseOnly: string[], renames: Record<string, string> },
 *     items: { missing: string[], unitCost: string[], inventory: string[], description: string[], renames: Record<string, string> },
 *     entries: { missing: string[], dueDate: string[], amount: string[] },
 *     accounts: { balance: string[] },
 *   },
 * }}
 */
export function sampleMove() {
  const rnd = random(20261204);
  /** @param {number} n */
  const int = (n) => Math.floor(rnd() * n);
  /** @template T @param {T[]} list @returns {T} */
  const pick = (list) => list[int(list.length)];

  // ---- Customers -------------------------------------------------------------------------------
  const GROUPS = { DOMESTIC: "DOM", FOREIGN: "EXPORT", INTERCO: "INTERCO" };
  const TERMS = ["NET30", "NET45", "2%10NET30", "COD"];
  /** @type {{ no: string, name: string, address: string, city: string, state: string, zip: string, phone: string, group: keyof typeof GROUPS, terms: string, limit: number, balance: number, blocked: boolean }[]} */
  const customers = [];
  for (let i = 0; i < 240; i++) {
    const [city, state, zip] = pick(CITIES);
    customers.push({
      no: String(10000 + i * 10), name: `${pick(FIRST)} ${pick(SECOND)} ${pick(ENDING)}`, address: `${100 + int(8900)} ${pick(FIRST)} ${pick(["Street", "Avenue", "Road", "Parkway"])}`,
      city, state, zip, phone: `(555) 01${pad(int(100))}-${String(1000 + int(9000))}`,
      group: i % 6 === 5 ? "FOREIGN" : i % 40 === 7 ? "INTERCO" : "DOMESTIC", terms: pick(TERMS), limit: (1 + int(10)) * 5000,
      balance: int(4) === 0 ? 0 : Math.round(rnd() * 4000000) / 100, blocked: i % 53 === 0,
    });
  }
  // Five long names, so a 30-character name field in the new system has something to cut.
  const longNames = { 3: "Tidewater Building Products and Marine Supply of Savannah", 41: "Granite Industrial Fastener & Tool Distribution Company", 88: "Lakeside Garden Centers and Outdoor Living Showroom", 127: "Ironwood Lumber, Millwork and Architectural Hardware", 199: "Saltmarsh Electric Wholesale and Lighting Supply Corp." };
  for (const [i, name] of Object.entries(longNames)) customers[Number(i)].name = name;

  const cPlant = {
    missing: [customers[17].no, customers[92].no, customers[203].no], extra: ["90010"],
    balance: [customers[5].no, customers[60].no, customers[111].no, customers[178].no],
    termsBlank: [12, 34, 56, 78, 150, 222].map((i) => customers[i].no),
    nameCut: Object.keys(longNames).map((i) => customers[Number(i)].no),
    caseOnly: [20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31].map((i) => customers[i].no),
    renames: { DOMESTIC: "DOM", FOREIGN: "EXPORT" },
  };
  for (const no of cPlant.missing) { const c = customers.find((x) => x.no === no); if (c && c.balance === 0) c.balance = 1840.25; }
  const oldCustomers = [line(["No.", "Name", "Address", "City", "County", "Post Code", "Phone No.", "Customer Posting Group", "Payment Terms Code", "Credit Limit (LCY)", "Balance (LCY)", "Blocked", "Last Date Modified"])];
  const newCustomers = [line(["number", "displayName", "addressLine1", "city", "state", "postalCode", "phoneNumber", "customerPostingGroup", "paymentTermsCode", "creditLimit", "balance", "blocked", "lastModifiedDateTime"])];
  customers.forEach((c, i) => {
    const [navDate, bcDate] = dates(int(120));
    // NAV shows these twelve names in capitals; the new system has them in normal case.
    oldCustomers.push(line([c.no, cPlant.caseOnly.includes(c.no) ? c.name.toUpperCase() : c.name, c.address, c.city, c.state, c.zip, c.phone, c.group, c.terms, navAmount(c.limit), navAmount(c.balance), c.blocked ? "Yes" : "No", navDate]));
    if (cPlant.missing.includes(c.no)) return;
    const balance = cPlant.balance.includes(c.no) ? c.balance + [125.5, -40, 980.01, -0.1][cPlant.balance.indexOf(c.no)] : c.balance;
    newCustomers.push(line([c.no, cPlant.nameCut.includes(c.no) ? c.name.slice(0, 30) : c.name, c.address, c.city, c.state, c.zip, c.phone, GROUPS[c.group], cPlant.termsBlank.includes(c.no) ? "" : c.terms, bcAmount(c.limit), bcAmount(balance), c.blocked ? "true" : "false", `${bcDate}T0${i % 9}:15:00Z`]));
  });
  newCustomers.push(line(["90010", "Test Customer (delete me)", "1 Test Street", "Savannah", "GA", "31401", "", "DOM", "NET30", "0", "0", "false", "2026-11-02T10:00:00Z"]));

  // ---- Items -----------------------------------------------------------------------------------
  /** @type {{ no: string, description: string, unit: string, cost: number, price: number, stock: number, group: string, vendor: string }[]} */
  const items = [];
  for (let i = 0; i < 320; i++) {
    const cost = Math.round((0.4 + rnd() * 60) * 100) / 100;
    items.push({ no: `HL-${String(1000 + i)}`, description: `${pick(ITEM_KINDS)} ${pick(ITEM_SIZES)}`, unit: i % 9 === 0 ? "BOX" : "PCS", cost, price: Math.round(cost * (1.3 + rnd() * 0.5) * 100) / 100, stock: int(900), group: i % 4 === 0 ? "RESALE" : "FINISHED", vendor: String(20000 + int(40) * 10) });
  }
  const iPlant = {
    missing: [items[77].no], unitCost: [items[14].no, items[230].no], inventory: [items[9].no, items[101].no, items[288].no],
    description: [items[45].no, items[160].no], renames: { PCS: "EA" },
  };
  const oldItems = [line(["No.", "Description", "Base Unit of Measure", "Unit Cost", "Unit Price", "Inventory", "Inventory Posting Group", "Vendor No."])];
  const newItems = [line(["number", "displayName", "baseUnitOfMeasureCode", "unitCost", "unitPrice", "inventory", "inventoryPostingGroup", "vendorNumber"])];
  for (const it of items) {
    oldItems.push(line([it.no, it.description, it.unit, navAmount(it.cost), navAmount(it.price), navAmount(it.stock), it.group, it.vendor]));
    if (iPlant.missing.includes(it.no)) continue;
    newItems.push(line([it.no, iPlant.description.includes(it.no) ? `${it.description} (old stock)` : it.description, it.unit === "PCS" ? "EA" : it.unit,
      bcAmount(iPlant.unitCost.includes(it.no) ? it.cost + 1.25 : it.cost), bcAmount(it.price), bcAmount(iPlant.inventory.includes(it.no) ? it.stock - 12 : it.stock), it.group, it.vendor]));
  }

  // ---- Open customer entries ---------------------------------------------------------------------
  const ePlant = { missing: ["5017", "5233"], dueDate: ["5040", "5121", "5300"], amount: ["5188"] };
  const oldEntries = [line(["Entry No.", "Customer No.", "Posting Date", "Document No.", "Due Date", "Remaining Amount (LCY)"])];
  const newEntries = [line(["entryNumber", "customerNumber", "postingDate", "documentNumber", "dueDate", "remainingAmount"])];
  for (let i = 0; i < 420; i++) {
    const no = String(5000 + i), customer = customers[int(customers.length)].no, posted = int(110), amount = Math.round((50 + rnd() * 5000) * 100) / 100;
    const [navPosted, bcPosted] = dates(posted), [navDue, bcDue] = dates(posted + 30);
    oldEntries.push(line([no, customer, navPosted, `SI-${104000 + i}`, navDue, navAmount(amount)]));
    if (ePlant.missing.includes(no)) continue;
    // The classic time-zone slip: three due dates land one day early.
    newEntries.push(line([no, customer, bcPosted, `SI-${104000 + i}`, ePlant.dueDate.includes(no) ? dates(posted + 29)[1] : bcDue, bcAmount(ePlant.amount.includes(no) ? amount - 25 : amount)]));
  }

  // ---- Trial balance ---------------------------------------------------------------------------
  const ACCOUNTS = [["1100", "Cash", 184220.14], ["1200", "Accounts Receivable", 612480.55], ["1300", "Inventory", 948113.02], ["1500", "Equipment", 220000], ["2100", "Accounts Payable", -401775.4], ["2300", "Accrued Expenses", -58210.33], ["3100", "Owner's Equity", -900000], ["4100", "Sales", -2815440.9], ["5100", "Cost of Goods Sold", 1802911.37], ["6100", "Salaries", 301450], ["6200", "Rent", 72000], ["6300", "Freight Out", 34251.55]];
  const aPlant = { balance: ["1200"] };
  const oldAccounts = [line(["No.", "Name", "Account Type", "Balance at Date"])];
  const newAccounts = [line(["number", "displayName", "accountType", "balanceAtDate"])];
  for (const [no, name, balance] of ACCOUNTS) {
    oldAccounts.push(line([no, name, "Posting", navAmount(/** @type {number} */ (balance))]));
    newAccounts.push(line([no, name, "Posting", bcAmount(aPlant.balance.includes(String(no)) ? /** @type {number} */ (balance) - 2140.25 : /** @type {number} */ (balance))]));
  }

  const join = (/** @type {string[]} */ lines) => lines.join("\r\n") + "\r\n";
  return {
    company: "Harbor Lane Distributing (illustrative example)",
    old: { "nav-customers.csv": join(oldCustomers), "nav-items.csv": join(oldItems), "nav-open-customer-entries.csv": join(oldEntries), "nav-trial-balance.csv": join(oldAccounts) },
    neu: { "bc-customers.csv": join(newCustomers), "bc-items.csv": join(newItems), "bc-open-customer-entries.csv": join(newEntries), "bc-trial-balance.csv": join(newAccounts) },
    planted: { customers: cPlant, items: iPlant, entries: ePlant, accounts: aPlant },
  };
}
