/** Normalizes search input for tolerant matching across names & phones */

import { foldArabicDigits } from "@/lib/phoneNumber";

/**
 * Letters a desk types either way, folded to one form, so «ندى فوزى» finds a file saved as
 * «ندي فوزي»: ى→ي, أ/إ/آ/ٱ→ا, ة→ه, ؤ→و, ئ→ي, marks and stretching (ـ) dropped, Arabic digits
 * to 0-9. Applied to BOTH sides of every comparison, so anything that matched before still does.
 */
function foldForSearch(raw: string): string {
  return foldArabicDigits(raw)
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي");
}

export function normalizeSearchQuery(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Every whitespace-separated token must appear as a substring (order-independent). */
export function matchesTokenizedSubstring(haystack: string, query: string): boolean {
  const q = foldForSearch(normalizeSearchQuery(query));
  if (!q) return true;
  const stack = foldForSearch(haystack);
  const tokens = q.split(" ").filter(Boolean);
  return tokens.every((tok) => stack.includes(tok));
}

/** Egyptian number as the desk types it: "+201551234567" / "00201551234567" → "01551234567". */
function localEgyptDigits(digits: string): string {
  let d = digits.startsWith("00") ? digits.slice(2) : digits;
  if (d.startsWith("20") && d.length >= 12) d = "0" + d.slice(2);
  return d;
}

/** Patient directory search: substring tokens on name + digit substring on phone.
 *  Phones are stored as "+20…" but typed as "01…", so both forms are compared. */
export function patientMatchesSearch(query: string, name?: string, phone?: string): boolean {
  const q = normalizeSearchQuery(query);
  if (!q) return true;
  const n = (name || "").trim();
  // Arabic digits fold first: a plain \D strip erases «٠١٠…» completely.
  const typed = foldArabicDigits(query);
  const phoneDigits = foldArabicDigits(phone || "").replace(/\D/g, "");
  const qDigits = typed.replace(/\D/g, "");
  if (qDigits.length >= 2 && phoneDigits) {
    const localPhone = localEgyptDigits(phoneDigits);
    const qLocal = /^(\+|00)?20/.test(typed.trim()) ? "0" + qDigits.replace(/^(00)?20/, "") : qDigits;
    if (phoneDigits.includes(qDigits) || localPhone.includes(qDigits) || localPhone.includes(qLocal)) return true;
  }
  return matchesTokenizedSubstring(n, q);
}
