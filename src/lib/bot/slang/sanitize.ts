import { strayDrugNames } from "@/lib/bot/drugGuard";
import { moneyFigures } from "@/lib/botPro/checks";
import type { SlangEntry } from "./types";

export const SLANG_PHRASE_MAX = 30;
export const SLANG_MEANING_MAX = 80;

const PHONE = /(?:\+?20|0)1[0125]\d{8}/;
const AR_DIGITS = /[٠-٩]/g;
const latin = (s: string) => s.replace(AR_DIGITS, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));

/**
 * A slang entry fit for the prompt, or null. The learner proposes these from real chats, so a
 * meaning must never carry a price, a medicine or a phone number — those would reach every
 * patient as if the clinic had said them.
 */
export function sanitizeSlang(e: unknown): SlangEntry | null {
  if (!e || typeof e !== "object") return null;
  const r = e as Record<string, unknown>;
  const phrase = typeof r.phrase === "string" ? r.phrase.trim().replace(/\s+/g, " ") : "";
  const meaning = typeof r.meaning === "string" ? r.meaning.trim().replace(/\s+/g, " ") : "";
  if (!phrase || !meaning || phrase.length > SLANG_PHRASE_MAX || meaning.length > SLANG_MEANING_MAX) return null;
  const both = `${phrase} ${meaning}`;
  if (PHONE.test(latin(both).replace(/[\s-]/g, ""))) return null;
  if (moneyFigures(both).length) return null;
  if (strayDrugNames(both, "").length) return null;
  const out: SlangEntry = { phrase, meaning };
  if (typeof r.clinics === "number" && r.clinics > 0) out.clinics = Math.floor(r.clinics);
  if (typeof r.firstSeenMs === "number" && r.firstSeenMs > 0) out.firstSeenMs = r.firstSeenMs;
  return out;
}
