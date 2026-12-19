/**
 * WhatsApp weekly report: the AI part's prompt and the code that refuses anything it cannot prove.
 *
 * Run: npm run test:wa-report
 */
import assert from "node:assert/strict";
import { INSIGHT_SCHEMA, insightPrompt, maskLine, vetInsights } from "../src/lib/whatsappReport/insights";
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
