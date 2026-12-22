import { neverSayHits, normalizeNeverSay } from "@/lib/botPro/checks";
import type { BotOffer } from "./types";

/**
 * The owner's own rules, checked in code on a reply before it is sent (both brains).
 *
 * Two rules here: a "never say" phrase, and an offer whose end date has passed (its price or its
 * wording). Dentist names hidden by the owner are already stripped from the model's words in
 * respond.ts for both brains, so they are not checked again here.
 *
 * When a rewrite still breaks a rule, `trimViolating` drops only the sentences that break it and
 * keeps the rest — the owner asked for as few hand-offs as possible. If nothing worth sending is
 * left (nothing, or only a greeting), it returns null and the caller hands off as before.
 */

export interface RuleCheckOpts {
  neverSay: string[];
  ended: BotOffer[];
}

export type RuleViolation = { rule: "never_say" | "ended_offer"; detail: string };

const foldDigits = (s: string): string =>
  s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

/** Every whole number in the text, thousands separators removed ("1,000" → "1000"). */
function numbersIn(text: string): string[] {
  return (foldDigits(text).replace(/(\d)[,٬](?=\d{3})/g, "$1").match(/\d+/g) || []);
}

function offerHit(reply: string, offer: BotOffer): boolean {
  const said = new Set(numbersIn(reply));
  if (numbersIn(offer.price || "").some((n) => n.length >= 3 && said.has(n))) return true;
  const head = normalizeNeverSay(offer.text).slice(0, 20).trim();
  return head.length >= 8 && normalizeNeverSay(reply).includes(head);
}

export function ruleViolations(reply: string, opts: RuleCheckOpts): RuleViolation[] {
  const out: RuleViolation[] = [];
  const said = opts.neverSay.length ? neverSayHits(reply, opts.neverSay) : [];
  if (said.length) out.push({ rule: "never_say", detail: said.join(", ") });
  const ended = opts.ended.filter((o) => offerHit(reply, o));
  if (ended.length) out.push({ rule: "ended_offer", detail: ended.map((o) => o.text).join(", ") });
  return out;
}

const GREETINGS = new Set(["اهلا", "اهلا بحضرتك", "اهلا وسهلا", "اهلا وسهلا بحضرتك", "اهلا بيك", "اهلا بيكي", "مرحبا", "مرحبا بحضرتك", "مساء الخير", "صباح الخير", "السلام عليكم", "hi", "hello", "welcome"]);

/** Letters and spaces only, alef folded — "أهلاً بحضرتك 🌷!" → "اهلا بحضرتك". */
function bare(s: string): string {
  return s
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/[^\p{L}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function trimViolating(reply: string, opts: RuleCheckOpts): string | null {
  const lines = reply.split("\n").map((line) =>
    line
      .split(/(?<=[.؟?!])\s+/)
      .filter((sentence) => sentence.trim() && ruleViolations(sentence, opts).length === 0)
      .join(" ")
      .trim()
  );
  const kept = lines.filter(Boolean);
  if (!kept.length) return null;
  if (kept.every((l) => !bare(l) || GREETINGS.has(bare(l)))) return null;
  return kept.join("\n");
}
