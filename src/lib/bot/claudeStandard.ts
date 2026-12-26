/**
 * The standard WhatsApp brain (aiReply.ts) on Claude instead of Gemini.
 *
 * Only the wire changes. The prompt, the reply shape (one JSON object with `action`, `reply`...),
 * the invented-number, drug-name and language checks, the retries and the credit are all
 * aiReply's own, untouched: Claude is asked to call one tool, `reply`, whose input IS that JSON
 * object, and its input is handed back to aiReply as the raw text Gemini would have sent.
 *
 * Who gets it: env CLAUDE_STANDARD_CLINICS, a comma-separated list of clinic ids, or "*" for every
 * clinic. Empty or unset = everyone stays on Gemini, exactly as before. Needs ANTHROPIC_API_KEY;
 * the model is CLAUDE_STANDARD_MODEL (default claude-haiku-5-5). Gemini stays behind it: a Claude
 * error, timeout, empty balance or unreadable reply is answered by Gemini on the same turn.
 *
 * The rulebook (layers 1-4, the same for every clinic) and Claude's notes are cached on
 * Anthropic's side; the clinic and the patient (layer 5) travel uncached after them.
 */
import Anthropic from "@anthropic-ai/sdk";
import { toClaudeMessages } from "@/lib/botPro/claudeModel";

export const STANDARD_ACTIONS = [
  "answer",
  "not_now",
  "open_booking",
  "book_slot",
  "reschedule",
  "cancel",
  "late",
  "suggest_medicine",
  "handoff_medical",
  "handoff_complaint",
  "handoff_staff",
  "handoff_other",
] as const;

/** Claude's turn this long at most, per call; Gemini gets its own full time after it. */
export const CLAUDE_STANDARD_TIMEOUT_MS = 15_000;

/**
 * The model name when this clinic's standard-brain turns go to Claude first, else null.
 * Pure: the env is passed in. "*" anywhere in the list means every clinic.
 */
export function claudeStandardModel(clinicId: string, env: Record<string, string | undefined>): string | null {
  if (!clinicId || !(env.ANTHROPIC_API_KEY || "").trim()) return null;
  const listed = (env.CLAUDE_STANDARD_CLINICS || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (!listed.includes("*") && !listed.includes(clinicId)) return null;
  return (env.CLAUDE_STANDARD_MODEL || "").trim() || "claude-haiku-5-5";
}

/** The one tool Claude must call: its input is the reply object aiReply reads. */
export const STANDARD_REPLY_TOOL: Anthropic.Tool = {
  name: "reply",
  description: "Send your answer to the patient. Always call this, exactly once, with the reply object described in the instructions (action, reply, and the optional fields).",
  input_schema: {
    type: "object",
    properties: {
      action: { type: "string", enum: [...STANDARD_ACTIONS] },
      reply: { type: "string" },
      interest: { type: "string" },
      slotKey: { type: "string" },
      people: { type: "array", items: { type: "object", properties: { name: { type: "string" }, slotKey: { type: "string" } }, required: ["name"] } },
      medicineId: { type: "string" },
      sendMedia: { type: "string" },
    },
    required: ["action"],
  },
};

/*
 * Where Claude (Haiku 5.5, battery 2026-12-16) read the rulebook more strictly than Gemini. Said to
 * Claude only, after the rulebook and cached with it, so Gemini's prompt stays byte-for-byte what
 * it is. Each note settles a conflict between rules that are already there; none adds a permission.
 */
/** Every turn: English and Franco questions were answered in Arabic. */
export const CLAUDE_STD_LANGUAGE_NOTE =
  "ملاحظة توضيح لقاعدة اللغة: قبل ما تكتب reply بص على آخر رسالة المريض بس. لو مكتوبة بحروف إنجليزية، الـ reply كله بحروف إنجليزية: إنجليزي لو كتب إنجليزي (\"hi, I'd like to book\" → \"Hi! Sure...\")، وفرانكو لو كتب فرانكو (\"3ayez a7gez\" → \"Ahlan! Tamam, ...\"). ده بيمشي على كل action، حتى open_booking و book_slot، وحتى لو باقي المحادثة كانت بالعربي. التعريف بنفسك واسم العيادة كمان بنفس الحروف.";
/** Every turn: a general question about a treatment was handed to the dentist as "medical". */
export const CLAUDE_STD_GENERAL_NOTE =
  "ملاحظة توضيح لـ handoff_medical (\"الحالات الطبية\"): الحالة الطبية هنا يعني سؤال عن حالة المريض نفسه — عرَض عنده، دوا، تشخيص، \"هل ده طبيعي\". أسئلة المعرفة العامة عن العلاج نفسه — هل التبييض أو التنضيف بيضر الأسنان، إيه اللي بيحصل في الجلسة، الأكل والشرب والقهوة والسجاير بعد العلاج بشكل عام — مش حالة طبية: جاوبها انت بـ action answer باختصار، بقاعدة الشرح العام اللي فوق (من غير وعود بنتيجة)، واعرض الكشف لو مناسب.";
/** Dentist mode, symptom turns: ordinary pain was handed to the dentist instead of the dentist's script. */
export const CLAUDE_STD_DENTIST_NOTE =
  "ملاحظة توضيح لوضع الدكتور: \"آخد إيه؟\" أو \"تنصحني بإيه؟\" مع وجع عادي (من غير اسم دوا معيّن، ومن غير علامات الخطر، ومن غير حمل أو رضاعة أو طفل أو مرض سكر أو ضغط أو قلب أو حساسية) مش \"نصيحة بدوا مش في روشتته\" ومش handoff_medical — ده بالظبط اللي سكريبت الدكتور بيجاوبه بـ action answer: طمّنه، اسأل سؤال واحد، المسكّن اللي متعوّد عليه حسب إرشادات العلبة ومضمضة بمية دافية وملح، واعرض عليه أقرب ميعاد. handoff_medical هنا بس لو سأل عن دوا باسمه، أو جرعة، أو حاجة من الخطوط الحمرا الطبية أو علامات الخطر.";

/** The notes for this turn: one fixed text per mode, so it caches with the rulebook. */
export function claudeStandardNotes(clinical: boolean): string {
  return [CLAUDE_STD_LANGUAGE_NOTE, CLAUDE_STD_GENERAL_NOTE, ...(clinical ? [CLAUDE_STD_DENTIST_NOTE] : [])].join("\n");
}

export type ClaudeStandardCall = {
  /** The reply object as JSON text, the same thing Gemini's response.text() gives aiReply. */
  raw: string;
  /** Usage in Gemini's usageMetadata shape, for aiReply's token meter. */
  usage: { usageMetadata: Record<string, number> };
};

/**
 * One call. `contents` is aiReply's Gemini-shaped conversation (text parts only); `rulebook` is
 * the fixed layers and `turnText` the clinic-and-patient layer.
 */
export function claudeStandardCaller(apiKey: string, model: string) {
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 12_000 });
  return async (rulebook: string, turnText: string, contents: unknown[], opts: { clinical?: boolean } = {}): Promise<ClaudeStandardCall> => {
    const system: Anthropic.TextBlockParam[] = [
      { type: "text", text: rulebook },
      { type: "text", text: claudeStandardNotes(opts.clinical === true), cache_control: { type: "ephemeral" } },
      ...(turnText.trim() ? [{ type: "text" as const, text: turnText }] : []),
    ];
    const response = await client.messages.create({
      model,
      max_tokens: 2048,
      system,
      tools: [STANDARD_REPLY_TOOL],
      tool_choice: { type: "tool", name: "reply", disable_parallel_tool_use: true },
      messages: toClaudeMessages(contents),
    });
    const call = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    const text = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n");
    const u = response.usage;
    const cacheRead = u.cache_read_input_tokens ?? 0;
    const cacheWrite = u.cache_creation_input_tokens ?? 0;
    return {
      // No tool call: whatever text came back goes through aiReply's own JSON reader and retry.
      raw: call ? JSON.stringify(call.input ?? {}) : text,
      usage: {
        usageMetadata: {
          promptTokenCount: u.input_tokens + cacheRead + cacheWrite,
          candidatesTokenCount: u.output_tokens,
          thoughtsTokenCount: 0,
          cachedContentTokenCount: cacheRead,
        },
      },
    };
  };
}
