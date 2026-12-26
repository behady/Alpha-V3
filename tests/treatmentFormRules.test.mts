// The treatment form keeps a saved treatment's list and price, reads a twin name from the right
// list, and asks who pays when a company's list is picked (DENT INN, 2026-12-26).
//
// Run with tsx: npm run test:treatment-form
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parsePayers } from "../src/lib/payers";
import { parsePriceLists } from "../src/lib/priceLists";
import { serviceMenuById } from "../src/lib/serviceMenu";
import { asksWhoPays, listToSettleOn, priceAfterListChange, serviceOnList } from "../src/lib/treatmentFormRules";

const read = (rel: string) => readFileSync(join(import.meta.dirname, "..", rel), "utf8");
let checks = 0;
function eq(actual: unknown, expected: unknown, message: string) {
  assert.deepEqual(actual, expected, message);
  checks++;
}

const builtIn = parsePriceLists(null);
const lists = parsePriceLists({
  lists: [
    { id: "standard", name: "Standard", active: true, isDefault: true },
    { id: "gasco", name: "Gasco", active: true, ownMenuOnly: true },
    { id: "old", name: "Old", active: false },
  ],
});
const payers = parsePayers({ payers: [{ id: "gasco", name: "Gasco", priceListId: "gasco" }, { id: "axa", name: "AXA" }] });
const active = lists.filter((l) => l.active);

// --- the list a saved treatment opens on -------------------------------------------------------
eq(listToSettleOn({ activeLists: builtIn, listsReady: false, current: "gasco" }), null, "a saved list is not thrown away while the clinic's lists are loading");
eq(listToSettleOn({ activeLists: active, listsReady: true, current: "gasco" }), null, "a saved list that is live stays");
eq(listToSettleOn({ activeLists: active, listsReady: true, current: "old" }), "standard", "a retired list falls to the default once the lists are known");
eq(listToSettleOn({ activeLists: builtIn, listsReady: false, current: "" }), "standard", "a blank list is filled in straight away, as before");
eq(listToSettleOn({ activeLists: active, listsReady: true, current: "", fallback: "gasco" }), "gasco", "the patient's usual list still fills a blank");

// --- the same name on two lists ----------------------------------------------------------------
const services = [
  { id: "own", name: "حشو كومبوزيت", price: 0 },
  { id: "g1", name: "حشو كومبوزيت", price: 940, listId: "gasco" },
  { id: "x1", name: "خلع", price: 500 },
];
const on = (listId: string, name = "حشو كومبوزيت", saved?: string) => serviceOnList(services, name, serviceMenuById(lists, payers, listId, services), saved)?.id;
eq(on("gasco"), "g1", "on Gasco's list the name is Gasco's row, not the clinic's copy at 0");
eq(on("standard"), "own", "on the clinic's list it is the clinic's row");
eq(on("standard", "حشو كومبوزيت", "g1"), "own", "the saved row does not win on a list that does not offer it");
eq(on("gasco", "خلع"), "x1", "a name the list does not offer still finds its row, as before");
eq(on("gasco", "حاجة تانية"), undefined, "an unknown name finds nothing");

// --- the price after the list moves ------------------------------------------------------------
const saved = { priceListId: "gasco", procedure: "حشو كومبوزيت", unitCost: "880" };
eq(priceAfterListChange({ listId: "gasco", procedure: "حشو كومبوزيت", service: services[1], saved }), "880", "back on its own list a saved treatment gets its own price, not today's 940");
eq(priceAfterListChange({ listId: "gasco", procedure: "حشو كومبوزيت", service: services[1], saved: null }), "940", "a new treatment gets today's price");
eq(priceAfterListChange({ listId: "gasco", procedure: "خلع", service: services[2], saved }), "500", "a changed service is priced from the list");
eq(priceAfterListChange({ listId: "standard", procedure: "x", service: undefined, saved: null }), null, "an unknown name leaves the price box alone");

// --- who pays ----------------------------------------------------------------------------------
eq(asksWhoPays(payers, "gasco", "private"), true, "picking Gasco's list with the patient paying asks");
eq(asksWhoPays(payers, "gasco", "gasco"), false, "already Gasco: nothing to ask");
eq(asksWhoPays(payers, "standard", "private"), false, "the clinic's own list never asks");

// --- the screens use the rules -----------------------------------------------------------------
const drawer = read("src/components/clinical-notes/ServiceEditorDrawer.tsx");
const editor = read("src/components/shared/DiscountEditor.tsx");
eq(/listsReady=\{listsReady\}/.test(drawer) && /editing=\{!!initialNote\}/.test(drawer), true, "the form tells the editor when the lists arrived and that it is an edit");
eq(/if \(!dentistMode && discount\.askPayer\) return showToast/.test(drawer), true, "an unanswered question stops the save");
eq(/servicesList\.find\(/.test(drawer), false, "no first-match lookup by name is left in the form");
eq(/const listOfAnother = !editing &&/.test(editor), true, "handing a saved treatment to the patient does not move its list");

eq((editor.match(/payerId: PRIVATE_PAYER_ID/g) || []).length === 1 && /\{ priceListId: next \}[^\n]*payerId: PRIVATE_PAYER_ID/.test(editor), true, "a blank payer and a blank list are filled in one write, so neither undoes the other");

console.log(`treatmentFormRules: ${checks} checks passed`);
