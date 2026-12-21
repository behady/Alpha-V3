/**
 * The Pro brain on Claude: the tool schemas and the Gemini-to-Claude conversation translation.
 * No network: claudeProModel itself is exercised by the battery (BATTERY_MODEL=claude-haiku-5-5).
 *
 * Run: npm run test:pro-claude
 */
import assert from "node:assert/strict";
import { CLAUDE_CANCEL_NOTE, CLAUDE_CARE_NOTE, CLAUDE_DENTIST_NOTE, CLAUDE_OTHER_NOTE, CLAUDE_PERSONA_NOTE, CLAUDE_PRO_TOOLS, claudeNotes, forcedToolChoiceOk, toClaudeMessages } from "../src/lib/botPro/claudeModel";
import { PRO_REPLY_ACTIONS } from "../src/lib/botPro/tools";

function test(name: string, fn: () => void) {
  fn();
  console.log(`ok - ${name}`);
}

test("tools: the four Pro tools as plain JSON Schema", () => {
  assert.deepEqual(CLAUDE_PRO_TOOLS.map((t) => t.name), ["find_slots", "get_patient_file", "get_price", "reply"]);
  const reply = CLAUDE_PRO_TOOLS.find((t) => t.name === "reply")!;
  const props = reply.input_schema.properties as Record<string, { type: string; enum?: string[]; format?: string }>;
  assert.equal(reply.input_schema.type, "object");
  assert.deepEqual(props.action.enum, [...PRO_REPLY_ACTIONS]);
  assert.equal(props.action.format, undefined, "Gemini's format: enum is not JSON Schema");
  assert.equal(props.extraAppointment.type, "boolean");
  assert.deepEqual(reply.input_schema.required, ["action", "reply"]);
});

test("thread: patient is user, clinic is assistant, same-role lines merge, leading clinic lines drop", () => {
  const msgs = toClaudeMessages([
    { role: "model", parts: [{ text: "رسالة قديمة من العيادة" }] },
    { role: "user", parts: [{ text: "السلام عليكم" }] },
    { role: "user", parts: [{ text: "عايز احجز" }] },
    { role: "model", parts: [{ text: "أهلاً" }] },
    { role: "model", parts: [{ text: "   " }] },
    { role: "user", parts: [{ text: "بكام التنضيف" }] },
  ]);
  assert.deepEqual(
    msgs.map((m) => [m.role, (m.content as Array<{ text?: string }>).map((b) => b.text)]),
    [
      ["user", ["السلام عليكم", "عايز احجز"]],
      ["assistant", ["أهلاً"]],
      ["user", ["بكام التنضيف"]],
    ]
  );
});

test("tool rounds: a functionCall and its response pair up by id", () => {
  const msgs = toClaudeMessages([
    { role: "user", parts: [{ text: "بكام التنضيف" }] },
    { role: "model", parts: [{ functionCall: { name: "get_price", args: { service: "تنضيف" } } }] },
    { role: "user", parts: [{ functionResponse: { name: "get_price", response: { matches: [{ name: "Cleaning", price: 500 }] } } }] },
  ]);
  const call = (msgs[1].content as Array<{ type: string; id?: string; input?: unknown }>)[0];
  const result = (msgs[2].content as Array<{ type: string; tool_use_id?: string; content?: string }>)[0];
  assert.equal(call.type, "tool_use");
  assert.deepEqual(call.input, { service: "تنضيف" });
  assert.equal(result.type, "tool_result");
  assert.equal(result.tool_use_id, call.id);
  assert.match(result.content!, /Cleaning/);
});

test("Claude's own turn is replayed verbatim, thinking and real tool id included", () => {
  const claude = [
    { type: "thinking", thinking: "", signature: "sig" },
    { type: "tool_use", id: "toolu_real", name: "reply", input: { action: "answer", reply: "x" } },
  ];
  const msgs = toClaudeMessages([
    { role: "user", parts: [{ text: "hi" }] },
    { role: "model", parts: [{ functionCall: { name: "reply", args: {} } }], claude },
    { role: "user", parts: [{ functionResponse: { name: "reply", response: { rejected: true, note: "n" } } }] },
  ]);
  assert.deepEqual(msgs[1].content, claude);
  assert.equal((msgs[2].content as Array<{ tool_use_id?: string }>)[0].tool_use_id, "toolu_real");
});

test("notes: the cancel and persona notes every turn, the dentist note only in dentist mode", () => {
  assert.equal(claudeNotes(false), [CLAUDE_CANCEL_NOTE, CLAUDE_PERSONA_NOTE].join("\n"));
  assert.ok(claudeNotes(true).includes(CLAUDE_CANCEL_NOTE));
  assert.ok(claudeNotes(true).includes(CLAUDE_DENTIST_NOTE));
  assert.ok(!claudeNotes(false).includes("وضع الدكتور"), "a reception clinic is never told to answer pain itself");
  // Fixed text per mode: it sits in the cached prefix, so no clinic, patient, date or clock in it.
  assert.equal(claudeNotes(true), claudeNotes(true));
  assert.ok(!/\d/.test(claudeNotes(true)));
  // The second-person note only while booking is open: a closed number is never told it can book.
  assert.ok(claudeNotes(false, true).includes(CLAUDE_OTHER_NOTE));
  assert.ok(claudeNotes(true, true).includes(CLAUDE_OTHER_NOTE));
  assert.ok(!claudeNotes(true, false).includes("book_for_other"));
  assert.ok(!/\d/.test(claudeNotes(true, true)));
});

// Asnany 2/12/2026: "القهوة والسموكنج بيأثر على التبييض؟" is no symptom, so the turn was not
// clinical and the reception rule "أي سؤال طبي → handoff_medical" sent it to the doctor.
test("care note: every turn of a dentist-mode clinic (clinical or not), never anywhere else", () => {
  for (const clinical of [false, true]) {
    for (const canBook of [false, true]) {
      assert.ok(claudeNotes(clinical, canBook, true).includes(CLAUDE_CARE_NOTE), `dentist clinic ${clinical}/${canBook}`);
      assert.ok(!claudeNotes(clinical, canBook, false).includes(CLAUDE_CARE_NOTE), `reception clinic ${clinical}/${canBook}`);
      assert.ok(!claudeNotes(clinical, canBook).includes(CLAUDE_CARE_NOTE));
      assert.ok(!/\d/.test(claudeNotes(clinical, canBook, true)));
    }
  }
  // What it allows, and what still goes to the doctor.
  for (const w of ["التبييض", "قهوة", "سجاير", "answer", "handoff_medical", "حامل", "جرعة", "ورم"]) {
    assert.ok(CLAUDE_CARE_NOTE.includes(w), w);
  }
});

// Asnany 2/12/2026: Eman wrote "وأنا آسف" to a man; the rulebook speaks to the model in the masculine.
test("persona note: every turn, in every mode, with no digits", () => {
  for (const clinical of [false, true]) {
    for (const canBook of [false, true]) {
      for (const dentist of [false, true]) {
        const n = claudeNotes(clinical, canBook, dentist);
        assert.ok(n.includes(CLAUDE_PERSONA_NOTE));
        assert.ok(!/\d/.test(n));
      }
    }
  }
  for (const w of ["آسفة", "فاهمة", "المؤنث", "المريض"]) assert.ok(CLAUDE_PERSONA_NOTE.includes(w), w);
});

test("Sonnet 5.5 refuses a forced tool choice, so it runs on auto; Haiku keeps the forced choice", () => {
  assert.equal(forcedToolChoiceOk("claude-sonnet-5-5"), false);
  assert.equal(forcedToolChoiceOk(" claude-sonnet-5-5 "), false);
  assert.equal(forcedToolChoiceOk("claude-haiku-5-5"), true);
  assert.equal(forcedToolChoiceOk("claude-sonnet-5"), true);
});
