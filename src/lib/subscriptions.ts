import { SubscriptionTier, Clinic } from "@/types/saas";
import { FREE_LIMITS, FREE_SAMPLES } from "@/lib/freePlan";

/**
 * Monthly AI allowances are sized against what a credit actually COSTS us, measured 2026-08-26:
 * roughly $0.0076-0.0103 per credit in Gemini fees, and one credit can be several API rounds.
 *
 * At the annual prices these plans sell for (Pro 5,000 EGP, Premium 10,000 EGP), the old
 * allowances of 1,000 and 2,000 a month would have cost more in API fees than the subscription
 * itself if a clinic used them fully. These figures hold that spend near 15% of revenue even in
 * the worst case, with room to survive the Gemini price rise scheduled for 1 January 2027.
 *
 * Raise them per clinic through the superadmin feature overrides when a customer pays for it —
 * do not raise them here without redoing that arithmetic.
 */
export const TIER_LIMITS: Record<SubscriptionTier, {
  maxStaff: number;
  aiMonthlyCredits: number;
  features: {
    whatsappIntegration: boolean;
    inventory: boolean;
    attendance: boolean;
    /** Reactive assistant — the chat bubble. A human asks, the AI answers. */
    aiChat: boolean;
    /** Proactive intelligence — scans and analyses the system runs on its own initiative. */
    aiProactive: boolean;
    /** AI summaries rendered inline across the app instead of inside the bubble. */
    aiEmbedded: boolean;
    /** Dictated clinical notes transcribed and structured into records. */
    aiVoice: boolean;
    /** AI reading of a patient's x-rays into a structured report the dentist confirms. */
    aiXray: boolean;
    /**
     * AI orthodontics: cephalometric tracing and analysis, diagnosis, treatment planning and
     * follow-up reviews, each confirmed by the orthodontist and coachable by them.
     */
    aiOrtho: boolean;
    /**
     * AI reading of expense receipts into ledger lines the desk confirms. False on every tier on
     * purpose: switched on per clinic from the superadmin panel, so live clinics see nothing new
     * until someone decides they should.
     */
    aiReceipts: boolean;
    /**
     * The more capable (Gemini Pro) brain for WhatsApp AI replies. False on every tier on purpose:
     * switched on per clinic from the superadmin panel, and then only used when the clinic also
     * picks it in its WhatsApp settings.
     */
    whatsappPro: boolean;
    /**
     * Marketing add-on, level 1 (Text & Strategy). False on every tier on purpose: it is sold as
     * a separate add-on, switched on per clinic via the feature overrides in the superadmin panel.
     */
    marketingText: boolean;
    /** Marketing add-on, level 2 (Design). Implies nothing by itself — gate design features on it IN ADDITION to marketingText. */
    marketingDesign: boolean;
    /**
     * The WhatsApp receptionist answering patients on its own. Independent of
     * `whatsappIntegration`: both send through the same connected number, but
     * `resolveWhatsappDeliveryMode` asks per purpose, so a clinic can hold either without the
     * other. Its AI-written replies additionally need `aiChat` (they spend credits).
     */
    whatsappBot: boolean;
    /** The public /book page and its settings. */
    onlineBooking: boolean;
    /** The ads-leads inbox and the automatic lead follow-up. */
    leads: boolean;
    /** Lab tracking board. */
    lab: boolean;
    /** Insurance approvals: the insurer's approval is read, logged, and rolled into the monthly statement. */
    insurance: boolean;
    /** Orthodontic case tracking. */
    ortho: boolean;
    /**
     * Ortho instalment cases: braces/aligner fees spread over months, with true monthly numbers
     * and an ortho late list. Off on every plan; switched on per clinic only.
     */
    orthoPlans: boolean;
    /** The reports centre. */
    reports: boolean;
    /** A second (and further) branch. One branch is always allowed. */
    multiBranch: boolean;
    /** Prescription and treatment-plan PDFs sent to the patient on WhatsApp. */
    clinicalPdfs: boolean;
    /**
     * Owner and staff alerts sent from Alpha's own WhatsApp line, for a clinic that has not
     * connected a number of its own. Sold cheaply on its own; a clinic whose own number is
     * connected does not need it because its alerts leave from that number. Staff only — the
     * shared line never messages a patient (see lib/staffWhatsapp.ts).
     */
    ownerAlertsLine: boolean;
  }
}> = {
  'Free': {
    /**
     * No end date, and one-time samples instead of monthly allowances (lib/freePlan.ts, owner
     * 2026-12-24). WhatsApp and insurance are on here because the clinic may use them until the
     * sample runs out; lib/server/freePlanUsage.ts is what stops them after that.
     */
    maxStaff: FREE_LIMITS.accounts,
    aiMonthlyCredits: FREE_SAMPLES.saraCredits, // once, never monthly: see creditPeriodKey
    features: {
      whatsappIntegration: true,
      inventory: false,
      attendance: false,
      aiChat: true,
      aiProactive: false,
      aiEmbedded: false,
      aiVoice: false,
      aiXray: false,
      aiOrtho: false,
      aiReceipts: false,
      whatsappPro: false,
      marketingText: false,
      marketingDesign: false,
      whatsappBot: true,
      onlineBooking: true,
      leads: false,
      lab: false,
      insurance: true,
      ortho: false,
      orthoPlans: false,
      reports: true,
      multiBranch: false,
      clinicalPdfs: false,
      ownerAlertsLine: false,
    }
  },
  'Free Trial': {
    /**
     * Everything open, for a month (decided 2026-09-18). A trial is a demonstration, and a locked
     * screen with an "upgrade" card demonstrates nothing: the clinic should feel the full system
     * and then choose what to keep. Unlimited staff for the same reason — a clinic that cannot
     * add its own receptionist during the trial never sees how the roles work.
     *
     * 200 credits for the thirty days: at the measured ~$0.01 a credit that is about two dollars
     * per trial clinic, and enough for the assistant to be used every working day.
     */
    maxStaff: 0, // unlimited
    aiMonthlyCredits: 200,
    features: {
      whatsappIntegration: true,
      inventory: true,
      attendance: true,
      aiChat: true,
      aiProactive: true,
      aiEmbedded: true,
      aiVoice: true,
      aiXray: true,
      aiOrtho: true,
      aiReceipts: false,
      whatsappPro: false,
      marketingText: true,
      marketingDesign: true,
      whatsappBot: true,
      onlineBooking: true,
      leads: true,
      lab: true,
      insurance: true,
      ortho: true,
      orthoPlans: false,
      reports: true,
      multiBranch: true,
      clinicalPdfs: true,
      ownerAlertsLine: false,
    }
  },
  'Basic': {
    maxStaff: 3,
    aiMonthlyCredits: 0,
    features: {
      whatsappIntegration: false,
      inventory: false,
      attendance: false,
      aiChat: false,
      aiProactive: false,
      aiEmbedded: false,
      aiVoice: false,
      aiXray: false,
      aiOrtho: false,
      aiReceipts: false,
      whatsappPro: false,
      marketingText: false,
      marketingDesign: false,
      whatsappBot: false,
      onlineBooking: false,
      leads: false,
      lab: false,
      insurance: false,
      ortho: false,
      orthoPlans: false,
      reports: false,
      multiBranch: false,
      clinicalPdfs: false,
      ownerAlertsLine: false,
    }
  },
  'Pro': {
    maxStaff: 10,
    /** ~7 assistant actions on every working day. */
    aiMonthlyCredits: 150,
    features: {
      whatsappIntegration: false,
      inventory: true,
      attendance: true,
      aiChat: true,
      aiProactive: false,
      aiEmbedded: false,
      aiVoice: false,
      aiXray: true,
      aiOrtho: true,
      aiReceipts: false,
      whatsappPro: false,
      marketingText: false,
      marketingDesign: false,
      whatsappBot: false,
      onlineBooking: true,
      leads: true,
      lab: true,
      insurance: true,
      ortho: true,
      orthoPlans: false,
      reports: true,
      multiBranch: false,
      clinicalPdfs: true,
      ownerAlertsLine: false,
    }
  },
  'Premium': {
    maxStaff: 0, // unlimited
    /** ~14 assistant actions on every working day. The scans and briefings cost no credits. */
    aiMonthlyCredits: 300,
    features: {
      whatsappIntegration: true,
      inventory: true,
      attendance: true,
      aiChat: true,
      aiProactive: true,
      aiEmbedded: true,
      aiVoice: true,
      aiXray: true,
      aiOrtho: true,
      aiReceipts: false,
      whatsappPro: false,
      marketingText: false,
      marketingDesign: false,
      whatsappBot: true,
      onlineBooking: true,
      leads: true,
      lab: true,
      insurance: true,
      ortho: true,
      orthoPlans: false,
      reports: true,
      multiBranch: true,
      clinicalPdfs: true,
      ownerAlertsLine: false,
    }
  }
};

/**
 * Check if the clinic has access to a specific feature based on their subscription tier
 */
export function hasFeature(clinic: Clinic | null, featureKey: keyof typeof TIER_LIMITS['Basic']['features']): boolean {
  if (!clinic) return false;
  
  // If features are overridden on the clinic doc directly, respect those first
  if (clinic.features && typeof clinic.features[featureKey] === 'boolean') {
    return clinic.features[featureKey]!;
  }

  // Otherwise fallback to tier defaults
  const tier = clinic.subscriptionTier || 'Free Trial';
  return TIER_LIMITS[tier].features[featureKey];
}

/**
 * Get monthly AI credit limit for a clinic (with custom overrides)
 */
export function getAiCreditLimit(clinic: Clinic | null): number {
  if (!clinic) return 0;
  if (!hasFeature(clinic, "aiChat")) return 0;
  
  const baseLimit = typeof clinic.features?.aiMonthlyCredits === 'number'
    ? clinic.features.aiMonthlyCredits
    : TIER_LIMITS[clinic.subscriptionTier || 'Free Trial']?.aiMonthlyCredits || 0;

  const extraBonus = typeof clinic.features?.extraAiCredits === 'number' ? clinic.features.extraAiCredits : 0;
  return baseLimit + extraBonus;
}

/**
 * Marketing generations allowed per month. Separate meter from the clinical AI credits on
 * purpose: the marketing add-on is sold on its own, so a clinic can hold it without aiChat —
 * and burning through campaign content must never eat the credits the chair-side AI runs on.
 */
export const MARKETING_MONTHLY_CREDITS_DEFAULT = 120;

export function getMarketingCreditLimit(clinic: Clinic | null): number {
  if (!clinic) return 0;
  if (!hasFeature(clinic, "marketingText")) return 0;
  const custom = clinic.features?.marketingMonthlyCredits;
  return typeof custom === "number" && custom >= 0 ? custom : MARKETING_MONTHLY_CREDITS_DEFAULT;
}

/**
 * Check if the clinic has reached their staff limit
 */
export function canAddStaff(clinic: Clinic | null, currentStaffCount: number): boolean {
  if (!clinic) return false;
  
  const limit = clinic.features?.maxStaff ?? TIER_LIMITS[clinic.subscriptionTier || 'Free Trial'].maxStaff;
  if (limit === 0) return true; // unlimited
  return currentStaffCount < limit;
}
