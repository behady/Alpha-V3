import { findDoctorConflicts, isReleasedAppointment, type ConflictCandidate } from "@/lib/appointmentConflicts";
import { normalizeTimeKey } from "@/lib/appointmentTime";

/**
 * The parts of preparing a booking that need no database: is the ask complete, and what should
 * the person read on the card before confirming. Pure, so the tests can pin them.
 */

export type BookingAsk = {
  patient: string;
  date: string;
  time: string;
  doctorName: string;
  durationMinutes?: number;
  treatment?: string;
  notes?: string;
};

export type BookingCheck = { ok: true; time: string; duration: number } | { ok: false; error: string };

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_MINUTES = 30;

/** The parts that need no database: is this a day and a time a booking can be made for? Pure. */
export function checkBookingAsk(ask: Pick<BookingAsk, "date" | "time" | "doctorName" | "durationMinutes">, today: string): BookingCheck {
  if (!YMD.test(String(ask.date || ""))) return { ok: false, error: "date must be YYYY-MM-DD." };
  if (ask.date < today) return { ok: false, error: "That day has passed. Ask which day they mean." };
  const time = normalizeTimeKey(String(ask.time || ""));
  if (!/^\d{2}:\d{2} (AM|PM)$/.test(time)) return { ok: false, error: "time must be a clock time, for example 05:30 PM. Ask what time." };
  if (!String(ask.doctorName || "").trim()) return { ok: false, error: 'Ask which dentist. Never choose one yourself. If they say any dentist, call again with doctorName "General".' };
  const minutes = Number(ask.durationMinutes);
  if (ask.durationMinutes !== undefined && !(minutes >= 5 && minutes <= 600)) return { ok: false, error: "durationMinutes must be between 5 and 600." };
  return { ok: true, time, duration: minutes >= 5 ? Math.round(minutes) : DEFAULT_MINUTES };
}

/**
 * What the person should read before confirming. Pure.
 *
 * `closed` is the clinic's own day off (Settings → Schedule), worked out by the caller. `language`
 * is the language the person asked in: the app's card reads English, the WhatsApp staff line
 * answers in whatever the staff member wrote.
 */
export function bookingWarnings(args: { sameDay: readonly (ConflictCandidate & { patientId?: unknown; patientName?: unknown })[]; patientId: string; doctorId: string | null; doctorName: string; time: string; duration: number; closed?: boolean; language?: "ar" | "en" }): string[] {
  const ar = args.language === "ar";
  const warnings: string[] = [];
  if (args.closed) warnings.push(ar ? "العيادة إجازة اليوم ده." : "The clinic is closed that day.");
  const clashes = findDoctorConflicts(args.sameDay as ConflictCandidate[], { time: args.time, duration: args.duration, doctorId: args.doctorId, doctorName: args.doctorName });
  if (clashes.length > 0) {
    const names = clashes.map((c) => String((c as { patientName?: unknown }).patientName || (ar ? "مريض تاني" : "another patient"))).slice(0, 3).join(ar ? "، " : ", ");
    // A General visit (no dentist) clashes with anything in that chair time, as the booking screen
    // checks it; there is no dentist name to put in front of the sentence.
    const count = ar ? (clashes.length === 1 ? "ميعاد" : `${clashes.length} مواعيد`) : (clashes.length === 1 ? "an appointment" : `${clashes.length} appointments`);
    warnings.push(ar
      ? (args.doctorName ? `${args.doctorName} عنده ${count} في نفس الوقت (${names}).` : `العيادة عندها ${count} في نفس الوقت (${names}).`)
      : `${args.doctorName || "The clinic"} already has ${count} at that time (${names}).`);
  }
  const already = args.sameDay.filter((a) => String(a.patientId || "") === args.patientId && !isReleasedAppointment(a.status));
  if (already.length > 0) {
    const times = already.map((a) => String(a.time || "")).join(", ");
    warnings.push(ar ? `المريض عنده ميعاد تاني في نفس اليوم الساعة ${times}.` : `This patient already has an appointment that day at ${times}.`);
  }
  return warnings;
}
