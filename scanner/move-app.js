// @ts-check
// The NAV move check page: two sets of exports go in (old system, new system), the check runs
// in this tab, and the report shows what lines up and what does not.
//
// The comparing is done by scanner/core/movecheck, which never touches the page or the network.
// This file is the layer around it: the two slots, the button, and the "match on a different
// column" choice.
import { moveCheck } from "./core/movecheck/check.js";
import { makeSlot, catchStrayDrops, sampleFiles } from "./ui/slots.js";
import { $, initPage, paint, countOf, startBusy, endBusy, showNotes, showReports, seconds, onAgain } from "./ui/page.js";
import { h, clear } from "./ui/dom.js";

/** @typedef {import("./core/movecheck/check.js").MoveCheckResult} MoveCheckResult */

const runButton = /** @type {HTMLButtonElement} */ ($("run"));
const setup = $("setup");
/** The columns the visitor chose to match records on, per list. Empty until they change one. @type {Record<string, string[]>} */
let keys = {};
/** What the report is called; set when the sample is loaded, and forgotten as soon as the files change. */
let checkName = "";
const refresh = () => { runButton.disabled = oldSlot.files().length === 0 || newSlot.files().length === 0; checkName = ""; };
const oldSlot = makeSlot($("slot-old"), refresh), newSlot = makeSlot($("slot-new"), refresh);
catchStrayDrops([oldSlot, newSlot]);

/** @param {{ scroll?: boolean }} [opts] */
async function run(opts = {}) {
  const files = oldSlot.files().length + newSlot.files().length;
  startBusy(`Reading ${countOf(files, "file")} on your device…`);
  await paint();
  /** @type {MoveCheckResult} */
  let res;
  try {
    res = await moveCheck(oldSlot.files(), newSlot.files(), { name: checkName || undefined, keys, now: () => performance.now() });
  } catch {
    endBusy({ showDrop: true });
    showNotes(["Something in these files stopped the check. Nothing was sent anywhere. Tell us what kind of export it was and we will fix it."]);
    return;
  }
  endBusy({ showDrop: res.report === null });
  showNotes(res.notes);
  if (!res.report) return;
  drawSetup(res);
  showReports([res.report], `${countOf(res.tablesRead, "list")}, ${countOf(res.rowsRead, "row")}, ${seconds(res.milliseconds)}. Nothing left this device.`, opts);
}

/**
 * The check picks the column that identifies a record ("No.") by itself. When it picks wrongly,
 * the visitor can choose another here and the comparison runs again.
 * @param {MoveCheckResult} res
 */
function drawSetup(res) {
  clear(setup);
  const rows = res.lists.filter((l) => l.choices.length > 0).map((l) => {
    const select = /** @type {HTMLSelectElement} */ (h("select", { "aria-label": `Match ${l.label} on` },
      l.key.length !== 1 ? h("option", { value: "", selected: true }, l.key.length ? l.key.length + " columns together" : "Nothing found: choose a column") : null,
      ...l.choices.map((c) => h("option", { value: c.name, selected: l.key.length === 1 && l.key[0] === c.name }, c.label))));
    select.addEventListener("change", () => { if (select.value) { keys = { ...keys, [l.id]: [select.value] }; run({ scroll: false }); } });
    return h("label.keyrow", null, h("span", null, l.label), select);
  });
  setup.append(h("details.keys", { open: res.lists.some((l) => l.key.length === 0) },
    h("summary", null, "Records were matched on: ", h("b", null, res.lists.map((l) => `${l.label} by ${l.key.length ? l.choices.filter((c) => l.key.includes(c.name)).map((c) => c.label.split(" / ")[0]).join(" + ") : "nothing"}`).join(" · ")), h("span.chg", null, "Change")),
    h("p.hint", null, "Pick the column whose value is different for every record, like a customer number. The comparison runs again straight away."),
    h("div.keygrid", null, ...rows)));
  setup.hidden = rows.length === 0;
}

runButton.addEventListener("click", () => { keys = {}; run(); });
onAgain(() => { setup.hidden = true; });

// The sample arrives as a script from this site, loaded only when asked for. (This page may not fetch.)
$("sample-move").addEventListener("click", async () => {
  const { sampleMove } = await import("./sample/sample-move.js");
  const s = sampleMove();
  oldSlot.clear(); newSlot.clear();
  oldSlot.add(sampleFiles(s.old)); newSlot.add(sampleFiles(s.neu));
  checkName = s.company;
  keys = {};
  run();
});
for (const b of [$("clear-old"), $("clear-new")]) b.addEventListener("click", () => (b.id === "clear-old" ? oldSlot : newSlot).clear());

initPage();
