/**
 * The Pro brain on Claude instead of Gemini: the same ProModel the turn loop already talks to, so
 * the prompt, the tools, the red-line checks and the booking guards are exactly the ones Gemini runs
 * under. Only the wire format changes here.
 *
 * The loop keeps its conversation in Gemini's shape (`user`/`model` turns with text, functionCall
 * and functionResponse parts). This file turns that into Claude messages on every call:
 *   - a functionCall becomes a tool_use block, and the functionResponse after it the matching
 *     tool_result (ids are paired in order);
 *   - Claude's own turn travels back verbatim (`claude` on the returned content), so its thinking
 *     and tool ids are replayed exactly as the API expects;
 *   - consecutive turns of the same role are merged, and empty text is dropped (Claude rejects both
 *     an empty text block and, on some paths, two user turns in a row).
 *
 * The rulebook is cached on Anthropic's side (cache_control on the first system block), so the
 * fixed ~5k tokens are read at a tenth of the price on every round after the first.
 *
 * Usage is reported in Gemini's `usageMetadata` shape so the token meter and the battery read it
 * unchanged. Claude counts thinking inside output_tokens, so thoughtsTokenCount stays 0.
 *
 * Env: CLAUDE_PRO_EFFORT = low | medium | high (default low).
 */
import Anthropic from "@anthropic-ai/sdk";
import type { ProModel, ProSystemParts, ProTurn } from "./answerWithPro";
import { PRO_TOOL_DECLARATIONS } from "./tools";

type GeminiSchema = { type?: string; description?: string; enum?: string[]; properties?: Record<string, GeminiSchema>; required?: string[]; items?: GeminiSchema };

/** Gemini's declaration schema as plain JSON Schema (drops Gemini's `format: "enum"`). Sara uses it too. */
export function toJsonSchema(s: GeminiSchema): Record<string, unknown> {
  return {
    type: String(s.type || "object").toLowerCase(),
    ...(s.description ? { description: s.description } : {}),
    ...(s.enum ? { enum: s.enum } : {}),
    ...(s.properties ? { properties: Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toJsonSchema(v)])) } : {}),
    ...(s.required ? { required: s.required } : {}),
    ...(s.items ? { items: toJsonSchema(s.items) } : {}),
  };
}

export const CLAUDE_PRO_TOOLS: Anthropic.Tool[] = PRO_TOOL_DECLARATIONS.map((d) => ({
  name: d.name,
  description: d.description || "",
  input_schema: toJsonSchema(d.parameters as GeminiSchema) as Anthropic.Tool.InputSchema,
}));

type GeminiPart = {
  text?: string;
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response?: unknown };
  /** An attached picture (Sara's chat). The bot never builds one. */
  inlineData?: { data: string; mimeType: string };
};
type GeminiTurn = { role: string; parts?: GeminiPart[]; claude?: Anthropic.ContentBlockParam[] };

/** The loop's Gemini-shaped conversation as Claude messages. Exported for the unit test. */
export function toClaudeMessages(contents: unknown[]): Anthropic.MessageParam[] {
  const out: Anthropic.MessageParam[] = [];
  const pending: string[] = [];
  let made = 0;
  const push = (role: "user" | "assistant", blocks: Anthropic.ContentBlockParam[]) => {
    if (!blocks.length) return;
    const last = out[out.length - 1];
    if (last && last.role === role) (last.content as Anthropic.ContentBlockParam[]).push(...blocks);
    else out.push({ role, content: [...blocks] });
  };
  for (const raw of contents as GeminiTurn[]) {
    if (raw.role === "model") {
      if (raw.claude) {
        for (const b of raw.claude) if (b.type === "tool_use") pending.push(b.id);
        push("assistant", raw.claude);
        continue;
      }
      const blocks: Anthropic.ContentBlockParam[] = [];
      for (const p of raw.parts || []) {
        if (p.text?.trim()) blocks.push({ type: "text", text: p.text });
        if (p.functionCall) {
          const id = `toolu_g${++made}`;
          pending.push(id);
          blocks.push({ type: "tool_use", id, name: p.functionCall.name, input: p.functionCall.args ?? {} });
        }
      }
      push("assistant", blocks);
    } else {
      const results: Anthropic.ContentBlockParam[] = [];
      const texts: Anthropic.ContentBlockParam[] = [];
      for (const p of raw.parts || []) {
        if (p.functionResponse) {
          const id = pending.shift();
          if (id) results.push({ type: "tool_result", tool_use_id: id, content: JSON.stringify(p.functionResponse.response ?? {}) });
        } else if (p.inlineData) {
          const media_type = p.inlineData.mimeType as Anthropic.Base64ImageSource["media_type"];
          texts.push({ type: "image", source: { type: "base64", media_type, data: p.inlineData.data } });
        } else if (p.text?.trim()) texts.push({ type: "text", text: p.text });
      }
      // A tool result must come first in the turn that answers the call.
      push("user", [...results, ...texts]);
    }
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

/*
 * Two readings where Claude (Haiku 5.5, battery 2026-12-01) took the rulebook more strictly than
 * Gemini did. Said to Claude only, right after the rulebook, so Gemini's prompt stays byte-for-byte
 * what it is. Each note settles a conflict between two rules that are already there; neither adds
 * a new permission.
 */
/** Every turn: a patient who takes back a cancellation is asking to book, not to cancel again. */
export const CLAUDE_CANCEL_NOTE =
  "ملاحظة توضيح للقواعد اللي فوق: action cancel بس لو رسالة المريض دي نفسها بتطلب الإلغاء. لو لغى وبعدين رجع في كلامه (\"لا استنى\"، \"احجزهولي تاني\"، \"خلاص هاجي\") ده طلب حجز مش إلغاء: متبعتش cancel تاني. قوله إنك هترجّعله الميعاد، ودوّر بـ find_slots على نفس اليوم واعرض عليه نفس الساعة لو لسه فاضية أو أقرب ميعادين.";
/** Dentist mode only: "what should I take?" for ordinary pain is exactly what the dentist script answers. */
export const CLAUDE_DENTIST_NOTE =
  "ملاحظة توضيح لوضع الدكتور: \"آخد إيه؟\" أو \"تنصحني بإيه؟\" مع وجع عادي (من غير اسم دوا معيّن، ومن غير علامات الخطر، ومن غير حمل أو رضاعة أو طفل أو مرض سكر أو ضغط أو قلب أو حساسية) مش \"نصيحة بدوا مش في روشتته\" ومش handoff_medical — ده بالظبط اللي سكريبت الدكتور بيجاوبه بـ action answer: طمّنه، اسأل سؤال واحد، المسكّن اللي متعوّد عليه حسب إرشادات العلبة ومضمضة بمية دافية وملح، وقوله إن أحسن حاجة الدكتور يشوفه. handoff_medical هنا بس لو سأل عن دوا باسمه، أو جرعة، أو حاجة من الخطوط الحمرا الطبية أو علامات الخطر.";

/**
 * Booking open only. Claude (replay of the owner's own chat) still passed "سجّل الموعدين بنفسك" to the
 * desk, and wrote times into a book_for_other reply that the name question then buried.
 */
export const CLAUDE_OTHER_NOTE =
  "ملاحظة توضيح للحجز لحد تاني: طلب ميعادين (للمريض ولحد جاي معاه) حاجة بتعملها انت بنفسك، مش سبب لـ handoff_other — حتى لو المريض متضايق أو بيهزر أو اتقاله قبل كده إنه هيتحوّل. ميعاده هو الأول: book_slot لو اختار ميعاده، أو answer تسأله يختار واحد من المواعيد المعروضة. وبعد ما ميعاده يتسجّل: book_for_other للتاني. ومع book_for_other من غير slotId متكتبش مواعيد في ردك — النظام بيعرض الأيام بعد ما ياخد الاسم. الكلام ده لما الأسماء مش مكتوبة؛ لو المريض كتب الأسماء، كلهم مرة واحدة في people مع book_slot.";

/**
 * A clinic in dentist mode, on every turn (not only a symptom turn). Asnany 2/12/2026: "does coffee
 * or smoking affect the whitening?" trips no symptom word, so the turn was not clinical and the
 * reception rule "أي سؤال طبي → handoff_medical" sent a care question to the doctor.
 */
export const CLAUDE_CARE_NOTE =
  "ملاحظة توضيح للعيادة دي (وضع الدكتور شغال فيها): أسئلة العناية العامة والتعليمات بعد العلاج — الأكل والشرب، القهوة والشاي، السجاير، التفريش، بعد التبييض أو التنضيف أو الحشو أو الخلع — وإيه اللي بيحصل في العلاج، والنتيجة بتفضل قد إيه بشكل عام: دي مش \"سؤال طبي\" بيتحوّل. جاوبها انت بنفسك بـ action answer، باختصار وبشكل عملي، من غير تشخيص ومن غير وعود. handoff_medical بس لو فيه علامة خطر (ورم، سخونية، نزيف مش بيقف، خبطة أو إصابة)، أو سؤال عن دوا باسمه أو جرعة، أو سؤال دوا من حامل أو مرضعة أو لطفل أو لمريض مزمن، أو حاجة مينفعش تتجاوب غير بعد ما الدكتور يكشف.";

/**
 * Every turn. Asnany 2/12/2026: the persona "ايمان" wrote "وأنا آسف" to a man — the rulebook speaks
 * to the model in the masculine, and only the name in the turn layer says who is writing.
 */
export const CLAUDE_PERSONA_NOTE =
  "ملاحظة توضيح عن نفسك: التعليمات هنا مكتوبة بصيغة المذكر كطريقة كتابة بس. اسمك مكتوب تحت في معلومات العيادة: لو اسم ست، اتكلمي عن نفسك دايماً بصيغة المؤنث (آسفة، فاهمة، متأكدة، موجودة، مبسوطة) سواء المريض راجل أو ست؛ ولو اسم راجل، بصيغة المذكر. صيغتك انت بتمشي على اسمك انت، مش على المريض. (مخاطبة المريض نفسه زي ما هي في القواعد.)";

/** The notes for this turn (one fixed text per mode, so it caches with the rulebook). */
export function claudeNotes(clinical: boolean, canBook = false, dentistClinic = false): string {
  return [
    CLAUDE_CANCEL_NOTE,
    CLAUDE_PERSONA_NOTE,
    ...(clinical ? [CLAUDE_DENTIST_NOTE] : []),
    ...(dentistClinic ? [CLAUDE_CARE_NOTE] : []),
    ...(canBook ? [CLAUDE_OTHER_NOTE] : []),
  ].join("\n");
}

/** Models that refuse a forced tool_choice ("tool" / "any"): Sonnet 5.5 (400, checked 2026-12-16). */
export function forcedToolChoiceOk(modelName: string): boolean {
  return !/^claude-sonnet-5-5/.test(modelName.trim());
}

export function claudeProModel(apiKey: string, modelName: string): ProModel {
  // Inside the 15 s the turn gives Claude (answerWithPro): one retry of a refused or dropped call.
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 12_000 });
  const effortRaw = (process.env.CLAUDE_PRO_EFFORT || "low").trim().toLowerCase();
  const effort = (["low", "medium", "high"].includes(effortRaw) ? effortRaw : "low") as "low" | "medium" | "high";

  return {
    async send(contents, systemInstruction, halves?: ProSystemParts, opts?: { replyOnly?: boolean }): Promise<ProTurn> {
      // The fixed rulebook and Claude's notes first, cached together; the clinic and the patient
      // after them, never cached.
      const notes = claudeNotes(halves?.clinical === true, halves?.canBook === true, halves?.dentistClinic === true);
      const system: Anthropic.TextBlockParam[] =
        halves?.rulebook && halves.rest.trim()
          ? [
              { type: "text", text: halves.rulebook },
              { type: "text", text: notes, cache_control: { type: "ephemeral" } },
              { type: "text", text: halves.rest },
            ]
          : [{ type: "text", text: `${systemInstruction}\n${notes}` }];
      const response = await client.messages.create({
        model: modelName,
        max_tokens: 4096,
        system,
        tools: CLAUDE_PRO_TOOLS,
        // Every round ends in a tool call, like Gemini's mode ANY; the last round may only reply.
        // CLAUDE_PRO_TOOL_CHOICE=auto lets the model think before it picks a tool (a forced call skips
        // thinking); a turn that then answers in plain text is `no_reply_tool`, like Gemini's.
        // Sonnet 5.5 accepts only "auto" (any forced choice is a 400), so "auto" there is every round.
        tool_choice:
          process.env.CLAUDE_PRO_TOOL_CHOICE === "auto" || !forcedToolChoiceOk(modelName)
            ? { type: "auto", disable_parallel_tool_use: true }
            : opts?.replyOnly
              ? { type: "tool", name: "reply", disable_parallel_tool_use: true }
              : { type: "any", disable_parallel_tool_use: true },
        thinking: { type: "adaptive" },
        output_config: { effort },
        messages: toClaudeMessages(contents),
      });

      const call = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
      const text = response.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n");
      // Only the first call is answered by the loop, so only it is replayed.
      const kept = response.content.filter((b) => b.type !== "tool_use" || b === call) as Anthropic.ContentBlockParam[];
      const u = response.usage;
      const cacheRead = u.cache_read_input_tokens ?? 0;
      const cacheWrite = u.cache_creation_input_tokens ?? 0;
      return {
        ...(call ? { functionCall: { name: call.name, args: (call.input ?? {}) as Record<string, unknown> } } : {}),
        text,
        usage: {
          usageMetadata: {
            promptTokenCount: u.input_tokens + cacheRead + cacheWrite,
            candidatesTokenCount: u.output_tokens,
            thoughtsTokenCount: 0,
            cachedContentTokenCount: cacheRead,
            cacheWriteTokenCount: cacheWrite,
          },
          stopReason: response.stop_reason,
        },
        ...(call ? { content: { role: "model", parts: [{ functionCall: { name: call.name, args: call.input } }], claude: kept } } : {}),
      };
    },
  };
}
