import { Clinic, SubscriptionTier } from "@/types/saas";
import { TIER_LIMITS, WHATSAPP_ADDON_FEATURES, hasFeature } from "@/lib/subscriptions";
import { paidPlan, whatsappAddon, whatsappOver, type AddonSize } from "@/lib/plans";

/** A clinic as the console holds it: the header doc plus what the page joins onto it. */
export interface ConsoleClinic extends Clinic {
  ownerEmail?: string;
  /** Whole days until expiresAt; negative once it has passed; undefined when no date is set. */
  daysRemaining?: number;
  staffCount: number;
  /** Credits charged this calendar month, from clinics/{id}/ai_usage/{YYYY-MM}. */
  aiUsed: number;
  aiLimit: number;
  /** WhatsApp replies the bot sent this month, where they are counted (the WhatsApp add-on). */
  botReplies: number;
}

/** The plans a clinic can be moved to. Premium is VIP; Basic and Pro are no longer sold. */
export const TIERS: SubscriptionTier[] = ["Free", "Starter", "Growth", "Center", "Premium", "Free Trial"];

/** Does moving this clinic to `tier` take away the WhatsApp it has now? Asked before the move. */
export function losesWhatsapp(c: Clinic, tier: SubscriptionTier): boolean {
  const had = hasFeature(c, "whatsappIntegration") || hasFeature(c, "whatsappBot");
  const next = { ...c, ...tierChangeUpdate(c, tier) };
  return had && !hasFeature(next, "whatsappIntegration") && !hasFeature(next, "whatsappBot");
}

/** Firestore Timestamp, {seconds}, Date or string → Date, or null when it cannot be read. */
export function toDate(val: unknown): Date | null {
  if (!val) return null;
  try {
    const v = val as { toDate?: () => Date; seconds?: number };
    const d = typeof v.toDate === "function" ? v.toDate() : typeof v.seconds === "number" ? new Date(v.seconds * 1000) : new Date(val as string);
    return isNaN(d.getTime()) ? null : d;
  } catch {
    return null;
  }
}

export function daysUntil(val: unknown): number | undefined {
  const d = toDate(val);
  if (!d) return undefined;
  return Math.ceil((d.getTime() - Date.now()) / 86_400_000);
}

/**
 * What a clinic brings in a month, in EGP: the agreed price spread over its cycle, or the plan's list
 * price when none was agreed, plus the WhatsApp add-on, which is always paid by the month. VIP has
 * no list price, so without an agreed one it counts as nothing.
 */
export function monthlyValue(c: Clinic): number {
  return planValue(c) + (whatsappOver(c) ? 0 : whatsappAddon(c)?.month ?? 0);
}

function planValue(c: Clinic): number {
  if (c.customPrice !== undefined && c.customPrice !== null) {
    const price = Number(c.customPrice) || 0;
    const cycle = c.billingCycle || "Monthly";
    if (cycle === "2-Yearly") return price / 24;
    if (cycle === "Yearly") return price / 12;
    return price;
  }
  const plan = paidPlan(c);
  if (!plan) return 0;
  return (c.billingCycle || "Monthly") === "Monthly" ? plan.month : plan.year / 12;
}

/** What is still owed on the agreed price. Zero when no price was agreed. */
export function balanceOwed(c: Clinic): number {
  const price = Number(c.customPrice) || 0;
  const paid = Number(c.amountPaid) || 0;
  return Math.max(price - paid, 0);
}

/** How long a number stays linked after WhatsApp is taken off a paid plan, so the clinic is told first. */
const WHATSAPP_GRACE_DAYS = 3;
const graceEnd = () => new Date(Date.now() + WHATSAPP_GRACE_DAYS * 86_400_000);
const whatsappSwitches = (on: boolean) => Object.fromEntries(WHATSAPP_ADDON_FEATURES.map((k) => [k, on]));

/** The update that puts a WhatsApp add-on on a paid plan, changes its size, or takes it off (null). */
export function addonUpdate(c: Clinic, size: AddonSize | null): Partial<Clinic> {
  // Changing the size keeps the end date; taking the add-on off closes it, and a new one starts open.
  const had = !!whatsappAddon(c);
  return {
    whatsappAddon: size,
    whatsappEndsAt: size ? (had ? c.whatsappEndsAt ?? null : null) : graceEnd(),
    features: { ...c.features, ...whatsappSwitches(!!size) },
  };
}

/**
 * The update a tier change writes. The add-on switches go back to the new plan's preset but the
 * numbers stay (credits, seats, bonus): those were sold separately and used to vanish here, which
 * silently took back what a clinic had paid for. A size the new plan already beats is dropped, or
 * six agreed accounts would hold down a plan that has no limit.
 *
 * The WhatsApp add-on goes along to another paid plan. Without one, the number is unlinked a few
 * days later; Free has its own thirty days, and VIP and the trial include WhatsApp.
 */
export function tierChangeUpdate(c: Clinic, tier: SubscriptionTier): Partial<Clinic> {
  const f = c.features || {};
  const plan = paidPlan({ subscriptionTier: tier });
  const addon = plan ? whatsappAddon(c) : null;
  const keptSize = (key: "maxStaff" | "maxRooms" | "maxBranches", planOwn: number) => {
    const agreed = f[key];
    return typeof agreed === "number" && planOwn !== 0 && (agreed === 0 || agreed > planOwn) ? { [key]: agreed } : {};
  };
  return {
    subscriptionTier: tier,
    whatsappAddon: addon?.id ?? null,
    whatsappEndsAt: !plan ? null : addon || paidPlan(c) ? c.whatsappEndsAt ?? null : graceEnd(),
    // Free has no end date: a finished trial moved to Free must not stay locked by its old one.
    ...(tier === "Free" ? { expiresAt: null } : {}),
    features: {
      ...TIER_LIMITS[tier].features,
      ...(typeof f.aiMonthlyCredits === "number" ? { aiMonthlyCredits: f.aiMonthlyCredits } : {}),
      ...(typeof f.extraAiCredits === "number" ? { extraAiCredits: f.extraAiCredits } : {}),
      ...(addon ? whatsappSwitches(true) : {}),
      ...(typeof f.extraBotReplies === "number" ? { extraBotReplies: f.extraBotReplies } : {}),
      ...keptSize("maxStaff", TIER_LIMITS[tier].maxStaff),
      ...keptSize("maxRooms", plan?.rooms ?? 0),
      ...keptSize("maxBranches", plan?.branches ?? 0),
      ...(typeof f.marketingMonthlyCredits === "number" ? { marketingMonthlyCredits: f.marketingMonthlyCredits } : {}),
    },
  };
}

/**
 * The new end date for an extension. Counted from the current end when that is still ahead, from
 * today when it has passed or was never set — extending a clinic that lapsed a month ago by a week
 * must give it a week, not leave it three weeks in the past.
 */
export function extendedExpiry(c: Clinic, days: number): Date {
  const current = toDate(c.expiresAt);
  const from = current && current.getTime() > Date.now() ? current : new Date();
  return new Date(from.getTime() + days * 86_400_000);
}

export function isTrial(c: Clinic): boolean {
  return c.subscriptionTier === "Free Trial";
}
