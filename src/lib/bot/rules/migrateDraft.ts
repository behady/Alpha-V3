import { normalizeNeverSay } from "@/lib/botPro/checks";
import type { ClinicLayer } from "@/lib/botPro/layer";
import type { BotBrief, BotFacts } from "@/types/whatsapp";
import { cleanRules, type BotOffer, type BotRules } from "./types";

/**
 * A clinic's switch to the Bot rules page starts from a draft built from the five places its bot
 * read before: the clinic facts (offers + offersUntil), the brief, the coaching box (split by a
 * model call), and the learned Pro layer. The owner reads the draft, sees the replay, approves.
 *
 * The learned Pro layer's hand-off lines are NOT carried (spec §5: the owner wants fewer hand-offs,
 * and these were learned, not chosen); they are listed in `flags` for the owner to re-add.
 */
export type CoachingSplit = { offers: Array<{ text: string; price?: string }>; alwaysDo: string[]; neverSay: string[] };
export type OldSettings = { facts: BotFacts; brief: BotBrief; coaching: string; layer: ClinicLayer | null };

export const UNDO_DAYS = 30;
const OFFER_DAYS_GUESS = 30;
const DAY_MS = 86_400_000;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

const lines = (text: string | undefined): string[] =>
  String(text || "")
    .split(/[\n،.]+/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);

function addDays(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Unique by the spelling never-say lines are compared in, first one wins. */
function unique(list: string[]): string[] {
  const seen = new Set<string>();
  return list.filter((l) => {
    const k = normalizeNeverSay(l);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export async function draftFromOld(
  old: OldSettings,
  splitCoaching: (text: string) => Promise<CoachingSplit>,
  todayKey: string
): Promise<{ rules: BotRules; flags: string[]; overflow: string[] }> {
  const flags: string[] = [];
  const split: CoachingSplit = old.coaching.trim() ? await splitCoaching(old.coaching.trim()) : { offers: [], alwaysDo: [], neverSay: [] };

  const until = DATE_KEY.test(String(old.facts.offersUntil || "")) ? String(old.facts.offersUntil) : "";
  const rawOffers = [
    ...split.offers,
    ...(String(old.facts.offers || "").trim() ? [{ text: String(old.facts.offers).trim() }] : []),
  ];
  const offerSeen = new Set<string>();
  const offers: BotOffer[] = [];
  for (const [i, o] of rawOffers.entries()) {
    const key = normalizeNeverSay(o.text);
    if (!key || offerSeen.has(key)) continue;
    offerSeen.add(key);
    offers.push({ id: `o${i + 1}`, text: o.text.trim(), ...(o.price?.trim() ? { price: o.price.trim() } : {}), endsOn: until || addDays(todayKey, OFFER_DAYS_GUESS) });
  }
  if (offers.length && !until) flags.push("offer_end_guessed");
  if (offers.length && until && until < todayKey) flags.push("offer_already_ended");

  for (const line of old.layer?.handoffWhen ?? []) flags.push(`handoff_not_carried:${line}`);

  const draft = {
    offers,
    alwaysDo: unique([...lines(old.brief.focus), ...(old.layer?.rules ?? []), ...split.alwaysDo]),
    neverSay: unique([...lines(old.brief.neverSay), ...(old.layer?.neverSay ?? []), ...split.neverSay]),
    handoffWhen: unique(lines(old.brief.handoffWhen)),
    tone: old.brief.tone === "formal" ? "formal" : "warm",
    prices: old.brief.prices === "exact" || old.brief.prices === "consult" ? old.brief.prices : "ranges",
  };
  const { rules, overflow } = cleanRules(draft);
  return { rules, flags, overflow };
}

export function canUndoSwitch(switchedAtMs: number | undefined, nowMs: number): boolean {
  return typeof switchedAtMs === "number" && switchedAtMs > 0 && nowMs - switchedAtMs <= UNDO_DAYS * DAY_MS;
}

/** How a replayed answer compares with what the bot really said: "better" = it used to hand off. */
export function markReplay(oldReply: { text: string; handoff: boolean }, newReply: { text: string; handoff: boolean }): "same" | "better" | "check" {
  if (normalizeNeverSay(oldReply.text) === normalizeNeverSay(newReply.text) && oldReply.handoff === newReply.handoff) return "same";
  if (oldReply.handoff && !newReply.handoff && newReply.text.trim()) return "better";
  return "check";
}
