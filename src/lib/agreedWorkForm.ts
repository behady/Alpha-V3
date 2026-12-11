/**
 * The booking pop-up's "Agreed work" box (dentist web part 9, W5), as plain rules.
 *
 * Ticked plan jobs go on the appointment as `planItems` (lib/planBooking). Booking never charges:
 * nothing here touches money or any charge. Treatments typed by hand in the
 * pop-up are a different thing and are written exactly as before (lib/bookingService).
 *
 * Old records: an appointment that never had plan jobs, saved with none ticked, carries no
 * `planItems` key in its payload or its write — byte-identical to before.
 */

import { bookingMinutes, planItemKey, planItemsPayload, toPlanItems, type OfferGroup, type PlanItem } from "@/lib/planBooking";
import type { Lang } from "@/lib/plansV2";

export const AGREED_WORK_WORDS = {
  title: { en: "Agreed work", ar: "الشغل المتفق عليه" },
  hint: { en: "From the patient's plan. Booking does not charge.", ar: "من خطة المريض. الحجز مش بيحسب فلوس." },
  /** A job this booking holds that the plan no longer offers (edited, or already started). */
  onThisBooking: { en: "on this booking", ar: "على الحجز ده" },
} as const;

/** Shown when the plan has jobs to book, or the appointment already holds some. */
export function showAgreedWork(offer: readonly OfferGroup[], stored: readonly PlanItem[]): boolean {
  return offer.length > 0 || stored.length > 0;
}

/**
 * The ticks the box opens with. A NEW booking: the next plan visit (the pre-ticked group). An
 * existing appointment: only what it stored — opening an old visit must never tick anything, or
 * autosave would write jobs onto it that nobody chose.
 */
export function initialTicks(offer: readonly OfferGroup[], stored: readonly PlanItem[], editing: boolean): Set<string> {
  if (editing) return new Set(stored.map(planItemKey));
  const first = offer.find((g) => g.preTicked);
  return new Set(first ? first.items.map(planItemKey) : []);
}

export function toggleTick(ticked: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(ticked);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

/** A whole plan visit: all on, or (when all were on) all off. */
export function toggleGroup(ticked: ReadonlySet<string>, group: OfferGroup): Set<string> {
  const keys = group.items.map(planItemKey);
  const allOn = keys.every((k) => ticked.has(k));
  const next = new Set(ticked);
  for (const k of keys) {
    if (allOn) next.delete(k);
    else next.add(k);
  }
  return next;
}

/**
 * The ticked jobs as items, in offer order, then the stored ones the offer no longer has (a line
 * deleted or started since): those keep the name they were booked with.
 */
export function tickedItems(offer: readonly OfferGroup[], stored: readonly PlanItem[], ticked: ReadonlySet<string>): PlanItem[] {
  const out: PlanItem[] = [];
  const seen = new Set<string>();
  for (const it of [...offer.flatMap((g) => g.items), ...stored]) {
    const k = planItemKey(it);
    if (!ticked.has(k) || seen.has(k)) continue;
    seen.add(k);
    out.push(it);
  }
  return out;
}

/** Stored jobs the offer does not list: shown under the groups so they can be kept or unticked. */
export function storedExtras(offer: readonly OfferGroup[], stored: readonly PlanItem[]): PlanItem[] {
  const offered = new Set(offer.flatMap((g) => g.items.map(planItemKey)));
  return stored.filter((i) => !offered.has(planItemKey(i)));
}

/**
 * The length to set, or null to leave it. Until the desk picks a length by hand it follows the
 * ticked jobs' minutes (at least 15); nothing ticked goes back to the clinic's default.
 */
export function autoDuration(args: { touched: boolean; items: readonly PlanItem[]; fallback: number }): number | null {
  if (args.touched) return null;
  return bookingMinutes(args.items) || args.fallback;
}

/** The length buttons, plus one for a length that is not among them (so the picker shows it). */
export function durationChoices<T extends { label: string; value: number }>(options: T[], duration: number, lang: Lang): T[] {
  const n = Number(duration) || 0;
  if (n <= 0 || options.some((o) => o.value === n)) return options;
  const extra = { label: lang === "ar" ? `${n} دقيقة` : `${n} min`, value: n } as T;
  return [...options, extra].sort((a, b) => a.value - b.value);
}

/**
 * `planItems` for the payload. undefined = leave the key out (nothing ticked, nothing stored: an old
 * record saves exactly as before); [] = an edit unticked what it had stored.
 */
export function planItemsForPayload(items: readonly PlanItem[], stored: readonly PlanItem[]): PlanItem[] | undefined {
  if (items.length) return items.slice();
  return stored.length ? [] : undefined;
}

/**
 * What the visit holds after an autosave went through: what was sent, or (nothing sent) what it
 * held. The pop-up compares against this, so an untick after a saved tick is still an edit and
 * goes out as [] (the field deleted).
 */
export function storedAfterSave(stored: readonly PlanItem[], sent: readonly PlanItem[] | undefined): PlanItem[] {
  return (sent ?? stored).slice();
}

/** A stable text for autosave to compare (it compares fields as text). */
export function planItemsKeyOf(items: readonly PlanItem[]): string {
  return items.map(planItemKey).sort().join("|");
}

/**
 * What the booking service writes. Not sent → nothing. Items → the seven clean fields. An edit that
 * sends [] → the field is deleted. A new booking with none → nothing (the key is never written empty).
 */
export function planItemsFields(raw: unknown, mode: "create" | "update"): { planItems?: PlanItem[]; clear?: true } {
  if (!Array.isArray(raw)) return {};
  const items = planItemsPayload(toPlanItems(raw));
  if (items.length) return { planItems: items };
  return mode === "update" && raw.length === 0 ? { clear: true } : {};
}
