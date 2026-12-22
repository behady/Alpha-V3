/**
 * WhatsApp weekly report: the AI part's prompt and the code that refuses anything it cannot prove.
 *
 * Run: npm run test:wa-report
 */
import assert from "node:assert/strict";
import { INSIGHT_SCHEMA, MERGE_SCHEMA, insightPrompt, maskLine, mergeInsights, mergePrompt, vetInsights, type Insights } from "../src/lib/whatsappReport/insights";
import type { ReportChat } from "../src/lib/whatsappReport/counts";

async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  console.log(`ok - ${name}`);
}

const line = (by: "patient" | "staff" | "bot", text: string, atMs = 1) => ({ by, text, atMs });
const chats: ReportChat[] = [
  { chatId: "wa_secret_111", patientId: "pat_secret_A", lines: [line("patient", "بكام الزرعة؟"), line("bot", "الزرعة تبدأ من ١٠ آلاف"), line("patient", "غالية أوي")] },
  { chatId: "wa_secret_222", patientId: "pat_secret_B", lines: [line("patient", "انتو فين؟ أنا في المنيا"), line("staff", "إحنا في المعادي بس")] },
  { chatId: "wa_secret_333", lines: [line("patient", "هو التقويم بيوجع؟ رقمي 01001234567")] },
];

await test("maskLine hides long digit runs and caps length", () => {
  assert.equal(maskLine("call 01001234567"), "call ###");
  assert.equal(maskLine("سعر ٥٠٠"), "سعر ٥٠٠");
  assert.equal(maskLine("x".repeat(500)).length, 400);
});

await test("prompt carries no chat ids, patient ids or phones", () => {
  const p = insightPrompt(chats, "عيادة تجربة");
  for (const secret of ["wa_secret_111", "pat_secret_A", "01001234567"]) assert.ok(!p.includes(secret), secret);
  assert.ok(p.includes("#1") && p.includes("#3"));
  assert.ok(p.includes("patient: بكام الزرعة؟"));
  assert.ok(p.includes("clinic: إحنا في المعادي بس"));
});

await test("schema has the four lists", () => {
  const props = (INSIGHT_SCHEMA as { properties: Record<string, unknown> }).properties;
  assert.deepEqual(Object.keys(props).sort(), ["services", "tips", "turnOffs", "worries"]);
});

await test("vetInsights maps chat numbers back to ids and keeps real patient quotes", () => {
  const out = vetInsights({
    services: [{ label: "زراعة", count: 1, chats: [1], quotes: [] }],
    worries: [{ label: "الألم", count: 1, chats: [3], quotes: [{ chat: 3, quote: "هو التقويم بيوجع؟" }] }],
    turnOffs: [{ label: "السعر", count: 1, chats: [1], quotes: [{ chat: 1, quote: "غالية أوي" }] }],
    tips: [{ text: "قول السعر من الأول", chats: [1] }],
  }, chats);
  assert.deepEqual(out.services, [{ label: "زراعة", count: 1, chatIds: ["wa_secret_111"], quotes: [] }]);
  assert.deepEqual(out.turnOffs[0].quotes, [{ chatId: "wa_secret_111", quote: "غالية أوي" }]);
  assert.deepEqual(out.tips, [{ text: "قول السعر من الأول", chatIds: ["wa_secret_111"] }]);
});

await test("a quote may contain the mask the model saw", () => {
  const out = vetInsights({ services: [], worries: [{ label: "الألم", count: 1, chats: [3], quotes: [{ chat: 3, quote: "بيوجع؟ رقمي ###" }] }], turnOffs: [], tips: [] }, chats);
  assert.equal(out.worries.length, 1);
});

await test("vetInsights drops staff-line and paraphrased quotes", () => {
  const out = vetInsights({
    services: [],
    worries: [],
    turnOffs: [
      { label: "بعيد", count: 1, chats: [2], quotes: [{ chat: 2, quote: "إحنا في المعادي بس" }] },
      { label: "السعر", count: 1, chats: [1], quotes: [{ chat: 1, quote: "السعر غالي جدا" }] },
    ],
    tips: [],
  }, chats);
  assert.deepEqual(out.turnOffs, []);
});

await test("an item left without proof is dropped, one with some proof stays", () => {
  const out = vetInsights({
    services: [{ label: "شيء", count: 2, chats: [9, 10], quotes: [] }],
    worries: [{ label: "الألم", count: 2, chats: [3], quotes: [{ chat: 3, quote: "مش موجودة" }, { chat: 3, quote: "هو التقويم بيوجع؟" }] }],
    turnOffs: [],
    tips: [{ text: "نصيحة", chats: [42] }],
  }, chats);
  assert.equal(out.services.length, 0);
  assert.equal(out.worries.length, 1);
  assert.equal(out.worries[0].quotes.length, 1);
  assert.equal(out.tips.length, 0);
});

await test("counts are capped at the chats read", () => {
  const out = vetInsights({ services: [{ label: "زراعة", count: 999, chats: [1], quotes: [] }], worries: [], turnOffs: [], tips: [] }, chats);
  assert.equal(out.services[0].count, 3);
});

await test("a tip with a price figure is dropped", () => {
  const out = vetInsights({ services: [], worries: [], turnOffs: [], tips: [{ text: "اعمل عرض الزرعة بـ ٥٠٠ جنيه", chats: [1] }, { text: "رد أسرع بالليل", chats: [2] }] }, chats);
  assert.deepEqual(out.tips.map((t) => t.text), ["رد أسرع بالليل"]);
});

await test("labels are cut to 60 characters and tips over 200 dropped", () => {
  const out = vetInsights({
    services: [{ label: "ز".repeat(80), count: 1, chats: [1], quotes: [] }],
    worries: [], turnOffs: [],
    tips: [{ text: "ن".repeat(201), chats: [1] }],
  }, chats);
  assert.equal(out.services[0].label.length, 60);
  assert.equal(out.tips.length, 0);
});

await test("lists keep the top 5 by count, tips at most 3", () => {
  const services = Array.from({ length: 7 }, (_, i) => ({ label: `خدمة ${i}`, count: (i % 3) + 1, chats: [1], quotes: [] }));
  const tips = Array.from({ length: 5 }, (_, i) => ({ text: `نصيحة ${i}`, chats: [1] }));
  const out = vetInsights({ services, worries: [], turnOffs: [], tips }, chats);
  assert.equal(out.services.length, 5);
  assert.ok(out.services.every((s, i, a) => i === 0 || a[i - 1].count >= s.count));
  assert.equal(out.tips.length, 3);
});

await test("garbage in gives empty lists", () => {
  assert.deepEqual(vetInsights(null, chats), { services: [], worries: [], turnOffs: [], tips: [] });
  assert.deepEqual(vetInsights({ services: "x", tips: [null] }, chats), { services: [], worries: [], turnOffs: [], tips: [] });
});

await test("maskLine also hides Arabic-digit and spaced phone numbers", () => {
  assert.equal(maskLine("رقمي ٠١٠٠١٢٣٤٥٦٧"), "رقمي ###");
  assert.equal(maskLine("010 0123 4567 كلمني"), "### كلمني");
});

// --- a month: read in parts, then one merged answer -----------------------------------------
const partA: Insights = {
  services: [{ label: "زراعة", count: 30, chatIds: ["a1", "a2"], quotes: [] }],
  worries: [{ label: "السعر", count: 20, chatIds: ["a1"], quotes: [{ chatId: "a1", quote: "غالية أوي" }] }],
  turnOffs: [],
  tips: [{ text: "قول السعر من الأول", chatIds: ["a1"] }],
};
const partB: Insights = {
  services: [{ label: "زرع أسنان", count: 25, chatIds: ["b1"], quotes: [] }, { label: "تقويم", count: 10, chatIds: ["b2"], quotes: [] }],
  worries: [{ label: "الأسعار", count: 15, chatIds: ["b1"], quotes: [{ chatId: "b1", quote: "بكام؟" }] }],
  turnOffs: [{ label: "بعيد", count: 5, chatIds: ["b3"], quotes: [{ chatId: "b3", quote: "أنا في المنيا" }] }],
  tips: [],
};

await test("month: chunk prompt says it is part of a month", () => {
  const p = insightPrompt(chats, "عيادة تجربة", "part 2 of 4 of one month");
  assert.ok(p.includes("part 2 of 4 of one month"));
  assert.ok(!p.includes("one week of WhatsApp"));
});

await test("month: merge prompt shows numbered items with counts and quotes, no chat ids", () => {
  const p = mergePrompt([partA, partB]);
  assert.ok(p.includes("زراعة") && p.includes("زرع أسنان") && p.includes("غالية أوي"));
  for (const id of ["a1", "b1", "b3"]) assert.ok(!new RegExp(`\\b${id}\\b`).test(p), id);
  const props = (MERGE_SCHEMA as { properties: Record<string, unknown> }).properties;
  assert.deepEqual(Object.keys(props).sort(), ["services", "tips", "turnOffs", "worries"]);
});

await test("month: merged counts are summed in code, quotes and chats come from the parts", () => {
  // Numbering is one list across parts: services 1 زراعة, 2 زرع أسنان, 3 تقويم; worries 1, 2; turnOffs 1; tips 1.
  const merged = mergeInsights(
    {
      services: [{ label: "زراعة الأسنان", from: [1, 2] }, { label: "تقويم", from: [3] }, { label: "مخترع", from: [99] }],
      worries: [{ label: "السعر", from: [1, 2] }],
      turnOffs: [{ label: "بعيد", from: [1] }],
      tips: [{ text: "قول سعر الزراعة من أول رسالة", from: { services: [1], worries: [1, 2] } }, { text: "خصم ٥٠٠ جنيه", from: { worries: [1] } }],
    },
    [partA, partB],
  );
  assert.deepEqual(merged.services.map((x) => [x.label, x.count]), [["زراعة الأسنان", 55], ["تقويم", 10]]);
  assert.deepEqual(merged.services[0].chatIds.sort(), ["a1", "a2", "b1"]);
  assert.deepEqual(merged.worries[0].quotes, [{ chatId: "a1", quote: "غالية أوي" }, { chatId: "b1", quote: "بكام؟" }]);
  assert.equal(merged.worries[0].count, 35);
  assert.equal(merged.turnOffs[0].count, 5);
  assert.deepEqual(merged.tips.map((t) => t.text), ["قول سعر الزراعة من أول رسالة"], "a tip with money figures is dropped");
  assert.deepEqual(merged.tips[0].chatIds.sort(), ["a1", "a2", "b1"]);
});

await test("month: with no merge answer, the same labels are added up in code", () => {
  const merged = mergeInsights(null, [partA, { ...partB, services: [{ label: "زراعة", count: 5, chatIds: ["b9"], quotes: [] }] }]);
  assert.deepEqual(merged.services.map((x) => [x.label, x.count]), [["زراعة", 35]]);
  assert.equal(merged.worries.length, 2);
  assert.deepEqual(merged.tips.map((t) => t.text), ["قول السعر من الأول"]);
});

await test("month: the same sentence from two chats is shown once", () => {
  const a: Insights = { services: [], worries: [{ label: "السعر", count: 2, chatIds: ["a1"], quotes: [{ chatId: "a1", quote: "غالية أوي" }] }], turnOffs: [], tips: [] };
  const b: Insights = { services: [], worries: [{ label: "السعر", count: 3, chatIds: ["b1", "b2"], quotes: [{ chatId: "b1", quote: "غالية أوي" }, { chatId: "b2", quote: "مش معايا" }] }], turnOffs: [], tips: [] };
  const merged = mergeInsights(null, [a, b]);
  assert.deepEqual(merged.worries[0].quotes.map((q) => q.quote), ["غالية أوي", "مش معايا"]);
});
