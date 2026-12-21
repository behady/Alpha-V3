/**
 * The owner's rules, checked in code on every reply: never-say phrases and ended offers are found,
 * and a reply that keeps breaking one is trimmed to its clean sentences instead of being handed
 * to the desk — unless nothing worth sending is left.
 *
 * Run: npm run test:bot-rule-check
 */
import assert from "node:assert/strict";
import { ruleViolations, trimViolating } from "../src/lib/bot/rules/ruleCheck";

function test(name: string, fn: () => void) {
  fn();
  console.log(`ok - ${name}`);
}

const opts = { neverSay: ["ارخص عيادة"], ended: [{ id: "o", text: "تبييض الأسنان بالليزر", price: "1000 جنيه", endsOn: "2026-11-29" }] };

test("a never-say phrase is found through alef spelling", () => {
  assert.deepEqual(ruleViolations("احنا أرخص عيادة في المنطقة", opts).map((v) => v.rule), ["never_say"]);
});

test("an ended offer is found by its price in Arabic digits", () => {
  const v = ruleViolations("التبييض بـ ١٠٠٠ جنيه بس", opts);
  assert.deepEqual(v.map((x) => x.rule), ["ended_offer"]);
});

test("an ended offer is found by its text", () => {
  assert.deepEqual(ruleViolations("عندنا تبييض الاسنان بالليزر جلسة واحدة", opts).map((v) => v.rule), ["ended_offer"]);
});

test("a price that only contains the offer's digits is not a hit", () => {
  assert.deepEqual(ruleViolations("الحشو بـ 10000 جنيه", opts), []);
});

test("a clean reply has no violations", () => {
  assert.deepEqual(ruleViolations("أهلا بحضرتك، العنوان في حدائق الأهرام", opts), []);
});

test("trim keeps the clean sentences", () => {
  assert.equal(trimViolating("أهلا بحضرتك. احنا ارخص عيادة. العنوان في الهرم.", opts), "أهلا بحضرتك. العنوان في الهرم.");
});

test("trim keeps line breaks between clean lines", () => {
  assert.equal(trimViolating("أهلا بحضرتك\nاحنا ارخص عيادة\nتحب نحجزلك امتى؟", opts), "أهلا بحضرتك\nتحب نحجزلك امتى؟");
});

test("trim gives null when everything breaks a rule", () => {
  assert.equal(trimViolating("احنا ارخص عيادة", opts), null);
});

test("trim gives null when only a greeting is left", () => {
  assert.equal(trimViolating("أهلا بحضرتك! احنا ارخص عيادة", opts), null);
  assert.equal(trimViolating("أهلا وسهلا 🌷\nالتبييض بـ 1000 جنيه", opts), null);
});

test("trim of a clean reply returns it unchanged", () => {
  assert.equal(trimViolating("العنوان في الهرم.", opts), "العنوان في الهرم.");
});
