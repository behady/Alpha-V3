/**
 * How long a staged assistant action can still be confirmed. Its own file, with no imports, so the
 * WhatsApp staff line can read it without pulling in the whole action resolver.
 */

/** A stale prompt should not stay actionable — the record may have changed since. */
const PENDING_TTL_MS = 10 * 60 * 1000;

/**
 * A booking waits a little longer: the owner's rule for the WhatsApp staff line is "no answer in
 * 15 minutes and nothing happens", and a new booking changes nothing that already exists, so the
 * record it was read against cannot go stale the way a move or a payment can.
 */
const BOOKING_TTL_MS = 15 * 60 * 1000;

export function pendingTtlMs(kind: string): number {
  return kind === "appointment_create" ? BOOKING_TTL_MS : PENDING_TTL_MS;
}
