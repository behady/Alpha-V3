import { planSize, whatsappAddon, type PlanOf as AnyPlanOf } from "@/lib/plans";

/**
 * The Free plan (owner, 2026-12-24).
 *
 * No end date and the everyday system open, with four samples of the paid parts. The samples are
 * given ONCE per clinic and never renew, which is why they are counted in one document of their
 * own (`clinics/{id}/ai_usage/free_plan`) and not in the monthly one every other plan uses. That
 * collection is already readable by the clinic and writable only by the server (firestore.rules).
 *
 * Pure: the browser and the server both read the plan's rules from here. The counting itself is in
 * lib/server/freePlanUsage.ts.
 */
export const FREE_TIER = "Free" as const;

/** The counters' document id. Deliberately not shaped like a month, so no usage screen lists it as one. */
export const FREE_USAGE_DOC = "free_plan";

/** One-time samples. `saraCredits` is also the tier's AI credit limit in subscriptions.ts. */
export const FREE_SAMPLES = {
  saraCredits: 50,
  reminders: 50,
  insuranceReads: 10,
  botReplies: 100,
} as const;
export type FreeSample = keyof typeof FREE_SAMPLES;

export const FREE_LIMITS = { patients: 100, rooms: 1, accounts: 2 } as const;

/** Our WhatsApp server holds few numbers, so a free clinic's link ends after this many days (owner). */
export const FREE_WHATSAPP_DAYS = 30;

/** The ten reports the smallest paid plan has; the rest show the locked screen. */
export const FREE_REPORT_IDS: readonly string[] = [
  "clinic", "dentist", "appointments", "methods", "receivables", "expenses", "service", "source", "discounts", "recall",
];

/** The film each locked page shows on Free: the website's own lesson films (alpha-website, static/media/lessons). */
export const FREE_FILMS = { lab: "lab-orders", inventory: "stock", attendance: "staff-attendance-alerts", multiBranch: "branches" } as const;

/** The counters document. `creditsUsed` is Sara's count, under the name every AI route already charges. */
export interface FreeUsage {
  creditsUsed?: number;
  reminders?: number;
  insuranceReads?: number;
  botReplies?: number;
  /** When the clinic's number was first linked, and when we ended the link (milliseconds). */
  whatsappLinkedAt?: number;
  whatsappEndedAt?: number;
}

type PlanOf = AnyPlanOf | null | undefined;

export function isFreePlan(clinic: PlanOf): boolean {
  return clinic?.subscriptionTier === FREE_TIER;
}

/** The `ai_usage` document this clinic's credits are counted in: the month, or for Free the one that never resets. */
export function creditPeriodKey(clinic: PlanOf, now: Date = new Date()): string {
  return isFreePlan(clinic) ? FREE_USAGE_DOC : now.toISOString().slice(0, 7);
}

const count = (v: unknown) => Math.max(0, Number(v) || 0);

export function sampleUsed(usage: FreeUsage | null | undefined, sample: FreeSample): number {
  return count(usage?.[sample === "saraCredits" ? "creditsUsed" : sample]);
}

/** What remains of one sample. `limit` is passed for Sara when the panel has topped her credits up. */
export function sampleLeft(usage: FreeUsage | null | undefined, sample: FreeSample, limit: number = FREE_SAMPLES[sample]): number {
  return Math.max(0, limit - sampleUsed(usage, sample));
}

/**
 * Insurance is a trial on Free: its pages close once the ten readings are used (owner, 2026-12-26).
 * What is saved stays saved. A clinic whose insurance is switched on from the panel is never closed.
 */
export function insuranceEnded(clinic: PlanOf, usage: FreeUsage | null | undefined): boolean {
  return isFreePlan(clinic) && clinic?.features?.insurance !== true && sampleLeft(usage, "insuranceReads") === 0;
}

/**
 * What one bot answer is counted against: the clinic's AI credits, or replies of its own (one per
 * answer, whatever it costs in credits) on Free, once, and with the WhatsApp add-on, every month.
 * Both bot brains read this.
 */
export function botReplyMeter(clinic: PlanOf, credits: number, creditLimit: number): { field: "creditsUsed" | "botReplies"; amount: number; limit: number } {
  if (isFreePlan(clinic)) return { field: "botReplies", amount: 1, limit: FREE_SAMPLES.botReplies };
  const addon = whatsappAddon(clinic);
  if (addon) return { field: "botReplies", amount: 1, limit: addon.replies + count(clinic?.features?.extraBotReplies) };
  return { field: "creditsUsed", amount: credits, limit: creditLimit };
}

export type WhatsappSample =
  | { state: "not_linked" }
  | { state: "on"; daysLeft: number }
  | { state: "ended"; why: "time" | "used" };

/** Thirty days from linking, or both WhatsApp samples used up, whichever comes first. Ended stays ended. */
export function whatsappSample(usage: FreeUsage | null | undefined, now: number = Date.now()): WhatsappSample {
  const used = sampleLeft(usage, "reminders") === 0 && sampleLeft(usage, "botReplies") === 0;
  if (used) return { state: "ended", why: "used" };
  if (count(usage?.whatsappEndedAt) > 0) return { state: "ended", why: "time" };
  const linkedAt = count(usage?.whatsappLinkedAt);
  if (!linkedAt) return { state: "not_linked" };
  const daysLeft = Math.ceil((linkedAt + FREE_WHATSAPP_DAYS * 86_400_000 - now) / 86_400_000);
  return daysLeft > 0 ? { state: "on", daysLeft } : { state: "ended", why: "time" };
}

export function canAddPatient(clinic: PlanOf, currentPatients: number): boolean {
  return !isFreePlan(clinic) || currentPatients < FREE_LIMITS.patients;
}

export function canAddRoom(clinic: PlanOf, currentRooms: number): boolean {
  const limit = isFreePlan(clinic) ? FREE_LIMITS.rooms : planSize(clinic)?.rooms;
  return !limit || currentRooms < limit;
}

/** Whether the plan includes this report. Free and Starter have ten; a report's own add-on is checked separately. */
export function isReportInPlan(clinic: PlanOf, reportId: string): boolean {
  return !(isFreePlan(clinic) || clinic?.subscriptionTier === "Starter") || FREE_REPORT_IDS.includes(reportId);
}

/** What a person reads when their plan's limit stops them. The keys are the `reason`/`code` the routes answer. */
export const FREE_REFUSALS = {
  "plan-patients-full": {
    en: `The Free plan holds ${FREE_LIMITS.patients} patients and yours is full. Contact us to upgrade.`,
    ar: `الباقة المجانية لحد ${FREE_LIMITS.patients} مريض وعيادتك وصلت للعدد. كلّمنا للترقية.`,
  },
  "plan-rooms-full": {
    en: "Your plan has no more chairs. Contact us to add more.",
    ar: "وصلت لعدد الكراسي في باقتك. كلّمنا عشان تضيف كراسي تانية.",
  },
  "plan-branches-full": {
    en: "Your plan has no more branches. Contact us to add another.",
    ar: "وصلت لعدد الفروع في باقتك. كلّمنا عشان تضيف فرع تاني.",
  },
  "plan-no-whatsapp": {
    en: "WhatsApp is not in your plan yet. Contact us to add it.",
    ar: "الواتساب مش مضاف لباقتك لسه. كلّمنا عشان نضيفه.",
  },
  "plan-insurance-used": {
    en: `Your ${FREE_SAMPLES.insuranceReads} free insurance readings are used. The approvals you saved are safe. Contact us to upgrade and carry on.`,
    ar: `الـ${FREE_SAMPLES.insuranceReads} قراءات المجانية لموافقات التأمين خلصوا. الموافقات اللي سجلتها محفوظة. كلّمنا للترقية وتكمّل عليها.`,
  },
  "free-whatsapp-ended": {
    en: "Your free WhatsApp trial has ended. Your chats are still saved here. Contact us to upgrade and link the number again.",
    ar: "تجربة الواتساب المجانية خلصت. محادثاتك لسه محفوظة هنا. كلّمنا للترقية ونرجّع ربط الرقم.",
  },
} as const;
export type FreeRefusal = keyof typeof FREE_REFUSALS;

/** The sentence for a refusal, or "" when the reason is not one of these. */
export function freeRefusalText(reason: unknown, isAr: boolean): string {
  const text = typeof reason === "string" && Object.prototype.hasOwnProperty.call(FREE_REFUSALS, reason) ? FREE_REFUSALS[reason as FreeRefusal] : null;
  return text ? (isAr ? text.ar : text.en) : "";
}
