/**
 * The insurance reader's backup: the same paper, instructions and answer form, read by Claude Haiku.
 *
 * Used by /api/insurance/read only when Google's model fails (on 2026-12-03 Google answered "high
 * demand" to every DENT INN paper for hours, and nothing could be read). Haiku was compared with
 * Google on 328 DENT INN papers the same day: no money mistakes, no wrong years
 * (reports/insurance-reading-haiku-vs-gemini-2026-12-03.md). Its key is the insurance feature's own,
 * `ANTHROPIC_KEY_INSURANCE`, so its spend shows apart in the Anthropic console.
 *
 * The answer form is the reader's Gemini schema turned into JSON Schema and offered as the one tool
 * Claude must call; the tool's input is the same JSON Gemini returns, so `reader.normalize()` and
 * every check after it run unchanged.
 */

import Anthropic from "@anthropic-ai/sdk";

export const INSURANCE_CLAUDE_MODEL = "claude-haiku-5-5";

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

/** Gemini's schema as plain JSON Schema; `nullable` becomes `[type, "null"]`. Exported for the test. */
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
  parsed: unknown;
  usageMetadata: { promptTokenCount: number; candidatesTokenCount: number; cachedContentTokenCount: number };
};

export async function readApprovalWithClaude(opts: {
  apiKey: string;
  schema: Record<string, unknown>;
  prompt: string;
  data: Buffer;
  contentType: string;
  timeoutMs: number;
}): Promise<ClaudeReadResult> {
  const client = new Anthropic({ apiKey: opts.apiKey, maxRetries: 1, timeout: opts.timeoutMs });
  const base64 = opts.data.toString("base64");
  const paper: Anthropic.ContentBlockParam =
    opts.contentType === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } }
      : {
          type: "image",
          source: { type: "base64", media_type: opts.contentType as "image/jpeg" | "image/png" | "image/webp", data: base64 },
        };

  const response = await client.messages.create({
    model: INSURANCE_CLAUDE_MODEL,
    max_tokens: 8000,
    tools: [
      {
        name: "record_approval",
        description: "Record everything read from the insurance approval paper.",
        input_schema: geminiToJsonSchema(opts.schema as GeminiSchema) as Anthropic.Tool.InputSchema,
      },
    ],
    tool_choice: { type: "tool", name: "record_approval" },
    // The paper first, then the instructions (how Claude takes files; tested that way).
    messages: [{ role: "user", content: [paper, { type: "text", text: opts.prompt }] }],
  });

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
