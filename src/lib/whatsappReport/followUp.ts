/**
 * What happened after the WhatsApp booking: did the patient come, and what have they paid since.
 * Refreshed every morning for the last 4 weeks, because a Thursday booking is often for next week.
 *
 * Pure. No React, no database: the server reads the rows and passes them in.
 */

import { hasAttended, normalizeAppointmentStatus } from "@/lib/appointmentStages";
import { cairoDay, type ReportWeek } from "@/lib/whatsappReport/week";
import type { Booking } from "@/lib/whatsappReport/counts";

export type FollowUpAppt = { patientId: string; date: string; status: string; createdMs?: number };
/** `amount` is already the cash on the row (the server reads it with `ledgerCashValue`). */
export type FollowUpPayment = { patientId: string; date: string; type: string; amount: number };

export type FollowUpState = "came" | "coming" | "missed" | "cancelled" | "unknown";
export type FollowUpRow = { patientId: string; chatId: string; adKey: string; name: string; visitDate: string; state: FollowUpState; paid: number };
export type FollowUp = {
  rows: FollowUpRow[];
  came: number;
  paid: number;
  /** A list, not a map: Firestore refuses `__none__` (the no-ad key) as a field name. */
  byAd: Array<{ key: string; came: number; paid: number }>;
  refreshedAtMs: number;
};

/** How many weeks back the morning run keeps refreshing. */
export const FOLLOW_UP_WEEKS = 4;
export const FOLLOW_UP_ROWS_MAX = 200;

const ORDER: Record<FollowUpState, number> = { came: 0, coming: 1, missed: 2, cancelled: 3, unknown: 4 };

export function summarizeFollowUp(
  bookings: readonly Booking[],
  appts: readonly FollowUpAppt[],
  payments: readonly FollowUpPayment[],
  names: ReadonlyMap<string, string>,
  week: ReportWeek,
  nowMs: number,
): FollowUp {
  const firstDay = cairoDay(week.startMs);
  const today = cairoDay(nowMs);
  const rows: FollowUpRow[] = [];
  const seen = new Set<string>();

  for (const b of bookings) {
    if (seen.has(b.patientId)) continue;
    seen.add(b.patientId);
    // Only visits from the week's first day on: an old visit is not this booking.
    const mine = appts.filter((a) => a.patientId === b.patientId && a.date >= firstDay).sort((x, y) => x.date.localeCompare(y.date));
    const attended = mine.filter((a) => hasAttended(a.status));
    const open = mine.filter((a) => !hasAttended(a.status) && normalizeAppointmentStatus(a.status) !== "Cancelled");
    const cancelled = mine.filter((a) => normalizeAppointmentStatus(a.status) === "Cancelled");
    const ahead = open.filter((a) => a.date >= today);
    const past = open.filter((a) => a.date < today);

    let state: FollowUpState = "unknown";
    let visitDate = "";
    if (attended.length) [state, visitDate] = ["came", attended[0].date];
    else if (ahead.length) [state, visitDate] = ["coming", ahead[0].date];
    else if (past.length) [state, visitDate] = ["missed", past[past.length - 1].date];
    else if (cancelled.length) [state, visitDate] = ["cancelled", cancelled[cancelled.length - 1].date];

    const paid = payments
      .filter((p) => p.patientId === b.patientId && (p.type === "payment" || p.type === "income") && p.date >= firstDay && p.date <= today)
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

    rows.push({ patientId: b.patientId, chatId: b.chatId, adKey: b.adKey, name: names.get(b.patientId) || "", visitDate, state, paid });
  }

  rows.sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.visitDate.localeCompare(b.visitDate));
  const byAd: FollowUp["byAd"] = [];
  for (const r of rows) {
    let ad = byAd.find((a) => a.key === r.adKey);
    if (!ad) byAd.push((ad = { key: r.adKey, came: 0, paid: 0 }));
    if (r.state === "came") ad.came += 1;
    ad.paid += r.paid;
  }
  return {
    rows: rows.slice(0, FOLLOW_UP_ROWS_MAX),
    came: rows.filter((r) => r.state === "came").length,
    paid: rows.reduce((s, r) => s + r.paid, 0),
    byAd,
    refreshedAtMs: nowMs,
  };
}
