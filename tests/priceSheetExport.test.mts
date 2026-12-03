/**
 * Settings → Prices → "Download Excel": one sheet per price list, like the tabs.
 *
 *   npm run test:price-sheet-export
 */
import assert from "node:assert/strict";
import { STANDARD_LIST_ID, type PriceList } from "../src/lib/priceLists";
import { priceSheetExport, sheetName, type ExportService } from "../src/lib/priceSheetExport";

const list = (id: string, extra: Partial<PriceList> = {}): PriceList => ({ id, name: id, generalDiscountPercent: 0, active: true, isDefault: false, ...extra });
const labels = { treatment: "العلاج", category: "الفئة", price: "السعر", note: "ملاحظة", sameAsClinic: "زي العيادة", clinicPrices: "أسعار العيادة" };
const opts = { ar: true, labels, categoryName: (s: { category?: string }) => s.category || "" };

const services: ExportService[] = [
  { id: "exam", name: "Exam", nameAr: "كشف", price: 200, category: "كشف" },
  { id: "fill", name: "Filling", nameAr: "حشو", price: 800, category: "حشوات", prices: { gasco: 650 } },
  { id: "crown", name: "Crown", price: 5000, category: "تركيبات", prices: { gasco: 4200, vip: 6000 } },
  { id: "g-only", name: "Gasco scaling", nameAr: "تنظيف جاسكو", price: 300, category: "وقاية", listId: "gasco" },
];
const lists = [list(STANDARD_LIST_ID, { name: "Standard", nameAr: "الأساسي", isDefault: true }), list("gasco", { name: "Gasco", nameAr: "جاسكو" }), list("vip", { name: "VIP" })];

const sheets = priceSheetExport(services, lists, opts);

// --- one sheet per list, in tab order, named like the tabs ---
assert.deepEqual(sheets.map((s) => s.name), ["أسعار العيادة", "جاسكو", "VIP"]);

// --- clinic prices: shared treatments only, at the clinic price, Arabic name when there is one ---
assert.deepEqual(sheets[0].rows, [
  ["العلاج", "الفئة", "السعر"],
  ["كشف", "كشف", 200],
  ["حشو", "حشوات", 800],
  ["Crown", "تركيبات", 5000],
]);

// --- a company list: its own price where it has one, the clinic price (and a note) where it has none, plus its own treatments ---
assert.deepEqual(sheets[1].rows, [
  ["العلاج", "الفئة", "السعر", "ملاحظة"],
  ["كشف", "كشف", 200, "زي العيادة"],
  ["حشو", "حشوات", 650, ""],
  ["Crown", "تركيبات", 4200, ""],
  ["تنظيف جاسكو", "وقاية", 300, ""],
]);

// --- prices are numbers, so Excel can add them up ---
assert.ok(sheets.every((s) => s.rows.slice(1).every((r) => typeof r[2] === "number")));

// --- a list that offers only what was put on it lists only that ---
{
  const own = priceSheetExport(services, [list("vip", { name: "VIP", ownMenuOnly: true })], opts);
  assert.deepEqual(own[0].rows.slice(1), [["Crown", "تركيبات", 6000, ""]]);
}

// --- a treatment hidden from a list is not on its sheet ---
{
  const hid = priceSheetExport(services, [list("gasco", { name: "Gasco", hiddenServiceIds: ["exam"] })], opts);
  assert.ok(!hid[0].rows.some((r) => r[0] === "كشف"));
}

// --- English screen: English names ---
assert.equal(priceSheetExport(services, [lists[1]], { ...opts, ar: false })[0].rows[1][0], "Exam");

// --- Excel sheet names: 31 characters at most, none of \ / ? * [ ] : , never empty, never twice ---
assert.equal(sheetName("a/b:c*d?e[f]g\\h", []), "a b c d e f g h");
assert.equal(sheetName("x".repeat(40), []).length, 31);
assert.equal(sheetName("  ", []), "Sheet");
assert.equal(sheetName("جاسكو", ["جاسكو"]), "جاسكو (2)");
assert.equal(sheetName("جاسكو", ["جاسكو", "جاسكو (2)"]), "جاسكو (3)");
{
  const twins = priceSheetExport(services, [list("a", { name: "Gasco" }), list("b", { name: "Gasco" })], { ...opts, ar: false });
  assert.deepEqual(twins.map((s) => s.name), ["Gasco", "Gasco (2)"]);
}

console.log("price sheet export: all checks passed");
