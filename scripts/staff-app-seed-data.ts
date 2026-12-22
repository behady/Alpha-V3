/**
 * The made-up clinics the dentist phone app is looked at with — data only, no database, no network.
 * `scripts/staff-app-seed-emulator.mts` writes it to the local emulators; `tests/staffApp/seedShape.test.mts`
 * runs it through the app's own rules, so a field name here cannot drift from what the screens read.
 *
 * Two clinics: "Alpha Dental Clinic" holds the very day the approved prototype draws (so the app can
 * be laid beside the prototype), "Smile Care Clinic" holds every awkward state a real day has.
 * Every name here is invented; nothing is copied from a real clinic.
 */
import { blankLine, blankOption, planWritePayload, type PlanLine, type PlanV2 } from "../src/lib/plansV2";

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
  /** Part 3, the patient file: patients, clinical notes, pictures, notebook entries and money rows, each at `clinics/<clinicId>/<path>`. */
  file: Array<{ clinicId: string; path: string; doc: Row }>;
};

export function seedData(today: string, tomorrow: string, now: number): Seed {
  const user = (uid: string, email: string, name: string, clinicRoles: Record<string, string>, off: Record<string, string[]> = {}) => ({
    uid,
    email,
    // What the Team page gives a dentist: without "access.appointments" the website refuses Start, Done and a note.
    doc: { uid, email, name, clinicRoles, clinicPermissions: Object.fromEntries(Object.keys(clinicRoles).map((id) => [id, ["access.appointments", "access.patients", "access.lab", "patients.edit", "clinical.edit", ...(off[id] ?? [])]])), defaultClinicId: Object.keys(clinicRoles)[0] ?? "", createdAt: at(now - 90 * 24 * 60 * min) },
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
      // At Smile Care the owner switched "See patient money" off for him: that file has no Money tab.
      user("u-ali", "ali@test.example", "Dr Ali Samir", { "c-one": "Dentist", "c-two": "Dentist" }, { "c-two": ["no:finance.see"] }),
      user("u-karim", "karim@test.example", "Dr Karim Owner", { "c-two": "Owner" }),
      // What the Team page gives a receptionist who books: the desk app books, moves and cancels with these.
      user("u-hoda", "hoda@test.example", "Hoda", { "c-one": "Receptionist" }, { "c-one": ["appointments.add", "appointments.edit", "patients.add", "finance.add", "access.finance"] }),
      user("u-omar", "omar@test.example", "Dr Omar New", { "c-one": "Dentist" }),
      // The desk app with the Stock page: an assistant (what the Team page gives one for stock) and the clinic's manager.
      user("u-noha", "noha@test.example", "Noha", { "c-one": "Assistant" }, { "c-one": ["access.inventory", "inventory.add", "inventory.edit"] }),
      user("u-nour", "nour@test.example", "Nour", { "c-one": "Admin" }),
    ],
    clinics: [
      // Ortho plans are an add-on: switched on here so the patient file's Ortho tab can be checked.
      { id: "c-one", doc: { name: "Alpha Dental Clinic", status: "Active", subscriptionTier: "Premium", features: { orthoPlans: true } } },
      { id: "c-two", doc: { name: "Smile Care Clinic", status: "Active", subscriptionTier: "Premium" } },
    ],
    staff: [
      { clinicId: "c-one", id: "s-ali", doc: { uid: "u-ali", name: "Dr Ali Samir", role: "Dentist", commissionPercentage: 40, discountLimitPercent: 10, status: "Active", attendanceSchedule: hours } },
      { clinicId: "c-one", id: "s-hoda", doc: { uid: "u-hoda", name: "Hoda", role: "Receptionist", status: "Active" } },
      { clinicId: "c-one", id: "s-nabil", doc: { name: "Dr Nabil Other", role: "Dentist", status: "Active" } },
      { clinicId: "c-one", id: "s-noha", doc: { uid: "u-noha", name: "Noha", role: "Assistant", status: "Active" } },
      { clinicId: "c-one", id: "s-nour", doc: { uid: "u-nour", name: "Nour", role: "Admin", status: "Active" } },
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
      // Mona Adel's earlier visits and the one she is booked for next week (the patient file's History and "Booked visit").
      appt("c-one", "h1", "s-ali", "Dr Ali Samir", dayFrom(today, -14), "11:00 AM", "Completed", "Mona Adel", "Root canal · visit 1 of 3 · UR6", { patientId: "pt-p1", noteLines: [person("hn1", "Pain on biting for a week. Opened UR6, three canals found and dressed.", "Dr Ali", "Dentist", earlier.getTime())] }),
      appt("c-one", "h2", "s-ali", "Dr Ali Samir", dayFrom(today, -43), "12:00 PM", "Completed", "Mona Adel", "Filling · UR7", { patientId: "pt-p1" }),
      appt("c-one", "h3", "s-nabil", "Dr Nabil Other", dayFrom(today, -65), "10:00 AM", "Completed", "Mona Adel", "Scaling and extraction", { patientId: "pt-p1" }),
      appt("c-one", "f1", "s-ali", "Dr Ali Samir", dayFrom(today, 7), "01:30 PM", "Scheduled", "Mona Adel", "Crown prep · UR6", { patientId: "pt-p1" }),
      // Seen three days ago and not booked again: the Patients tab's "Recently seen".
      appt("c-one", "r1", "s-ali", "Dr Ali Samir", dayFrom(today, -3), "02:00 PM", "Completed", "Hala Mostafa", "Composite filling · LL6"),
      // The Recalls page (desk part 8): seen eight months ago and never since; missed three weeks ago, not rebooked.
      appt("c-one", "rc1", "s-ali", "Dr Ali Samir", dayFrom(today, -250), "11:00 AM", "Completed", "Mona Sherif", "Scaling and polish", { patientId: "pt-x3" }),
      appt("c-one", "rc2", "s-ali", "Dr Ali Samir", dayFrom(today, -20), "04:00 PM", "No Show", "Mohamed Abdel Rahman", "Consultation", { patientId: "pt-x2" }),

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
      note("c-one", "fn-late", "call", "Youssef Fathy", "Check the swelling after the extraction.", dayFrom(today, -2), null, toAli, { patientId: "pt-p4" }),
      note("c-one", "fn-today", "call", "Mona Adel", "Ask how the tooth feels after the first visit.", today, "14:30", toAli, { previousNote: "No answer.", patientId: "pt-p1" }),
      note("c-one", "fn-role", "reminder", "Karim Hassan", "Send the x-ray to the lab before the crown fit.", today, null, { kind: "role", role: "Dentist" }, { patientId: "pt-p2" }),
      // Not on his card: the desk's, tomorrow's, one already closed.
      note("c-one", "fn-desk", "call", "Salma Nabil", "Confirm the cleaning appointment.", today, null, { kind: "role", role: "Receptionist" }),
      note("c-one", "fn-tomorrow", "call", "Nour Khaled", "Remind about the filling.", tomorrow, null, toAli),
      note("c-one", "fn-done", "call", "Omar Saeed", "Implant review booked?", today, null, toAli, { status: "done", note: "Booked.", handledBy: { uid: "u-ali", name: "Dr Ali Samir" }, handledAt: at(now - 90 * min) }),
      note("c-one", "fn-moved", "call", "Laila Mostafa", "Check the bite after the crown.", dayFrom(today, -1), null, toAli, { status: "rescheduled", note: "No answer.", handledBy: { uid: "u-ali", name: "Dr Ali Samir" }, handledAt: at(now - 26 * 60 * min) }),
      note("c-one", "fn-asked", "reminder", "Karim Hassan", "Book the crown fit when the lab sends it back.", tomorrow, null, { kind: "role", role: "Receptionist" }, { patientId: "pt-p2", createdBy: { uid: "u-ali", name: "Dr Ali Samir" } }),
    ],
    settings: [
      // Alpha: clock in only inside a 100 m circle (the prototype's), from any phone. Smile Care checks nothing.
      { clinicId: "c-one", id: "clinic_info", doc: { attendanceLat: "30.0444", attendanceLng: "31.2357", attendanceRadius: "100", attendanceRequireDevice: false } },
      { clinicId: "c-two", id: "clinic_info", doc: { attendanceRequireLocation: false, attendanceRequireDevice: false, toothNumbering: "palmer" } },
      // Close the day is on at Alpha (the desk app's Money page closes it), at midnight.
      { clinicId: "c-one", id: "dayClose", doc: { enabled: true, closingTime: "00:00" } },
    ],
    file: fileSeed(today, now, dayFrom),
  };
}

/** A flat picture that needs no network: a dark film for an x-ray, a pale tile for a photo. */
const picture = (dark: boolean, word: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="${dark ? "#0B1220" : "#FDE7D9"}"/><ellipse cx="200" cy="210" rx="120" ry="80" fill="none" stroke="${dark ? "#94A3B8" : "#B45309"}" stroke-width="10"/><text x="200" y="60" text-anchor="middle" font-family="sans-serif" font-size="28" fill="${dark ? "#CBD5E1" : "#7C2D12"}">${word}</text></svg>`)}`;

function fileSeed(today: string, now: number, dayFrom: (ymd: string, add: number) => string): Seed["file"] {
  const one = (path: string, doc: Row) => ({ clinicId: "c-one", path, doc });
  const two = (path: string, doc: Row) => ({ clinicId: "c-two", path, doc });
  const patient = (id: string, name: string, phone: string, extra: Row = {}) => ({ id, doc: { name, phone, gender: "Male", medicalHistory: "None (Healthy)", createdAt: at(now - 200 * 24 * 60 * min), ...extra } });
  const p = (list: Array<ReturnType<typeof patient>>, put: typeof one) => list.map((x) => put(`patients/${x.id}`, x.doc));
  const d14 = dayFrom(today, -14);
  const d43 = dayFrom(today, -43);
  const d65 = dayFrom(today, -65);
  const note = (id: string, date: string, tooth: string, procedure: string, status: string, cost: number, extra: Row = {}) =>
    one(`clinical_notes/${id}`, { patientId: "pt-p1", patientName: "Mona Adel", date, tooth, procedure, procedures: [procedure], status, cost, unitCost: cost, doctor: "Dr Ali Samir", doctorId: "s-ali", note: "", payerId: "private", payerName: "Private", createdAt: at(new Date(`${date}T12:00:00`).getTime()), ...extra });
  const money = (id: string, type: "procedure" | "payment", date: string, description: string, amount: number, extra: Row = {}) =>
    one(`ledger/${id}`, { patientId: "pt-p1", patientName: "Mona Adel", type, date, description, ...(type === "procedure" ? { cost: amount, doctorName: "Dr Ali Samir" } : { paid: amount, method: "Cash" }), payerId: "private", payerName: "Private", createdAt: at(new Date(`${date}T12:30:00`).getTime()), ...extra });
  const lab = (id: string, n: number, status: string, workType: string, teeth: number[], more: Row = {}) =>
    one(`lab_cases/${id}`, {
      code: `MAD-${String(n).padStart(4, "0")}`, codeNumber: n, branchCode: "MAD", branchId: "", branchName: "", patientId: "pt-p1", patientName: "Mona Adel", patientFirstName: "Mona",
      doctorId: "s-ali", doctorName: "Dr Ali Samir", labId: "", labName: "", workType, teeth, ...(teeth.length ? { units: teeth.length } : {}), agreedPrice: 0, sentVia: "driver", status, needsTryIn: false,
      events: [{ status, at: new Date(now).toISOString(), by: "Hoda" }], createdAt: new Date(now).toISOString(), createdBy: "Hoda", ...more,
    });
  // Treatment plans, written exactly as the website's plan builder writes them.
  const planLine = (id: string, serviceId: string, serviceName: string, teeth: number[], unitPrice: number, more: Partial<PlanLine> = {}) => blankLine({ id, serviceId, serviceName, teeth, unitPrice, pricingMode: "per_tooth", minutes: 45, ...more });
  const planDoc = (id: string, daysAgo: number, plan: Pick<PlanV2, "title" | "planStatus" | "options" | "chosenOptionId">) =>
    one(`treatment_plans/${id}`, {
      ...planWritePayload({ planVersion: 2, dentistId: "s-ali", dentistName: "Dr Ali Samir", planDiscount: { value: 0, mode: "pct" }, ...plan }),
      priceListId: "standard",
      payerId: "private",
      payerName: "Private",
      patientId: "pt-p1",
      patientName: "Mona Adel",
      source: "manual",
      doctorName: "Dr Ali Samir",
      createdBy: "u-ali",
      createdAt: at(now - daysAgo * 24 * 60 * min),
      updatedAt: at(now - daysAgo * 24 * 60 * min),
    });
  const media = (id: string, date: string, category: string, notes: string) => one(`patient_media/${id}`, { patientId: "pt-p1", url: picture(category !== "Clinical Photo", category), category, notes, filename: `${id}.jpg`, createdAt: at(new Date(`${date}T12:10:00`).getTime()) });

  return [
    // --- Alpha Dental Clinic ---
    ...p(
      [
        // The prototype's patient: an allergy and a condition, a file number, a missing wisdom tooth and one with decay.
        patient("pt-p1", "Mona Adel", "+201002457781", { gender: "Female", dateOfBirth: "1988-03-09", fileId: "A-1042", allergies: "Penicillin", medicalHistory: "Diabetes (type 2), Hypertension", teethData: { "18": "surg_missing", "26": { statuses: ["caries_occlusal"] }, "99": "nonsense" } }),
        patient("pt-p2", "Karim Hassan", "01114502266", { dateOfBirth: "1975-11-02", fileId: "A-0977" }),
        // A new patient: nothing in the file at all.
        patient("pt-p3", "Salma Nabil", "01223344556", { gender: "Female", age: "27" }),
        patient("pt-p4", "Youssef Fathy", "01009988776", { allergies: "Latex" }),
        patient("pt-o1", "Not Mine One", "01000000001"),
        patient("pt-o2", "Not Mine Two", "01000000002"),
        patient("pt-t1", "Nour Khaled", "01550123456", { gender: "Female" }),
        patient("pt-t2", "Omar Saeed", "+201277001122"),
        patient("pt-r1", "Hala Mostafa", "01066554433", { gender: "Female" }),
        // Only in the book: found by search, by name in either alphabet or by any part of the number.
        patient("pt-x1", "منى عادل السيد", "01012345678", { gender: "Female" }),
        patient("pt-x2", "Mohamed Abdel Rahman", "01098765432"),
        patient("pt-x3", "Mona Sherif", "01155667788", { gender: "Female", medicalHistory: "Asthma" }),
        patient("pt-x4", "Ahmed Mounir", "0224567890"),
        // Saved with no name and no phone: the book must not break on it.
        patient("pt-x5", "", ""),
      ],
      one,
    ),
    note("cn-rct", d14, "16", "Root canal", "Ongoing", 2500, { appointmentId: "h1", note: "Three canals dressed with calcium hydroxide. Temporary filling." }),
    note("cn-fill", d43, "17", "Composite filling", "Completed", 900, { appointmentId: "h2", payerId: "gasco", payerName: "GASCO" }),
    note("cn-scale", d65, "Gen", "Scaling and polish", "Completed", 600, { doctor: "Dr Nabil Other", appointmentId: "h3" }),
    note("cn-ext", d65, "48", "Extraction", "Completed", 800, { doctor: "Dr Nabil Other", appointmentId: "h3", note: "Simple extraction. No complications." }),
    // Agreed and booked for next week; agreed with no visit yet (through her insurer); a tooth code nobody can draw.
    note("cn-crown", today, "16", "Zirconia crown", "Planned", 4500, { appointmentId: "f1" }),
    note("cn-implant", today, "36", "Implant", "Planned", 15000, { payerId: "axa", payerName: "AXA" }),
    note("cn-odd", d65, "upper", "Fluoride varnish", "Completed", 0, { doctor: "Dr Nabil Other" }),
    // Two options still to compare (a crown for UL6), and a plan she agreed to with nothing started.
    planDoc("pl-crown", 2, {
      title: "Crown for the upper left",
      planStatus: "draft",
      chosenOptionId: "",
      options: [
        { ...blankOption(0, ""), id: "opt-zir", lines: [planLine("ln-zir", "sv-crown", "Zirconia crown", [26], 4500, { visits: 2, waitDays: 7 })] },
        { ...blankOption(1, "Cheaper crown"), id: "opt-pfm", lines: [planLine("ln-pfm", "sv-pfm", "Metal-ceramic crown", [26], 3200, { visits: 2, waitDays: 7 })] },
      ],
    }),
    planDoc("pl-lower", 9, {
      title: "Lower right",
      planStatus: "active",
      chosenOptionId: "opt-lower",
      options: [
        {
          ...blankOption(0, "Fix the lower right"),
          id: "opt-lower",
          lines: [planLine("ln-rct", "sv-rct", "Root canal", [46], 2400, { visits: 3, waitDays: 7, minutes: 60 }), planLine("ln-fill", "sv-fill", "Composite filling", [47], 900, { minutes: 30 })],
        },
      ],
    }),
    // This month's earlier clock-ins (two of them late) and two payments that are this dentist's.
    ...[[-1, "10:02", "18:05"], [-2, "10:14", "17:50"], [-3, "09:55", "18:00"], [-6, "10:31", "18:00"]].map(([back, from, to]) => {
      const date = dayFrom(today, back as number);
      const ms = (hhmm: string) => new Date(`${date}T${hhmm}:00`).getTime();
      return one(`attendance/at${back}`, { userId: "u-ali", staffId: "s-ali", name: "Dr Ali Samir", date, status: "completed", checkIn: at(ms(from as string)), checkOut: at(ms(to as string)), durationMinutes: Math.round((ms(to as string) - ms(from as string)) / 60000), checkInDistanceM: 18 });
    }),
    money("lg-mine1", "payment", dayFrom(today, -1), "Cash payment", 2000, { patientId: "pt-p2", patientName: "Karim Hassan", doctorId: "s-ali", doctorCommissionAmount: 800 }),
    money("lg-mine2", "payment", dayFrom(today, -2), "Card payment", 1500, { patientId: "pt-p4", patientName: "Youssef Fathy", doctorId: "s-ali", method: "Card" }),
    // Lab work, as the website's lab page stores it: one waiting for the desk, one late at the lab, one back.
    lab("lc-wait", 7, "requested", "zirconia", [26], { bodyShade: "A2", notes: "Deep margin on the distal." }),
    lab("lc-late", 5, "at_lab", "pfm", [36], { labId: "lab-1", labName: "Smile Lab", dueDate: dayFrom(today, -3), sentAt: dayFrom(today, -12), bodyShade: "A3" }),
    lab("lc-back", 4, "back", "night_guard", [], { labId: "lab-1", labName: "Smile Lab", receivedAt: dayFrom(today, -1) }),
    // The clinic's labs (Settings → Labs): the desk app's Lab page sends a dentist's order to one.
    one("settings/labs", { labs: [{ id: "lab-1", name: "Smile Lab", phone: "01001234567", turnaroundDays: 5, prices: { zirconia: 1800 } }, { id: "lab-2", name: "Cairo Dental Lab", phone: "01007654321" }] }),
    media("pm-pa", d14, "X-Ray", "Periapical UR6"),
    media("pm-photo", d14, "Clinical Photo", "Before the root canal"),
    media("pm-pano", d65, "Panoramic", ""),
    one("patient_notebook/nb-1", { patientId: "pt-p1", text: "Very anxious with the needle. Talk her through each step and go slowly.", uid: "u-ali", name: "Dr Ali Samir", role: "Dentist", at: at(now - 14 * 24 * 60 * min) }),
    one("patient_notebook/nb-2", { patientId: "pt-p1", text: "Her husband pays; call him for any amount above 2,000.", uid: "u-hoda", name: "Hoda", role: "Receptionist", at: at(now - 43 * 24 * 60 * min) }),
    one("patient_notebook/nb-3", { patientId: "pt-p1", text: "A note that was hidden and must not show.", uid: "u-hoda", name: "Hoda", role: "Receptionist", at: at(now - 50 * 24 * 60 * min), hiddenAt: at(now - 49 * 24 * 60 * min) }),
    money("lg-rct", "procedure", d14, "Root canal · UR6", 2500),
    // Charged to her company: the company owes what it has not paid yet, never the patient.
    money("lg-fill", "procedure", d43, "Composite filling · UR7", 900, { payerId: "gasco", payerName: "GASCO", paid: 500 }),
    money("lg-scale", "procedure", d65, "Scaling and polish", 600, { doctorName: "Dr Nabil Other" }),
    money("lg-ext", "procedure", d65, "Extraction · LR8", 800, { doctorName: "Dr Nabil Other" }),
    money("lg-pay1", "payment", d65, "Cash payment", 1400),
    money("lg-pay2", "payment", d14, "Card payment", 1000, { method: "Card" }),
    money("lg-pay3", "payment", dayFrom(today, -20), "GASCO payment", 500, { payerId: "gasco", payerName: "GASCO", method: "Insurance" }),

    // WhatsApp chats, as the bot's webhook files them (desk part 7). Line times are mixed on
    // purpose — a plain ms number on some, a Timestamp on others — as the real threads are.
    ...chatSeed(now),

    // --- Smile Care Clinic: names only; the clinic counts teeth the Palmer way ---
    ...p(
      [
        patient("pt-a1", "Laila Mansour", "01001112223", { gender: "Female", allergies: "Aspirin" }),
        patient("pt-a2", "Hany Rashad", "01002223334"),
        patient("pt-a3", "Dina Farouk", "01003334445", { gender: "Female" }),
        patient("pt-a4", "Tarek Zaki", "01004445556"),
        patient("pt-b1", "Yara Helmy", "01005556667", { gender: "Female" }),
      ],
      two,
    ),
    two("clinical_notes/cn2-rct", { patientId: "pt-a1", patientName: "Laila Mansour", date: dayFrom(today, -7), tooth: "46", procedure: "Root canal", procedures: ["Root canal"], status: "Ongoing", cost: 2200, doctor: "Dr Ali Samir", note: "Canals shaped.", payerName: "Private", createdAt: at(now - 7 * 24 * 60 * min) }),
    // Part 4, the procedure note: the clinic's price list, who pays, and the discount rule.
    ...(
      [
        ["sv-check", "Check-up", "كشف", 250, "flat"],
        ["sv-exam", "Exam and periapical x-ray", "كشف وأشعة", 300, "flat"],
        ["sv-fill", "Composite filling", "حشو كومبوزيت", 900, "per_tooth"],
        ["sv-rct", "Root canal", "حشو عصب", 2400, "per_tooth"],
        ["sv-ext", "Simple extraction", "خلع عادي", 800, "per_tooth"],
        ["sv-surg", "Surgical extraction", "خلع جراحي", 1200, "per_tooth"],
        ["sv-scale", "Scaling and polishing", "تنظيف وتلميع", 600, "flat"],
        ["sv-crown", "Zirconia crown", "تاج زيركون", 4500, "per_tooth"],
        ["sv-pfm", "Metal-ceramic crown", "تاج بورسلين", 3200, "per_tooth"],
        ["sv-implant", "Implant placement", "زراعة", 12000, "per_tooth"],
        ["sv-white", "Whitening", "تبييض", 3000, "per_arch"],
        ["sv-guard", "Night guard", "واقي ليلي", 1800, "per_arch"],
      ] as const
    ).map(([id, name, nameAr, price, pricingMode]) => one(`services/${id}`, { name, nameAr, price, pricingMode, ...(id === "sv-rct" ? { prices: { axa: 2040, gasco: 2160 } } : {}), category: "General" })),
    one("settings/price_lists", { lists: [{ id: "standard", name: "Standard", active: true, isDefault: true }, { id: "axa", name: "AXA", active: true }, { id: "gasco", name: "GASCO", active: true }] }),
    one("settings/payers", {
      payers: [
        { id: "private", name: "Private", nameAr: "خاص", active: true, isDefault: true },
        { id: "axa", name: "AXA", priceListId: "axa", format: "axa", active: true, isDefault: false, services: ["sv-check", "sv-exam", "sv-fill", "sv-rct", "sv-ext", "sv-scale"] },
        { id: "gasco", name: "GASCO", priceListId: "gasco", active: true, isDefault: false },
      ],
    }),
    one("settings/discounts", { maxDiscountPercentNonAdmin: 20 }),
    // Two made-up AXA approvals (desk Insurance page): one open, one finished this month.
    ...(() => {
      const line = (description: string, approvedAmount: number, patientShare: number) => ({ code: "D0000", description, unitsRequested: 1, grossPerUnit: approvedAmount + patientShare, grossTotal: approvedAmount + patientShare, unitsApproved: 1, patientShare, approvedAmount, comment: "", confidence: 1 });
      const claim = (id: string, patientId: string, patientName: string, approvalNumber: string, status: string, lines: ReturnType<typeof line>[], extra: Record<string, unknown> = {}) =>
        one(`insurance_claims/${id}`, { insurer: "axa", payerId: "axa", patientId, patientName, paperPatientName: patientName.toUpperCase(), approvalNumber, approvalDate: dayFrom(today, -3), status, treatedDate: null, metlife: {}, lines, ...extra });
      return [
        claim("cl-open", "pt-p4", "Youssef Fathy", "AX-55120", "approved", [line("Root canal treatment", 2040, 360), line("Composite filling", 800, 0)]),
        claim("cl-done", "pt-p2", "Karim Hassan", "AX-55004", "treated", [line("Scaling and polish", 600, 0)], { treatedDate: today, finishedDate: today }),
      ];
    })(),
    // The cupboard (desk Stock page): one chair, the sterilisation room and the store; a count from last week
    // (so today's is due), one delivery since, and two rows at their warning level.
    ...(() => {
      const drawer = (id: string, roomCode: string, roomEn: string, roomAr: string, letter: string, where: string, number: number, nameEn: string, nameAr: string, order: number, tracked = false) =>
        one(`stock_drawers/${id}`, { code: `${roomCode}-${letter}${number}`, roomCode, roomEn, roomAr, cabinetLetter: letter, cabinetWhere: where, kind: "drawer", number, nameEn, nameAr, photoUrl: null, tracked, order });
      const item = (id: string, nameEn: string, nameAr: string, unit: string, per: string, shape: string, catalogKey: string | null = null, tracked = false) =>
        one(`stock_items/${id}`, { nameEn, nameAr, unit, per, shape, tracked, catalogKey, photoUrl: null });
      const brand = (id: string, itemId: string, brandName: string, product: string, spec: string, lastPrice: number | null, extra: Row = {}) =>
        one(`stock_variants/${id}`, { itemId, brand: brandName, product, spec, barcode: null, photoUrl: null, supplier: brandName ? "Dental House" : null, lastPrice, isGeneric: !brandName, ...extra });
      const line = (variantId: string, itemId: string, drawerId: string, qty: number) => one(`stock_lines/${variantId}__${drawerId}`, { variantId, itemId, drawerId, qty });
      return [
        drawer("dr-c1a1", "C1", "Chair 1", "كرسي 1", "A", "Under the worktop", 1, "Fillings", "الحشو", 1101),
        drawer("dr-c1a2", "C1", "Chair 1", "كرسي 1", "A", "Under the worktop", 2, "Anaesthesia", "البنج", 1102),
        drawer("dr-c1b1", "C1", "Chair 1", "كرسي 1", "B", "Beside the door", 1, "Gloves and masks", "الجوانتيات والماسكات", 1201),
        drawer("dr-sra1", "SR", "Store room", "المخزن", "A", "Left wall", 1, "Spare fillings", "حشو احتياطي", 9101),
        drawer("dr-sra2", "SR", "Store room", "المخزن", "A", "Left wall", 2, "Implants", "الزرعات", 9102, true),
        item("it-comp", "Composite", "كومبوزيت", "syringe", "4 g", "syringe", "comp"),
        item("it-bond", "Bonding agent", "بوند", "bottle", "5 ml", "bottle"),
        item("it-anes", "Anaesthetic cartridges", "أنابيب بنج", "box", "50 pcs", "cartridge"),
        item("it-gloves", "Gloves M", "جوانتيات وسط", "box", "100 pcs", "box"),
        item("it-masks", "Face masks", "ماسكات", "box", "50 pcs", "box"),
        item("it-implant", "Implant 4.0 × 10", "زرعة 4.0 × 10", "piece", "", "box", null, true),
        brand("va-comp-a2", "it-comp", "3M", "Filtek Z350", "A2", 950, { warnAt: 2 }),
        brand("va-comp-a3", "it-comp", "3M", "Filtek Z350", "A3", 950),
        brand("va-bond", "it-bond", "Kerr", "OptiBond", "", 1400),
        brand("va-anes", "it-anes", "Septodont", "Septanest", "1:100,000", 620, { warnAt: 3 }),
        brand("va-gloves", "it-gloves", "", "", "", 180),
        brand("va-masks", "it-masks", "", "", "", null),
        brand("va-implant", "it-implant", "Osstem", "TS III", "4.0 × 10", 3200),
        line("va-comp-a2", "it-comp", "dr-c1a1", 2),
        line("va-comp-a3", "it-comp", "dr-c1a1", 4),
        line("va-bond", "it-bond", "dr-c1a1", 3),
        line("va-anes", "it-anes", "dr-c1a2", 5),
        line("va-gloves", "it-gloves", "dr-c1b1", 0),
        line("va-masks", "it-masks", "dr-c1b1", 6),
        line("va-comp-a3", "it-comp", "dr-sra1", 8),
        line("va-implant", "it-implant", "dr-sra2", 3),
        one("stock_counts/sc-1", { date: dayFrom(today, -8), byName: "Noha", changed: 3, snapshot: { "va-comp-a2__dr-c1a1": 4, "va-comp-a3__dr-c1a1": 4, "va-bond__dr-c1a1": 3, "va-anes__dr-c1a2": 4, "va-gloves__dr-c1b1": 2, "va-masks__dr-c1b1": 6, "va-comp-a3__dr-sra1": 8, "va-implant__dr-sra2": 3 } }),
        one("stock_deliveries/sd-1", { date: dayFrom(today, -4), supplier: "Dental House", invoiceUrl: null, lines: [{ variantId: "va-anes", drawerId: "dr-c1a2", qty: 2, price: 620 }], total: 1240, ledgerId: null, byName: "Noha" }),
      ];
    })(),
    // The second clinic: a short price list, so a dentist who may not see money can still write a note there.
    two("services/sv2-rct", { name: "Root canal", nameAr: "حشو عصب", price: 2600, pricingMode: "per_tooth" }),
    two("services/sv2-fill", { name: "Composite filling", nameAr: "حشو كومبوزيت", price: 950, pricingMode: "per_tooth" }),
  ];
}

function chatSeed(now: number): Seed["file"] {
  const one = (path: string, doc: Row) => ({ clinicId: "c-one", path, doc });
  const ago = (m: number) => now - m * min;
  const line = (chat: string, id: string, direction: "in" | "out", author: string, text: string, ms: number, more: Row = {}) =>
    one(`whatsapp_conversations/${chat}/messages/${id}`, { direction, author, text, at: id.endsWith("t") ? at(ms) : ms, ...more });
  return [
    // Mona asked for a person: the bot handed her over; two lines unread.
    one("whatsapp_conversations/201002457781", { phone: "+201002457781", patientId: "pt-p1", patientName: "Mona Adel", channel: "meta", lastText: "Can someone call me please?", lastAt: ago(4), lastDirection: "in", lastAuthor: "patient", lastInboundAt: ago(4), unreadCount: 2, needsHuman: true, handoffReason: "asked_for_human", handoffAtMs: ago(4) }),
    line("201002457781", "m1", "in", "patient", "Hello, can I move my appointment to Sunday?", ago(30)),
    line("201002457781", "m2t", "out", "bot", "Sure. Sunday has 11:00 AM and 4:30 PM free. Which one suits you?", ago(29), { status: "read" }),
    line("201002457781", "m3", "in", "patient", "Neither works for me.", ago(6)),
    line("201002457781", "m4t", "in", "patient", "Can someone call me please?", ago(4)),
    // A new number from an ad: the bot is answering, nobody has it yet.
    one("whatsapp_conversations/201112223333", { phone: "+201112223333", waName: "Ahmed Gamal", channel: "meta", lastText: "Our consultation is 300 EGP. Would you like to book?", lastAt: ago(12), lastDirection: "out", lastAuthor: "bot", lastInboundAt: ago(13), unreadCount: 1 }),
    line("201112223333", "a1", "in", "patient", "How much is the consultation?", ago(13)),
    line("201112223333", "a2", "out", "bot", "Our consultation is 300 EGP. Would you like to book?", ago(12), { status: "delivered" }),
    // Karim: the bot switched off by hand, and Hoda has the chat (the other gateway: no 24-hour rule).
    one("whatsapp_conversations/201114502266", { phone: "+201114502266", patientId: "pt-p2", patientName: "Karim Hassan", channel: "wapilot", lastText: "Thank you, see you tomorrow.", lastAt: ago(120), lastDirection: "in", lastAuthor: "patient", lastInboundAt: ago(120), unreadCount: 0, botPaused: true, botPausedManual: true, botPausedAtMs: ago(180), assignedTo: "u-hoda", assignedName: "Hoda", assignedAtMs: ago(180) }),
    line("201114502266", "k1", "out", "staff", "Your crown is ready. Can you come tomorrow at 5 PM?", ago(150), { status: "read" }),
    line("201114502266", "k2", "in", "patient", "Thank you, see you tomorrow.", ago(120)),
    // Nour wrote three days ago: on the official line only the ready follow-up can reach her now.
    one("whatsapp_conversations/201550123456", { phone: "+201550123456", patientId: "pt-t1", patientName: "Nour Khaled", channel: "meta", lastText: "Thanks!", lastAt: ago(3 * 24 * 60), lastDirection: "in", lastAuthor: "patient", lastInboundAt: ago(3 * 24 * 60), unreadCount: 0 }),
    line("201550123456", "n1", "in", "patient", "Thanks!", ago(3 * 24 * 60)),
    // Never on the desk's list: a staff rehearsal and the owner's own line.
    one("whatsapp_conversations/play_u-hoda", { lastText: "test", lastAt: ago(60) }),
    one("whatsapp_conversations/201000000099", { phone: "+201000000099", staffLine: true, lastText: "Send me today's report", lastAt: ago(2) }),
    one("settings/whatsapp", { botHumanClaimMinutes: 15, botFacts: { consultation: "Our consultation is 300 EGP, paid at the desk.", mapsUrl: "https://maps.example.com/alpha", installments: "We split big treatments over up to 6 months." } }),
    one("whatsapp_quick_replies/q1", { title: "Good morning", text: "Good morning {name}, how can we help?", createdAt: at(ago(5000)) }),
  ];
}
