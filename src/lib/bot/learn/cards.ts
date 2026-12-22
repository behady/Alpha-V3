import { createHash } from "node:crypto";
import { strayDrugNames } from "@/lib/bot/drugGuard";
import { moneyFigures, neverSayHits, normalizeNeverSay } from "@/lib/botPro/checks";
import { sanitizeLayer } from "@/lib/botPro/layer";
import type { BotRules } from "@/lib/bot/rules/types";

/**
 * A suggestion the owner approves or rejects on the Bot rules page. The learner proposes; this file
 * decides, in code, which proposals are even shown — the model's word is not enough.
 */
export type CardKind = "fact" | "rule" | "never_say" | "handoff_answer" | "question";
export type CardProof = { chatId: string; quote: string; by: "patient" | "staff" };
export type Card = {
  kind: CardKind;
  /** "facts.<key>" | "alwaysDo" | "neverSay" | "handoffWhen" | "replies" */
  box: string;
  text: string;
  answers?: string[];
  proof: CardProof[];
  clashesWith?: string;
  fingerprint: string;
};

export type ChatForProof = { chatId: string; lines: Array<{ by: "patient" | "staff" | "bot"; text: string }> };

export const MAX_CARDS = 10;
export const QUOTE_MAX = 160;
const TEXT_MAX = 200;
const KINDS = new Set<CardKind>(["fact", "rule", "never_say", "handoff_answer", "question"]);
const BOXES = /^(facts\.[a-zA-Z]{2,30}|alwaysDo|neverSay|handoffWhen|replies)$/;

export function fingerprintOf(kind: string, text: string): string {
  return createHash("sha1").update(`${kind}\n${normalizeNeverSay(text)}`).digest("hex").slice(0, 16);
}

const str = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/** Card text safe to show and later to prompt with: no price, no medicine; rules also no bare number. */
function safeText(kind: CardKind, box: string, text: string): boolean {
  if (!text || text.length > TEXT_MAX) return false;
  if (moneyFigures(text).length || strayDrugNames(text, "").length) return false;
  // A fact may carry a number (hours, a floor); every other line goes through the layer sanitiser.
  if (kind === "fact" || box.startsWith("facts.")) return true;
  const key = box === "neverSay" ? "neverSay" : box === "handoffWhen" ? "handoffWhen" : "rules";
  return sanitizeLayer({ [key]: [text] }).layer[key as "rules"].length === 1;
}

/** A quote counts only when it is really in that chat, in a line by that speaker. */
function realProof(raw: unknown, chats: ChatForProof[] | undefined): CardProof[] {
  if (!Array.isArray(raw)) return [];
  const out: CardProof[] = [];
  for (const p of raw) {
    const r = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
    const chatId = str(r.chatId);
    const quote = str(r.quote);
    const by = r.by === "staff" ? "staff" : r.by === "patient" ? "patient" : null;
    if (!chatId || !quote || !by || quote.length > QUOTE_MAX) continue;
    if (chats) {
      const chat = chats.find((c) => c.chatId === chatId);
      const said = chat?.lines.some((l) => l.by === by && l.text.replace(/\s+/g, " ").includes(quote));
      if (!said) continue;
    }
    out.push({ chatId, quote, by });
  }
  return out.slice(0, 3);
}

export function vetCards(
  raw: unknown,
  ctx: { rules: BotRules | null; rejected: Set<string>; open: Set<string>; chats?: ChatForProof[] }
): Card[] {
  const list = raw && typeof raw === "object" && Array.isArray((raw as { cards?: unknown }).cards) ? (raw as { cards: unknown[] }).cards : [];
  const rules = ctx.rules;
  const present = new Set([...(rules?.alwaysDo ?? []), ...(rules?.neverSay ?? []), ...(rules?.handoffWhen ?? [])].map(normalizeNeverSay));
  const seen = new Set<string>();
  const out: Card[] = [];
  for (const item of list) {
    if (out.length >= MAX_CARDS) break;
    const r = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const kind = r.kind as CardKind;
    const box = str(r.box);
    const text = str(r.text);
    if (!KINDS.has(kind) || !BOXES.test(box) || !safeText(kind, box, text)) continue;
    if (present.has(normalizeNeverSay(text))) continue;
    const fingerprint = fingerprintOf(kind, text);
    if (ctx.rejected.has(fingerprint) || ctx.open.has(fingerprint) || seen.has(fingerprint)) continue;
    const proof = realProof(r.proof, ctx.chats);
    if (!proof.length) continue;
    // The rule that kills "the patient wished for a branch, so we have one".
    if (kind === "fact" && !proof.some((p) => p.by === "staff")) continue;
    const card: Card = { kind, box, text, proof, fingerprint };
    if (kind === "question") {
      const answers = Array.isArray(r.answers) ? [...new Set(r.answers.map(str).filter((a) => a && a.length <= 80))] : [];
      if (answers.length < 2) continue;
      card.answers = answers.slice(0, 4);
    }
    const clash = rules?.neverSay.length && kind !== "never_say" ? neverSayHits(text, rules.neverSay)[0] : undefined;
    if (clash) card.clashesWith = clash;
    seen.add(fingerprint);
    out.push(card);
  }
  return out;
}
