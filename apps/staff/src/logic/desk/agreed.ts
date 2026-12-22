/**
 * Desk part 11, pure: the booking pop-up's "Agreed work" — the patient's plan jobs that are not
 * booked yet, by plan visit, as the website's booking window offers them (lib/planBooking). Ticking
 * only records which jobs the booking is for (`planItems`); nothing is ever charged by booking
 * (owner, decision 6): the charge comes when the dentist starts the job.
 */
import { agreedWorkOffer, bookingMinutes, planItemKey, toPlanItems, type OfferGroup, type PlanItem } from "@/lib/planBooking";
import type { ClinicalNoteLite } from "@/lib/planProgress";
import { isPlanV2, toPlanV2 } from "@/lib/plansV2";
import { teethLabel, type ToothNumbering } from "@/lib/toothNumbering";

import type { Lang } from "../format";
import { LENGTHS } from "./calendar";

type Raw = { id: string; data: Record<string, unknown> };

const msOf = (v: unknown) => (v && typeof (v as { toMillis?: () => number }).toMillis === "function" ? (v as { toMillis: () => number }).toMillis() : 0);

/** The offer for one patient. `editingId` keeps that booking's own jobs on offer. */
export function agreedOffer(plans: readonly Raw[], notes: readonly Raw[], appts: readonly Raw[], today: string, editingId: string | null): OfferGroup[] {
  const docs = plans.filter((p) => isPlanV2(p.data)).map((p) => ({ id: p.id, plan: toPlanV2(p.data) }));
  if (!docs.length) return [];
  const lite = notes.map((n) => ({ ...n.data, id: n.id, createdMs: msOf(n.data.createdAt) }) as ClinicalNoteLite);
  const apps = appts.map((a) => ({ id: a.id, date: a.data.date, status: a.data.status, planItems: a.data.planItems }));
  return agreedWorkOffer(docs, lite, apps, today, { excludeAppointmentId: editingId });
}

/** What starts ticked: an open booking's own jobs; a new one, the next plan visit. */
export function firstTicks(offer: readonly OfferGroup[], before: Record<string, unknown> | null): PlanItem[] {
  if (before) return toPlanItems(before.planItems);
  return offer.find((g) => g.preTicked)?.items.slice() ?? [];
}

export const isTicked = (ticked: readonly PlanItem[], it: PlanItem) => ticked.some((t) => planItemKey(t) === planItemKey(it));

export function toggle(ticked: readonly PlanItem[], it: PlanItem): PlanItem[] {
  return isTicked(ticked, it) ? ticked.filter((t) => planItemKey(t) !== planItemKey(it)) : [...ticked, it];
}

/** The booking's length for the ticked jobs: the shortest choice that fits them, else the longest. */
export function lengthFor(items: readonly PlanItem[]): number | null {
  const need = bookingMinutes(items);
  if (!need) return null;
  return LENGTHS.find((l) => l >= need) ?? LENGTHS[LENGTHS.length - 1];
}

/** The reason line for the ticked jobs: "Root canal · Filling". */
export function reasonFor(items: readonly PlanItem[]): string {
  return [...new Set(items.map((i) => i.serviceName).filter(Boolean))].join(" · ").slice(0, 120);
}

export function itemLine(it: PlanItem, numbering: ToothNumbering, lang: Lang): string {
  const name = it.serviceName || (lang === "ar" ? "علاج" : "Treatment");
  return it.teeth.length ? `${name} · ${teethLabel(it.teeth, numbering)}` : name;
}

export function groupTitle(g: OfferGroup, lang: Lang): string {
  const plan = g.title.trim() || (lang === "ar" ? "الخطة" : "Plan");
  return lang === "ar" ? `${plan} · زيارة ${g.visit}` : `${plan} · visit ${g.visit}`;
}
