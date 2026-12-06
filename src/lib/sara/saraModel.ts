/**
 * Sara on Claude Haiku, without touching her tool loop.
 *
 * `saraGenAI(...)` is shaped like `new GoogleGenerativeAI(key)`: the route calls
 * getGenerativeModel(cfg).generateContent({ contents, toolConfig }) exactly as before, and reads
 * functionCalls(), text(), candidates[0].content and usageMetadata from the answer. Behind it:
 *   - Claude answers (the 3 Dec 2026 test kit, proven on 100 real questions): the route's
 *     Gemini-shaped conversation goes through the WhatsApp bot's own converter, Claude's raw turn
 *     travels back on `candidates[0].content.claude` so its thinking and tool ids replay exactly;
 *   - if Claude fails for any reason, the failure is reported (console + Sentry) and the same call
 *     goes to Google with the route's own model config. The fallback is sticky for the rest of the
 *     question (the route builds one model per question) and Claude is never retried, so a hanging
 *     Claude costs at most 25 s once, not once per tool round. Claude's tool calls handed to Google
 *     carry Gemini's placeholder thought signature, so a mid-question handover is not rejected;
 *   - mode "gemini" (or no Claude key) is Google only, as today.
 *
 * The system prompt is cached on Anthropic's side. Three lines change between questions (the
 * current time, the AI credits, the reply language) and would break the cache, so they move to a
 * second, uncached block.
 */
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { toClaudeMessages, toJsonSchema } from "../botPro/claudeModel";
import { reportServerError } from "../server/reportError";

export type SaraModelMode = "claude" | "gemini";

/** SARA_MODEL: "gemini" (any case, spaces ignored) keeps Sara on Google; anything else is Claude. */
export function saraModelMode(env?: string): SaraModelMode {
  return (env || "").trim().toLowerCase() === "gemini" ? "gemini" : "claude";
}

export type SaraFunctionCall = { name: string; args: object };
/** The parts of a Gemini SDK response the route reads. */
export type SaraResponse = {
  functionCalls(): SaraFunctionCall[] | undefined;
  text(): string;
  candidates: Array<{ content: { role: string; parts: unknown[]; claude?: unknown[] } }>;
  usageMetadata?: Record<string, number>;
};

type ClaudeClient = { messages: { create(p: unknown): Promise<unknown> } };
type GeminiClient = { getGenerativeModel(cfg: unknown): { generateContent(r: unknown): Promise<unknown> } };
type ModelConfig = { model: string; systemInstruction?: string; tools?: unknown };
type ContentRequest = { contents: unknown[]; toolConfig?: unknown };
type DeclaredFunction = { name: string; description?: string; parameters?: Parameters<typeof toJsonSchema>[0] };

// The reply language is decided per question (replyLanguage.ts); it goes last, so it is the last
// thing Claude reads.
const VOLATILE_LINES = [/Current local time: [^\n]*/g, /AI CREDITS THIS MONTH: [^\n]*/g, /REPLY LANGUAGE: [^\n]*/g];

/** The stable prompt (cached) first; the lines that change every question after it. */
function splitSystem(sys: string): Anthropic.TextBlockParam[] {
  const volatile: string[] = [];
  let stable = sys;
  for (const re of VOLATILE_LINES) stable = stable.replace(re, (m) => (volatile.push(m), ""));
  return [
    { type: "text", text: stable, cache_control: { type: "ephemeral" } },
    { type: "text", text: volatile.join("\n") || "." },
  ];
}

/** The route's tool declarations as Claude tools; the last one closes the cached prefix. */
function claudeTools(tools: unknown): Anthropic.Tool[] {
  const decls = ((tools as Array<{ functionDeclarations?: DeclaredFunction[] }> | undefined)?.[0]?.functionDeclarations || []);
  return decls.map((d, i) => ({
    name: d.name,
    description: d.description || "",
    input_schema: toJsonSchema(d.parameters || { type: "object", properties: {} }) as Anthropic.Tool.InputSchema,
    ...(i === decls.length - 1 ? { cache_control: { type: "ephemeral" as const } } : {}),
  }));
}

/** A Claude answer in the Gemini SDK's response shape. */
function asGeminiResponse(r: Anthropic.Message): SaraResponse {
  const uses = r.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
  const text = r.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n");
  const calls: SaraFunctionCall[] = uses.map((c) => ({ name: c.name, args: (c.input ?? {}) as object }));
  const u = r.usage;
  const cacheRead = u.cache_read_input_tokens ?? 0;
  const cacheWrite = u.cache_creation_input_tokens ?? 0;
  return {
    functionCalls: () => (calls.length ? calls : undefined),
    text: () => text,
    candidates: [
      {
        content: {
          role: "model",
          parts: [...(text ? [{ text }] : []), ...calls.map((c) => ({ functionCall: c }))],
          claude: r.content,
        },
      },
    ],
    // Claude counts thinking inside output_tokens, so thoughtsTokenCount stays 0.
    usageMetadata: {
      promptTokenCount: u.input_tokens + cacheRead + cacheWrite,
      candidatesTokenCount: u.output_tokens,
      thoughtsTokenCount: 0,
      cachedContentTokenCount: cacheRead,
    },
  };
}

/**
 * Gemini's documented placeholder for a function call it did not write itself. Gemini 3 rejects a
 * call part without a thought signature (400), and Claude's calls never carry one.
 */
const SKIP_SIGNATURE = "skip_thought_signature_validator";

/**
 * The conversation as Google expects it: Claude's raw turns are Claude-only, and the calls in a
 * turn Claude wrote get the placeholder signature. Copies; the route's own history is not changed.
 */
function withoutClaude(contents: unknown[]): unknown[] {
  return contents.map((turn) => {
    if (!turn || typeof turn !== "object" || !("claude" in turn)) return turn;
    const { claude: _claude, ...rest } = turn as Record<string, unknown>;
    if (!Array.isArray(rest.parts)) return rest;
    const parts = (rest.parts as Array<Record<string, unknown>>).map((p) =>
      p && p.functionCall && !p.thoughtSignature ? { ...p, thoughtSignature: SKIP_SIGNATURE } : p
    );
    return { ...rest, parts };
  });
}

export function saraGenAI(opts: {
  mode: SaraModelMode;
  geminiKey: string;
  /** ANTHROPIC_KEY_SARA; missing → Google only. */
  claudeKey?: string;
  claudeModel?: string;
  /** Injected in tests. */
  anthropic?: ClaudeClient;
  /** Injected in tests. */
  gemini?: GeminiClient;
  /** Where a Claude failure is reported (console + Sentry); injected in tests to keep them quiet. */
  report?: (label: string, error: unknown) => void;
}) {
  const claudeModel = opts.claudeModel || "claude-haiku-5-5";
  const report = opts.report ?? reportServerError;
  const useClaude = opts.mode === "claude" && !!opts.claudeKey;
  let claude: ClaudeClient | null = null;
  let gemini: GeminiClient | null = null;
  const claudeClient = (): ClaudeClient =>
    (claude ??= opts.anthropic ?? (new Anthropic({ apiKey: opts.claudeKey, maxRetries: 0, timeout: 25_000 }) as unknown as ClaudeClient));
  const geminiClient = (): GeminiClient => (gemini ??= opts.gemini ?? (new GoogleGenerativeAI(opts.geminiKey) as unknown as GeminiClient));

  return {
    getGenerativeModel(cfg: ModelConfig) {
      let googleModel: ReturnType<GeminiClient["getGenerativeModel"]> | null = null;
      const google = () => (googleModel ??= geminiClient().getGenerativeModel(cfg));
      // Built once per model, so the cached prefix is byte-identical on every round.
      const system = useClaude ? splitSystem(String(cfg.systemInstruction || "")) : [];
      const tools = useClaude ? claudeTools(cfg.tools) : [];
      // The route builds one model per question. Once Claude fails, the rest of that question stays
      // on Google: no retry (Google is the retry), so a hanging Claude costs 25 s once, not per round.
      let claudeDown = false;

      const model = {
        /** Who answered the last call: the Claude model, or the Gemini model name. */
        lastServedModel: useClaude ? claudeModel : cfg.model,
        async generateContent(req: ContentRequest): Promise<{ response: SaraResponse }> {
          if (useClaude && !claudeDown) {
            try {
              const none = (req.toolConfig as { functionCallingConfig?: { mode?: string } } | undefined)?.functionCallingConfig?.mode === "NONE";
              const r = (await claudeClient().messages.create({
                model: claudeModel,
                max_tokens: 4096,
                system,
                ...(tools.length ? { tools, tool_choice: none ? { type: "none" } : { type: "auto" } } : {}),
                thinking: { type: "adaptive" },
                output_config: { effort: "low" },
                messages: toClaudeMessages(req.contents || []),
              })) as Anthropic.Message;
              // A cut-off answer may end in half a tool call or half a sentence: Google answers instead.
              if (r.stop_reason === "max_tokens") throw new Error("Sara: Claude answer cut off (max_tokens)");
              model.lastServedModel = claudeModel;
              return { response: asGeminiResponse(r) };
            } catch (error) {
              claudeDown = true;
              report("Sara: Claude failed, answering with Google", error);
            }
          }
          const result = (await google().generateContent({ ...req, contents: withoutClaude(req.contents || []) })) as { response: SaraResponse };
          model.lastServedModel = cfg.model;
          return result;
        },
      };
      return model;
    },
  };
}
