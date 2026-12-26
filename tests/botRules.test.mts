/**
 * The Bot rules model: limits, Cairo-dated offers.
 *
 * Run: npm run test:bot-rules
 */
import assert from "node:assert/strict";
import { cleanRules, RULE_LIMITS } from "../src/lib/bot/rules/types";
import { activeOffers, activeOffersText, cairoTodayKey, endedOffers } from "../src/lib/bot/rules/activeOffers";

function test(name: string, fn: () => void) {
  fn();
  console.log(`ok - ${name}`);
}

function hasUndefined(v: unknown): boolean {
  if (v === undefined) return true;
  if (Array.isArray(v)) return v.some(hasUndefined);
  if (v && typeof v === "object") return Object.values(v).some(hasUndefined);
  return false;
}

test("cleanRules caps alwaysDo at 15 and reports the 16th", () => {
  const lines = Array.from({ length: 16 }, (_, i) => `قاعدة رقم ${i + 1}`);
  const { rules, overflow } = cleanRules({ alwaysDo: lines });
  assert.equal(rules.alwaysDo.length, RULE_LIMITS.alwaysDo.n);
  assert.deepEqual(overflow, ["قاعدة رقم 16"]);
});

test("cleanRules drops an over-long never-say phrase and reports it", () => {
  const long = "ك".repeat(130);
  const { rules, overflow } = cleanRules({ neverSay: [long, "ارخص عيادة"] });
  assert.deepEqual(rules.neverSay, ["ارخص عيادة"]);
  assert.deepEqual(overflow, [long]);
});

test("cleanRules trims and dedupes", () => {
  const { rules } = cleanRules({ alwaysDo: ["  رحب بالمريض ", "رحب بالمريض", ""] });
  assert.deepEqual(rules.alwaysDo, ["رحب بالمريض"]);
});

test("cleanRules(null) gives the empty defaults", () => {
  const { rules, overflow } = cleanRules(null);
  assert.deepEqual(rules, { offers: [], alwaysDo: [], neverSay: [], handoffWhen: [], tone: "warm", prices: "ranges" });
  assert.deepEqual(overflow, []);
});

test("cleanRules never leaves undefined anywhere", () => {
  const { rules } = cleanRules({
    offers: [{ text: "تبييض", endsOn: "2026-12-20" }, { text: "", endsOn: "2026-12-20" }, { text: "x", endsOn: "bad" }],
    tone: "formal",
    prices: "nonsense",
    updatedBy: undefined,
  });
  assert.equal(hasUndefined(rules), false);
  assert.equal(rules.offers.length, 1);
  assert.ok(rules.offers[0].id);
  assert.equal(rules.tone, "formal");
  assert.equal(rules.prices, "ranges");
});

test("cleanRules caps offers at 5", () => {
  const offers = Array.from({ length: 6 }, (_, i) => ({ text: `عرض ${i}`, endsOn: "2027-01-01" }));
  const { rules, overflow } = cleanRules({ offers });
  assert.equal(rules.offers.length, RULE_LIMITS.offers);
  assert.deepEqual(overflow, ["عرض 5"]);
});

const offer = { id: "o1", text: "تبييض بالليزر", price: "1000 جنيه", endsOn: "2026-12-20" };
const rulesWith = (offers: typeof offer[]) => ({ ...cleanRules(null).rules, offers });

test("an offer is active on its end date and gone the day after", () => {
  assert.equal(activeOffers(rulesWith([offer]), "2026-12-20").length, 1);
  assert.equal(activeOffers(rulesWith([offer]), "2026-12-21").length, 0);
  assert.equal(endedOffers(rulesWith([offer]), "2026-12-21").length, 1);
  assert.equal(endedOffers(rulesWith([offer]), "2026-12-20").length, 0);
});

test("cairoTodayKey uses Cairo time, not UTC", () => {
  assert.equal(cairoTodayKey(new Date("2026-12-20T22:30:00Z")), "2026-12-21");
  assert.equal(cairoTodayKey(new Date("2026-12-20T21:30:00Z")), "2026-12-20");
});

test("activeOffersText joins offers with their end day and leaves out a missing price", () => {
  const two = rulesWith([offer, { id: "o2", text: "كشف مجاني", endsOn: "2026-12-31" } as typeof offer]);
  assert.equal(activeOffersText(two, "2026-12-19"), "تبييض بالليزر — 1000 جنيه (العرض ساري لحد 20 ديسمبر)\nكشف مجاني (العرض ساري لحد 31 ديسمبر)");
});
