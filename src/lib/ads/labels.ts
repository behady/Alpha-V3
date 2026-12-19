/**
 * The labels on each ad (media buying spec, section 1): what idea it tries, in what format, who is
 * on screen, how it opens, which service, and where the chat lands. Results are pooled per label so
 * the clinic learns which KIND of ad works, not only which single ad. Pure.
 */

export const LABEL_OPTIONS = {
  angle: ["dentist_trust", "patient_review", "fear_pain", "problem", "offer_price", "education"],
  format: ["video", "photo", "offer_design", "carousel"],
  person: ["dentist", "patient", "none"],
  opening: ["question", "result", "problem", "price", "other"],
  destination: ["whatsapp", "messenger", "lead_form"],
} as const;

export type LabelField = keyof typeof LABEL_OPTIONS;

export type AdLabels = {
  angle?: (typeof LABEL_OPTIONS.angle)[number];
  format?: (typeof LABEL_OPTIONS.format)[number];
  person?: (typeof LABEL_OPTIONS.person)[number];
  opening?: (typeof LABEL_OPTIONS.opening)[number];
  destination?: (typeof LABEL_OPTIONS.destination)[number];
  /** The treatment the ad sells, in the clinic's own words. */
  service?: string;
};

export const LABEL_FIELDS = Object.keys(LABEL_OPTIONS) as LabelField[];

const TEXT: Record<string, [ar: string, en: string]> = {
  dentist_trust: ["ثقة في الدكتور", "Trust the dentist"],
  patient_review: ["رأي مريض", "Patient review"],
  fear_pain: ["الخوف من الألم", "Fear of pain"],
  problem: ["مشكلة محددة", "A specific problem"],
  offer_price: ["عرض وسعر", "Offer and price"],
  education: ["معلومة", "Education"],
  video: ["فيديو", "Video"],
  photo: ["صورة", "Photo"],
  offer_design: ["تصميم عرض", "Offer design"],
  carousel: ["كاروسيل", "Carousel"],
  dentist: ["الدكتور", "Dentist"],
  patient: ["مريض", "Patient"],
  none: ["مفيش", "Nobody"],
  question: ["سؤال", "Question"],
  result: ["نتيجة", "Result"],
  price: ["سعر", "Price"],
  other: ["تاني", "Other"],
  whatsapp: ["واتساب", "WhatsApp"],
  messenger: ["ماسنجر", "Messenger"],
  lead_form: ["فورم", "Lead form"],
};

/** Opening "problem" and angle "problem" share a word on purpose: the same idea, said first. */
export function labelText(field: LabelField | "service", value: string, isAr: boolean): string {
  if (field === "service") return value;
  const t = TEXT[value];
  return t ? (isAr ? t[0] : t[1]) : value;
}

/** Only known values survive; `service` is trimmed to 60 characters. */
export function cleanLabels(raw: unknown): AdLabels {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: Record<string, string> = {};
  for (const field of LABEL_FIELDS) {
    const v = r[field];
    if (typeof v === "string" && (LABEL_OPTIONS[field] as readonly string[]).includes(v)) out[field] = v;
  }
  const service = typeof r.service === "string" ? r.service.replace(/\s+/g, " ").trim().slice(0, 60) : "";
  if (service) out.service = service;
  return out as AdLabels;
}
