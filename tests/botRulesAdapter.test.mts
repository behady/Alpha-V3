/**
 * One adapter feeds both brains from the Bot rules page — and does nothing for a clinic that has
 * not switched.
 *
 * Run: npm run test:bot-rules-adapter
 */
import assert from "node:assert/strict";
import { effectiveBotSettings, rulesCoachingText } from "../src/lib/bot/rules/effective";
import { cleanRules } from "../src/lib/bot/rules/types";
import { buildBotPrompt } from "../src/lib/bot/botPrompt";
import type { BotBrief, BotFacts } from "../src/types/whatsapp";

function test(name: string, fn: () => void) {
  fn();
  console.log(`ok - ${name}`);
}

const facts: BotFacts = { payment: "كاش وفيزا", offers: "خصم قديم", offersUntil: "2026-11-29" };
const brief: BotBrief = { tone: "formal", neverSay: "اسماء الدكاترة" };
const coaching = "ابعت ٣ رسايل";
const { rules } = cleanRules({
  offers: [
    { id: "a", text: "تبييض بالليزر", price: "1000 جنيه", endsOn: "2026-12-31", welcome: ["أهلا بحضرتك", "العنوان"] },
    { id: "b", text: "عرض خلص", endsOn: "2026-12-01" },
  ],
  alwaysDo: ["اسأل عن اليوم المناسب"],
  neverSay: ["ارخص عيادة"],
  handoffWhen: ["لو المريض اشتكى"],
  tone: "formal",
  prices: "exact",
});

test("not live: everything comes back as it was", () => {
  const out = effectiveBotSettings({ facts, brief, coaching, rules, live: false, todayKey: "2026-12-19" });
  assert.equal(out.facts, facts);
  assert.equal(out.brief, brief);
  assert.equal(out.coaching, coaching);
  assert.equal(out.layer, null);
  assert.equal(out.rules, null);
  assert.deepEqual(out.welcomeOffers, []);
});

test("not live: the prompt is byte-identical", () => {
  const out = effectiveBotSettings({ facts, brief, coaching, rules, live: false, todayKey: "2026-12-19" });
  const base = { clinicName: "عيادة", mode: "sales" as const, clinical: false, priceLines: "تبييض: 1000", history: [], knowledge: [], offeredSlots: [] };
  const a = buildBotPrompt({ ...base, facts, brief, coaching } as never);
  const b = buildBotPrompt({ ...base, facts: out.facts, brief: out.brief, coaching: out.coaching } as never);
  assert.equal(a, b);
});

test("live with no rules doc: nothing changes", () => {
  const out = effectiveBotSettings({ facts, brief, coaching, rules: null, live: true, todayKey: "2026-12-19" });
  assert.equal(out.coaching, coaching);
  assert.equal(out.rules, null);
});

test("live: old coaching and brief text are gone, the rules take their place", () => {
  const out = effectiveBotSettings({ facts, brief, coaching, rules, live: true, todayKey: "2026-12-19" });
  assert.equal(out.coaching, rulesCoachingText(rules));
  assert.ok(!out.coaching.includes("ابعت ٣ رسايل"));
  assert.equal(out.brief.tone, "formal");
  assert.equal(out.brief.prices, "exact");
  assert.equal(out.brief.neverSay, undefined);
  assert.deepEqual(out.layer?.neverSay, ["ارخص عيادة"]);
  assert.deepEqual(out.layer?.rules, ["اسأل عن اليوم المناسب"]);
  assert.deepEqual(out.layer?.handoffWhen, ["لو المريض اشتكى"]);
  assert.equal(out.rules, rules);
});

test("live: only running offers reach the facts, and the old end date is dropped", () => {
  const out = effectiveBotSettings({ facts, brief, coaching, rules, live: true, todayKey: "2026-12-19" });
  assert.equal(out.facts.offers, "تبييض بالليزر — 1000 جنيه (العرض ساري لحد 31 ديسمبر)");
  assert.equal("offersUntil" in out.facts, false);
  assert.equal(out.facts.payment, "كاش وفيزا");
  assert.deepEqual(out.welcomeOffers, [{ text: "تبييض بالليزر", price: "1000 جنيه", welcome: ["أهلا بحضرتك", "العنوان"] }]);
});

test("live, every offer ended: no offers fact and no welcome", () => {
  const out = effectiveBotSettings({ facts, brief, coaching, rules, live: true, todayKey: "2027-01-05" });
  assert.equal("offers" in out.facts, false);
  assert.deepEqual(out.welcomeOffers, []);
});

test("warm tone maps to the friendly brief (no tone key)", () => {
  const out = effectiveBotSettings({ facts, brief, coaching, rules: { ...rules, tone: "warm", prices: "ranges" }, live: true, todayKey: "2026-12-19" });
  assert.deepEqual(out.brief, {});
});

test("rulesCoachingText lists the three boxes under their headings", () => {
  const text = rulesCoachingText(rules);
  assert.ok(text.includes("- اسأل عن اليوم المناسب"));
  assert.ok(text.includes("- ارخص عيادة"));
  assert.ok(text.includes("- لو المريض اشتكى"));
  assert.equal(rulesCoachingText(cleanRules(null).rules), "");
});
