/**
 * The standard WhatsApp brain's Claude switch (src/lib/bot/claudeStandard.ts): who gets Claude,
 * and Claude's notes. Pure: no network, no key.
 *
 * Run: npx tsx tests/claudeStandard.test.mts
 */
import assert from "node:assert/strict";
import { claudeStandardModel, claudeStandardNotes, CLAUDE_STD_DENTIST_NOTE, STANDARD_ACTIONS, STANDARD_REPLY_TOOL } from "../src/lib/bot/claudeStandard";

function test(name: string, fn: () => void) {
  fn();
  console.log(`ok - ${name}`);
}

test("Claude only for a listed clinic, or every clinic with *; never without a key", () => {
  const env = { ANTHROPIC_API_KEY: "a", CLAUDE_STANDARD_CLINICS: "c1, c9" };
  assert.equal(claudeStandardModel("c1", env), "claude-haiku-5-5");
  assert.equal(claudeStandardModel("c9", { ...env, CLAUDE_STANDARD_MODEL: "claude-sonnet-5" }), "claude-sonnet-5");
  assert.equal(claudeStandardModel("c2", env), null);
  assert.equal(claudeStandardModel("c2", { ...env, CLAUDE_STANDARD_CLINICS: "*" }), "claude-haiku-5-5");
  // Unset list, no key, or no clinic: Gemini alone, exactly as before.
  assert.equal(claudeStandardModel("c1", { ANTHROPIC_API_KEY: "a" }), null);
  assert.equal(claudeStandardModel("c1", { ...env, ANTHROPIC_API_KEY: " " }), null);
  assert.equal(claudeStandardModel("", { ...env, CLAUDE_STANDARD_CLINICS: "*" }), null);
  // The Pro list does not switch the standard brain.
  assert.equal(claudeStandardModel("c1", { ANTHROPIC_API_KEY: "a", CLAUDE_PRO_CLINICS: "*" }), null);
});

test("the reply tool offers every action aiReply reads", () => {
  const schema = STANDARD_REPLY_TOOL.input_schema as { properties: { action: { enum: string[] } }; required: string[] };
  assert.deepEqual(schema.properties.action.enum, [...STANDARD_ACTIONS]);
  for (const a of ["answer", "not_now", "book_slot", "suggest_medicine", "handoff_medical"]) assert.ok((schema.properties.action.enum as string[]).includes(a as string));
  assert.deepEqual(schema.required, ["action"]);
});

test("the dentist note only on a symptom turn", () => {
  assert.ok(claudeStandardNotes(true).includes(CLAUDE_STD_DENTIST_NOTE));
  assert.ok(!claudeStandardNotes(false).includes(CLAUDE_STD_DENTIST_NOTE));
});
