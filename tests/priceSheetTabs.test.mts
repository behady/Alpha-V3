/**
 * Which price lists get a tab on Settings → Prices.
 *
 *   npm run test:price-sheet-tabs
 */
import assert from "node:assert/strict";
import { STANDARD_LIST_ID, priceListLabel, type PriceList } from "../src/lib/priceLists";
import { priceSheetTabs } from "../src/lib/priceSheetTabs";

const list = (id: string, extra: Partial<PriceList> = {}): PriceList => ({ id, name: id, generalDiscountPercent: 0, active: true, isDefault: false, ...extra });
const ids = (ls: PriceList[]) => ls.map((l) => l.id);

// --- order: clinic prices, lists in use, stopped lists last ---
{
  const lists = [list("old", { active: false }), list("gasco"), list(STANDARD_LIST_ID, { isDefault: true }), list("vip")];
  assert.deepEqual(ids(priceSheetTabs(lists, [])), [STANDARD_LIST_ID, "gasco", "vip", "old"]);
}

// --- a clinic whose stored lists lack Standard still gets its clinic tab ---
assert.equal(priceSheetTabs([list("gasco")], [])[0].id, STANDARD_LIST_ID);

// --- an approval-paper insurer has no price list: its retired leftover gets no tab ---
{
  const lists = [list(STANDARD_LIST_ID), list("payer-metlife-egypt", { active: false }), list("payer-axa-egypt", { active: false }), list("gasco")];
  const payers = [
    { id: "private", name: "Private" },
    { id: "metlife-egypt", name: "MetLife Egypt", format: "metlife" },
    { id: "axa-egypt", name: "AXA Egypt", format: "axa" },
    { id: "gasco", name: "Gasco", priceListId: "gasco" },
  ];
  assert.deepEqual(ids(priceSheetTabs(lists, payers)), [STANDARD_LIST_ID, "gasco"], "DENT INN: the stopped MetLife and AXA lists are not shown");
}

// --- the same leftover, still pointed at by the insurer, is hidden too ---
assert.deepEqual(
  ids(priceSheetTabs([list(STANDARD_LIST_ID), list("old-ml", { active: false })], [{ id: "metlife-egypt", name: "MetLife", format: "metlife", priceListId: "old-ml" }])),
  [STANDARD_LIST_ID]
);

// --- a list still IN USE is never hidden: it charges, so the owner must be able to reach it ---
assert.deepEqual(
  ids(priceSheetTabs([list(STANDARD_LIST_ID), list("payer-metlife-egypt")], [{ id: "metlife-egypt", name: "MetLife", format: "metlife" }])),
  [STANDARD_LIST_ID, "payer-metlife-egypt"]
);

// --- a stopped list of a company WITHOUT an approval paper keeps its tab (it can be started again) ---
assert.deepEqual(
  ids(priceSheetTabs([list(STANDARD_LIST_ID), list("payer-gasco", { active: false })], [{ id: "gasco", name: "Gasco" }])),
  [STANDARD_LIST_ID, "payer-gasco"]
);

// --- a stopped list nobody can be matched to keeps its tab ---
assert.deepEqual(ids(priceSheetTabs([list(STANDARD_LIST_ID), list("payer-gone", { active: false })], [])), [STANDARD_LIST_ID, "payer-gone"]);

// --- one name for the clinic's own list everywhere: the tab, and every picker that offers it ---
assert.equal(priceListLabel(list(STANDARD_LIST_ID, { name: "Standard", nameAr: "الأساسي" }), true), "أسعار العيادة");
assert.equal(priceListLabel(list(STANDARD_LIST_ID, { name: "Standard", nameAr: "الأساسي" }), false), "Clinic prices");
assert.equal(priceListLabel(list("gasco", { name: "Gasco", nameAr: "جاسكو" }), true), "جاسكو");
assert.equal(priceListLabel(list("gasco", { name: "Gasco", nameAr: "جاسكو" }), false), "Gasco");
assert.equal(priceListLabel(list("vip", { name: "VIP" }), true), "VIP", "no Arabic name: the one name it has");

console.log("price sheet tabs: all checks passed");
