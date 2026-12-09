/**
 * A booking was added, moved or cancelled → tell that booking's own dentist.
 *
 * For the dentist phone app ("New booking · Mona · 1:30 PM"). Off until the owner switches
 * `dentistBookingChanged` on, and addressed only to the one dentist the booking names (found with
 * dentistOf.js) — a booking for "General" tells nobody, never everybody.
 *
 * The decision is pure (`bookingChange`) so the traps are tested without Firebase: a drag back
 * onto the same slot is not a move ("21:30" and "09:30 PM" are the same time), an edit of the
 * notes or payer is not a change, and nothing on a day already past is worth a buzz.
 */

const admin = require("firebase-admin");
const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { DateTime } = require("luxon");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { sendClinicPush, readAlertPreferences } = require("./clinicPush");
const { resolveNotify } = require("./notificationCatalog");
const { dentistUidFor } = require("./dentistOf");

const TIMEZONE = process.env.CLINIC_TIMEZONE || "Africa/Cairo";
const EVENT = "dentistBookingChanged";

/** This project's database is literally named "default" — see firebase.json. */
const db = () => getFirestore(admin.app(), "default");

const todayKey = () => DateTime.now().setZone(TIMEZONE).toFormat("yyyy-MM-dd");

// --- the two normalisers, copied from src/lib/appointmentTime.ts (normalizeDateKey/TimeKey) ---

function normalizeDateKey(value) {
  if (!value || typeof value !== "string") return "";
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed;
  // The server runs in UTC: read the day on the clinic's clock, not the machine's.
  return DateTime.fromJSDate(parsed).setZone(TIMEZONE).toFormat("yyyy-MM-dd");
}

function normalizeTimeKey(value) {
  if (!value || typeof value !== "string") return "";
  const normalized = value.trim().replace(/\s+/g, " ").replace("ص", "AM").replace("م", "PM").toUpperCase();
  const twelveHour = normalized.match(/^(\d{1,2}):(\d{2})\s?(AM|PM)$/);
  if (twelveHour) {
    const hours = Number(twelveHour[1]);
    const mins = Number(twelveHour[2]);
    if (hours >= 1 && hours <= 12 && mins >= 0 && mins <= 59) {
      return `${hours.toString().padStart(2, "0")}:${mins.toString().padStart(2, "0")} ${twelveHour[3]}`;
    }
  }
  const twentyFourHour = normalized.match(/^(\d{1,2}):(\d{2})$/);
  if (twentyFourHour) {
    const hours24 = Number(twentyFourHour[1]);
    const mins = Number(twentyFourHour[2]);
    if (hours24 >= 0 && hours24 <= 23 && mins >= 0 && mins <= 59) {
      const ampm = hours24 >= 12 ? "PM" : "AM";
      let hours12 = hours24 % 12;
      if (hours12 === 0) hours12 = 12;
      return `${hours12.toString().padStart(2, "0")}:${mins.toString().padStart(2, "0")} ${ampm}`;
    }
  }
  return normalized;
}

const str = (v) => (typeof v === "string" ? v.trim() : "");
const isCancelled = (rec) => str(rec && rec.status) === "Cancelled";
/** Another dentist now? The same id is the same dentist; otherwise the names decide. */
function dentistChanged(before, after) {
  const idB = str(before.doctorId);
  const idA = str(after.doctorId);
  if (idB && idA) return idB !== idA;
  return str(before.doctor).toLowerCase() !== str(after.doctor).toLowerCase();
}

function describe(kind, rec, extra = {}) {
  return {
    kind,
    dentistOf: rec,
    patient: str(rec.patientName) || "A patient",
    patientId: str(rec.patientId) || undefined,
    treatment: str(rec.treatment),
    date: normalizeDateKey(rec.date),
    time: normalizeTimeKey(rec.time),
    ...extra,
  };
}

/**
 * What happened to a booking, if it is worth telling its dentist; null when not.
 *
 * `before`/`after` are the document before and after the write (null when it did not exist).
 */
function bookingChange(before, after, todayYmd) {
  const past = (rec) => {
    const d = normalizeDateKey(rec && rec.date);
    return !d || d < todayYmd;
  };

  if (!before && !after) return null;

  if (!before) {
    if (isCancelled(after) || past(after)) return null;
    return describe("added", after);
  }

  // Deleted, or cancelled now: the slot the dentist expected is gone.
  if (!after || (!isCancelled(before) && isCancelled(after))) {
    if (isCancelled(before) || past(before)) return null;
    return describe("cancelled", before);
  }

  if (isCancelled(after)) {
    // Cancelled → active again is a booking the dentist did not have a moment ago.
    if (isCancelled(before) && !past(after)) return describe("added", after);
    return null;
  }
  if (past(after)) return null;

  // Another dentist now: for them it is new. (The old one is not told in this part.)
  if (dentistChanged(before, after)) return describe("added", after);

  const prevDate = normalizeDateKey(before.date);
  const prevTime = normalizeTimeKey(before.time);
  const date = normalizeDateKey(after.date);
  const time = normalizeTimeKey(after.time);
  if (prevDate !== date || prevTime !== time) return describe("moved", after, { prevDate, prevTime });

  return null;
}

/** "09:30 PM" → "9:30 PM". */
const shortTime = (t) => String(t || "").replace(/^0(\d)/, "$1");

/** "today" / "tomorrow" / "Tue 9 Dec". */
function dayLabel(ymd, todayYmd) {
  if (!ymd) return "";
  if (ymd === todayYmd) return "today";
  const today = DateTime.fromISO(todayYmd, { zone: TIMEZONE });
  if (today.isValid && ymd === today.plus({ days: 1 }).toISODate()) return "tomorrow";
  const d = DateTime.fromISO(ymd, { zone: TIMEZONE });
  return d.isValid ? d.setLocale("en-GB").toFormat("ccc d LLL") : ymd;
}

/** The push's title and body, in English like the arrival alert. */
function bookingChangeText(change, todayYmd = todayKey()) {
  const time = shortTime(change.time);
  const day = dayLabel(change.date, todayYmd);
  if (change.kind === "added") {
    return {
      title: `New booking · ${change.patient} · ${time}`,
      body: `${day}${change.treatment ? ` · ${change.treatment}` : ""}`,
    };
  }
  if (change.kind === "moved") {
    const otherDay = change.prevDate && change.prevDate !== change.date ? ` ${dayLabel(change.prevDate, todayYmd)}` : "";
    return {
      title: `Booking moved · ${change.patient}`,
      body: `Now ${time} ${day} (was ${shortTime(change.prevTime)}${otherDay})`,
    };
  }
  return {
    title: `Booking cancelled · ${change.patient}`,
    body: `${time} ${day} was cancelled. That time is free.`,
  };
}

exports.onDentistBookingChanged = onDocumentWritten(
  {
    document: "clinics/{clinicId}/appointments/{appointmentId}",
    database: "default",
    timeoutSeconds: 60,
  },
  async (event) => {
    try {
      await handleBookingWrite(event);
    } catch (e) {
      console.error("onDentistBookingChanged failed:", e);
    }
  }
);

/**
 * The trigger body. `deps` lets the test run it without Firebase.
 * Triggers are delivered "at least once": the mark `alert_marks/dentistBookingChanged_<event.id>`
 * is created right before sending, so a repeat delivery of the same write finds it and stays quiet.
 */
async function handleBookingWrite(event, deps = {}) {
  const database = deps.db || db();
  const send = deps.send || sendClinicPush;
  const readPrefs = deps.readPrefs || readAlertPreferences;
  const today = deps.today || todayKey();

  const before = event.data?.before?.exists ? event.data.before.data() : null;
  const after = event.data?.after?.exists ? event.data.after.data() : null;
  const change = bookingChange(before, after, today);
  if (!change) return;

  const clinicId = event.params.clinicId;
  // Off for every clinic until the owner switches it on: answer that before reading staff.
  const resolved = resolveNotify(EVENT, await readPrefs(database, clinicId));
  if (!resolved || (!resolved.bell && !resolved.push)) return;

  const staffSnap = await database.collection(`clinics/${clinicId}/staff`).get();
  const staff = staffSnap.docs.map((doc) => ({ id: doc.id, uid: str(doc.data()?.uid), name: str(doc.data()?.name) }));
  const uid = dentistUidFor(change.dentistOf, staff);
  // No dentist to tell is a skip, not a broadcast.
  if (!uid) return;

  try {
    await database
      .doc(`clinics/${clinicId}/alert_marks/dentistBookingChanged_${event.id}`)
      .create({ at: FieldValue.serverTimestamp() });
  } catch {
    return; // this delivery was already handled
  }

  await send(database, clinicId, bookingChangeText(change, today), {
    event: "dentistBookingChanged",
    uids: [uid],
    channel: "alpha_bookings",
    data: { screen: "day", appointmentId: event.params.appointmentId, patientId: change.patientId },
  });
}

exports.bookingChange = bookingChange;
exports.bookingChangeText = bookingChangeText;
exports.handleBookingWrite = handleBookingWrite;
exports.normalizeDateKey = normalizeDateKey;
