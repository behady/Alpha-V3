import type { Judgement, LabelScore } from "@/lib/ads/scoring";
import type { LabelField } from "@/lib/ads/labels";
import type { TunedValues } from "@/lib/ads/settings";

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

type MoveLike = { kind: string; objectName?: string; from?: number; to?: number; idea?: string; [k: string]: unknown };

/** One suggested move as one sentence. */
export function moveText(m: MoveLike, isAr: boolean): string {
  const name = `«${m.objectName ?? ""}»`;
  const money = (v: number | undefined) => moneyEGP(v ?? null, isAr);
  switch (m.kind) {
    case "raise":
      return isAr ? `زوّد ميزانية ${name} من ${money(m.from)} لـ ${money(m.to)} في اليوم` : `Raise ${name} from ${money(m.from)} to ${money(m.to)} a day`;
    case "lower":
      return isAr ? `قلّل ميزانية ${name} من ${money(m.from)} لـ ${money(m.to)} في اليوم` : `Lower ${name} from ${money(m.from)} to ${money(m.to)} a day`;
    case "pause":
      return isAr ? `وقّف ${name}` : `Stop ${name}`;
    case "resume":
      return isAr ? `شغّل ${name} تاني` : `Turn ${name} back on`;
    case "tune_value":
      return isAr ? `غيّر «${tunedName(m.key as string, true)}» من ${m.from} لـ ${m.to}` : `Change «${tunedName(m.key as string, false)}» from ${m.from} to ${m.to}`;
    case "propose_idea":
      return isAr ? `فكرة إعلان جديدة: ${m.idea ?? ""}` : `New ad idea: ${m.idea ?? ""}`;
    default:
      return m.kind;
  }
}

type ActionLike = { kind: string; objectName: string; before: { budget?: number; status?: string; value?: number }; after: { budget?: number; status?: string; value?: number } };

/** One change made on Meta, for the history list. */
export function actionText(a: ActionLike, isAr: boolean): string {
  if (a.after.value !== undefined) {
    return `«${tunedName(a.objectName, isAr)}»: ` + (isAr ? `من ${a.before.value} لـ ${a.after.value}` : `${a.before.value} → ${a.after.value}`) + (a.kind === "undo" ? (isAr ? " (رجوع)" : " (undo)") : "");
  }
  const name = `«${a.objectName}»: `;
  const undo = a.kind === "undo" ? (isAr ? " (رجوع)" : " (undo)") : "";
  if (a.after.budget !== undefined) {
    return name + (isAr ? `الميزانية من ${moneyEGP(a.before.budget ?? null, true)} لـ ${moneyEGP(a.after.budget, true)}` : `budget ${moneyEGP(a.before.budget ?? null, false)} → ${moneyEGP(a.after.budget, false)}`) + undo;
  }
  const on = a.after.status === "ACTIVE";
  const why = a.kind === "cap_stop" ? (isAr ? " (أقصى صرف اليوم)" : " (daily cap)") : a.kind === "cap_resume" ? (isAr ? " (يوم جديد)" : " (new day)") : "";
  return name + (on ? (isAr ? "اشتغلت تاني" : "back on") : isAr ? "اتوقفت" : "stopped") + why + undo;
}

/** The tuned values' names, for the settings card, the suggestions and the history. */
export const TUNED_NAME: Record<keyof TunedValues, [string, string]> = {
  judgeAfterX: ["نحكم على الإعلان بعد ما يصرف (× الهدف)", "Judge after spending (× target)"],
  weakAtX: ["ضعيف لو صرف ومفيش حجز (× الهدف)", "Weak after spending with no booking (× target)"],
  winnerMinDays: ["الكسبان: أقل عدد أيام", "Winner: fewest days"],
  winnerMinBookings: ["الكسبان: أقل عدد حجوزات", "Winner: fewest bookings"],
  minAgeDays: ["مفيش حكم قبل (أيام)", "No verdict before (days)"],
  fatigueFrequency: ["زهق: الشخص شافه أكتر من (مرة في الأسبوع)", "Tired: seen more than (times a week)"],
  fatigueCtrDrop: ["زهق: الضغطات قلت بنسبة", "Tired: clicks down by"],
  windowDays: ["بنحسب آخر (يوم)", "Look back (days)"],
};

const tunedName = (key: string | undefined, isAr: boolean) => {
  const n = TUNED_NAME[key as keyof TunedValues];
  return n ? n[isAr ? 0 : 1] : key ?? "";
};

/** Who made a change: a person's name, or the Autopilot. */
export function actorText(uid: string | undefined, name: string | null | undefined, isAr: boolean): string {
  if (uid === "autopilot") return isAr ? "الطيار الآلي" : "Autopilot";
  return name ?? "";
}
