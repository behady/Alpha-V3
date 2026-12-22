/**
 * A clinic's online-booking link with a readable name: /book/alpha-dental instead of
 * /book/SmtW6r6jKaFhfRWYcxsG.
 *
 * The name is stored twice, both written only by the server (api/clinic/booking-link):
 * `booking_links/{name}` → { clinicId } is the lookup a patient's link goes through, and doubles
 * as the lock that keeps two clinics from taking one name; `clinics/{id}.bookingSlug` is what the
 * clinic's own screens show. The old /book/<clinic id> link keeps working for ever — links
 * already printed or shared must not break.
 */

/** Names that would read as something other than a clinic, or clash with a route someday. */
const RESERVED = new Set(["admin", "api", "book", "login", "alpha", "alphadental", "superadmin", "settings", "test", "demo", "help", "support"]);

export const BOOKING_SLUG_MIN = 3;
export const BOOKING_SLUG_MAX = 40;

/** What was typed, the way it would be stored: lower case, spaces and dots to dashes, nothing else. */
export function normalizeBookingSlug(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_.]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Why a name cannot be used, or null when it can. */
export function bookingSlugProblem(slug: string): "short" | "long" | "reserved" | "looks_like_id" | null {
  if (slug.length < BOOKING_SLUG_MIN) return "short";
  if (slug.length > BOOKING_SLUG_MAX) return "long";
  if (RESERVED.has(slug)) return "reserved";
  // A 20-character mixed id never reaches here (normalize lower-cases it), but a name that is
  // all letters and digits with no dash, 20 long, could shadow a real clinic id: refuse it.
  if (slug.length === 20 && !slug.includes("-")) return "looks_like_id";
  return null;
}

/** A first suggestion from the clinic's name, when it is written in Latin letters; "" otherwise. */
export function suggestBookingSlug(clinicName: string): string {
  const s = normalizeBookingSlug(clinicName).slice(0, BOOKING_SLUG_MAX).replace(/-$/, "");
  return bookingSlugProblem(s) ? "" : s;
}

/** The link a patient opens: the readable name when there is one, the clinic id otherwise. */
export function bookingLinkPath(clinicId: string, slug?: string | null): string {
  return `/book/${slug || clinicId}`;
}
