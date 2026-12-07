/**
 * Where a booking was before it moved, so the dentist app can say "Moved from 1:30 PM".
 *
 * The WhatsApp bot already writes these four fields when a patient reschedules
 * (lib/publicBooking.ts); the desk's edit and a calendar drag now write the same ones. Nothing is
 * written when the slot did not really change — a card dropped back where it was, or "21:30"
 * saved over "09:30 PM" — so an unmoved booking never claims to have moved.
 */

import { normalizeDateKey, normalizeTimeKey } from "@/lib/appointmentTime";

export type MovedFromFields = { previousDate: string; previousTime: string; rescheduledAt: Date; rescheduledVia: string };

export function movedFromFields(
  prev: { date?: unknown; time?: unknown },
  nextDate: string,
  nextTime: string,
  via: "desk" | "drag",
): Record<string, never> | MovedFromFields {
  const prevDate = normalizeDateKey(typeof prev.date === "string" ? prev.date : "");
  const prevTime = normalizeTimeKey(typeof prev.time === "string" ? prev.time : "");
  if (!prevDate || !prevTime) return {};
  if (prevDate === normalizeDateKey(nextDate) && prevTime === normalizeTimeKey(nextTime)) return {};
  return { previousDate: prevDate, previousTime: prevTime, rescheduledAt: new Date(), rescheduledVia: via };
}
