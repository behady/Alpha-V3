/**
 * The insurance reader's Claude backup: the answer form and the right-to-left number fix.
 *
 *   npx tsx tests/insuranceClaudeRead.test.mts
 */
import assert from "node:assert/strict";
import sharp from "sharp";
import { claudeCanRead, fixFlippedApprovalNumber, geminiToJsonSchema, prepareForClaude } from "../src/lib/server/insuranceClaudeRead";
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

// A big phone photo is shrunk under Claude's limit; HEIC is left to Google.
{
  const noise = Buffer.alloc(3000 * 3000 * 3);
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) >>> 24;
  const big = await sharp(noise, { raw: { width: 3000, height: 3000, channels: 3 } }).jpeg({ quality: 100 }).toBuffer();
  eq(big.length > 3_700_000, true, "the sample photo is over the limit");
  const out = await prepareForClaude(big, "image/jpeg");
  eq(!!out && out.data.length <= 3_700_000 && out.contentType === "image/jpeg", true, "big photo shrunk under the limit");
  eq(await prepareForClaude(Buffer.from("x"), "image/heic"), null, "HEIC stays with Google");
  const pdf = Buffer.from("%PDF-1.4");
  eq((await prepareForClaude(pdf, "application/pdf"))?.data, pdf, "PDF sent as it is");
}

console.log(`insuranceClaudeRead: ${passed} checks passed`);
