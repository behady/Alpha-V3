/**
 * Server-side logic for the public booking page.
 *
 * The page used to read Firestore straight from the patient's browser. That could never have
 * worked: the security rules require clinic membership for everything under clinics/{clinicId},
 * and a patient visiting a booking link is not signed in at all. Every read was denied, so the
 * page showed "problem loading clinic data" to every real visitor. It only ever appeared to work
 * when opened by someone already signed in to that clinic — which is exactly how it would have
 * been tested.
 *
 * Everything the page needs now comes through API routes on the Admin SDK, which lets the rules
 * stay locked shut while still answering the two questions a patient legitimately needs: when is
 * this clinic open, and which of those times are free. Nothing here returns a patient's own
 * records — see the note in the booking page about why that feature was removed rather than
 * ported.
 */

import { adminDb } from "@/lib/firebaseAdmin";
import { FieldValue } from "firebase-admin/firestore";
import { writeHistory } from "@/lib/server/history";

/** Bookings the WhatsApp assistant writes, in the clinic's history under the assistant's name. */
const BOT_ACTOR = { uid: "system:bot", name: "bot", role: "system" } as const;
import { parseClinicBranches, type ClinicBranch } from "@/lib/clinicLocations";
import { openRangesOn, parseClinicSchedule, scheduleForBranch, weekDayOf, type ClinicScheduleConfig } from "@/lib/clinicSchedule";
import { normalizeAppointmentStatus } from "@/lib/appointmentStages";
import { apptBlocksDoctor } from "@/lib/appointmentConflicts";
import { minutesToTimeKey, normalizeDateKey, parseApptTimeToMinutes } from "@/lib/appointmentTime";
import { isFullAccessRole } from "@/lib/permissions";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { systemNoteFields } from "@/lib/noteLines";

/** Statuses that do NOT hold a slot. A cancelled 3pm must not block 3pm forever. */
const RELEASED_STATUSES = new Set(["Cancelled", "No Show"]);


export type PublicClinicProfile = {
  clinicName: string;
  enableDoctorSelection: boolean;
  defaultDurationMinutes: number;
  reasons: string[];
  doctors: string[];
  /** Lower-cased dentist name → staff id, so availability can match on the stable key. */
  doctorIdsByName: Record<string, string>;
  schedule: ClinicScheduleConfig;
  /** Configured branches. Empty for single-location clinics — the page then never mentions branches. */
  branches: ClinicBranch[];
  /** Street address as the clinic wrote it. Empty when unset. */
  address: string;
  /**
   * The clinic's own phone number.
   *
   * Carried so the assistant can put it in the message that tells a patient to ring: the emergency
   * reply said "call the clinic straight away" and then gave them nothing to call, which is the
   * one message where that omission is not a cosmetic problem.
   */
  phone: string;
  /**
   * The clinic's logo, as a Storage download URL. Empty when the clinic never uploaded one.
   *
   * Read from `settings/clinic_info` with a fall back to the legacy `settings/clinicProfile`,
   * because a clinic that has not re-saved the profile screen since the Phase-2 merge still has
   * it only in the old document. Dropping the fallback would show a blank badge to exactly the
   * clinics that have been on the system longest.
   */
  logoUrl: string;
};

export class PublicBookingError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function clinicRef(clinicId: string) {
  return adminDb().collection("clinics").doc(clinicId);
}

/**
 * Loads only what a stranger may see: the clinic's name, its opening hours, the reasons it offers
 * and the first names of its dentists. Never staff emails, never patient data, never settings.
 *
 * Throws if online booking is switched off, so a disabled clinic's hours are not readable either.
 */
export async function loadPublicClinicProfile(
  clinicId: string,
  opts?: {
    /**
     * The public page requires the clinic to have switched online booking on — a disabled
     * clinic's hours must not be readable by strangers. The WhatsApp assistant passes false:
     * it has its own opt-in (botEnabled), it only talks to people who wrote to the clinic
     * first, and tying it to the online-booking switch would silently disable the bot for
     * every clinic that never wanted a public booking page.
     */
    requireEnabled?: boolean;
    /**
     * Load the dentist list regardless of the public page's enableDoctorSelection switch. That
     * switch governs what strangers on the WEB form see; the assistant offers doctors whenever
     * the clinic actually has more than one, because a booking that lands in "Unassigned" is a
     * booking somebody at the desk has to re-file.
     */
    loadDoctors?: boolean;
  }
): Promise<PublicClinicProfile> {
  const ref = clinicRef(clinicId);

  const bookingSnap = await ref.collection("settings").doc("onlineBooking").get();
  if (opts?.requireEnabled !== false && (!bookingSnap.exists || bookingSnap.data()?.enabled !== true)) {
    throw new PublicBookingError("Online booking is not enabled for this clinic.", 404);
  }
  // Online booking is sold as an add-on. The clinic's own switch above can stay on after the
  // add-on is turned off; the public page must still close, because a patient who books through
  // a page the clinic no longer pays for is a booking the clinic is not watching for.
  if (opts?.requireEnabled !== false && !(await clinicHasFeature(clinicId, "onlineBooking"))) {
    throw new PublicBookingError("Online booking is not enabled for this clinic.", 404);
  }
  const booking = bookingSnap.data() || {};

  const infoSnap = await ref.collection("settings").doc("clinic_info").get();
  const info = infoSnap.exists ? infoSnap.data() || {} : {};
  const schedule = parseClinicSchedule(info);

  const reasonsSnap = await ref.collection("settings").doc("visit_reasons").get();
  const rawReasons = reasonsSnap.exists ? reasonsSnap.data()?.reasons : null;
  const reasons =
    Array.isArray(rawReasons) && rawReasons.length
      ? rawReasons.map((r: unknown) => String(r)).filter(Boolean)
      : ["كشف", "استشارة", "متابعة", "طوارئ"];

  const doctors: string[] = [];
  const doctorIdsByName: Record<string, string> = {};
  if (booking.enableDoctorSelection === true || opts?.loadDoctors === true) {
    // Dentists live in `staff`, not `users` — the page previously queried a `users` subcollection
    // that this app never writes to, so the dentist list came back empty every time.
    const staffSnap = await ref.collection("staff").get();
    for (const doc of staffSnap.docs) {
      const s = doc.data();
      if (!(s?.role === "Dentist" || (isFullAccessRole(s?.role) && s?.isDentist === true))) continue;
      const name = String(s?.name || "").trim();
      if (!name) continue;
      doctors.push(name);
      // Availability is decided against the stable staff id, not this display name — a renamed
      // dentist's existing appointments still carry the old string. The patient picks a name, so
      // the id has to be resolved here, where the staff records are already in hand.
      doctorIdsByName[name.toLowerCase()] = doc.id;
    }
  }

  let defaultDurationMinutes = parseInt(String(booking.defaultDurationMinutes ?? schedule.slotDuration), 10);
  if (!Number.isFinite(defaultDurationMinutes) || defaultDurationMinutes <= 0) {
    defaultDurationMinutes = schedule.slotDuration;
  }

  const locationsSnap = await ref.collection("settings").doc("locations").get();
  const branches = parseClinicBranches(locationsSnap.exists ? locationsSnap.data() : null);

  // Only clinics with no logo on the current document pay for the extra read.
  let logoUrl = String(info.logoUrl || "").trim();
  if (!logoUrl) {
    const legacySnap = await ref.collection("settings").doc("clinicProfile").get();
    logoUrl = String(legacySnap.data()?.logoUrl || "").trim();
  }

  return {
    clinicName: String(info.name || "").trim() || "عيادة أسنان",
    enableDoctorSelection: booking.enableDoctorSelection === true,
    defaultDurationMinutes,
    reasons,
    doctors,
    doctorIdsByName,
    // One branch with hours of its own IS the clinic's hours, for every reader of this profile.
    schedule: branches.length === 1 ? scheduleForBranch(schedule, branches[0].id) : schedule,
    branches,
    address: String(info.address || "").trim(),
    phone: String(info.phone || "").trim(),
    logoUrl,
  };
}

/**
 * The clinic's wall clock, not the server's.
 *
 * Vercel runs on UTC; Cairo is two-to-three hours ahead. Deciding "has this slot already passed"
 * against server time offered afternoon slots that were nearly an hour gone — and one was
 * genuinely booked through the WhatsApp assistant before this existed. Every "now" in
 * availability goes through here. Hardcoding Africa/Cairo is a product decision, not laziness:
 * this system sells to Egyptian clinics, and a per-clinic timezone field can replace the constant
 * the day that stops being true.
 */
export function clinicNow(): { dateKey: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((x) => x.type === t)?.value || "00";
  // en-GB keeps hour "24" out (uses 00); guard anyway.
  const hour = Number(get("hour")) % 24;
  return {
    dateKey: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: hour * 60 + Number(get("minute")),
  };
}

/** Is this YYYY-MM-DD one of the clinic's days off? */
export function isClinicClosedOn(dateKey: string, schedule: ClinicScheduleConfig): boolean {
  // No open range that day: a day off, or a day the per-day hours leave empty.
  return openRangesOn(schedule, weekDayOf(dateKey)).length === 0;
}

/**
 * Free start times for one date, as canonical `hh:mm AM/PM` strings.
 *
 * Three things the browser-side version got wrong, all of which showed the patient the wrong
 * availability:
 *   - it compared its own "14:00" strings against times stored as "02:00 PM", so nothing ever
 *     matched and every slot looked free;
 *   - it treated cancelled appointments as still occupying their slot;
 *   - it blocked a time for every dentist as soon as one of them was booked.
 * Overlap is now decided in minutes, against appointments for the relevant dentist only, and
 * takes each existing appointment's own duration into account.
 */
export async function computeAvailableSlots(args: {
  clinicId: string;
  dateKey: string;
  doctorName?: string | null;
  branchId?: string | null;
  profile: PublicClinicProfile;
  /**
   * An appointment to ignore when working out what is taken.
   *
   * A move has to be measured against the calendar WITHOUT the appointment being moved, or the
   * patient's own slot blocks them: "3:30 to 4:00 on the same day" came back as "someone just
   * took it", and a whole day could read as full when only their own booking was on it.
   */
  ignoreAppointmentId?: string | null;
}): Promise<string[]> {
  const { clinicId, dateKey, doctorName, branchId, profile, ignoreAppointmentId } = args;
  // A branch with hours of its own offers its own times; no branch reads the clinic's.
  const schedule = scheduleForBranch(profile.schedule, branchId);

  if (isClinicClosedOn(dateKey, schedule)) return [];

  const snap = await clinicRef(clinicId).collection("appointments").where("date", "==", dateKey).get();

  const wanted = String(doctorName || "").trim().toLowerCase();
  const wantedDoctorId = wanted ? profile.doctorIdsByName[wanted] || null : null;
  const wantedBranch = String(branchId || "").trim();
  const busy: Array<{ start: number; end: number }> = [];

  for (const doc of snap.docs) {
    if (ignoreAppointmentId && doc.id === ignoreAppointmentId) continue;
    const a = doc.data() || {};
    if (RELEASED_STATUSES.has(normalizeAppointmentStatus(String(a.status || "")))) continue;

    // Branch chosen: another branch's bookings don't block this one. Appointments recorded
    // before branches existed carry no branchId and block everywhere — the safe direction.
    if (wantedBranch) {
      const apptBranch = String(a.branchId || "").trim();
      if (apptBranch && apptBranch !== wantedBranch) continue;
    }

    // With no dentist chosen, any booking blocks the slot — one chair is the assumption for the
    // clinics this is built for. With a dentist chosen, only that dentist's own bookings matter.
    //
    // Matched through appointmentConflicts so this agrees with the clinic-side checks, and so a
    // renamed dentist's existing appointments — which still carry the old display string — are
    // found by their stable id rather than silently offered to another patient.
    if (wanted || wantedDoctorId) {
      if (!apptBlocksDoctor({ doctor: a.doctor, doctorId: a.doctorId }, wantedDoctorId, doctorName)) {
        continue;
      }
    }

    const start = parseApptTimeToMinutes(String(a.time || ""));
    const dur = Number(a.duration) > 0 ? Number(a.duration) : profile.defaultDurationMinutes;
    busy.push({ start, end: start + dur });
  }

  // Each shift of the day on its own (one for most clinics; two with a midday break), stepped
  // from its own start so a 5 pm shift offers 5:00, not 5:15.
  const ranges = openRangesOn(schedule, weekDayOf(dateKey));
  const step = schedule.slotDuration;
  const need = profile.defaultDurationMinutes;

  // A slot that starts today but has not started yet — on the CLINIC's clock. Offering 10:00 at
  // 11:30 wastes everyone's time and makes the clinic look disorganised.
  const { dateKey: todayKey, minutes: minutesNow } = clinicNow();

  const free: string[] = [];
  for (const { start: dayStart, end: dayEnd } of ranges) {
    for (let m = dayStart; m + need <= dayEnd; m += step) {
      if (dateKey === todayKey && m <= minutesNow) continue;
      const overlaps = busy.some((b) => m < b.end && m + need > b.start);
      if (!overlaps) free.push(minutesToTimeKey(m));
    }
  }
  return free;
}

/**
 * Egyptian mobile numbers, in the international form the rest of the system stores.
 *
 * Returns null rather than guessing. A junk number creates a patient record nobody can contact
 * and a reminder that will never arrive.
 */
export function normalizeEgyptianMobile(raw: string): string | null {
  const digits = String(raw || "")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/\D/g, "");
  if (!digits) return null;

  let local = digits;
  if (local.startsWith("0020")) local = local.slice(4);
  else if (local.startsWith("20") && local.length >= 12) local = local.slice(2);
  if (local.startsWith("0")) local = local.slice(1);

  // Egyptian mobiles are 10 digits after the country code and start 10/11/12/15.
  if (!/^1[0125]\d{8}$/.test(local)) return null;
  return `+20${local}`;
}

export type PatientBookingResult =
  | { ok: true; dateKey: string; time: string }
  /** The slot went to someone else between listing and choosing. Normal, not an error. */
  | { ok: false; reason: "slot_taken" }
  /** The patient already holds several open bookings; a person should untangle it. */
  | { ok: false; reason: "too_many_open" };

/** Upcoming open bookings one patient may hold — same guard the public page applies per phone. */
const MAX_OPEN_PER_PATIENT = 3;

/**
 * Book one slot for a KNOWN patient.
 *
 * The assistant's version of what the public /book route does for strangers, sharing the parts
 * that keep the calendar honest: the slot is recomputed here rather than trusted from the
 * conversation (the patient chose from a list that may be minutes old), and the appointment is
 * written in exactly the shape every clinic screen already reads — status "Scheduled", which
 * renders as Unconfirmed, because a request the clinic has not looked at yet is a request,
 * not a confirmed visit.
 */
export async function createPatientBooking(args: {
  clinicId: string;
  profile: PublicClinicProfile;
  patientId: string;
  patientName: string;
  phone: string;
  dateKey: string;
  time: string;
  /** Where this came from — "whatsapp_bot" — kept distinct from "online" for the reports. */
  source: string;
  /**
   * Write the booking as Confirmed instead of the Unconfirmed default. A clinic choice, not a
   * code one: some clinics want every bot request reviewed by the desk, others want the calendar
   * to just fill. The slot recomputation above makes either safe against double-booking.
   */
  autoConfirm?: boolean;
  /** The branch the patient chose, for a clinic with several. A single branch needs no choice. */
  branchId?: string | null;
  /** Dentist display name, or empty for "any chair". */
  doctorName?: string;
  /**
   * What the patient said they are coming for, when they said it.
   *
   * "عايز احجز تنظيف" used to land on the calendar as "Consultation" — the one word the patient
   * volunteered was the one word the desk did not get. Empty keeps the old default.
   */
  treatment?: string;
}): Promise<PatientBookingResult> {
  const { clinicId, profile, patientId, patientName, phone, dateKey, time, source, autoConfirm } = args;
  const treatment = String(args.treatment || "").trim() || "Consultation";
  const doctorName = String(args.doctorName || "").trim();
  const appointmentsRef = clinicRef(clinicId).collection("appointments");

  const today = clinicNow().dateKey;
  // A tap on a stale list can name yesterday. computeAvailableSlots below would refuse it anyway
  // for today (past times drop out), but a whole past DATE returns that day's free grid — so the
  // date is checked here, where the intent to write exists.
  if (dateKey < today) return { ok: false, reason: "slot_taken" };
  const openSnap = await appointmentsRef.where("patientId", "==", patientId).get();
  const open = openSnap.docs.filter((d) => {
    const a = d.data() || {};
    if (String(a.date || "") < today) return false;
    const status = normalizeAppointmentStatus(String(a.status || ""));
    return status !== "Cancelled" && status !== "No Show";
  }).length;
  if (open >= MAX_OPEN_PER_PATIENT) return { ok: false, reason: "too_many_open" };

  // Recomputed at the moment of writing, against the chosen dentist's own calendar. The list the
  // patient chose from is already stale.
  const branch = profile.branches.length === 1 ? profile.branches[0] : profile.branches.find((b) => b.id === args.branchId) ?? null;
  const free = await computeAvailableSlots({ clinicId, dateKey, doctorName: doctorName || null, branchId: branch?.id ?? null, profile });
  if (!free.includes(time)) return { ok: false, reason: "slot_taken" };

  const added = await appointmentsRef.add({
    patientId,
    patientName,
    patientPhone: phone,
    date: dateKey,
    time,
    duration: profile.defaultDurationMinutes,
    branchId: branch?.id || null,
    branchName: branch?.name || null,
    doctor: doctorName || "Any",
    // The stable id too, when the name resolves to one: conflict checks match renamed dentists
    // by id, and a booking that only carries a display string ages badly.
    doctorId: doctorName ? profile.doctorIdsByName[doctorName.toLowerCase()] || null : null,
    treatment,
    status: autoConfirm ? "Confirmed" : "Scheduled",
    source,
    // The sentence is the system's, not a person's: a locked "System" line, rebuilt into `notes`.
    ...systemNoteFields("WhatsApp assistant booking", Date.now()),
    createdAt: FieldValue.serverTimestamp(),
  });
  await writeHistory({
    clinicId, kind: "change", action: "create", area: "appointment", collection: "appointments", docId: added.id,
    label: `${dateKey} ${time}`, patientId, patientName, by: BOT_ACTOR, via: `booking:${source}`, source: "server",
  });

  return { ok: true, dateKey, time };
}

/**
 * Move an existing appointment to a new slot the patient picked in the chat.
 *
 * Same slot recomputation as a new booking, so a move can no more double-book than a booking
 * can. The record keeps its id — the desk's notes, the reminder history and the patient link all
 * stay attached — and remembers where it came from, so a "who moved this?" has an answer.
 */
export async function movePatientBooking(args: {
  clinicId: string;
  profile: PublicClinicProfile;
  appointmentId: string;
  dateKey: string;
  time: string;
  doctorName?: string;
  autoConfirm?: boolean;
  /** The branch the new time is at, for a clinic with several. Absent, the appointment stays where it was. */
  branchId?: string | null;
}): Promise<PatientBookingResult | { ok: false; reason: "not_found" }> {
  const { clinicId, profile, appointmentId, dateKey, time, autoConfirm } = args;
  const doctorName = String(args.doctorName || "").trim();
  const ref = clinicRef(clinicId).collection("appointments").doc(appointmentId);
  const snap = await ref.get();
  if (!snap.exists) return { ok: false, reason: "not_found" };
  const current = snap.data() || {};
  if (dateKey < clinicNow().dateKey) return { ok: false, reason: "slot_taken" };

  const wantedBranch = String(args.branchId || current.branchId || "");
  const branch = profile.branches.length === 1 ? profile.branches[0] : profile.branches.find((b) => b.id === wantedBranch) ?? null;
  // Written only when the move is to another branch of a clinic that has several.
  const changesBranch = profile.branches.length > 1 && branch !== null && branch.id !== String(current.branchId || "");
  const free = await computeAvailableSlots({
    clinicId,
    dateKey,
    doctorName: doctorName || null,
    branchId: branch?.id ?? null,
    profile,
    ignoreAppointmentId: appointmentId,
  });
  // Belt and braces: the same slot is trivially free once its own appointment is excluded.
  const sameSlot = !changesBranch && String(current.date) === dateKey && String(current.time) === time;
  if (!free.includes(time) && !sameSlot) return { ok: false, reason: "slot_taken" };

  await ref.set(
    {
      date: dateKey,
      time,
      doctor: doctorName || String(current.doctor || "Any"),
      doctorId: doctorName ? profile.doctorIdsByName[doctorName.toLowerCase()] || null : current.doctorId ?? null,
      // The old branch's room does not exist at the new one.
      ...(changesBranch && branch ? { branchId: branch.id, branchName: branch.name, ...(current.roomId ? { roomId: null } : {}) } : {}),
      status: autoConfirm ? "Confirmed" : "Scheduled",
      previousDate: String(current.date || ""),
      previousTime: String(current.time || ""),
      rescheduledAt: FieldValue.serverTimestamp(),
      rescheduledVia: "whatsapp_bot",
      // A moved appointment is a new appointment as far as the 24h reminder is concerned.
      reminder24hSentAt: FieldValue.delete(),
    },
    { merge: true }
  );
  await writeHistory({
    clinicId, kind: "change", action: "update", area: "appointment", collection: "appointments", docId: appointmentId,
    label: `${dateKey} ${time}`, patientId: String(current.patientId || "") || null, patientName: String(current.patientName || "") || null,
    by: BOT_ACTOR, via: "booking:whatsapp_bot:reschedule", source: "server",
    changes: [
      { field: "date", from: String(current.date || "") || null, to: dateKey },
      { field: "time", from: String(current.time || "") || null, to: time },
      ...(changesBranch && branch ? [{ field: "branchName", from: String(current.branchName || "") || null, to: branch.name }] : []),
    ],
  });
  return { ok: true, dateKey, time };
}
