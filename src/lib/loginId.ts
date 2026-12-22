import { foldArabicDigits, normalizeToE164AssumingCountry } from "@/lib/phoneNumber";

/**
 * Staff can log in with a mobile number instead of an email.
 *
 * Many receptionists and assistants have no email, and the team screens used to refuse to add
 * them without one. Firebase's password logins need an email-shaped name, so a mobile number is
 * stored as `<number with country code>@phone.alphadental.app` — a domain Alpha owns, so it can
 * never be somebody's real address, and nothing is ever mailed to it. Everyone types (and sees)
 * just the number; this file is the one place that knows the translation.
 *
 * A mobile login cannot use "Forgot password" (there is no inbox); the clinic's admin resets it
 * from Staff & logins instead.
 */
export const PHONE_LOGIN_DOMAIN = "phone.alphadental.app";

/** What the person typed, as Firebase wants it: an email as is (lower-cased), a mobile number translated. */
export function toLoginEmail(typed: string): string {
  const raw = String(typed || "").trim();
  if (!raw || raw.includes("@")) return raw.toLowerCase();
  const digits = foldArabicDigits(raw).replace(/[\s\-().]/g, "");
  if (!/^\+?\d{8,15}$/.test(digits)) return raw.toLowerCase();
  const e164 = normalizeToE164AssumingCountry(digits).replace(/\D/g, "");
  return e164 ? `${e164}@${PHONE_LOGIN_DOMAIN}` : raw.toLowerCase();
}

/** True for a login made from a mobile number. */
export function isPhoneLogin(email: string | null | undefined): boolean {
  return String(email || "").toLowerCase().endsWith(`@${PHONE_LOGIN_DOMAIN}`);
}

/** How a login is shown on screen: the mobile number for a phone login, otherwise the email. */
export function displayLoginId(email: string | null | undefined): string {
  const e = String(email || "");
  return isPhoneLogin(e) ? `+${e.split("@")[0]}` : e;
}

/** Does this look like something a person can log in with: an email, or a mobile number? */
export function isValidLoginId(typed: string): boolean {
  const id = toLoginEmail(typed);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(id);
}
