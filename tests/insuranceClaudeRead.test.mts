/**
 * The insurance reader's Claude backup: the answer form and the right-to-left number fix.
 *
 *   npx tsx tests/insuranceClaudeRead.test.mts
 */
import assert from "node:assert/strict";
import sharp from "sharp";
import {
  claudeCanRead,
  fixFlippedApprovalNumber,
  forcesToolChoice,
  geminiToJsonSchema,
  INSURANCE_BACKUP_MODEL,
  insuranceReadModel,
  prepareForClaude,
} from "../src/lib/server/insuranceClaudeRead";
import { readerFor } from "../src/lib/insurance/formats";
import { linesPlace, RAW_ANSWER_CAP, readRecordFor, shouldRereadForLines } from "../src/lib/insurance/modelAnswer";

let passed = 0;
const eq = (a: unknown, b: unknown, m: string) => { assert.deepEqual(a, b, m); passed++; };

eq(fixFlippedApprovalNumber("0015218308/1C"), "C0015218308/1", "letter moved back to the front");
eq(fixFlippedApprovalNumber("C0015218308/1"), "C0015218308/1", "a right number is untouched");
eq(fixFlippedApprovalNumber("D7083045"), "D7083045", "MetLife shape untouched");
eq(fixFlippedApprovalNumber("12345"), "12345", "short numbers untouched");

eq(geminiToJsonSchema({ type: "STRING", nullable: true }), { type: ["string", "null"] }, "nullable becomes a null union");
eq(geminiToJsonSchema({ type: "OBJECT", properties: { a: { type: "NUMBER" } }, required: ["a"] }),
  { type: "object", properties: { a: { type: "number" } }, required: ["a"], additionalProperties: false }, "objects keep their fields and take no others");
eq(geminiToJsonSchema({ type: "ARRAY", items: { type: "OBJECT", properties: { b: { type: "STRING" } } } }),
  { type: "array", items: { type: "object", properties: { b: { type: "string" } }, additionalProperties: false } }, "rows take no other fields either");

// The model: Sonnet by default, the env can name another; Haiku is the backup.
eq(insuranceReadModel({}), "claude-sonnet-5-5", "Sonnet reads every paper");
eq(insuranceReadModel({ INSURANCE_READ_MODEL: "  claude-haiku-5-5 " }), "claude-haiku-5-5", "the env flips it back without a code change");
eq(insuranceReadModel({ INSURANCE_READ_MODEL: "  " }), "claude-sonnet-5-5", "a blank env is ignored");
eq(INSURANCE_BACKUP_MODEL, "claude-haiku-5-5", "Haiku is the backup");
// Sonnet 5.5 refuses a forced tool with a 400 on every request; Haiku takes it.
eq(forcesToolChoice("claude-haiku-5-5"), true, "Haiku: forced tool");
eq(forcesToolChoice("claude-sonnet-5-5"), false, "Sonnet: tool offered, not forced");
eq(forcesToolChoice("claude-opus-5-5"), false, "anything else: not forced");

// Where the rows sat in the raw answer.
eq(linesPlace({ header: {}, lines: [{}] }), "root", "rows at the root");
eq(linesPlace({ header: { lines: [{}] } }), "header", "rows inside the header");
eq(linesPlace({ header: { lines: [] }, lines: [] }), "missing", "no rows");
eq(linesPlace(null), "missing", "no answer");

// A paper with no rows is read once more, only while a whole reading still fits.
eq(shouldRereadForLines(0, 60_000, 40_000), true, "no rows, time left: read again");
eq(shouldRereadForLines(0, 30_000, 40_000), false, "no rows, no time: answer as it is");
eq(shouldRereadForLines(3, 90_000, 40_000), false, "rows: never read again");

// What is kept of the raw answer: JSON text, capped, never an undefined field.
eq(readRecordFor("claude-sonnet-5-5", 1, { header: { a: 1 }, lines: [] }), { model: "claude-sonnet-5-5", attempts: 1, raw: '{"header":{"a":1},"lines":[]}' }, "short answer kept whole");
{
  const big = readRecordFor("m", 2, { x: "y".repeat(RAW_ANSWER_CAP + 50) });
  eq([big.raw.length, big.truncated], [RAW_ANSWER_CAP, true], "long answer cut and marked");
  eq(Object.values(readRecordFor("m", 1, undefined)).some((v) => v === undefined), false, "no undefined field for Firestore");
  eq(readRecordFor("m", 1, undefined).raw, "null", "a missing answer is kept as null");
}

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
