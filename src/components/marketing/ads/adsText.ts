import type { Judgement, LabelScore } from "@/lib/ads/scoring";
import type { LabelField } from "@/lib/ads/labels";

/** Marketing → Ads: the small rules and words. Pure. */

const JUDGEMENT: Record<Judgement, [ar: string, en: string]> = {
  winner: ["كسبان", "Winner"],
  ok: ["ماشي", "OK"],
  too_early: ["لسه بدري", "Too early"],
  weak: ["ضعيف", "Weak"],
};

export function judgementText(j: Judgement, isAr: boolean): string {
  return JUDGEMENT[j][isAr ? 0 : 1];
}

/** Chip colours: a fill, never coloured text on white (owner's taste). */
export const JUDGEMENT_CHIP: Record<Judgement, string> = {
  winner: "bg-emerald-600 text-white",
  ok: "bg-slate-200 text-slate-800",
  too_early: "bg-sky-600 text-white",
  weak: "bg-rose-600 text-white",
};

export function moneyEGP(n: number | null, isAr: boolean): string {
  if (n === null || !Number.isFinite(n)) return "—";
  const v = Math.round(n).toLocaleString("en-US");
  return isAr ? `${v} ج` : `EGP ${v}`;
}

/**
 * The best and the worst idea of one label field, for "what works for you". Needs at least two
 * ideas to compare. Best = the cheapest booking; worst = the most money spent with no booking,
 * else the dearest booking.
 */
export function bestAndWorst(labels: LabelScore[], field: LabelField): { best: LabelScore | null; worst: LabelScore | null } {
  const pools = labels.filter((l) => l.field === field && l.spend > 0);
  if (pools.length < 2) return { best: null, worst: null };
  const booked = pools.filter((l) => l.costPerBooking !== null).sort((a, b) => (a.costPerBooking ?? 0) - (b.costPerBooking ?? 0));
  const best = booked[0] ?? null;
  const none = pools.filter((l) => l.booked === 0).sort((a, b) => b.spend - a.spend);
  const worst = none[0] ?? (booked.length > 1 ? booked[booked.length - 1] : null);
  return { best, worst: worst && worst !== best ? worst : null };
}
