// Sara on Claude Haiku: the prompt lines Haiku reads differently from Gemini.
//
//   1. The current-time line. "12/3/2026" (en-US) was read by Haiku as 12 March, so the line spells
//      the day out in words, adds the ISO date, and says the clinic week starts on Saturday.
//   2. saraGenAI: a look-alike of `new GoogleGenerativeAI(key)` that answers with Claude and falls
//      back to Google per call (fakes only, no network).
//
// Run with tsx: npm run test:sara-haiku
import assert from "node:assert/strict";
import { cairoNowLine } from "../src/lib/sara/cairoNow";
import { saraGenAI, saraModelMode } from "../src/lib/sara/saraModel";

let checks = 0;
function ok(condition: unknown, message: string) {
  assert.ok(condition, message);
  checks++;
}

// --- 1. Today's date, spelled out ------------------------------------------------------------------
// 08:15 UTC on Thursday 3 December 2026 is 10:15 in Cairo (UTC+2, no summer time in December).
const line = cairoNowLine(new Date("2026-12-03T08:15:00Z"));
ok(line.includes("Thursday"), `the weekday is named: ${line}`);
ok(line.includes("3 December 2026"), `the day is written day-month-year in words: ${line}`);
ok(line.includes("2026-12-03"), `the ISO date is there too: ${line}`);
ok(line.includes("10:15"), `the time is Cairo time on a 24-hour clock: ${line}`);
ok(line.includes("the clinic week starts on Saturday"), `the clinic week is stated: ${line}`);
ok(!line.includes("12/3"), `no month/day slash date that reads as 12 March: ${line}`);

// --- 2. The Claude look-alike of the Gemini model, Google as backup ----------------------------------
async function test(name: string, fn: () => Promise<void>) {
  await fn();
  console.log(`ok - ${name}`);
}

type Rec = Record<string, any>;
/** A fake Anthropic client that records every request and answers with `reply` (or throws it). */
function fakeClaude(reply: Rec | Error) {
  const calls: Rec[] = [];
  return {
    calls,
    messages: {
      async create(p: unknown) {
        calls.push(p as Rec);
        if (reply instanceof Error) throw reply;
        return reply;
      },
    },
  };
}
/** A fake Google client: records the model config and every request; answers "from google". */
function fakeGemini() {
  const configs: Rec[] = [];
  const requests: Rec[] = [];
  return {
    configs,
    requests,
    getGenerativeModel(cfg: unknown) {
      configs.push(cfg as Rec);
      return {
        async generateContent(r: unknown) {
          requests.push(r as Rec);
          return { response: { functionCalls: () => undefined, text: () => "from google", candidates: [{ content: { role: "model", parts: [{ text: "from google" }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2 } } };
        },
      };
    },
  };
}
const claudeReply = (content: Rec[], usage: Rec = { input_tokens: 10, output_tokens: 4 }) => ({ content, usage, stop_reason: "end_turn" });
const SYSTEM = "You are Sara.\n      Current local time: Thursday, 3 December 2026 at 10:15.\nAI CREDITS THIS MONTH: 3 used of 100, 97 left.\nBe brief.";
const CFG = {
  model: "gemini-flash-latest",
  systemInstruction: SYSTEM,
  tools: [{ functionDeclarations: [
    { name: "db_read", description: "Read", parameters: { type: "OBJECT", properties: { collection: { type: "STRING" } }, required: ["collection"] } },
    { name: "how_to", description: "Guide", parameters: { type: "OBJECT", properties: {} } },
  ] }],
};
const ASK = { contents: [{ role: "user", parts: [{ text: "how many patients today?" }] }] };

await test("maps a tool_use reply to functionCalls", async () => {
  const raw = [
    { type: "text", text: "Let me look." },
    { type: "tool_use", id: "toolu_1", name: "db_read", input: { collection: "patients" } },
    { type: "tool_use", id: "toolu_2", name: "how_to", input: {} },
  ];
  const claude = fakeClaude(claudeReply(raw));
  const model = saraGenAI({ mode: "claude", geminiKey: "g", claudeKey: "c", anthropic: claude, gemini: fakeGemini() }).getGenerativeModel(CFG);
  const { response } = await model.generateContent(ASK);
  assert.deepEqual(response.functionCalls(), [{ name: "db_read", args: { collection: "patients" } }, { name: "how_to", args: {} }]);
  ok(true, "functionCalls holds both calls, in order");
  ok(response.text() === "Let me look.", `text() is Claude's text: ${response.text()}`);
  const content = response.candidates[0].content as Rec;
  ok(content.role === "model", "the turn goes back as the model's");
  assert.deepEqual(content.claude, raw);
  ok(true, "candidates[0].content.claude is Claude's raw content");
  ok(model.lastServedModel === "claude-haiku-5-5", `served by Haiku: ${model.lastServedModel}`);
  const sent = claude.calls[0];
  ok(sent.model === "claude-haiku-5-5" && sent.max_tokens === 4096, "Haiku, 4096 tokens");
  assert.deepEqual(sent.tool_choice, { type: "auto" });
  assert.deepEqual(sent.thinking, { type: "adaptive" });
  assert.deepEqual(sent.output_config, { effort: "low" });
  ok(true, "auto tools, adaptive thinking, low effort");
  ok(sent.tools.length === 2 && sent.tools[0].input_schema.type === "object" && sent.tools[0].input_schema.properties.collection.type === "string", "tools as plain JSON Schema");
  ok(!sent.tools[0].cache_control && sent.tools[1].cache_control?.type === "ephemeral", "only the last tool carries cache_control");
});

await test("toolConfig NONE sends tool_choice none", async () => {
  const claude = fakeClaude(claudeReply([{ type: "text", text: "Done." }]));
  const model = saraGenAI({ mode: "claude", geminiKey: "g", claudeKey: "c", anthropic: claude, gemini: fakeGemini() }).getGenerativeModel(CFG);
  await model.generateContent({ ...ASK, toolConfig: { functionCallingConfig: { mode: "NONE" } } });
  assert.deepEqual(claude.calls[0].tool_choice, { type: "none" });
  ok(true, "tool_choice none");
});

await test("caches the stable system part", async () => {
  const claude = fakeClaude(claudeReply([{ type: "text", text: "Hi." }]));
  const model = saraGenAI({ mode: "claude", geminiKey: "g", claudeKey: "c", anthropic: claude, gemini: fakeGemini() }).getGenerativeModel(CFG);
  await model.generateContent(ASK);
  const system = claude.calls[0].system as Rec[];
  ok(Array.isArray(system) && system.length === 2, "the system goes as two blocks");
  assert.deepEqual(system[0].cache_control, { type: "ephemeral" });
  ok(system[0].text.includes("You are Sara.") && system[0].text.includes("Be brief."), "the first block holds the stable text");
  ok(!system[0].text.includes("Current local time") && !system[0].text.includes("AI CREDITS THIS MONTH"), "no time or credits line in the cached block");
  ok(!system[1].cache_control, "the second block is not cached");
  ok(system[1].text.includes("Current local time: Thursday, 3 December 2026 at 10:15.") && system[1].text.includes("AI CREDITS THIS MONTH: 3 used of 100, 97 left."), `the second block holds them: ${system[1].text}`);
});

await test("falls back to Google when Claude throws", async () => {
  const claude = fakeClaude(new Error("529 overloaded"));
  const gemini = fakeGemini();
  const reported: unknown[] = [];
  const model = saraGenAI({ mode: "claude", geminiKey: "g", claudeKey: "c", anthropic: claude, gemini, report: (_label, e) => reported.push(e) }).getGenerativeModel(CFG);
  const contents = [
    { role: "user", parts: [{ text: "how many patients today?" }] },
    { role: "model", parts: [{ functionCall: { name: "how_to", args: {} } }], claude: [{ type: "tool_use", id: "toolu_9", name: "how_to", input: {} }] },
    { role: "user", parts: [{ functionResponse: { name: "how_to", response: { success: true } } }] },
  ];
  const { response } = await model.generateContent({ contents });
  ok(claude.calls.length === 1, "Claude was tried first");
  ok(response.text() === "from google", "Google's answer comes back");
  ok(model.lastServedModel === "gemini-flash-latest", `lastServedModel is the Gemini model: ${model.lastServedModel}`);
  ok(gemini.configs[0].model === "gemini-flash-latest" && gemini.configs[0].systemInstruction === SYSTEM && gemini.configs[0].tools === CFG.tools, "Google gets the route's own model config");
  const sent = gemini.requests[0].contents as Rec[];
  ok(sent.length === 3 && sent.every((t) => !("claude" in t)), "the claude field is stripped from every turn");
  ok(sent[0] === contents[0] && sent[2] === contents[2], "turns that never came from Claude go as they are");
  ok("claude" in contents[1], "the route's own history is not changed");
  ok(reported.length === 1 && (reported[0] as Error).message === "529 overloaded", "the Claude failure is reported");
});

await test("a cut-off Claude answer goes to Google", async () => {
  const cut = { ...claudeReply([{ type: "text", text: "Let me" }, { type: "tool_use", id: "toolu_1", name: "db_read", input: {} }]), stop_reason: "max_tokens" };
  const claude = fakeClaude(cut);
  const gemini = fakeGemini();
  const reported: unknown[] = [];
  const model = saraGenAI({ mode: "claude", geminiKey: "g", claudeKey: "c", anthropic: claude, gemini, report: (_label, e) => reported.push(e) }).getGenerativeModel(CFG);
  const { response } = await model.generateContent(ASK);
  ok(claude.calls.length === 1 && gemini.requests.length === 1, "Claude tried once, then Google");
  ok(response.text() === "from google" && response.functionCalls() === undefined, "Google's answer, not the half call");
  ok(model.lastServedModel === "gemini-flash-latest", `lastServedModel is the Gemini model: ${model.lastServedModel}`);
  ok(reported.length === 1 && /max_tokens/.test((reported[0] as Error).message), "the cut-off is reported once");
});

await test("after a Claude failure the rest of the question stays on Google", async () => {
  const claude = fakeClaude(new Error("timeout"));
  const gemini = fakeGemini();
  const model = saraGenAI({ mode: "claude", geminiKey: "g", claudeKey: "c", anthropic: claude, gemini, report: () => {} }).getGenerativeModel(CFG);
  await model.generateContent(ASK);
  const second = await model.generateContent(ASK);
  ok(claude.calls.length === 1, `Claude is tried once per question, not every round: ${claude.calls.length}`);
  ok(gemini.requests.length === 2, "both rounds answered by Google");
  ok(second.response.text() === "from google", "the second round is Google's");
  ok(model.lastServedModel === "gemini-flash-latest", `lastServedModel stays the Gemini model: ${model.lastServedModel}`);
});

await test("Claude tool calls handed to Google carry a placeholder signature", async () => {
  const claude = fakeClaude(new Error("529 overloaded"));
  const gemini = fakeGemini();
  const model = saraGenAI({ mode: "claude", geminiKey: "g", claudeKey: "c", anthropic: claude, gemini, report: () => {} }).getGenerativeModel(CFG);
  const fromClaude = {
    role: "model",
    parts: [{ text: "Let me look." }, { functionCall: { name: "db_read", args: { collection: "patients" } } }, { functionCall: { name: "how_to", args: {} }, thoughtSignature: "real-sig" }],
    claude: [{ type: "tool_use", id: "toolu_1", name: "db_read", input: { collection: "patients" } }],
  };
  const fromGoogle = { role: "model", parts: [{ functionCall: { name: "how_to", args: {} } }] };
  const contents = [
    { role: "user", parts: [{ text: "how many patients today?" }] },
    fromClaude,
    { role: "user", parts: [{ functionResponse: { name: "db_read", response: {} } }, { functionResponse: { name: "how_to", response: {} } }] },
    fromGoogle,
    { role: "user", parts: [{ functionResponse: { name: "how_to", response: {} } }] },
  ];
  await model.generateContent({ contents });
  const sent = gemini.requests[0].contents as Rec[];
  ok(JSON.stringify(sent).indexOf('"claude"') === -1, "no claude field anywhere");
  assert.deepEqual(sent[1], {
    role: "model",
    parts: [
      { text: "Let me look." },
      { functionCall: { name: "db_read", args: { collection: "patients" } }, thoughtSignature: "skip_thought_signature_validator" },
      { functionCall: { name: "how_to", args: {} }, thoughtSignature: "real-sig" },
    ],
  });
  ok(true, "Claude's calls carry the placeholder; an existing signature is kept; text parts untouched");
  ok(sent[3] === fromGoogle, "a turn Google itself wrote goes as it is");
  ok(!("thoughtSignature" in fromClaude.parts[1]) && "claude" in fromClaude, "the route's own turn is not changed");
});

await test("gemini mode never calls Claude", async () => {
  const claude = fakeClaude(claudeReply([{ type: "text", text: "never" }]));
  const gemini = fakeGemini();
  const model = saraGenAI({ mode: "gemini", geminiKey: "g", claudeKey: "c", anthropic: claude, gemini }).getGenerativeModel(CFG);
  const { response } = await model.generateContent(ASK);
  ok(claude.calls.length === 0, "Claude untouched in gemini mode");
  ok(response.text() === "from google", "Google answers");
  ok(model.lastServedModel === "gemini-flash-latest", "lastServedModel is the Gemini model");
  // No Claude key: behaves as gemini.
  const noKey = saraGenAI({ mode: "claude", geminiKey: "g", anthropic: claude, gemini }).getGenerativeModel(CFG);
  await noKey.generateContent(ASK);
  ok(claude.calls.length === 0, "no Claude key means Google only");
  ok(noKey.lastServedModel === "gemini-flash-latest", "and lastServedModel says so");
  // The switch: "gemini" only for "gemini" (trimmed, any case).
  ok(saraModelMode("gemini") === "gemini" && saraModelMode(" Gemini ") === "gemini", "gemini, trimmed and any case");
  ok(saraModelMode(undefined) === "claude" && saraModelMode("") === "claude" && saraModelMode("CLAUDE") === "claude" && saraModelMode("google") === "claude", "everything else is claude");
});

await test("sends an attached image to Claude", async () => {
  const claude = fakeClaude(claudeReply([{ type: "text", text: "A panoramic x-ray." }]));
  const model = saraGenAI({ mode: "claude", geminiKey: "g", claudeKey: "c", anthropic: claude, gemini: fakeGemini() }).getGenerativeModel(CFG);
  await model.generateContent({ contents: [{ role: "user", parts: [{ text: "what is this?" }, { inlineData: { data: "QUJD", mimeType: "image/png" } }] }] });
  const blocks = claude.calls[0].messages[0].content as Rec[];
  assert.deepEqual(blocks, [
    { type: "text", text: "what is this?" },
    { type: "image", source: { type: "base64", media_type: "image/png", data: "QUJD" } },
  ]);
  ok(true, "the image goes as a base64 image block after the text");
});

await test("reports usage in Gemini shape", async () => {
  const claude = fakeClaude(claudeReply([{ type: "text", text: "ok" }], { input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 3000, cache_creation_input_tokens: 500 }));
  const model = saraGenAI({ mode: "claude", geminiKey: "g", claudeKey: "c", anthropic: claude, gemini: fakeGemini() }).getGenerativeModel(CFG);
  const { response } = await model.generateContent(ASK);
  const u = response.usageMetadata as Rec;
  ok(u.promptTokenCount === 3600, `prompt = input + cache read + cache write: ${u.promptTokenCount}`);
  ok(u.candidatesTokenCount === 40, `candidates = output: ${u.candidatesTokenCount}`);
  ok(u.cachedContentTokenCount === 3000, `cached = cache read: ${u.cachedContentTokenCount}`);
  ok(u.thoughtsTokenCount === 0, "thinking is inside output_tokens");
});

console.log(`sara-haiku: ${checks} checks passed`);
