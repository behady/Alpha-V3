import { cleanRules, RULE_LIMITS, type BotRules } from "./types";

/**
 * What approving one suggestion card does to the rules — pure, so the route only loads and saves.
 * A full box never loses a line silently: the owner names the line the new one replaces.
 */
export type CardDoc = { kind: string; box: string; text: string; answers?: string[] };
export type Decision = { text?: string; replaceLine?: string; answer?: string };
type ListBox = "alwaysDo" | "neverSay" | "handoffWhen";

/** The clinic facts a fact card may write into (settings/whatsapp.botFacts). */
export const FACT_KEYS = new Set(["walkIn", "installments", "payment", "mapsUrl", "parking", "insurance", "notOffered", "durations", "sessions", "aftercare", "whyUs", "consultation"]);

export type Applied =
  | { ok: true; rules: BotRules | null; fact: { key: string; line: string } | null; edited: boolean }
  | { ok: false; status: 400 | 409; error: string; full?: true; box?: ListBox; lines?: string[] };

const clean = (s: unknown): string => (typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "");

export function applyCard(current: BotRules, card: CardDoc, d: Decision): Applied {
  const edited = clean(d.text) !== "" && clean(d.text) !== clean(card.text);
  let line = clean(d.text) || clean(card.text);
  let box: string = card.box;

  if (card.kind === "question") {
    const answer = clean(d.answer);
    if (!answer) return { ok: false, status: 400, error: "Pick an answer first." };
    line = `لو حد سأل "${clean(card.text)}": ${answer}`;
    box = card.box === "handoffWhen" ? "handoffWhen" : "alwaysDo";
  }
  if (!line) return { ok: false, status: 400, error: "The line is empty." };

  if (box.startsWith("facts.")) {
    const key = box.slice("facts.".length);
    // A fact with nowhere of its own to go is still worth saying: it becomes an always-do line.
    if (FACT_KEYS.has(key)) return { ok: true, rules: null, fact: { key, line }, edited };
    box = "alwaysDo";
  }
  if (box !== "alwaysDo" && box !== "neverSay" && box !== "handoffWhen") {
    return { ok: false, status: 400, error: "Add ready replies on the page itself." };
  }

  const list = [...current[box]];
  if (list.includes(line)) return { ok: true, rules: null, fact: null, edited };
  const limit = RULE_LIMITS[box];
  const max = typeof limit === "number" ? limit : limit.n;
  const replace = clean(d.replaceLine);
  if (replace) {
    const at = list.indexOf(replace);
    if (at < 0) return { ok: false, status: 400, error: "The line to replace is not in that box any more." };
    list[at] = line;
  } else if (list.length >= max) {
    return { ok: false, status: 409, error: "That box is full. Pick a line to replace.", full: true, box, lines: list };
  } else {
    list.push(line);
  }
  return { ok: true, rules: cleanRules({ ...current, [box]: list }).rules, fact: null, edited };
}
