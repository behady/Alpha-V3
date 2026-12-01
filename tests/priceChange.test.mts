/**
 * Raising or lowering a whole price list in one go (Settings → Prices → "Raise / lower prices").
 *
 *   npm run test:price-change
 */
import assert from "node:assert/strict";
import { STANDARD_LIST_ID, type PriceList } from "../src/lib/priceLists";
import { changedPrice, previewPriceChange, roundToNearest10, priceWrite } from "../src/lib/priceChange";

// --- rounding: to the nearest 10, halves go up ---
assert.equal(roundToNearest10(1485), 1490);
assert.equal(roundToNearest10(1484.99), 1480);
assert.equal(roundToNearest10(220), 220);
assert.equal(roundToNearest10(4), 0);
assert.equal(roundToNearest10(5), 10, "a half rounds up");
assert.equal(roundToNearest10(1.1 * 1350), 1490, "floating-point 1484.9999… still lands on 1490 the owner expects");

// --- one price ---
assert.equal(changedPrice(1350, { direction: "raise", kind: "percent", value: 10 }), 1490, "1,350 + 10% = 1,485 → 1,490");
assert.equal(changedPrice(500, { direction: "raise", kind: "percent", value: 10 }), 550);
assert.equal(changedPrice(500, { direction: "raise", kind: "amount", value: 100 }), 600);
assert.equal(changedPrice(500, { direction: "lower", kind: "percent", value: 10 }), 450);
assert.equal(changedPrice(500, { direction: "lower", kind: "amount", value: 75 }), 430, "425 rounds to 430");
assert.equal(changedPrice(150, { direction: "lower", kind: "amount", value: 200 }), -50, "below zero is reported, not clamped");

// --- the services on a clinic ---
const services = [
  { id: "exam", name: "Exam", nameAr: "كشف", price: 0 },
  { id: "fill", name: "Filling", price: 500, prices: { gasco: 400 } },
  { id: "crown", name: "Crown", price: 1350, prices: { gasco: 1100, axa: 1200 } },
  { id: "clean", name: "Cleaning", price: 220 },
  { id: "rct", name: "Root canal", price: 1500 },
  { id: "gasco-pack", name: "GASCO package", price: 900, listId: "gasco" },
  { id: "axa-only", name: "AXA item", price: 700, listId: "axa" },
  { id: "hidden", name: "Whitening", price: 3000, prices: { gasco: 2500 } },
];
const lists: PriceList[] = [
  { id: STANDARD_LIST_ID, name: "Standard", generalDiscountPercent: 0, active: true, isDefault: true },
  { id: "gasco", name: "GASCO", generalDiscountPercent: 0, active: true, isDefault: false, hiddenServiceIds: ["hidden"] },
  { id: "axa", name: "AXA", generalDiscountPercent: 0, active: true, isDefault: false },
];

const raise10 = { direction: "raise", kind: "percent", value: 10 } as const;

// Clinic prices: every SHARED treatment's own price; another list's own treatment is not the clinic's.
{
  const p = previewPriceChange(services, lists, STANDARD_LIST_ID, raise10);
  assert.deepEqual(p.rows.map((r) => r.id), ["exam", "fill", "crown", "clean", "rct", "hidden"], "list-only treatments are left out");
  const by = new Map(p.rows.map((r) => [r.id, r]));
  assert.equal(by.get("crown")?.next, 1490);
  assert.equal(by.get("crown")?.field, "price");
  assert.equal(by.get("crown")?.defaultOn, true);
  assert.equal(by.get("exam")?.state, "free", "a free check-up stays free");
  assert.equal(by.get("exam")?.defaultOn, false);
  assert.equal(by.get("exam")?.tickable, false, "percent of zero is zero: nothing to tick");
  assert.equal(by.get("clean")?.next, 240, "220 + 10% = 242 → 240");
  assert.equal(p.fallbackCount, 0, "the clinic list has no fallback");
}

// A raise that rounds back to the same number is not a change.
{
  const p = previewPriceChange(services, lists, STANDARD_LIST_ID, { direction: "raise", kind: "percent", value: 2 });
  const clean = p.rows.find((r) => r.id === "clean")!;
  assert.equal(clean.next, 220, "220 + 2% = 224.4 → 220");
  assert.equal(clean.state, "same");
  assert.equal(clean.defaultOn, false);
  assert.equal(clean.tickable, false);
}

// A fixed amount CAN be put on a free treatment, but only if the owner ticks it.
{
  const p = previewPriceChange(services, lists, STANDARD_LIST_ID, { direction: "raise", kind: "amount", value: 100 });
  const exam = p.rows.find((r) => r.id === "exam")!;
  assert.equal(exam.next, 100);
  assert.equal(exam.state, "free");
  assert.equal(exam.defaultOn, false, "free stays unticked by default");
  assert.equal(exam.tickable, true, "but the owner may tick it");
}

// Lowering never goes to zero or below: flagged and locked.
{
  const p = previewPriceChange(services, lists, STANDARD_LIST_ID, { direction: "lower", kind: "amount", value: 300 });
  const clean = p.rows.find((r) => r.id === "clean")!;
  assert.equal(clean.state, "belowZero");
  assert.equal(clean.tickable, false);
  assert.equal(clean.defaultOn, false);
  const fill = p.rows.find((r) => r.id === "fill")!;
  assert.equal(fill.next, 200);
  assert.equal(fill.state, "change");
  const small = previewPriceChange([{ id: "x", name: "x", price: 8 }], lists, STANDARD_LIST_ID, { direction: "lower", kind: "percent", value: 50 });
  assert.equal(small.rows[0].state, "belowZero", "4 rounds to 0: that would make it free, so it is refused");
}

// A company list: only the prices typed ON it, plus its own treatments; hidden ones are off its menu.
{
  const p = previewPriceChange(services, lists, "gasco", raise10);
  assert.deepEqual(p.rows.map((r) => r.id), ["fill", "crown", "gasco-pack"]);
  const by = new Map(p.rows.map((r) => [r.id, r]));
  assert.equal(by.get("fill")?.current, 400, "the GASCO price, not the clinic price");
  assert.equal(by.get("fill")?.next, 440);
  assert.equal(by.get("fill")?.field, "list");
  assert.equal(by.get("gasco-pack")?.current, 900);
  assert.equal(by.get("gasco-pack")?.field, "price", "a list's own treatment keeps its one price in `price`");
  assert.equal(p.fallbackCount, 3, "exam, cleaning, root canal follow the clinic price on GASCO; whitening is hidden; AXA's item is not GASCO's");
}

// A list started fresh has no fallback: what has no price there is not on it.
{
  const fresh = lists.map((l) => (l.id === "axa" ? { ...l, ownMenuOnly: true as const } : l));
  const p = previewPriceChange(services, fresh, "axa", raise10);
  assert.deepEqual(p.rows.map((r) => r.id), ["crown", "axa-only"]);
  assert.equal(p.fallbackCount, 0);
}

// No number typed yet: rows are listed, nothing is ticked.
{
  const p = previewPriceChange(services, lists, STANDARD_LIST_ID, { direction: "raise", kind: "percent", value: 0 });
  assert.ok(p.rows.every((r) => r.state === "same" && !r.defaultOn));
  const nan = previewPriceChange(services, lists, STANDARD_LIST_ID, { direction: "raise", kind: "percent", value: Number.NaN });
  assert.ok(nan.rows.every((r) => r.state === "same" && !r.defaultOn && r.next === r.current));
}

// An unknown list id shows nothing rather than repricing the clinic list by mistake.
assert.equal(previewPriceChange(services, lists, "no-such-list", raise10).rows.length, 0);

// What gets written: `price` for the clinic list and own treatments, `prices.<list>` otherwise.
{
  const p = previewPriceChange(services, lists, "gasco", raise10);
  const by = new Map(p.rows.map((r) => [r.id, r]));
  assert.deepEqual(priceWrite(by.get("fill")!, "gasco"), { "prices.gasco": 440 });
  assert.deepEqual(priceWrite(by.get("gasco-pack")!, "gasco"), { price: 990 });
  const s = previewPriceChange(services, lists, STANDARD_LIST_ID, raise10);
  assert.deepEqual(priceWrite(s.rows.find((r) => r.id === "crown")!, STANDARD_LIST_ID), { price: 1490 });
}

// Prices stored as text or junk are read as numbers, never written as NaN.
{
  const odd = [
    { id: "a", name: "a", price: "300" as unknown as number },
    { id: "b", name: "b", price: undefined as unknown as number },
  ];
  const p = previewPriceChange(odd, lists, STANDARD_LIST_ID, raise10);
  assert.equal(p.rows.find((r) => r.id === "a")?.next, 330);
  assert.equal(p.rows.find((r) => r.id === "b")?.state, "free");
  assert.ok(p.rows.every((r) => Number.isFinite(r.next)));
}

console.log("price change: all checks passed");
