/**
 * Agreed plan work in a booking (dentist web part 9, W5 / W6).
 *
 * A booking holds the plan jobs it is for in `planItems` on the appointment:
 *   [{ planId, optionId, lineId, visit, serviceName, teeth, minutes }]
 * `visit` is the job's own visit (1 = its first, as `planVisit` on the notes). Nothing is written to
 * the plan or the money records: booking never charges (owner, decision 6). "Booked" is READ from the
 * appointments — one that is cancelled, a no-show, rescheduled, or whose day has passed no longer
 * holds its jobs, so they are offered again by themselves (no trigger, no money).
 *
 * The item keeps the service name, teeth and minutes it was booked with, so an appointment still
 * reads right after the plan is edited (a line deleted, another option chosen).
 *
 * Pure: no React, no Firestore.
 */

import { buildSchedule, isActiveLine, isToothNumber, shownOption, type Lang, type PlanV2 } from "@/lib/plansV2";
import { lineStates, type ClinicalNoteLite } from "@/lib/planProgress";

export const PLAN_ITEMS_FIELD = "planItems";

export type PlanItem = {
  planId: string;
  optionId: string;
  lineId: string;
  /** The job's own visit, 1-based (a root canal's visit 2 of 3). */
  visit: number;
  serviceName: string;
  teeth: number[];
  minutes: number;
};

export type ApptLite = { id: string; date?: unknown; status?: unknown; planItems?: unknown };
export type Booking = { appointmentId: string; date: string };
export type PlanDoc = { id: string; plan: PlanV2 };

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export const planItemKey = (i: { lineId: string; visit: number }) => `${i.lineId}:${i.visit}`;

/** An appointment's stored items, read tolerantly: anything without a plan, line or a real visit is dropped. */
export function toPlanItems(raw: unknown): PlanItem[] {
  if (!Array.isArray(raw)) return [];
  const out: PlanItem[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const x = r as Record<string, unknown>;
    const planId = str(x.planId);
    const lineId = str(x.lineId);
    const visit = x.visit === undefined ? 1 : Number(x.visit);
    if (!planId || !lineId || !Number.isInteger(visit) || visit < 1) continue;
    const it: PlanItem = {
      planId,
      optionId: str(x.optionId),
      lineId,
      visit,
      serviceName: str(x.serviceName),
      teeth: Array.isArray(x.teeth) ? x.teeth.filter(isToothNumber) : [],
      minutes: Math.max(0, Math.round(Number(x.minutes) || 0)),
    };
    const k = planItemKey(it);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(it);
  }
  return out;
}

/** What is written on the appointment: the seven fields, nothing undefined. */
export function planItemsPayload(items: readonly PlanItem[]): PlanItem[] {
  return toPlanItems(items).map((i) => ({
    planId: i.planId,
    optionId: i.optionId,
    lineId: i.lineId,
    visit: i.visit,
    serviceName: i.serviceName,
    teeth: i.teeth.slice(),
    minutes: i.minutes,
  }));
}

const RELEASING = new Set(["cancelled", "canceled", "no show", "no-show", "noshow", "rescheduled"]);

/**
 * Does this appointment still hold its jobs? Not when it is cancelled, a no-show or rescheduled,
 * and not once its day has passed (the job was not done then; it waits to be booked again).
 */
export function holdsJobs(a: ApptLite, today?: string): boolean {
  if (RELEASING.has(str(a.status).toLowerCase())) return false;
  if (today && str(a.date) && str(a.date) < today) return false;
  return true;
}

/** line+visit → the earliest live appointment holding it. */
export function liveBookings(
  appointments: readonly ApptLite[],
  opts: { today?: string; excludeAppointmentId?: string | null } = {},
): Map<string, Booking> {
  const out = new Map<string, Booking>();
  for (const a of appointments) {
    if (!a || (opts.excludeAppointmentId && a.id === opts.excludeAppointmentId)) continue;
    if (!holdsJobs(a, opts.today)) continue;
    const date = str(a.date);
    for (const it of toPlanItems(a.planItems)) {
      const k = planItemKey(it);
      const had = out.get(k);
      if (!had || (date && (!had.date || date < had.date))) out.set(k, { appointmentId: a.id, date });
    }
  }
  return out;
}

export type PlanVisitGroup = {
  planId: string;
  title: string;
  /** The plan visit, 1-based ("Visit 2"). */
  visit: number;
  items: PlanItem[];
};

/**
 * Every plan visit still to do, from the chosen option of each Active plan: jobs not done, not
 * cancelled, and whose visit has not started (a charged job not started yet still needs its visit).
 */
function visitsToDo(plans: readonly PlanDoc[], notes: readonly ClinicalNoteLite[]): PlanVisitGroup[] {
  const out: PlanVisitGroup[] = [];
  for (const { id, plan } of plans) {
    if (!plan || plan.planStatus !== "active") continue;
    const option = shownOption(plan);
    if (!option || plan.chosenOptionId !== option.id) continue;
    const states = lineStates(id, plan, notes);
    const lineById = new Map(option.lines.filter(isActiveLine).map((l) => [l.id, l]));
    for (const v of buildSchedule(option, plan.dentistId)) {
      const items: PlanItem[] = [];
      for (const s of v.lines) {
        const line = lineById.get(s.lineId);
        const p = states.get(s.lineId);
        if (!line || !p || p.state === "done" || p.state === "cancelled") continue;
        const visit = s.step + 1;
        const note = p.notesByVisit.get(visit);
        if (note && (note.status === "Ongoing" || note.status === "Completed")) continue;
        items.push({
          planId: id,
          optionId: option.id,
          lineId: line.id,
          visit,
          serviceName: line.serviceName.trim(),
          teeth: s.teeth.slice(),
          minutes: Math.max(0, Math.round(line.minutes) || 0),
        });
      }
      if (items.length) out.push({ planId: id, title: plan.title, visit: v.index + 1, items });
    }
  }
  return out;
}

export type OfferGroup = PlanVisitGroup & { preTicked: boolean };

/**
 * The booking pop-up's "Agreed work": plan visits with the jobs that are not booked in a live
 * appointment yet. The first group (the next unbooked plan visit) is pre-ticked. Editing an
 * appointment passes its id, so its own jobs stay on offer and show ticked.
 */
export function agreedWorkOffer(
  plans: readonly PlanDoc[],
  notes: readonly ClinicalNoteLite[],
  appointments: readonly ApptLite[],
  today: string,
  opts: { excludeAppointmentId?: string | null } = {},
): OfferGroup[] {
  const booked = liveBookings(appointments, { today, excludeAppointmentId: opts.excludeAppointmentId });
  return visitsToDo(plans, notes)
    .map((g) => ({ ...g, items: g.items.filter((i) => !booked.has(planItemKey(i))) }))
    .filter((g) => g.items.length > 0)
    .map((g, i) => ({ ...g, preTicked: i === 0 }));
}

/** Length for the ticked jobs: their minutes added up, at least 15. Nothing ticked = 0 (leave it). */
export function bookingMinutes(items: readonly PlanItem[]): number {
  if (!items.length) return 0;
  return Math.max(15, items.reduce((a, i) => a + (Number(i.minutes) || 0), 0));
}

export type UpcomingVisit = PlanVisitGroup & { booked: Booking | null };

/**
 * The clinical-notes tab's "Coming up": every plan visit still to do, with the appointment that
 * holds it (when every job of the visit is in one live booking, the earliest), else not booked yet.
 */
export function upcomingPlanVisits(
  plans: readonly PlanDoc[],
  notes: readonly ClinicalNoteLite[],
  appointments: readonly ApptLite[],
  today: string,
): UpcomingVisit[] {
  const booked = liveBookings(appointments, { today });
  return visitsToDo(plans, notes).map((g) => {
    const held = g.items.map((i) => booked.get(planItemKey(i)) || null);
    const all = held.every(Boolean);
    const first = all ? (held as Booking[]).slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))[0] : null;
    return { ...g, booked: first };
  });
}

const EN_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const AR_DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const AR_MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];

/** "Mon 14 Dec" / "الاثنين 14 ديسمبر" — Western digits in Arabic (spec section 9). "" when not a date. */
export function dayWords(date: string, lang: Lang): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(date));
  if (!m) return "";
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return "";
  const dow = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  return lang === "ar" ? `${AR_DAYS[dow]} ${d} ${AR_MONTHS[mo - 1]}` : `${EN_DAYS[dow]} ${d} ${EN_MONTHS[mo - 1]}`;
}

/** "Booked · Mon 14 Dec" / "محجوز · الاثنين 14 ديسمبر". */
export function bookedWords(date: string, lang: Lang): string {
  const head = lang === "ar" ? "محجوز" : "Booked";
  const day = dayWords(date, lang);
  return day ? `${head} · ${day}` : head;
}

export const NOT_BOOKED_WORDS = { en: "not booked yet", ar: "لسه متحجزش" };

/** "Plan "Upper work" · Visit 2" / "خطة "Upper work" · زيارة 2". */
export function planVisitWords(title: string, visit: number, lang: Lang): string {
  const t = str(title);
  if (lang === "ar") return `${t ? `خطة "${t}"` : "الخطة"} · زيارة ${visit}`;
  return `${t ? `Plan "${t}"` : "Plan"} · Visit ${visit}`;
}
