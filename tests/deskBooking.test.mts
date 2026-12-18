/**
 * The desk app's booking rules (lib/deskBooking): what /api/appointments/book accepts and writes.
 * The route itself is tested against the emulator in tests/deskBookingRoute.test.mts.
 */
import assert from "node:assert/strict";
import { judgeEdit, newAppointmentFields, newPatientFields, ownerLine, parseBookBody, type CreateInput, type EditInput } from "../src/lib/deskBooking";

const ok = (body: Record<string, unknown>) => {
  const p = parseBookBody(body);
  assert.ok(p.ok, JSON.stringify(p));
  return p.input;
};
const no = (body: Record<string, unknown>, reason = "badInput") => {
  const p = parseBookBody(body);
  assert.equal(p.ok, false, JSON.stringify(body));
  assert.equal(!p.ok && p.reason, reason);
};

// Create: an existing patient, times in every shape the screens send, stored the website's way.
const c = ok({ action: "create", clinicId: "c1", patientId: "p1", doctorId: "st-ali", date: "2026-12-20", time: "15:30", duration: 45, treatment: " Check-up ", patientKind: "old", workKind: "followup", note: " first ", tell: false, requestKey: "abcdefgh1234" }) as CreateInput;
assert.equal(c.time, "03:30 PM");
assert.equal(c.treatment, "Check-up");
assert.equal(c.note, "first");
assert.equal(c.tell, false);
assert.equal(c.patientKind, "old");
assert.equal((ok({ action: "create", clinicId: "c1", patientId: "p1", doctorId: null, date: "2026-12-20", time: "9:05 am" }) as CreateInput).time, "09:05 AM");
assert.equal((ok({ action: "create", clinicId: "c1", patientId: "p1", doctorId: "", date: "2026-12-20", time: "09:00 AM" }) as CreateInput).doctorId, null, "General");
// Tell defaults to yes; duration to 30.
const d = ok({ action: "create", clinicId: "c1", newPatient: { name: " Salma ", phone: "0100 123" }, doctorId: null, date: "2026-12-20", time: "10:00" }) as CreateInput;
assert.equal(d.tell, true);
assert.equal(d.duration, 30);
assert.deepEqual(d.newPatient, { name: "Salma", phone: "0100 123" });
// Refused.
no({ action: "create", clinicId: "c1", doctorId: null, date: "2026-12-20", time: "10:00" });
no({ action: "create", clinicId: "c1", patientId: "p1", newPatient: { name: "x" }, date: "2026-12-20", time: "10:00" });
no({ action: "create", clinicId: "c1", newPatient: { name: " " }, date: "2026-12-20", time: "10:00" });
no({ action: "create", clinicId: "c1", patientId: "a/b", date: "2026-12-20", time: "10:00" });
no({ action: "create", clinicId: "c1", patientId: "p1", date: "20 Dec", time: "10:00" });
no({ action: "create", clinicId: "c1", patientId: "p1", date: "2026-12-20", time: "noon" });
no({ action: "create", clinicId: "c1", patientId: "p1", date: "2026-12-20", time: "10:00", duration: 2 });
no({ action: "create", clinicId: "c1", patientId: "p1", date: "2026-12-20", time: "10:00", requestKey: "short" });
no({ action: "create", clinicId: "c1", patientId: "p1", doctorId: "x/y", date: "2026-12-20", time: "10:00" });
no({ action: "delete", clinicId: "c1" });
no({ action: "create", patientId: "p1", date: "2026-12-20", time: "10:00" });

// Edit: only what was sent; status only Cancelled or No Show.
const e = ok({ action: "edit", clinicId: "c1", appointmentId: "a1", time: "16:00", doctorId: null }) as EditInput;
assert.deepEqual(e, { action: "edit", clinicId: "c1", appointmentId: "a1", tell: true, time: "04:00 PM", doctorId: null });
no({ action: "edit", clinicId: "c1", appointmentId: "a1", status: "Completed" }, "badStatus");
no({ action: "edit", clinicId: "c1", appointmentId: "a1", status: "Checked In" }, "badStatus");
no({ action: "edit", clinicId: "c1" });

// The written booking is saveBooking's shape, money empty, signed by the desk.
const now = new Date("2026-12-18T08:00:00Z");
const f = newAppointmentFields(c, { patientId: "p1", patientName: "Mona", doctor: "Dr Ali", branchName: null, by: "Hoda", now });
assert.equal(f.status, "Scheduled");
assert.deepEqual(f.statusHistory, [{ status: "Scheduled", timestamp: now, modifiedBy: "Hoda" }]);
assert.equal(f.cost, 0);
assert.equal(f.serviceId, null);
assert.deepEqual(f.claimLinks, []);
assert.equal(f.doctor, "Dr Ali");
assert.equal(f.doctorId, "st-ali");
assert.equal(f.addedBy, "Hoda");
assert.equal(f.source, "desk_app");
assert.equal(f.time, "03:30 PM");
for (const [k, v] of Object.entries(f)) assert.notEqual(v, undefined, `${k} must not be undefined (Firestore refuses it)`);
const np = newPatientFields({ name: "Salma Nabil", phone: "+20 100" }, "PT-1001");
assert.equal(np.fileId, "PT-1001");
assert.equal(np.searchableName, "salma nabil");
assert.equal(np.searchablePhone, "20100");

// Edits.
const booked = { status: "Scheduled", date: "2026-12-20", time: "03:30 PM", doctor: "Dr Ali", doctorId: "st-ali", duration: 30, treatment: "Check-up" };
const move = judgeEdit(booked, { action: "edit", clinicId: "c1", appointmentId: "a1", tell: true, date: "2026-12-21", time: "03:30 PM" }, "");
assert.ok(move.ok);
assert.deepEqual(move.ok && move.fields, { date: "2026-12-21" }, "only what changed");
assert.equal(move.ok && move.scheduleChanged, true);
assert.deepEqual(move.ok && move.next, { date: "2026-12-21", time: "03:30 PM", doctorId: "st-ali" });
const general = judgeEdit(booked, { action: "edit", clinicId: "c1", appointmentId: "a1", tell: true, doctorId: null }, "");
assert.deepEqual(general.ok && general.fields, { doctorId: null, doctor: "" });
const other = judgeEdit(booked, { action: "edit", clinicId: "c1", appointmentId: "a1", tell: true, doctorId: "st-sara" }, "Dr Sara");
assert.deepEqual(other.ok && other.fields, { doctorId: "st-sara", doctor: "Dr Sara" });
const cancel = judgeEdit(booked, { action: "edit", clinicId: "c1", appointmentId: "a1", tell: true, status: "Cancelled" }, "");
assert.ok(cancel.ok && cancel.becameCancelled && !cancel.scheduleChanged && cancel.ownerSees);
const len = judgeEdit(booked, { action: "edit", clinicId: "c1", appointmentId: "a1", tell: true, duration: 60, patientKind: "new" }, "");
assert.deepEqual(len.ok && len.fields, { duration: 60, patientKind: "new" });
assert.equal(len.ok && len.scheduleChanged, false);
// The same values again change nothing.
assert.deepEqual(judgeEdit(booked, { action: "edit", clinicId: "c1", appointmentId: "a1", tell: true, time: "03:30 PM", doctorId: "st-ali" }, "Dr Ali"), { ok: false, reason: "nothing", current: "Scheduled" });
// In the chair, finished, cancelled or moved away: not changed from the phone. Old names read as their stage.
for (const status of ["In Chair", "Seated", "Checking Out", "Completed", "Cancelled", "No Show", "Rescheduled"]) {
  const v = judgeEdit({ ...booked, status }, { action: "edit", clinicId: "c1", appointmentId: "a1", tell: true, status: "Cancelled" }, "");
  assert.equal(v.ok, false, status);
  assert.equal(!v.ok && v.reason, "closed");
}
// A patient already here can still be handed to another dentist.
assert.ok(judgeEdit({ ...booked, status: "Checked In" }, { action: "edit", clinicId: "c1", appointmentId: "a1", tell: true, doctorId: "st-sara" }, "Dr Sara").ok);

assert.equal(ownerLine("add", { patientName: "Mona", date: "2026-12-20", time: "03:30 PM", doctor: "Dr Ali" }, "en"), "New appointment: Mona — 2026-12-20 03:30 PM — Dr Ali");
assert.equal(ownerLine("sameDayCancel", { patientName: "Mona", date: "2026-12-20", time: "03:30 PM", doctor: "Dr Ali" }, "ar"), "إلغاء النهارده: Mona — 03:30 PM — Dr Ali");

// Plan jobs (desk part 11): recorded on the booking, never charged; bad items dropped.
{
  const job = { planId: "pl1", optionId: "A", lineId: "ln1", visit: 1, serviceName: "Root canal", teeth: [16], minutes: 60, extra: "x" };
  const made = ok({ action: "create", clinicId: "c1", patientId: "p1", doctorId: null, date: "2026-12-20", time: "15:30", planItems: [job, { planId: "", lineId: "y" }, "junk"] }) as CreateInput;
  assert.deepEqual(made.planItems, [{ planId: "pl1", optionId: "A", lineId: "ln1", visit: 1, serviceName: "Root canal", teeth: [16], minutes: 60 }]);
  const f = newAppointmentFields(made, { patientId: "p1", patientName: "Mona", doctor: "", branchName: null, by: "Hoda", now: new Date(0) });
  assert.deepEqual(f.planItems, made.planItems);
  assert.equal(f.cost, 0);
  const plain = ok({ action: "create", clinicId: "c1", patientId: "p1", doctorId: null, date: "2026-12-20", time: "15:30" }) as CreateInput;
  assert.deepEqual(plain.planItems, []);
  assert.equal("planItems" in newAppointmentFields(plain, { patientId: "p1", patientName: "Mona", doctor: "", branchName: null, by: "Hoda", now: new Date(0) }), false);
  const prev = { status: "Scheduled", date: "2026-12-20", time: "03:30 PM", planItems: [job] };
  const same = judgeEdit(prev, ok({ action: "edit", clinicId: "c1", appointmentId: "a1", planItems: [job] }) as EditInput, "");
  assert.equal(same.ok, false);
  const cleared = judgeEdit(prev, ok({ action: "edit", clinicId: "c1", appointmentId: "a1", planItems: [] }) as EditInput, "");
  assert.ok(cleared.ok && Array.isArray(cleared.fields.planItems) && cleared.fields.planItems.length === 0);
  assert.ok(cleared.ok && !cleared.ownerSees);
}

// Branch and room (desk booking pop-up).
{
  const made = ok({ action: "create", clinicId: "c1", patientId: "p1", doctorId: null, date: "2026-12-20", time: "10:00", branchId: "br-main", roomId: "rm-2" }) as CreateInput;
  assert.equal(made.roomId, "rm-2");
  const f = newAppointmentFields(made, { patientId: "p1", patientName: "Mona", doctor: "", branchName: "Main", roomName: "Chair 2", by: "Hoda", now: new Date(0) });
  assert.deepEqual([f.branchId, f.branchName, f.roomId, f.roomName], ["br-main", "Main", "rm-2", "Chair 2"]);
  // A room the layout does not have is not written.
  const g = newAppointmentFields(made, { patientId: "p1", patientName: "Mona", doctor: "", branchName: "Main", roomName: null, by: "Hoda", now: new Date(0) });
  assert.deepEqual([g.roomId, g.roomName], [null, null]);
  const prev = { ...booked, branchId: "br-main", branchName: "Main", roomId: "rm-1", roomName: "Chair 1" };
  const moved = judgeEdit(prev, ok({ action: "edit", clinicId: "c1", appointmentId: "a1", roomId: "rm-2" }) as EditInput, "", { branchName: "Main", roomName: "Chair 2" });
  assert.ok(moved.ok && moved.fields.roomId === "rm-2" && moved.fields.roomName === "Chair 2" && !("branchId" in moved.fields));
  const other = judgeEdit(prev, ok({ action: "edit", clinicId: "c1", appointmentId: "a1", branchId: "br-2", roomId: null }) as EditInput, "", { branchName: "Zayed", roomName: null });
  assert.ok(other.ok && other.fields.branchId === "br-2" && other.fields.branchName === "Zayed" && other.fields.roomId === null);
  assert.deepEqual(judgeEdit(prev, ok({ action: "edit", clinicId: "c1", appointmentId: "a1", branchId: "br-main", roomId: "rm-1" }) as EditInput, "", { branchName: "Main", roomName: "Chair 1" }), { ok: false, reason: "nothing", current: "Scheduled" });
}

console.log("desk booking: ok");
