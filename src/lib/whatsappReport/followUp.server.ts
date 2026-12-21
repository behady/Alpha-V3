import { adminClinicCollection } from "@/lib/adminClinicDb";
import { adminDb } from "@/lib/firebaseAdmin";
import { ledgerCashValue } from "@/lib/reportHelpers";
import type { Booking } from "@/lib/whatsappReport/counts";
import { FOLLOW_UP_WEEKS, summarizeFollowUp, type FollowUp, type FollowUpAppt, type FollowUpPayment } from "@/lib/whatsappReport/followUp";
import { cairoDay, toMs, type ReportWeek } from "@/lib/whatsappReport/week";

/**
 * Reads what happened after the WhatsApp bookings of one week (visits, payments, names) and saves
 * it as `followUp` on that week's report. No AI, a few reads per booked patient.
 */

const CHUNK = 30;
const WEEK_MS = 7 * 24 * 3_600_000;
const MONTH_WINDOW_MS = 31 * 24 * 3_600_000;
/** Far enough back to hold last month's start and the oldest refreshed week. */
const LOOK_BACK_MS = 70 * 24 * 3_600_000;

async function byPatients<T>(ids: string[], read: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) out.push(...(await read(ids.slice(i, i + CHUNK))));
  return out;
}

export async function followUpFor(clinicId: string, bookings: readonly Booking[], week: ReportWeek, nowMs: number): Promise<FollowUp> {
  const ids = [...new Set(bookings.map((b) => b.patientId))];
  const firstDay = cairoDay(week.startMs);

  const appts = await byPatients<FollowUpAppt>(ids, async (chunk) => {
    const snap = await adminClinicCollection(clinicId, "appointments").where("patientId", "in", chunk).get();
    return snap.docs.map((d) => {
      const a = d.data() || {};
      return { patientId: String(a.patientId || ""), date: String(a.date || ""), status: String(a.status || ""), createdMs: toMs(a.createdAtMs) || toMs(a.createdAt) };
    });
  });

  const payments = await byPatients<FollowUpPayment>(ids, async (chunk) => {
    const snap = await adminClinicCollection(clinicId, "ledger").where("patientId", "in", chunk).get();
    return snap.docs
      .map((d) => d.data() || {})
      .filter((r) => String(r.date || "") >= firstDay)
      .map((r) => ({ patientId: String(r.patientId || ""), date: String(r.date || ""), type: String(r.type || ""), amount: ledgerCashValue(r) }));
  });

  const names = new Map<string, string>();
  if (ids.length) {
    const refs = ids.map((id) => adminClinicCollection(clinicId, "patients").doc(id));
    for (let i = 0; i < refs.length; i += 100) {
      for (const d of await adminDb().getAll(...refs.slice(i, i + 100))) {
        const name = String(d.data()?.name || "").trim();
        if (name) names.set(d.id, name);
      }
    }
  }

  return summarizeFollowUp(bookings, appts, payments, names, week, nowMs);
}

/**
 * The morning run: refreshes came / money for the last FOLLOW_UP_WEEKS saved weeks and the last two
 * months (the current partial reports included). Returns how many weeks it refreshed.
 */
export async function refreshRecentFollowUps(
  clinicId: string,
  nowMs: number,
  /** Counts a week's bookings again, for weeks saved before reports kept them. */
  findBookings?: (week: ReportWeek) => Promise<Booking[]>,
): Promise<number> {
  const snap = await adminClinicCollection(clinicId, "whatsapp_reports").where("startMs", ">=", nowMs - LOOK_BACK_MS).get();
  let refreshed = 0;
  for (const d of snap.docs) {
    const doc = d.data() || {};
    const isMonth = doc.kind === "month";
    const week: ReportWeek = { weekId: String(doc.weekId || d.id), startMs: Number(doc.startMs), endMs: Number(doc.endMs), kind: isMonth ? "month" : "week" };
    // Weeks: the last FOLLOW_UP_WEEKS. Months: this month and the one before.
    if (!Number.isFinite(week.startMs) || nowMs - week.endMs > (isMonth ? MONTH_WINDOW_MS : FOLLOW_UP_WEEKS * WEEK_MS)) continue;
    let bookings = (doc.counts?.bookings ?? null) as Booking[] | null;
    const missing = !Array.isArray(bookings);
    if (missing) {
      if (!findBookings || !doc.counts) continue;
      bookings = await findBookings(week);
    }
    const followUp = await followUpFor(clinicId, bookings!, week, nowMs);
    await d.ref.set(missing ? { followUp, counts: { bookings } } : { followUp }, { merge: true });
    refreshed += 1;
  }
  return refreshed;
}

