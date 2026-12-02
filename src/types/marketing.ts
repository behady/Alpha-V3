/**
 * The Marketing page's follow-up campaigns: the audiences it can scan and what a launch writes.
 *
 * The segment ids are a contract between the page, /api/marketing/campaigns and the nightly
 * automations, and they are stored on every campaign row. Renaming one orphans saved campaigns
 * that reference it; add new entries instead.
 *
 * The content studio's vocabulary (posts, playbooks, brand kit, clinic voice) was removed with the
 * studio on 2026-12-01; its saved documents stay in the database untouched, and git keeps the types.
 */

/* ------------------------------------ campaigns ------------------------------------ */

export type CampaignSegment = "dormant" | "unfinished_treatment" | "birthdays";

/** One row in clinics/{clinicId}/marketing_campaigns — written server-side at launch. */
export type MarketingCampaign = {
  id: string;
  name: string;
  /** "reviews" is written only by the nightly review-request automation. */
  segment: CampaignSegment | "reviews";
  /** The template as launched, with {patient_name} / {clinic_name} placeholders intact. */
  body: string;
  recipientCount: number;
  createdAt?: unknown;
  createdBy?: string;
  createdByName?: string;
};

/** A patient the segment scan matched, before the campaign is launched. */
export type CampaignRecipient = {
  patientId: string;
  name: string;
  phone: string;
  /** Human-readable why-they're-on-this-list ("last visit 8 months ago", "plan: 12,000 EGP"). */
  detail?: string;
};

export const CAMPAIGN_SEGMENTS: {
  id: CampaignSegment;
  en: string;
  ar: string;
  descEn: string;
  descAr: string;
}[] = [
  {
    id: "dormant",
    en: "Dormant patients",
    ar: "مرضى منقطعين",
    descEn: "Haven't visited in a long time (your reactivation threshold) and have no upcoming booking.",
    descAr: "لم يزوروا العيادة من فترة طويلة وليس لديهم حجز قادم.",
  },
  {
    id: "unfinished_treatment",
    en: "Unfinished treatment plans",
    ar: "خطط علاج غير مكتملة",
    descEn: "Got a treatment plan (presented or accepted) but have no upcoming appointment — they already said yes once.",
    descAr: "لديهم خطة علاج معروضة أو مقبولة لكن بدون موعد قادم — وافقوا مرة بالفعل.",
  },
  {
    id: "birthdays",
    en: "Birthdays this week",
    ar: "أعياد ميلاد الأسبوع",
    descEn: "Patients whose birthday falls in the next 7 days — a warm wish with a soft offer.",
    descAr: "مرضى عيد ميلادهم خلال ٧ أيام — تهنئة دافئة مع عرض هادئ.",
  },
];
