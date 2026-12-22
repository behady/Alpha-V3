import type { JsonModel } from "@/lib/botPro/onboarding/jsonModel";
import type { BotFacts, BotScript } from "@/types/whatsapp";
import type { BotRules } from "./types";

const SCHEMA = {
  type: "object",
  properties: { clashes: { type: "array", items: { type: "string" } } },
  required: ["clashes"],
  additionalProperties: false,
};
const MAX_CLASHES = 8;

/**
 * Lines on the Bot rules page that pull against each other ("Tone is formal but Always-do asks for
 * dialect"), shown before saving. One cheap call; any failure is "no clashes" — this check never
 * stands between the owner and a save.
 */
export async function findClashes(rules: BotRules, facts: BotFacts, scripts: BotScript[], model: JsonModel): Promise<string[]> {
  const lines = rules.alwaysDo.length + rules.neverSay.length + rules.handoffWhen.length + rules.offers.length;
  if (!lines) return [];
  const prompt = [
    "A dental clinic owner wrote these instructions for the clinic's WhatsApp assistant. List the places",
    "where two instructions contradict each other, so the assistant could not follow both (for example:",
    'tone is formal but a rule asks for street dialect; a "never say" phrase that a ready reply says;',
    "an offer that a rule forbids mentioning). Only real contradictions; none is a fine answer.",
    "Write each clash as one short sentence in Egyptian Arabic that names both lines.",
    "",
    JSON.stringify({
      tone: rules.tone,
      prices: rules.prices,
      offers: rules.offers.map((o) => ({ text: o.text, endsOn: o.endsOn })),
      alwaysDo: rules.alwaysDo,
      neverSay: rules.neverSay,
      sendToTeamWhen: rules.handoffWhen,
      facts,
      readyReplies: scripts.slice(0, 30).map((s) => ({ when: s.triggers, reply: s.reply })),
    }),
  ].join("\n");
  try {
    const res = await model.generate(prompt, SCHEMA);
    const raw = (res.json as { clashes?: unknown })?.clashes;
    return (Array.isArray(raw) ? raw : [])
      .filter((c): c is string => typeof c === "string" && c.trim() !== "")
      .map((c) => c.trim().slice(0, 300))
      .slice(0, MAX_CLASHES);
  } catch {
    return [];
  }
}
