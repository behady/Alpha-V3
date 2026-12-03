/**
 * The insurance reader's Claude backup: the answer form and the right-to-left number fix.
 *
 *   npx tsx tests/insuranceClaudeRead.test.mts
 */
import assert from "node:assert/strict";
import { claudeCanRead, fixFlippedApprovalNumber, geminiToJsonSchema } from "../src/lib/server/insuranceClaudeRead";
import { readerFor } from "../src/lib/insurance/formats";

let passed = 0;
const eq = (a: unknown, b: unknown, m: string) => { assert.deepEqual(a, b, m); passed++; };

eq(fixFlippedApprovalNumber("0015218308/1C"), "C0015218308/1", "letter moved back to the front");
eq(fixFlippedApprovalNumber("C0015218308/1"), "C0015218308/1", "a right number is untouched");
eq(fixFlippedApprovalNumber("D7083045"), "D7083045", "MetLife shape untouched");
eq(fixFlippedApprovalNumber("12345"), "12345", "short numbers untouched");

eq(geminiToJsonSchema({ type: "STRING", nullable: true }), { type: ["string", "null"] }, "nullable becomes a null union");
eq(geminiToJsonSchema({ type: "OBJECT", properties: { a: { type: "NUMBER" } }, required: ["a"] }),
  { type: "object", properties: { a: { type: "number" } }, required: ["a"] }, "objects keep their fields");

// Every insurer's answer form converts, with no Gemini-only words left in it.
for (const f of ["metlife", "nextcare", "axa"] as const) {
  const js = JSON.stringify(geminiToJsonSchema(readerFor(f).schema as never));
  eq(/"nullable"|"OBJECT"|"STRING"|"NUMBER"|"ARRAY"/.test(js), false, `${f}: plain JSON Schema`);
}

eq(claudeCanRead("application/pdf", 7_000_000), true, "PDFs go");
eq(claudeCanRead("image/jpeg", 2_000_000), true, "normal photos go");
eq(claudeCanRead("image/jpeg", 4_500_000), false, "photos over Claude's limit stay with Google");
eq(claudeCanRead("image/heic", 1_000_000), false, "HEIC cannot be sent");

console.log(`insuranceClaudeRead: ${passed} checks passed`);
