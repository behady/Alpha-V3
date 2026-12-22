import Anthropic from "@anthropic-ai/sdk";
import { JSON_MODEL_TIMEOUT_MS, type JsonModel } from "@/lib/botPro/onboarding/jsonModel";

const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

/**
 * The learner's model call on Claude: a prompt in, JSON in the given shape out, with token counts.
 * Reads no environment; the route passes the key and the model.
 */
export function claudeJson(apiKey: string, model: string, opts: { maxTokens?: number } = {}): JsonModel {
  const maxTokens = opts.maxTokens ?? 8000;
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: JSON_MODEL_TIMEOUT_MS });
  return {
    async generate(prompt, schema) {
      const res = await client.messages.create({
        model,
        max_tokens: maxTokens,
        output_config: { format: { type: "json_schema", schema: schema as Record<string, unknown> } },
        messages: [{ role: "user", content: prompt }],
      });
      // A cut-off answer is half a JSON document: say so, instead of "Unexpected end of JSON input".
      if (res.stop_reason === "max_tokens") throw new Error(`answer cut off at ${maxTokens} tokens (${count(res.usage?.output_tokens)} written)`);
      const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
      return { json: JSON.parse(text) as unknown, usage: { inTok: count(res.usage?.input_tokens), outTok: count(res.usage?.output_tokens) } };
    },
  };
}
