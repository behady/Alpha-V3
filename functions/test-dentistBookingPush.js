/**
 * Offline checks for the booking alert to the booking's own dentist — run with
 * `node functions/test-dentistBookingPush.js` (npm run test:dentist-booking-push).
 *
 * No Firebase, no network: only the pure decision (what changed, if anything worth telling) and
 * the words. The traps pinned here are the ones a dentist would feel: a drag back onto the same
 * slot buzzing "moved", a note edit on last week's visit buzzing at all.
 */
const assert = require("node:assert");
const { bookingChange, bookingChangeText, handleBookingWrite, normalizeDateKey } = require("./dentistBookingPush");

const TODAY = "2026-12-09"; // a Wednesday
const appt = (over = {}) => ({
  patientId: "p1",
  patientName: "Mona Adel",
  doctorId: "s-ali",
  doctor: "Dr Ali",
  date: TODAY,
  time: "01:30 PM",
  status: "Confirmed",
  treatment: "Root canal",
  notes: "",
  ...over,
});

let passed = 0;
const check = (name, fn) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

check("a new booking today is 'added'", () => {
  const c = bookingChange(null, appt(), TODAY);
  assert.equal(c.kind, "added");
  assert.equal(c.patient, "Mona Adel");
  assert.equal(c.time, "01:30 PM");
  assert.equal(c.dentistOf.doctorId, "s-ali");
});

check("a new booking that is already Cancelled is nothing", () => {
  assert.equal(bookingChange(null, appt({ status: "Cancelled" }), TODAY), null);
});

check("a drag back onto the same slot ('21:30' vs '09:30 PM') is not a move", () => {
  assert.equal(bookingChange(appt({ time: "09:30 PM" }), appt({ time: "21:30" }), TODAY), null);
});

check("a time change is 'moved', with the old time", () => {
  const c = bookingChange(appt({ time: "01:30 PM" }), appt({ time: "15:00" }), TODAY);
  assert.equal(c.kind, "moved");
  assert.equal(c.time, "03:00 PM");
  assert.equal(c.prevTime, "01:30 PM");
  assert.equal(c.prevDate, TODAY);
});

check("a date change is 'moved', with the old day", () => {
  const c = bookingChange(appt(), appt({ date: "2026-12-10" }), TODAY);
  assert.equal(c.kind, "moved");
  assert.equal(c.date, "2026-12-10");
  assert.equal(c.prevDate, TODAY);
});

check("status → Cancelled is 'cancelled'", () => {
  const c = bookingChange(appt(), appt({ status: "Cancelled" }), TODAY);
  assert.equal(c.kind, "cancelled");
});

check("a deleted booking is 'cancelled'", () => {
  const c = bookingChange(appt(), null, TODAY);
  assert.equal(c.kind, "cancelled");
  assert.equal(c.patient, "Mona Adel");
});

check("deleting a booking that was already cancelled says nothing twice", () => {
  assert.equal(bookingChange(appt({ status: "Cancelled" }), null, TODAY), null);
});

check("an edit of the notes only is nothing", () => {
  assert.equal(bookingChange(appt(), appt({ notes: "bring x-ray" }), TODAY), null);
});

check("arrival, completion and no-show are other alerts, not this one", () => {
  assert.equal(bookingChange(appt(), appt({ status: "Checked In" }), TODAY), null);
  assert.equal(bookingChange(appt(), appt({ status: "Completed" }), TODAY), null);
  assert.equal(bookingChange(appt(), appt({ status: "No Show" }), TODAY), null);
});

check("anything on a past day is nothing — even a 'move' or a cancel", () => {
  const past = { date: "2026-12-01" };
  assert.equal(bookingChange(appt(past), appt({ ...past, notes: "paid by GASCO" }), TODAY), null);
  assert.equal(bookingChange(appt(past), appt({ ...past, time: "05:00 PM" }), TODAY), null);
  assert.equal(bookingChange(appt(past), appt({ ...past, status: "Cancelled" }), TODAY), null);
  assert.equal(bookingChange(null, appt(past), TODAY), null);
});

check("a new dentist is told it is 'added' for them; the dentist read is the new one", () => {
  const c = bookingChange(appt(), appt({ doctorId: "s-mona", doctor: "Dr Mona" }), TODAY);
  assert.equal(c.kind, "added");
  assert.equal(c.dentistOf.doctorId, "s-mona");
  const byName = bookingChange(appt({ doctorId: undefined }), appt({ doctorId: undefined, doctor: "Dr Mona" }), TODAY);
  assert.equal(byName.kind, "added");
});

check("a booking that only gains the dentist's id (same name) is not a new dentist", () => {
  assert.equal(bookingChange(appt({ doctorId: undefined }), appt(), TODAY), null);
});

check("the words: added", () => {
  const t = bookingChangeText(bookingChange(null, appt(), TODAY), TODAY);
  assert.equal(t.title, "New booking · Mona Adel · 1:30 PM");
  assert.equal(t.body, "today · Root canal");
  const noTreatment = bookingChangeText(bookingChange(null, appt({ treatment: "", date: "2026-12-10" }), TODAY), TODAY);
  assert.equal(noTreatment.body, "tomorrow");
});

check("the words: moved, same day and another day", () => {
  const sameDay = bookingChangeText(bookingChange(appt(), appt({ time: "15:00" }), TODAY), TODAY);
  assert.equal(sameDay.title, "Booking moved · Mona Adel");
  assert.equal(sameDay.body, "Now 3:00 PM today (was 1:30 PM)");
  const otherDay = bookingChangeText(bookingChange(appt(), appt({ date: "2026-12-16", time: "10:00" }), TODAY), TODAY);
  assert.equal(otherDay.body, "Now 10:00 AM Wed 16 Dec (was 1:30 PM today)");
});

check("the words: cancelled", () => {
  const t = bookingChangeText(bookingChange(appt({ date: "2026-12-10" }), null, TODAY), TODAY);
  assert.equal(t.title, "Booking cancelled · Mona Adel");
  assert.equal(t.body, "1:30 PM tomorrow was cancelled. That time is free.");
});

check("a date written as a full timestamp is read on Cairo's calendar, not the server's UTC", () => {
  // 23:30 UTC on the 9th is already the 10th in Cairo.
  assert.equal(normalizeDateKey("2026-12-09T23:30:00Z"), "2026-12-10");
  assert.equal(normalizeDateKey("2026-12-09"), "2026-12-09");
});

// --- the trigger itself, on a pretend database -------------------------------------------------
// Firestore can deliver the same trigger event twice; the dentist must still be told once.
async function triggerChecks() {
  const marks = new Set();
  const sent = [];
  const fakeDb = {
    doc: (path) => ({
      create: async () => {
        if (marks.has(path)) throw Object.assign(new Error("ALREADY_EXISTS"), { code: 6 });
        marks.add(path);
      },
    }),
    collection: () => ({ get: async () => ({ docs: [{ id: "s-ali", data: () => ({ uid: "u-ali", name: "Ali Samir" }) }] }) }),
  };
  const deps = {
    db: fakeDb,
    today: TODAY,
    readPrefs: async () => ({ events: { dentistBookingChanged: { push: true } } }),
    send: async (_db, clinicId, text, options) => sent.push({ clinicId, text, options }),
  };
  const event = (id) => ({
    id,
    params: { clinicId: "C1", appointmentId: "a1" },
    data: { before: { exists: false }, after: { exists: true, data: () => appt() } },
  });

  await handleBookingWrite(event("evt-1"), deps);
  await handleBookingWrite(event("evt-1"), deps); // the same delivery again
  assert.equal(sent.length, 1, "one push for one event, however often it is delivered");
  assert.deepEqual(sent[0].options.uids, ["u-ali"]);
  assert.ok(marks.has("clinics/C1/alert_marks/dentistBookingChanged_evt-1"));
  passed += 1;
  console.log("  ok  a trigger delivered twice pushes once");

  await handleBookingWrite(event("evt-2"), deps); // a real second change is a second event id
  assert.equal(sent.length, 2);
  passed += 1;
  console.log("  ok  a new event id is a new push");

  const off = { ...deps, readPrefs: async () => ({}) };
  await handleBookingWrite(event("evt-3"), off);
  assert.equal(sent.length, 2, "off by default: nothing sent");
  assert.ok(!marks.has("clinics/C1/alert_marks/dentistBookingChanged_evt-3"), "and no mark spent");
  passed += 1;
  console.log("  ok  switched off: no push, no mark");
}

triggerChecks()
  .then(() => console.log(`dentistBookingPush: ${passed} checks passed`))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
