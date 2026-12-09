/**
 * The insurance reader: the paper, the instructions and the answer form, read by Claude.
 *
 * Claude reads first since 2026-12-03 (that day Google answered "high demand" to every DENT INN paper
 * for hours; Haiku was compared with Google on 328 DENT INN papers the same day: no money mistakes, no
 * wrong years, reports/insurance-reading-haiku-vs-gemini-2026-12-03.md). Since 2026-12-09 every paper
 * is read by Sonnet (owner), Haiku stepping in when Sonnet fails; `INSURANCE_READ_MODEL` names another
 * model without a code change. The key is the insurance feature's own, `ANTHROPIC_KEY_INSURANCE`, so
 * its spend shows apart in the Anthropic console.
 *
 * The answer form is the reader's Gemini schema turned into JSON Schema and offered as the one tool
 * Claude must call; the tool's input is the same JSON Gemini returns, so `reader.normalize()` and
 * every check after it run unchanged.
 */

import Anthropic from "@anthropic-ai/sdk";

/** The model that reads every paper unless `INSURANCE_READ_MODEL` names another. */
export const INSURANCE_DEFAULT_MODEL = "claude-sonnet-5-5";
/** The model that reads when the first one fails or runs out of time. */
export const INSURANCE_BACKUP_MODEL = "claude-haiku-5-5";

export function insuranceReadModel(env: Record<string, string | undefined> = process.env): string {
  return (env.INSURANCE_READ_MODEL || "").trim() || INSURANCE_DEFAULT_MODEL;
}

/**
 * Can the answer form be forced on this model? Haiku takes a forced tool. Sonnet 5.5 (and Opus 5.5,
 * Fable 5.1/5.2) refuse one with a 400 on every request, so they are offered the one tool and told to
 * use it; an answer without the tool is a failed reading and the backup reads.
 */
export function forcesToolChoice(model: string): boolean {
  return /^claude-haiku/.test(model);
}

/** Said after the instructions when the tool is offered rather than forced. */
const USE_THE_TOOL = "Record your reading by calling the record_approval tool once, with every field.";

/** Claude's limit for one picture is 5 MB of base64, which is about 3.7 MB of file. */
const MAX_IMAGE_BYTES = 3_700_000;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

/** Tested on NextCare papers: without it Haiku dropped short typed tooth notes on 44 lines. */
export const NEXTCARE_TOOTH_NOTE =
  "Tooth notes are conditions too: short notes such as ur7, l.l.6, U.L 5-6 or LR 4-6, typed or handwritten, under شروط خاصة بالموافقة or on the مقدم الخدمة line at the bottom. Copy every one of them into conditions, even when it repeats.";

type GeminiSchema = {
  type?: string;
  description?: string;
  enum?: string[];
  nullable?: boolean;
  properties?: Record<string, GeminiSchema>;
  required?: string[];
  items?: GeminiSchema;
};

/**
 * Gemini's schema as plain JSON Schema; `nullable` becomes `[type, "null"]`, and every object says it
 * takes no other fields (Claude had moved `lines` inside `header` and added keys of its own). That is a
 * description, not enforced: strict tool use would enforce it, but AXA's form has 17 nullable fields
 * and strict mode takes at most 16. Exported for the test.
 */
export function geminiToJsonSchema(s: GeminiSchema): Record<string, unknown> {
  const t = String(s.type || "object").toLowerCase();
  return {
    type: s.nullable ? [t, "null"] : t,
    ...(s.description ? { description: s.description } : {}),
    ...(s.enum ? { enum: s.enum } : {}),
    ...(s.properties
      ? { properties: Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, geminiToJsonSchema(v)])) }
      : {}),
    ...(s.required ? { required: s.required } : {}),
    ...(s.items ? { items: geminiToJsonSchema(s.items) } : {}),
    ...(t === "object" ? { additionalProperties: false } : {}),
  };
}

/** Can Claude take this file as it is? */
export function claudeCanRead(contentType: string, bytes: number): boolean {
  if (contentType === "application/pdf") return true;
  return IMAGE_TYPES.has(contentType) && bytes <= MAX_IMAGE_BYTES;
}

/**
 * The file as Claude can take it: PDFs and small photos as they are; a big JPG/PNG/WebP photo shrunk
 * to 2,400 pixels on its long side as a JPG (how the 328-paper test sent the 10 big ones). HEIC
 * cannot be opened on the server, so it returns null and the paper stays with Google.
 */
export async function prepareForClaude(
  data: Buffer,
  contentType: string,
): Promise<{ data: Buffer; contentType: string } | null> {
  if (claudeCanRead(contentType, data.length)) return { data, contentType };
  if (!IMAGE_TYPES.has(contentType)) return null;
  try {
    const sharp = (await import("sharp")).default;
    for (const quality of [85, 70]) {
      const out = await sharp(data).rotate().resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true }).jpeg({ quality }).toBuffer();
      if (out.length <= MAX_IMAGE_BYTES) return { data: out, contentType: "image/jpeg" };
    }
  } catch {
    // No image tool on this server, or a broken picture: Google stays the only reader.
  }
  return null;
}

/** Gemini-shaped usage, so the route's usage meter records Claude's tokens the same way. */
export type ClaudeReadResult = {
  /** The tool's input exactly as Claude returned it (null when it did not call the tool). */
  parsed: unknown;
  usageMetadata: { promptTokenCount: number; candidatesTokenCount: number; cachedContentTokenCount: number };
};

export async function readApprovalWithClaude(opts: {
  apiKey: string;
  model: string;
  schema: Record<string, unknown>;
  prompt: string;
  data: Buffer;
  contentType: string;
  timeoutMs: number;
}): Promise<ClaudeReadResult> {
  const client = new Anthropic({ apiKey: opts.apiKey, maxRetries: 1, timeout: opts.timeoutMs });
  const forced = forcesToolChoice(opts.model);
  const base64 = opts.data.toString("base64");
  const paper: Anthropic.ContentBlockParam =
    opts.contentType === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } }
      : {
          type: "image",
          source: { type: "base64", media_type: opts.contentType as "image/jpeg" | "image/png" | "image/webp", data: base64 },
        };

  const instructions = forced ? opts.prompt : `${opts.prompt}\n\n${USE_THE_TOOL}`;

  const response = await client.messages.create({
    model: opts.model,
    // Sonnet thinks before it answers, and its thinking counts here; a full paper's answer is ~3,000.
    max_tokens: forced ? 8000 : 16000,
    tools: [
      {
        name: "record_approval",
        description: "Record everything read from the insurance approval paper.",
        input_schema: geminiToJsonSchema(opts.schema as GeminiSchema) as Anthropic.Tool.InputSchema,
      },
    ],
    tool_choice: forced ? { type: "tool", name: "record_approval" } : { type: "auto" },
    // The paper first, then the instructions (how Claude takes files; tested that way).
    messages: [{ role: "user", content: [paper, { type: "text", text: instructions }] }],
    // The SDK's timeout is per try and it retries once; the signal caps the whole call at the route's limit.
  }, { signal: AbortSignal.timeout(opts.timeoutMs) });

  const call = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
  const u = response.usage;
  const cacheRead = u.cache_read_input_tokens ?? 0;
  const cacheWrite = u.cache_creation_input_tokens ?? 0;
  return {
    parsed: call?.input ?? null,
    usageMetadata: {
      promptTokenCount: u.input_tokens + cacheRead + cacheWrite,
      candidatesTokenCount: u.output_tokens,
      cachedContentTokenCount: cacheRead,
    },
  };
}

/**
 * NextCare prints the approval number inside Arabic text, and Claude sometimes copies it with the
 * letter moved to the end by the right-to-left order ("0015218308/1C" for "C0015218308/1", seen on
 * a real DENT INN paper). Put the letter back in front; anything else is left as read.
 */
export function fixFlippedApprovalNumber(value: string): string {
  const m = /^(\d{7,})(\/\d+)?([A-Z]{1,3})$/.exec(value.trim().toUpperCase());
  return m ? `${m[3]}${m[1]}${m[2] ?? ""}` : value;
}
