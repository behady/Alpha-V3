import { expiryDate } from "@/lib/clinicStatus";
import type { Clinic, SubscriptionTier } from "@/types/saas";

/**
 * The plans we sell (owner, prices confirmed 2026-12-22, put in the system 2026-12-24): names,
 * prices and sizes, in one place. What each plan OPENS is its preset in subscriptions.ts.
 *
 * The website keeps its own copy (alpha-website, content/site.mjs and compare.mjs): change both.
 *
 * Every clinic from before these plans is on VIP. VIP is the old "Premium" under a new name: the
 * stored value did not change, so nothing about those clinics did either.
 *
 * Pure: the browser and the server both read it.
 */
export type PaidTier = "Starter" | "Growth" | "Center";

/** 0 = no limit. */
export interface PlanSize {
  accounts: number;
  rooms: number;
  branches: number;
}

export interface PaidPlan extends PlanSize {
  id: PaidTier;
  en: string;
  ar: string;
  /** EGP. A year is ten months. */
  month: number;
  year: number;
  /** AI credits, every month. */
  credits: number;
  /** One line for Sara (planGuide.ts). */
  has: string;
  /** What the clinic reads on its own plan page, beside the sizes. */
  points: { en: string; ar: string }[];
}

export const PAID_PLANS: readonly PaidPlan[] = [
  {
    id: "Starter", en: "Starter", ar: "البداية", month: 399, year: 3990,
    accounts: 4, rooms: 2, branches: 1, credits: 50,
    has: "1 branch, 2 chairs, 4 staff accounts, unlimited patients, 50 AI credits every month",
    points: [
      { en: "Patient files, booking and money", ar: "ملفات المرضى والحجز والحسابات" },
      { en: "Sara, the AI assistant", ar: "سارة، المساعدة الذكية" },
      { en: "10 reports", ar: "10 تقارير" },
    ],
  },
  {
    id: "Growth", en: "Growth", ar: "النمو", month: 799, year: 7990,
    accounts: 0, rooms: 5, branches: 1, credits: 100,
    has: "everything in Starter, plus 5 chairs, unlimited staff, 100 AI credits every month, lab tracking, stock, staff clock-in, insurance approvals with AI reading, AI x-ray reading, voice notes, expense receipt scan and all the reports",
    points: [
      { en: "Lab, stock and staff clock-in", ar: "المعمل والمخزن وحضور الفريق" },
      { en: "Insurance and AI x-ray reading", ar: "التأمين وقراءة الأشعة بالذكاء الاصطناعي" },
      { en: "All the reports", ar: "كل التقارير" },
    ],
  },
  {
    id: "Center", en: "Center", ar: "المركز", month: 1499, year: 14990,
    accounts: 0, rooms: 0, branches: 3, credits: 200,
    has: "everything in Growth, plus up to 3 branches, unlimited chairs, 200 AI credits every month, and profit and a separate cash drawer per branch",
    points: [
      { en: "Everything in Growth", ar: "كل اللي في باقة النمو" },
      { en: "Profit and a cash drawer for each branch", ar: "أرباح وخزنة لكل فرع" },
    ],
  },
];

export type AddonSize = "small" | "medium" | "large";

/** WhatsApp is not in any plan: it is added to a paid one and paid by the month. */
export const WHATSAPP_ADDON: readonly { id: AddonSize; en: string; ar: string; month: number; replies: number }[] = [
  { id: "small", en: "Small", ar: "صغيرة", month: 249, replies: 300 },
  { id: "medium", en: "Medium", ar: "متوسطة", month: 499, replies: 800 },
  { id: "large", en: "Large", ar: "كبيرة", month: 899, replies: 1500 },
];

const NAMES: Record<SubscriptionTier, { en: string; ar: string }> = {
  Free: { en: "Free", ar: "المجانية" },
  "Free Trial": { en: "Free Trial", ar: "التجريبية" },
  Starter: { en: "Starter", ar: "البداية" },
  Growth: { en: "Growth", ar: "النمو" },
  Center: { en: "Center", ar: "المركز" },
  Premium: { en: "VIP", ar: "VIP" },
  // Sold before 2026-12-24. No clinic is on them; kept so a restored old record still opens.
  Basic: { en: "Basic (old)", ar: "أساسية (قديمة)" },
  Pro: { en: "Pro (old)", ar: "احترافية (قديمة)" },
};

/** A plan's name as people read it. Never show the stored value: VIP is stored as "Premium". */
export function planName(tier: unknown, isAr = false): string {
  const name = NAMES[tier as SubscriptionTier];
  return name ? (isAr ? name.ar : name.en) : String(tier || "");
}

export type PlanOf = Pick<Clinic, "subscriptionTier"> & Partial<Pick<Clinic, "features" | "whatsappAddon" | "whatsappEndsAt">>;

/** The paid plan a clinic is on, or null: Free, a trial, VIP and the old plans have no limits here. */
export function paidPlan(clinic: PlanOf | null | undefined): PaidPlan | null {
  return PAID_PLANS.find((p) => p.id === clinic?.subscriptionTier) ?? null;
}

/**
 * The sizes a clinic on one of the paid plans may reach, with whatever was agreed for it alone (the
 * limits in the owner panel) in place of the plan's own. Null when the clinic is on none of them.
 */
export function planSize(clinic: PlanOf | null | undefined): PlanSize | null {
  const plan = paidPlan(clinic);
  if (!plan) return null;
  const own = (value: unknown, fallback: number) => (typeof value === "number" && value >= 0 ? value : fallback);
  return {
    accounts: own(clinic?.features?.maxStaff, plan.accounts),
    rooms: own(clinic?.features?.maxRooms, plan.rooms),
    // The branches switch in the panel also counts: on opens a one-branch plan, off closes it to one.
    branches: own(clinic?.features?.maxBranches, clinic?.features?.multiBranch === false ? 1 : clinic?.features?.multiBranch && plan.branches === 1 ? 0 : plan.branches),
  };
}

/** The clinic's WhatsApp add-on, or null. Only a paid plan can hold one. */
export function whatsappAddon(clinic: PlanOf | null | undefined) {
  if (!paidPlan(clinic)) return null;
  return WHATSAPP_ADDON.find((a) => a.id === clinic?.whatsappAddon) ?? null;
}

/** The day WhatsApp ends on a paid plan, or null when no day is set. Every other plan has none. */
export function whatsappEnd(clinic: PlanOf | null | undefined): Date | null {
  return paidPlan(clinic) ? expiryDate(clinic?.whatsappEndsAt) : null;
}

/** Has that day come? From then on WhatsApp is closed, whatever its switches say. */
export function whatsappOver(clinic: PlanOf | null | undefined, now: number = Date.now()): boolean {
  const end = whatsappEnd(clinic);
  return !!end && end.getTime() <= now;
}
