import type { BotBrief, BotFacts } from "@/types/whatsapp";
import type { ClinicLayer } from "@/lib/botPro/layer";
import { cleanBrief } from "@/lib/bot/brief";
import { activeOffers, activeOffersText } from "./activeOffers";
import type { BotRules } from "./types";
import type { WelcomeOffer } from "./welcome";

/**
 * The one adapter between the Bot rules page and the two brains.
 *
 * A clinic that has not switched (`live` false, or no rules doc) gets its inputs back untouched —
 * the same objects — so its prompts stay byte-identical. A switched clinic gets:
 *   - facts with `offers` = the running offers only (and no `offersUntil`: the end dates now live
 *     on each offer);
 *   - a brief holding only tone and prices — its old free-text neverSay/handoffWhen are retired;
 *   - the rules as a ClinicLayer (what Pro reads and checks against) and the same lines as
 *     coaching text (what the standard brain reads), so both brains follow the same lines;
 *   - the welcome bubbles of the first running offer that has some.
 */

export interface EffectiveInput {
  facts: BotFacts;
  brief: BotBrief;
  coaching: string;
  rules: BotRules | null;
  live: boolean;
  todayKey: string;
}

export interface EffectiveSettings {
  facts: BotFacts;
  brief: BotBrief;
  coaching: string;
  /** The rules as Pro's clinic layer; null when the clinic has not switched. */
  layer: ClinicLayer | null;
  /** The rules themselves (for the reply checks); null when the clinic has not switched. */
  rules: BotRules | null;
  /** The running offers that have welcome messages; the ad picks its own (rules/welcome). */
  welcomeOffers: WelcomeOffer[];
}

const section = (title: string, lines: string[]): string => (lines.length ? `${title}\n${lines.map((l) => `- ${l}`).join("\n")}` : "");

/** The three line boxes as one block of instructions, empty when all three are empty. */
export function rulesCoachingText(rules: BotRules): string {
  return [
    section("اعمل دايماً:", rules.alwaysDo),
    section("ممنوع تقول أبداً:", rules.neverSay),
    section("حوّل المحادثة للفريق لما:", rules.handoffWhen),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function effectiveBotSettings(input: EffectiveInput): EffectiveSettings {
  const { facts, brief, coaching, rules, live, todayKey } = input;
  if (!live || !rules) return { facts, brief, coaching, layer: null, rules: null, welcomeOffers: [] };

  const { offers: _oldOffers, offersUntil: _oldUntil, ...rest } = facts;
  void _oldOffers;
  void _oldUntil;
  const offersText = activeOffersText(rules, todayKey);
  const nextFacts: BotFacts = offersText ? { ...rest, offers: offersText } : rest;

  const welcomeOffers: WelcomeOffer[] = activeOffers(rules, todayKey)
    .filter((o) => o.welcome?.length)
    .map((o) => ({ text: o.text, ...(o.price ? { price: o.price } : {}), welcome: [...(o.welcome ?? [])] }));

  return {
    facts: nextFacts,
    brief: cleanBrief({ tone: rules.tone === "formal" ? "formal" : "friendly", prices: rules.prices }),
    coaching: rulesCoachingText(rules),
    layer: { rules: rules.alwaysDo, handoffWhen: rules.handoffWhen, neverSay: rules.neverSay, promptSection: "" },
    rules,
    welcomeOffers,
  };
}
