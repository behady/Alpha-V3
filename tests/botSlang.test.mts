/**
 * The slang glossary: the words patients actually write ("س٦", "التلات", "بالطريق") with their
 * meaning, shared across clinics and per clinic, cleaned before they can reach the prompt.
 *
 * Run: npm run test:bot-slang
 */
import assert from "node:assert/strict";
import { sanitizeSlang } from "../src/lib/bot/slang/sanitize";
import { glossaryLines } from "../src/lib/bot/slang/glossary";
import { SLANG_SEED } from "../src/lib/bot/slang/seed";
import { readTimePreference } from "../src/lib/bot/slotPreference";
import { parseDayWord } from "../src/lib/bot/dayWords";
import { buildBotPrompt } from "../src/lib/bot/botPrompt";

function test(name: string, fn: () => void) {
  fn();
  console.log(`ok - ${name}`);
}

test("a clean entry passes, trimmed", () => {
  assert.deepEqual(sanitizeSlang({ phrase: " س٦ ", meaning: "الساعة ٦ مساءً" }), { phrase: "س٦", meaning: "الساعة ٦ مساءً" });
});

test("a meaning with a price is rejected", () => {
  assert.equal(sanitizeSlang({ phrase: "الكشف", meaning: "الكشف بـ 500 جنيه" }), null);
});

test("a phrase longer than 30 characters is rejected", () => {
  assert.equal(sanitizeSlang({ phrase: "ا".repeat(31), meaning: "حاجة" }), null);
});

test("a medicine name is rejected", () => {
  assert.equal(sanitizeSlang({ phrase: "مسكن", meaning: "بروفين" }), null);
});

test("a phone number is rejected", () => {
  assert.equal(sanitizeSlang({ phrase: "رقمي", meaning: "01012345678" }), null);
});

test("junk shapes are rejected", () => {
  assert.equal(sanitizeSlang(null), null);
  assert.equal(sanitizeSlang({ phrase: "", meaning: "x" }), null);
  assert.equal(sanitizeSlang({ phrase: "x" }), null);
});

test("the seed is clean and about 60 entries", () => {
  assert.ok(SLANG_SEED.length >= 50 && SLANG_SEED.length <= 80, String(SLANG_SEED.length));
  for (const e of SLANG_SEED) assert.ok(sanitizeSlang(e), e.phrase);
});

test("glossary: local first, removed skipped, same phrase once", () => {
  const out = glossaryLines(
    [{ phrase: "س 6", meaning: "shared" }, { phrase: "التلات", meaning: "يوم الثلاثاء" }, { phrase: "بالطريق", meaning: "جاي" }],
    [{ phrase: "س٦", meaning: "local" }],
    ["بالطريق"]
  );
  assert.equal(out, "س٦ = local\nالتلات = يوم الثلاثاء");
});

test("glossary cuts at the cap", () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ phrase: `كلمة${i}`, meaning: "معنى" }));
  assert.equal(glossaryLines(many, [], [], 3).split("\n").length, 3);
  assert.equal(glossaryLines([], [], []), "");
});

test("س٦ is 6 in the evening (pins what is there)", () => {
  assert.deepEqual(readTimePreference("س٦", { start: 12 * 60, end: 22 * 60 }), { kind: "at", minutes: 18 * 60 });
});

test("التلات الساعة ٧ is next Tuesday (pins what is there)", () => {
  assert.equal(parseDayWord("التلات الساعة ٧", "2026-12-18"), "2026-12-22");
});

test("the glossary is in the prompt only when there is one", () => {
  const base = { clinicName: "عيادة", mode: "sales", clinical: false, priceLines: "", history: [], knowledge: [], offeredSlots: [] } as never;
  const withIt = buildBotPrompt({ ...(base as object), slangGlossary: "س٦ = الساعة ٦ مساءً" } as never);
  assert.ok(withIt.includes("س٦ = الساعة ٦ مساءً"));
  assert.ok(!buildBotPrompt(base).includes("كلام المرضى"));
});
