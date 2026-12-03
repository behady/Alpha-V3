import { foldArabicDigits, normalizeToE164AssumingCountry } from "@/lib/phoneNumber";

/** Every field a patient's number has ever been saved under, in the order they are trusted. */
export const PATIENT_PHONE_FIELDS = [
  "phone",
  "phoneNumber",
  "phoneE164",
  "patientPhone",
  "mobile",
  "whatsapp",
  "whatsApp",
  "contactNumber",
  "telephone",
  "primaryPhone",
] as const;

/** First non-empty phone-like field on a patient document (matches Cloud Functions logic). */
export function pickPatientPhone(patient: Record<string, unknown> | null | undefined): string {
  if (!patient || typeof patient !== "object") return "";
  const keys = PATIENT_PHONE_FIELDS;
  for (const k of keys) {
    const v = patient[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

/**
 * A comparable form of a phone number, for deciding whether two records mean the same person.
 *
 * Deliberately separate from `normalizeToE164`, which refuses a number carrying no explicit
 * international prefix. That refusal is right when *sending* — guessing a country and messaging a
 * stranger in it is worse than refusing — but it is wrong when *matching*, and that mismatch is
 * why an inbound stop request found nobody: WhatsApp identifies a sender as `201551552440` with
 * no plus, which the sending normalizer correctly reports as unusable, and the lookup then
 * compared an empty string against every patient.
 *
 * The rules, in order:
 *   - Arabic-Indic digits fold to ASCII. Real records in this database carry `٠١٢٢٢٦٨١٥٧٨`,
 *     which a plain \D strip erases entirely, leaving nothing to compare.
 *   - International and trunk prefixes are removed, so `+201551552440`, `00201551552440`,
 *     `201551552440` and `01551552440` all reduce to the same subscriber digits.
 *   - The last 9 digits are compared. Two Egyptian mobiles sharing their final 9 digits would
 *     have to differ only in the operator prefix, which does not happen; anything shorter than 9
 *     is returned whole rather than padded, so a fragment cannot match a real number by accident.
 */
export function phoneMatchKey(raw: string | null | undefined): string {
  let s = String(raw ?? "").trim();
  if (!s) return "";

  s = foldArabicDigits(s);

  let digits = s.replace(/\D/g, "");
  if (!digits) return "";

  if (digits.startsWith("00")) digits = digits.slice(2);
  // A single leading zero is the national trunk prefix, never part of the subscriber number.
  while (digits.startsWith("0")) digits = digits.slice(1);

  return digits.length > 9 ? digits.slice(-9) : digits;
}

/** The match key of every phone field on a patient file, deduped, empties dropped. */
export function phoneKeysOf(patient: Record<string, unknown> | null | undefined): string[] {
  const out: string[] = [];
  for (const field of PATIENT_PHONE_FIELDS) {
    const v = patient?.[field];
    if (typeof v !== "string") continue;
    const key = phoneMatchKey(v);
    if (key && !out.includes(key)) out.push(key);
  }
  return out;
}

/**
 * Bump when `phoneMatchKey` or the field list changes what a key looks like. A patient file stamped
 * with an older number then stops counting as indexed, and the lookup falls back to reading the
 * whole list until the backfill has rewritten it (scripts/backfill-phone-keys.mts).
 */
export const PHONE_KEYS_VERSION = 1;

/**
 * The two fields saved on every patient file so a number can be found with one indexed query
 * instead of reading every patient: `phoneKeys` (what `phoneKeysOf` returns) and the version stamp.
 *
 * Pass the WHOLE patient as it will be after the save, never just the fields being changed: keys
 * built from a partial patch would drop the numbers the patch did not mention.
 */
export function phoneIndexFields(patient: Record<string, unknown> | null | undefined): {
  phoneKeys: string[];
  phoneKeysV: number;
} {
  return { phoneKeys: phoneKeysOf(patient), phoneKeysV: PHONE_KEYS_VERSION };
}

/** Does this patient file already carry exactly the keys its phone fields call for? */
export function phoneKeysCurrent(patient: Record<string, unknown> | null | undefined): boolean {
  const want = phoneKeysOf(patient);
  const have = patient?.phoneKeys;
  return (
    patient?.phoneKeysV === PHONE_KEYS_VERSION &&
    Array.isArray(have) &&
    have.length === want.length &&
    have.every((k, i) => k === want[i])
  );
}

/** Do these two numbers identify the same person, whatever shape each was written in? */
export function samePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  const ka = phoneMatchKey(a);
  const kb = phoneMatchKey(b);
  return ka.length >= 7 && ka === kb;
}

/**
 * The patient's phone in the form a gateway will accept, or "" when there is none.
 *
 * `pickPatientPhone` returns the number as stored, which is right for showing on screen and wrong
 * for dialling: a stored `01024348877` is rejected by both senders before it leaves the building.
 * Everything that actually sends to a patient should go through this instead.
 */
export function patientSendablePhone(
  patient: Record<string, unknown> | null | undefined,
  countryCode?: string
): string {
  return normalizeToE164AssumingCountry(pickPatientPhone(patient), countryCode);
}
