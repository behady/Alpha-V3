/**
 * The weekly learner: suggestion cards and slang from the week's chats, vetted in code so a
 * patient's wish never becomes a clinic fact and a rejected card never comes back.
 *
 * Run: npm run test:bot-learn
 */
import assert from "node:assert/strict";
import { fingerprintOf, vetCards, type Card } from "../src/lib/bot/learn/cards";
import { runWeeklyLearning, type LearnDeps } from "../src/lib/bot/learn/weekly";
import type { JsonModel } from "../src/lib/botPro/onboarding/jsonModel";
import type { BotRules } from "../src/lib/bot/rules/types";
import type { SlangEntry } from "../src/lib/bot/slang/types";

async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  console.log(`ok - ${name}`);
}

const RULES: BotRules = { offers: [], alwaysDo: ["رحب بالمريض باسمه"], neverSay: ["ارخص عيادة"], handoffWhen: [], tone: "warm", prices: "ranges" };

const CHATS = [
  {
    chatId: "c1",
    lines: [
      { by: "patient" as const, text: "ياريت يكون عندكم فرع في مدينة نصر" },
      { by: "staff" as const, text: "احنا فاتحين يوم الجمعة من بعد الصلاة" },
    ],
  },
];

const ctx = (over: Partial<{ rejected: Set<string>; open: Set<string> }> = {}) => ({
  rules: RULES,
  rejected: over.rejected ?? new Set<string>(),
  open: over.open ?? new Set<string>(),
  chats: CHATS,
});

const factFromPatient = { kind: "fact", box: "facts.branches", text: "عندنا فرع في مدينة نصر", proof: [{ chatId: "c1", quote: "فرع في مدينة نصر", by: "patient" }] };
const factFromStaff = { kind: "fact", box: "facts.hours", text: "فاتحين يوم الجمعة بعد الصلاة", proof: [{ chatId: "c1", quote: "فاتحين يوم الجمعة", by: "staff" }] };
const rule = (text: string) => ({ kind: "rule", box: "alwaysDo", text, proof: [{ chatId: "c1", quote: "فاتحين يوم الجمعة", by: "staff" }] });

await test("a fact proved only by a patient is dropped; with a staff quote it is kept", () => {
  assert.deepEqual(vetCards({ cards: [factFromPatient] }, ctx()), []);
  const kept = vetCards({ cards: [factFromStaff] }, ctx());
  assert.equal(kept.length, 1);
  assert.equal(kept[0].fingerprint, fingerprintOf("fact", factFromStaff.text));
});

await test("a quote that is not in that speaker's real words is dropped", () => {
  const fake = { ...factFromStaff, proof: [{ chatId: "c1", quote: "فاتحين ٢٤ ساعة", by: "staff" }] };
  assert.deepEqual(vetCards({ cards: [fake] }, ctx()), []);
  const wrongSpeaker = { ...factFromStaff, proof: [{ chatId: "c1", quote: "فرع في مدينة نصر", by: "staff" }] };
  assert.deepEqual(vetCards({ cards: [wrongSpeaker] }, ctx()), []);
});

await test("a rejected or already open card is not offered again", () => {
  const fp = fingerprintOf("fact", factFromStaff.text);
  assert.deepEqual(vetCards({ cards: [factFromStaff] }, ctx({ rejected: new Set([fp]) })), []);
  assert.deepEqual(vetCards({ cards: [factFromStaff] }, ctx({ open: new Set([fp]) })), []);
});

await test("at most 10 cards", () => {
  const many = Array.from({ length: 14 }, (_, i) => rule(`اسأل المريض عن المنطقة رقم ${"ابجدهوزحطيكلمن"[i]}`));
  assert.equal(vetCards({ cards: many }, ctx()).length, 10);
});

await test("a rule with a price is dropped", () => {
  assert.deepEqual(vetCards({ cards: [rule("قول إن الكشف بـ 300")] }, ctx()), []);
});

await test("a line already in its box is dropped; one that uses a never-say phrase is marked", () => {
  assert.deepEqual(vetCards({ cards: [rule("رحب بالمريض باسمه")] }, ctx()), []);
  const [c] = vetCards({ cards: [rule("قول احنا ارخص عيادة في المنطقة")] }, ctx());
  assert.equal(c.clashesWith, "ارخص عيادة");
});

await test("a question card keeps 2-4 answers and never an answer of its own", () => {
  const q = { kind: "question", box: "alwaysDo", text: "بتشتغلوا يوم الجمعة؟", answers: ["أيوة", "لا"], proof: [{ chatId: "c1", quote: "فاتحين يوم الجمعة", by: "staff" }] };
  const [c] = vetCards({ cards: [q] }, ctx());
  assert.deepEqual(c.answers, ["أيوة", "لا"]);
  assert.deepEqual(vetCards({ cards: [{ ...q, answers: ["أيوة"] }] }, ctx()), []);
});

function fakeModel(replies: unknown[]): JsonModel & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async generate(prompt) {
      calls.push(prompt);
      return { json: replies.shift() ?? {}, usage: { inTok: 10, outTok: 5 } };
    },
  };
}

function deps(model: JsonModel, over: Partial<{ chats: typeof CHATS; misses: Array<{ id: string; text: string; reason: string; audience?: string }> }> = {}) {
  const written = { cards: [] as Card[], slang: [] as SlangEntry[], tags: [] as Array<{ id: string; audience: string }> };
  const d: LearnDeps = {
    model,
    sinceMs: 0,
    read: {
      chats: async () => over.chats ?? CHATS,
      misses: async () => over.misses ?? [],
      feedback: async () => [],
      rules: async () => RULES,
      rejected: async () => new Set(),
      open: async () => new Set(),
    },
    write: {
      cards: async (c) => void written.cards.push(...c),
      slang: async (e) => void written.slang.push(...e),
      audience: async (t) => void written.tags.push(...t),
    },
  };
  return { d, written };
}

await test("slang is written when clean, never with a price", async () => {
  const model = fakeModel([{ cards: [], slang: [{ phrase: "س٦", meaning: "الساعة ٦" }, { phrase: "الكشف", meaning: "بـ 300 جنيه" }], handoffTopics: [] }]);
  const { d, written } = deps(model);
  const r = await runWeeklyLearning(d);
  assert.deepEqual(written.slang, [{ phrase: "س٦", meaning: "الساعة ٦" }]);
  assert.equal(r.slang, 1);
});

await test("only untagged misses go to the tagging call; tags are written", async () => {
  const misses = [
    { id: "m1", text: "عايز اشتغل عندكم", reason: "ai_unsure" },
    { id: "m2", text: "التلات س٦", reason: "ai_unsure", audience: "patient" },
  ];
  const model = fakeModel([{ tags: [{ id: "m1", audience: "not_patient" }, { id: "m2", audience: "not_patient" }] }, { cards: [], slang: [], handoffTopics: [] }]);
  const { d, written } = deps(model, { misses });
  const r = await runWeeklyLearning(d);
  assert.ok(model.calls[0].includes("عايز اشتغل عندكم"));
  assert.ok(!model.calls[0].includes("التلات س٦"));
  assert.deepEqual(written.tags, [{ id: "m1", audience: "not_patient" }]);
  assert.equal(r.tagged, 1);
  assert.ok(model.calls[1].includes("التلات س٦"));
  assert.ok(!model.calls[1].includes("عايز اشتغل عندكم"));
});

await test("the top 3 hand-off topics become hand-off cards", async () => {
  const topic = (n: number, text: string) => ({ topic: `موضوع ${n}`, chats: n, answer: text, box: "alwaysDo", proof: [{ chatId: "c1", quote: "فاتحين يوم الجمعة", by: "staff" }] });
  const model = fakeModel([{ cards: [], slang: [], handoffTopics: [topic(2, "قول المواعيد يوم الجمعة"), topic(9, "ابعت اللوكيشن لو سأل فين"), topic(5, "اعرض الحجز لو سأل عن التقسيط"), topic(7, "قول إننا بنقبل الكارت")] }]);
  const { d, written } = deps(model);
  await runWeeklyLearning(d);
  assert.deepEqual(written.cards.map((c) => c.kind), ["handoff_answer", "handoff_answer", "handoff_answer"]);
  assert.ok(written.cards[0].text.includes("اللوكيشن"));
});

await test("no chats and no misses: no model call at all", async () => {
  const model = fakeModel([]);
  const { d } = deps(model, { chats: [], misses: [] });
  const r = await runWeeklyLearning(d);
  assert.equal(model.calls.length, 0);
  assert.deepEqual(r, { cards: 0, slang: 0, tagged: 0, usage: { inTok: 0, outTok: 0 } });
});

const { missAudience } = await import("../src/lib/bot/learn/notPatient");

await test("suppliers and job seekers are tagged when the miss is written; patients are left for the learner", () => {
  assert.equal(missAudience("انا مندوب شركة ادوات اسنان"), "not_patient");
  assert.equal(missAudience("في فرصة شغل عندكم؟ معايا CV"), "not_patient");
  assert.equal(missAudience("التلات س٦ ينفع؟"), undefined);
});
