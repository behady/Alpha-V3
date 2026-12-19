import { isCannedAdGreeting } from "@/lib/bot/adGreeting";

/**
 * Words that mark a message as not from a patient: suppliers, labs, job seekers, ad sellers. About
 * half of a clinic's bot misses are these (Asnany, Dec 2026) and they taught the old learner nothing
 * but noise. Meta's canned ad opener is not a question either.
 */
export const NOT_PATIENT_WORDS = ["مندوب", "شركة", "شركه", "معمل", "فرصة شغل", "فرصه شغل", "فرصة عمل", "فرصه عمل", "مطلوب", "cv", "تصميم", "ريتش", "متابع", "اعلان ممول", "إعلان ممول"];

const fold = (s: string) => s.toLowerCase().replace(/[أإآ]/g, "ا").replace(/\s+/g, " ");

/** "not_patient" when the miss is plainly not a patient's; undefined leaves it for the weekly tagger. */
export function missAudience(text: string): "not_patient" | undefined {
  const t = fold(String(text || ""));
  if (!t.trim()) return undefined;
  if (isCannedAdGreeting(text)) return "not_patient";
  return NOT_PATIENT_WORDS.some((w) => t.includes(fold(w))) ? "not_patient" : undefined;
}
