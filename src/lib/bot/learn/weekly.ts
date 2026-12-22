import type { JsonModel } from "@/lib/botPro/onboarding/jsonModel";
import type { BotRules } from "@/lib/bot/rules/types";
import { sanitizeSlang } from "@/lib/bot/slang/sanitize";
import type { SlangEntry } from "@/lib/bot/slang/types";
import { vetCards, type Card, type ChatForProof } from "./cards";

/**
 * The weekly learner. Two model calls at most: one tags new bot misses as patient / not a patient
 * (vendors, job seekers), one reads the week and proposes cards, slang and the top hand-off topics.
 * Everything it returns goes through vetCards / sanitizeSlang before it is written.
 */
export type Miss = { id: string; text: string; reason: string; audience?: string };
export type Feedback = { text: string; note?: string };

export interface LearnDeps {
  model: JsonModel;
  sinceMs: number;
  read: {
    chats(sinceMs: number): Promise<ChatForProof[]>;
    misses(sinceMs: number): Promise<Miss[]>;
    feedback(sinceMs: number): Promise<Feedback[]>;
    rules(): Promise<BotRules | null>;
    rejected(): Promise<Set<string>>;
    open(): Promise<Set<string>>;
  };
  write: {
    cards(c: Card[]): Promise<void>;
    slang(e: SlangEntry[]): Promise<void>;
    audience(tags: Array<{ id: string; audience: "patient" | "not_patient" }>): Promise<void>;
  };
}

const MAX_CHATS = 60;
const MAX_LINES = 30;
const MAX_MISSES = 120;
const HANDOFF_CARDS = 3;

const PROOF = {
  type: "array",
  items: {
    type: "object",
    properties: { chatId: { type: "string" }, quote: { type: "string" }, by: { type: "string", enum: ["patient", "staff"] } },
    required: ["chatId", "quote", "by"],
    additionalProperties: false,
  },
};

export const TAG_SCHEMA = {
  type: "object",
  properties: {
    tags: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "string" }, audience: { type: "string", enum: ["patient", "not_patient"] } },
        required: ["id", "audience"],
        additionalProperties: false,
      },
    },
  },
  required: ["tags"],
  additionalProperties: false,
};

export const LEARN_SCHEMA = {
  type: "object",
  properties: {
    cards: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["fact", "rule", "never_say", "question"] },
          box: { type: "string" },
          text: { type: "string" },
          answers: { type: "array", items: { type: "string" } },
          proof: PROOF,
        },
        required: ["kind", "box", "text", "proof"],
        additionalProperties: false,
      },
    },
    slang: {
      type: "array",
      items: { type: "object", properties: { phrase: { type: "string" }, meaning: { type: "string" } }, required: ["phrase", "meaning"], additionalProperties: false },
    },
    handoffTopics: {
      type: "array",
      items: {
        type: "object",
        properties: { topic: { type: "string" }, chats: { type: "integer" }, answer: { type: "string" }, box: { type: "string" }, proof: PROOF },
        required: ["topic", "chats", "answer", "box", "proof"],
        additionalProperties: false,
      },
    },
  },
  required: ["cards", "slang", "handoffTopics"],
  additionalProperties: false,
};

function tagPrompt(misses: Miss[]): string {
  return [
    "These are WhatsApp messages a dental clinic's assistant could not answer.",
    'For each one, say whether the writer is a patient (or someone asking for a patient) — "patient" — or not:',
    'a supplier, a salesperson, a job seeker, spam, a wrong number — "not_patient". When unsure, say "patient".',
    "Return every id exactly once.",
    "",
    JSON.stringify(misses.map((m) => ({ id: m.id, text: m.text.slice(0, 300) }))),
  ].join("\n");
}

function learnPrompt(chats: ChatForProof[], misses: Miss[], feedback: Feedback[], rules: BotRules | null): string {
  return [
    "You help the owner of an Egyptian dental clinic teach its WhatsApp assistant. Read this week's chats,",
    "the messages the assistant could not answer, and the owner's thumbs-down notes. Propose:",
    "",
    "1. cards — at most 10 short suggestions for the owner to approve:",
    '   - "fact": something about the clinic a STAFF member said in a chat (hours, branches, payment). box "facts.<key>"',
    "     (keys: address, hours, payment, installments, branches, consultation, parking). Never a fact from a patient's wish.",
    '   - "rule": how the assistant should talk or sell. box "alwaysDo".',
    '   - "never_say": a phrase the assistant used that staff corrected. box "neverSay".',
    '   - "question": something you cannot know from the chats. Give 2-4 short possible answers; never pick one.',
    "   Each card needs 1-3 proofs: the chatId and an EXACT quote (under 160 characters) copied from a line, and who said it.",
    "   Do not repeat a line already in the current rules. No prices, no medicine names, no phone numbers.",
    "2. slang — Egyptian words patients used that a careful reader could misread (times like س٦, day names, on-my-way phrases),",
    "   each with a short plain meaning. No prices, medicines or numbers that are not about time.",
    "3. handoffTopics — the topics that made the assistant pass chats to the team, with how many chats each, and a drafted",
    '   short answer line (box "alwaysDo", or "handoffWhen" if it truly needs a person) that would let the assistant answer next time.',
    "",
    "Write every card text, answer and meaning in the clinic's Egyptian Arabic, short and simple.",
    "",
    `Current rules: ${JSON.stringify(rules ? { alwaysDo: rules.alwaysDo, neverSay: rules.neverSay, handoffWhen: rules.handoffWhen } : {})}`,
    `Chats (each line is by patient, staff or bot): ${JSON.stringify(chats)}`,
    `Not answered: ${JSON.stringify(misses.map((m) => ({ text: m.text.slice(0, 300), reason: m.reason })))}`,
    `Thumbs-down: ${JSON.stringify(feedback.slice(0, 30))}`,
  ].join("\n");
}

export async function runWeeklyLearning(deps: LearnDeps): Promise<{ cards: number; slang: number; tagged: number; usage: { inTok: number; outTok: number } }> {
  const { read, write, model, sinceMs } = deps;
  const [allChats, misses, feedback, rules, rejected, open] = await Promise.all([
    read.chats(sinceMs),
    read.misses(sinceMs),
    read.feedback(sinceMs),
    read.rules(),
    read.rejected(),
    read.open(),
  ]);
  const usage = { inTok: 0, outTok: 0 };
  const add = (u: { inTok: number; outTok: number }) => {
    usage.inTok += u.inTok;
    usage.outTok += u.outTok;
  };

  // 1. Tag the misses nobody tagged yet; only those go to the model.
  const untagged = misses.filter((m) => !m.audience).slice(0, MAX_MISSES);
  const audience = new Map(misses.filter((m) => m.audience).map((m) => [m.id, m.audience as string]));
  let tagged = 0;
  if (untagged.length) {
    const res = await model.generate(tagPrompt(untagged), TAG_SCHEMA);
    add(res.usage);
    const asked = new Set(untagged.map((m) => m.id));
    const raw = (res.json as { tags?: unknown })?.tags;
    const tags = (Array.isArray(raw) ? raw : [])
      .map((t) => t as { id?: unknown; audience?: unknown })
      .filter((t): t is { id: string; audience: "patient" | "not_patient" } => typeof t.id === "string" && asked.has(t.id) && (t.audience === "patient" || t.audience === "not_patient"));
    const once = [...new Map(tags.map((t) => [t.id, t])).values()];
    for (const t of once) audience.set(t.id, t.audience);
    if (once.length) await write.audience(once);
    tagged = once.length;
  }

  // 2. Cards, slang and hand-off topics from the patients' side of the week.
  const patientMisses = misses.filter((m) => audience.get(m.id) !== "not_patient").slice(0, MAX_MISSES);
  const chats = allChats.slice(0, MAX_CHATS).map((c) => ({ chatId: c.chatId, lines: c.lines.slice(-MAX_LINES).map((l) => ({ by: l.by, text: l.text.slice(0, 400) })) }));
  if (!chats.length && !patientMisses.length && !feedback.length) return { cards: 0, slang: 0, tagged, usage };

  const res = await model.generate(learnPrompt(chats, patientMisses, feedback, rules), LEARN_SCHEMA);
  add(res.usage);
  const json = (res.json && typeof res.json === "object" ? res.json : {}) as { cards?: unknown; slang?: unknown; handoffTopics?: unknown };

  const topics = (Array.isArray(json.handoffTopics) ? json.handoffTopics : [])
    .map((t) => t as { chats?: unknown; answer?: unknown; box?: unknown; proof?: unknown })
    .sort((a, b) => (Number(b.chats) || 0) - (Number(a.chats) || 0))
    .slice(0, HANDOFF_CARDS)
    .map((t) => ({ kind: "handoff_answer", box: t.box === "handoffWhen" ? "handoffWhen" : "alwaysDo", text: t.answer, proof: t.proof }));
  const ideas = (Array.isArray(json.cards) ? json.cards : []) as unknown[];
  // Hand-off answers first: they are the ones that take work off the desk.
  const cards = vetCards({ cards: [...topics, ...ideas] }, { rules, rejected, open, chats });
  if (cards.length) await write.cards(cards);

  const slang = (Array.isArray(json.slang) ? json.slang : []).map(sanitizeSlang).filter((e): e is SlangEntry => e !== null);
  if (slang.length) await write.slang(slang);

  return { cards: cards.length, slang: slang.length, tagged, usage };
}
