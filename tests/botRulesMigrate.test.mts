/**
 * The switch-over: a clinic's five old instruction places become one draft of the Bot rules page,
 * and a switched clinic can go back within 30 days.
 *
 * Run: npm run test:bot-rules-migrate
 */
import assert from "node:assert/strict";
import { canUndoSwitch, draftFromOld, markReplay, UNDO_DAYS } from "../src/lib/bot/rules/migrateDraft";

async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  console.log(`ok - ${name}`);
}

const TODAY = "2026-12-19";
const LAYER = {
  rules: ["رحب بالمريض باسمه", "اعرض الكشف", "اسأل عن المنطقة"],
  handoffWhen: ["المريض عايز يكلم الدكتور", "شكوى من العلاج"],
  neverSay: [],
  promptSection: "",
};
const old = (over: Record<string, unknown> = {}) => ({
  facts: { offersUntil: "2027-01-15" },
  brief: { tone: "formal" as const, prices: "consult" as const, focus: "اعرض الكشف", neverSay: "ارخص عيادة، مجاني", handoffWhen: "شكوى" },
  coaching: "عرض تبييض الأسنان بـ 1000 جنيه لحد آخر الشهر\nممنوع تقول خصم",
  layer: LAYER,
  ...over,
});

const calls: string[] = [];
const split = async (text: string) => {
  calls.push(text);
  return { offers: [{ text: "تبييض الأسنان بالليزر", price: "1000 جنيه" }], alwaysDo: ["اعرض الكشف"], neverSay: ["خصم"] };
};

await test("tone, prices and the brief's lines are carried", async () => {
  const { rules } = await draftFromOld(old(), split, TODAY);
  assert.equal(rules.tone, "formal");
  assert.equal(rules.prices, "consult");
  assert.equal(rules.alwaysDo[0], "اعرض الكشف", "the focus comes first");
  assert.deepEqual(rules.neverSay.slice(0, 2), ["ارخص عيادة", "مجاني"]);
  assert.ok(rules.neverSay.includes("خصم"));
  assert.deepEqual(rules.handoffWhen, ["شكوى"]);
});

await test("a line in two places is kept once", async () => {
  const { rules } = await draftFromOld(old(), split, TODAY);
  assert.equal(rules.alwaysDo.filter((l) => l === "اعرض الكشف").length, 1);
  assert.ok(rules.alwaysDo.includes("رحب بالمريض باسمه"));
});

await test("the offer is carried with its end date", async () => {
  const { rules, flags } = await draftFromOld(old(), split, TODAY);
  assert.deepEqual(rules.offers.map((o) => [o.text, o.price, o.endsOn]), [["تبييض الأسنان بالليزر", "1000 جنيه", "2027-01-15"]]);
  assert.ok(!flags.includes("offer_end_guessed"));
});

await test("the learned hand-off lines are not carried; they are listed for the owner", async () => {
  const { rules, flags } = await draftFromOld(old(), split, TODAY);
  for (const line of LAYER.handoffWhen) {
    assert.ok(!rules.handoffWhen.includes(line));
    assert.ok(flags.some((f) => f.includes(line)), line);
  }
});

await test("an offer whose end already passed is kept and flagged", async () => {
  const { rules, flags } = await draftFromOld(old({ facts: { offersUntil: "2026-11-29" } }), split, TODAY);
  assert.equal(rules.offers[0].endsOn, "2026-11-29");
  assert.ok(flags.includes("offer_already_ended"));
});

await test("an offer with no end date gets 30 days and a flag", async () => {
  const { rules, flags } = await draftFromOld(old({ facts: {} }), split, TODAY);
  assert.equal(rules.offers[0].endsOn, "2027-01-18");
  assert.ok(flags.includes("offer_end_guessed"));
});

await test("no coaching: no model call", async () => {
  const before = calls.length;
  await draftFromOld(old({ coaching: "  " }), split, TODAY);
  assert.equal(calls.length, before);
});

await test("undo is allowed for 30 days, not after", () => {
  const switched = Date.UTC(2026, 11, 1);
  assert.equal(UNDO_DAYS, 30);
  assert.equal(canUndoSwitch(switched, switched + 29 * 86_400_000), true);
  assert.equal(canUndoSwitch(switched, switched + 31 * 86_400_000), false);
  assert.equal(canUndoSwitch(undefined, switched), false);
});

await test("replay marks: same, better when the old one handed off, else check", () => {
  assert.equal(markReplay({ text: "أهلا بحضرتك", handoff: false }, { text: "أهلا  بحضرتك", handoff: false }), "same");
  assert.equal(markReplay({ text: "هحولك للفريق", handoff: true }, { text: "العنوان في الهرم", handoff: false }), "better");
  assert.equal(markReplay({ text: "العنوان في الهرم", handoff: false }, { text: "احنا في الهرم", handoff: false }), "check");
});
