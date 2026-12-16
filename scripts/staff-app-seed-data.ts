/**
 * The made-up clinics the dentist phone app is looked at with — data only, no database, no network.
 * `scripts/staff-app-seed-emulator.mts` writes it to the local emulators; `tests/staffApp/seedShape.test.mts`
 * runs it through the app's own rules, so a field name here cannot drift from what the screens read.
 *
 * Two clinics: "Alpha Dental Clinic" holds the very day the approved prototype draws (so the app can
 * be laid beside the prototype), "Smile Care Clinic" holds every awkward state a real day has.
 * Every name here is invented; nothing is copied from a real clinic.
 */
type Row = Record<string, unknown>;
const min = 60_000;
/** A moment in time, in the form the app's own readers understand; `main` turns it into a Timestamp. */
const at = (ms: number) => ({ __ms: ms, seconds: ms / 1000 });

export type Seed = {
  users: Array<{ uid: string; email: string; doc: Row }>;
  clinics: Array<{ id: string; doc: Row }>;
  staff: Array<{ clinicId: string; id: string; doc: Row }>;
  appointments: Array<{ clinicId: string; id: string; doc: Row }>;
  /** Follow-up notes (`call_reminders`). */
  notes: Array<{ clinicId: string; id: string; doc: Row }>;
  /** `settings/<id>` documents: where each clinic lets people clock in. */
  settings: Array<{ clinicId: string; id: string; doc: Row }>;
};

export function seedData(today: string, tomorrow: string, now: number): Seed {
  const user = (uid: string, email: string, name: string, clinicRoles: Record<string, string>) => ({
    uid,
    email,
    // What the Team page gives a dentist: without "access.appointments" the website refuses Start, Done and a note.
    doc: { uid, email, name, clinicRoles, clinicPermissions: Object.fromEntries(Object.keys(clinicRoles).map((id) => [id, ["access.appointments", "access.patients", "patients.edit"]])), defaultClinicId: Object.keys(clinicRoles)[0] ?? "", createdAt: at(now - 90 * 24 * 60 * min) },
  });
  const person = (id: string, text: string, name: string, role: string, ms: number) => ({ id, text, uid: `u-${id}`, name, role, at: ms });
  const earlier = new Date(now);
  earlier.setDate(earlier.getDate() - 14);
  const thisMorning = new Date(now);
  thisMorning.setHours(9, 10, 0, 0);

  const dayFrom = (ymd: string, add: number) => {
    const [y, m, d] = ymd.split("-").map(Number);
    const x = new Date(y, m - 1, d + add, 12);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  };
  /** A follow-up note as /api/call-reminders stores it. */
  const note = (clinicId: string, id: string, kind: "call" | "reminder", patientName: string, reason: string, date: string, time: string | null, recipient: Row, extra: Row = {}) => ({
    clinicId,
    id,
    doc: {
      kind, patientId: `pt-${id}`, patientName, patientPhone: "+20 100 555 0101", branchId: null, reason, source: "patient", date, time,
      fireAt: at(new Date(`${date}T${time ?? "09:00"}:00`).getTime()), recipient, status: "open",
      createdBy: { uid: "u-hoda", name: "Hoda" }, createdAt: at(now - 2 * 24 * 60 * min), ...extra,
    },
  });
  const toAli = { kind: "person", uid: "u-ali", name: "Dr Ali Samir" };
  // Every day 10:00 to 18:00, so the clock-in reminder can be looked at on any day of the week.
  const hours = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), { active: true, start: "10:00", end: "18:00" }]));

  const appt = (clinicId: string, id: string, doctorId: string, doctor: string, date: string, time: string, status: string, patientName: string, treatment: string, extra: Row = {}) => ({
    clinicId,
    id,
    doc: { date, time, status, doctorId, doctor, patientId: `pt-${id}`, patientName, treatment, createdAt: at(now - 3 * 24 * 60 * min), ...extra },
  });

  return {
    users: [
      user("u-ali", "ali@test.example", "Dr Ali Samir", { "c-one": "Dentist", "c-two": "Dentist" }),
      user("u-karim", "karim@test.example", "Dr Karim Owner", { "c-two": "Owner" }),
      user("u-hoda", "hoda@test.example", "Hoda", { "c-one": "Receptionist" }),
      user("u-omar", "omar@test.example", "Dr Omar New", { "c-one": "Dentist" }),
    ],
    clinics: [
      { id: "c-one", doc: { name: "Alpha Dental Clinic", status: "Active", subscriptionTier: "Premium" } },
      { id: "c-two", doc: { name: "Smile Care Clinic", status: "Active", subscriptionTier: "Premium" } },
    ],
    staff: [
      { clinicId: "c-one", id: "s-ali", doc: { uid: "u-ali", name: "Dr Ali Samir", role: "Dentist", commissionPercentage: 40, status: "Active", attendanceSchedule: hours } },
      { clinicId: "c-one", id: "s-hoda", doc: { uid: "u-hoda", name: "Hoda", role: "Receptionist", status: "Active" } },
      { clinicId: "c-one", id: "s-nabil", doc: { name: "Dr Nabil Other", role: "Dentist", status: "Active" } },
      // Dr Omar is a Dentist at c-one with no row of his own here: the "not linked yet" case.
      { clinicId: "c-two", id: "s-ali2", doc: { uid: "u-ali", name: "Dr Ali Samir", role: "Dentist", commissionPercentage: 35, status: "Active" } },
      { clinicId: "c-two", id: "s-karim", doc: { uid: "u-karim", name: "Dr Karim Owner", role: "Owner", isDentist: true, status: "Active" } },
    ],
    appointments: [
      // --- Alpha Dental Clinic: the prototype's own day (design/prototype/Main.dc.html, TODAY / TOMORROW) ---
      appt("c-one", "p1", "s-ali", "Dr Ali Samir", today, "10:30 AM", "Checked In", "Mona Adel", "Root canal · visit 2 of 3 · UR6", {
        checkInTime: at(now - 3 * min),
        patientKind: "old",
        workKind: "followup",
        noteLines: [
          person("n1", "UR6 canals dressed. Take a check x-ray first, then finish and seal this visit.", "Dr Ali", "Dentist", earlier.getTime()),
          person("n2", "Nervous patient. Asked for the same chair as last time.", "Mona", "Receptionist", thisMorning.getTime()),
        ],
      }),
      appt("c-one", "p2", "s-ali", "Dr Ali Samir", today, "11:15 AM", "Scheduled", "Karim Hassan", "Crown fit · UL4", { patientKind: "old", workKind: "new" }),
      appt("c-one", "p3", "s-ali", "Dr Ali Samir", today, "12:00 PM", "Scheduled", "Salma Nabil", "Check-up and cleaning", { patientKind: "new" }),
      appt("c-one", "p4", "s-ali", "Dr Ali Samir", today, "01:30 PM", "Scheduled", "Youssef Fathy", "Extraction · LL8", { patientKind: "old", workKind: "followup" }),
      appt("c-one", "o1", "s-nabil", "Dr Nabil Other", today, "10:00 AM", "In Chair", "Not Mine One", "Filling"),
      appt("c-one", "o2", "s-nabil", "Dr Nabil Other", today, "11:00 AM", "Scheduled", "Not Mine Two", "Scaling"),
      appt("c-one", "t1", "s-ali", "Dr Ali Samir", tomorrow, "10:00 AM", "Scheduled", "Nour Khaled", "Filling · LR6", { patientKind: "old" }),
      appt("c-one", "t2", "s-ali", "Dr Ali Samir", tomorrow, "12:30 PM", "Scheduled", "Omar Saeed", "Implant review · UL6", { workKind: "followup" }),

      // --- Smile Care Clinic: every awkward state of a real day, nine bookings for Dr Ali ---
      appt("c-two", "a1", "s-ali2", "Dr Ali Samir", today, "01:00 PM", "In Chair", "Laila Mansour", "Root canal · LR6", {
        checkInTime: at(now - 25 * min),
        statusHistory: [
          { status: "Checked In", timestamp: at(now - 25 * min), by: "Hoda" },
          { status: "In Chair", timestamp: at(now - 4 * min), by: "Dr Ali Samir" },
        ],
        patientKind: "old",
        workKind: "followup",
        noteLines: [
          person("n3", "Second sitting. Canals shaped last time; obturate today if dry.", "Dr Ali", "Dentist", earlier.getTime()),
          person("n4", "Came with her daughter. Prefers the afternoon.", "Hoda", "Receptionist", thisMorning.getTime()),
          { id: "n5", text: "Moved from 12:00 PM to 1:00 PM by the desk.", uid: null, name: "System", role: "system", at: thisMorning.getTime() + 20 * min, kind: "system" },
        ],
      }),
      appt("c-two", "a2", "s-ali2", "Dr Ali Samir", today, "01:30 PM", "Checked In", "Hany Rashad", "Crown prep · UR4", {
        checkInTime: at(now - 16 * min),
        notes: "Old free-text note from before note lines existed: sensitive to cold on the upper right.",
      }),
      appt("c-two", "a3", "s-ali2", "Dr Ali Samir", today, "03:00 PM", "Scheduled", "Dina Farouk", "Extraction · LL8", { previousDate: today, previousTime: "01:30 PM", patientKind: "new", workKind: "new" }),
      appt("c-two", "a4", "s-ali2", "Dr Ali Samir", today, "13:30", "Scheduled", "Tarek Zaki", "Check-up"),
      appt("c-two", "a5", "s-ali2", "Dr Ali Samir", today, "", "Scheduled", "Walk-in No Time", "Emergency pain"),
      appt("c-two", "a6", "s-ali2", "Dr Ali Samir", today, "09:00 AM", "Completed", "Rania Samy", "Scaling and polish"),
      appt("c-two", "a7", "s-ali2", "Dr Ali Samir", today, "10:00 AM", "Checking Out", "Mahmoud Adly", "Composite filling · UL6"),
      appt("c-two", "a8", "s-ali2", "Dr Ali Samir", today, "11:00 AM", "No Show", "Sherif Lotfy", "Consultation"),
      appt("c-two", "a9", "s-ali2", "Dr Ali Samir", today, "12:00 PM", "Cancelled", "Cancelled Patient", "Whitening"),
      appt("c-two", "k1", "s-karim", "Dr Karim Owner", today, "02:00 PM", "Scheduled", "Karim's Patient", "Implant consult"),
      appt("c-two", "b1", "s-ali2", "Dr Ali Samir", tomorrow, "11:00 AM", "Scheduled", "Yara Helmy", "Veneers · consult", { patientKind: "new" }),
    ],
    notes: [
      // Dr Ali's own, due: one late, one today with a time and an earlier call, one addressed to every dentist.
      note("c-one", "fn-late", "call", "Youssef Fathy", "Check the swelling after the extraction.", dayFrom(today, -2), null, toAli),
      note("c-one", "fn-today", "call", "Mona Adel", "Ask how the tooth feels after the first visit.", today, "14:30", toAli, { previousNote: "No answer." }),
      note("c-one", "fn-role", "reminder", "Karim Hassan", "Send the x-ray to the lab before the crown fit.", today, null, { kind: "role", role: "Dentist" }),
      // Not on his card: the desk's, tomorrow's, one already closed.
      note("c-one", "fn-desk", "call", "Salma Nabil", "Confirm the cleaning appointment.", today, null, { kind: "role", role: "Receptionist" }),
      note("c-one", "fn-tomorrow", "call", "Nour Khaled", "Remind about the filling.", tomorrow, null, toAli),
      note("c-one", "fn-done", "call", "Omar Saeed", "Implant review booked?", today, null, toAli, { status: "done", note: "Booked.", handledBy: { uid: "u-ali", name: "Dr Ali Samir" } }),
    ],
    settings: [
      // Alpha: clock in only inside a 100 m circle (the prototype's), from any phone. Smile Care checks nothing.
      { clinicId: "c-one", id: "clinic_info", doc: { attendanceLat: "30.0444", attendanceLng: "31.2357", attendanceRadius: "100", attendanceRequireDevice: false } },
      { clinicId: "c-two", id: "clinic_info", doc: { attendanceRequireLocation: false, attendanceRequireDevice: false } },
    ],
  };
}
