/**
 * Prepares a booking the main chat asked for, as a confirmation card.
 *
 * Everything the card shows is resolved here from the clinic's own records: which patient the name
 * means, which dentist, which branch, and whether that dentist is already busy at that time. The
 * model supplies words; it never supplies an id that gets written. Nothing is booked: the card's
 * Confirm button is what writes the appointment (see `resolvePendingAiAction`).
 *
 * Server only.
 */

import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { createPendingAppointment, type PendingActionPreview } from "@/lib/aiPendingActions";
import type { ConflictCandidate } from "@/lib/appointmentConflicts";
import { parseClinicSchedule } from "@/lib/clinicSchedule";
import { isClinicClosedOn } from "@/lib/publicBooking";
import { assertBranchAllowed, automaticBranch } from "@/lib/server/branchAccess";
import { findPatients, type PatientMatch } from "./answers.server";
import { bookingWarnings, checkBookingAsk, type BookingAsk } from "./bookingCheck";
import { pickBookingDentist } from "./bookingDentist";

export type BookingStage =
  | { ok: true; preview: PendingActionPreview; warnings: string[]; general: boolean }
  | { ok: false; error: string; candidates?: PatientMatch[]; dentists?: string[] };

export async function stageBooking(args: {
  clinicId: string;
  uid: string;
  role: string;
  userName?: string | null;
  /** The branch on screen, as the chat sent it. */
  branchId: unknown;
  ask: BookingAsk;
  today: string;
  /** The language the warnings are written in. The app's card reads English; the staff line answers in the asker's. */
  language?: "ar" | "en";
}): Promise<BookingStage> {
  const { clinicId, ask } = args;
  const checked = checkBookingAsk(ask, args.today);
  if (!checked.ok) return checked;

  const patients = await findPatients(clinicId, ask.patient);
  if (patients.length === 0) return { ok: false, error: "No patient matches that. Do not book. Ask for the phone number or the name as it is written in the file, or tell them to add the patient first." };
  if (patients.length > 1) return { ok: false, candidates: patients.slice(0, 6), error: "More than one patient matches. List these and ask which one; then call again with that patient's id." };
  const patient = patients[0];

  const staffSnap = await adminClinicCollection(clinicId, "staff").get();
  const staff = staffSnap.docs.map((d) => ({ id: d.id, name: String(d.data().name || "").trim(), role: String(d.data().role || "") })).filter((s) => s.name);
  // "Any dentist" is the booking screen's General: no name, no staff id (lib/generalDentist).
  const dentist = pickBookingDentist(staff, ask.doctorName);
  if (!dentist.ok) return { ok: false, dentists: dentist.dentists, error: dentist.error };

  const branch = await assertBranchAllowed({
    clinicId,
    uid: args.uid,
    role: args.role,
    branchId: args.branchId,
    fallback: (branches) => automaticBranch(clinicId, branches, { patientId: patient.id }),
  });
  if (!branch.ok) return { ok: false, error: "Ask which branch the appointment is in: choose the branch at the top of the screen, then ask again." };

  const daySnap = await adminClinicCollection(clinicId, "appointments").where("date", "==", ask.date).get();
  const sameDay = daySnap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) })) as (ConflictCandidate & { patientId?: unknown; patientName?: unknown })[];
  // The clinic's own day off. A clinic that never set its hours parses as open every day, so say
  // nothing then rather than guess.
  const infoSnap = await adminClinicDoc(clinicId, "settings", "clinic_info").get().catch(() => null);
  const schedule = parseClinicSchedule(infoSnap?.exists ? infoSnap.data() || {} : {});
  const closed = schedule.isConfigured && isClinicClosedOn(ask.date, schedule);
  const warnings = bookingWarnings({ sameDay, patientId: patient.id, doctorId: dentist.id, doctorName: dentist.name, time: checked.time, duration: checked.duration, closed, language: args.language });

  const staged = await createPendingAppointment({
    clinicId,
    patientId: patient.id,
    patientName: patient.name,
    patientPhone: patient.phone,
    date: ask.date,
    time: checked.time,
    duration: checked.duration,
    doctor: dentist.name,
    doctorId: dentist.id,
    treatment: String(ask.treatment || "").trim() || "Consultation",
    branchId: branch.branchId,
    branchName: branch.branch?.name || null,
    notes: ask.notes,
    warnings,
    userId: args.uid,
    userName: args.userName,
    userRole: args.role,
  });
  if (!staged.ok) return { ok: false, error: staged.error };
  return { ok: true, preview: staged.preview, warnings, general: dentist.general };
}
