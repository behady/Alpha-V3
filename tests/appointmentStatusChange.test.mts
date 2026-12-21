/**
 * The status changes the phone apps make: Start and Done from the chair, Arrived and Mark
 * confirmed from the desk. Pure rules; the route is tested separately
 * (tests/appointmentStatusRoute.test.mts).
 */
import assert from "node:assert/strict";
import { judgeStatusChange, statusChangeFields, statusVia } from "../src/lib/appointmentStatusChange";

// Start: from anything before the chair.
for (const from of ["Scheduled", "Confirmed", "Delayed", "Checked In", "Late", "Pending", "Arrived", "", undefined, null]) {
  assert.deepEqual(judgeStatusChange(from, "In Chair"), { ok: true, noop: false, next: "In Chair" }, `Start from ${String(from)}`);
}
// Start again (a second tap, a second phone) changes nothing. "Seated" is the old name of In Chair.
assert.deepEqual(judgeStatusChange("In Chair", "In Chair"), { ok: true, noop: true, next: "In Chair" });
assert.deepEqual(judgeStatusChange("Seated", "In Chair"), { ok: true, noop: true, next: "In Chair" });
// Start is refused once the visit is over or never happened.
for (const from of ["Checking Out", "Completed", "Cancelled", "No Show", "Rescheduled"]) {
  assert.deepEqual(judgeStatusChange(from, "In Chair"), { ok: false, reason: "wrongStage", current: from }, `Start from ${from}`);
}

// Done: only from the chair.
assert.deepEqual(judgeStatusChange("In Chair", "Checking Out"), { ok: true, noop: false, next: "Checking Out" });
assert.deepEqual(judgeStatusChange("Seated", "Checking Out"), { ok: true, noop: false, next: "Checking Out" });
assert.deepEqual(judgeStatusChange("Checking Out", "Checking Out"), { ok: true, noop: true, next: "Checking Out" });
for (const from of ["Scheduled", "Confirmed", "Checked In", "Completed", "Cancelled", "No Show"]) {
  assert.deepEqual(judgeStatusChange(from, "Checking Out"), { ok: false, reason: "wrongStage", current: from }, `Done from ${from}`);
}
// A missing status reads as Scheduled, the way every screen reads it.
assert.deepEqual(judgeStatusChange(undefined, "Checking Out"), { ok: false, reason: "wrongStage", current: "Scheduled" });

// Arrived and Mark confirmed: only before the patient is here.
for (const from of ["Scheduled", "Confirmed", "Delayed", "Late", "Pending", "", undefined]) {
  assert.equal(judgeStatusChange(from, "Checked In").ok, true, `Arrived from ${String(from)}`);
}
for (const from of ["Scheduled", "Delayed", "Late", "Pending"]) {
  assert.deepEqual(judgeStatusChange(from, "Confirmed"), { ok: true, noop: false, next: "Confirmed" }, `Confirm from ${from}`);
}
assert.deepEqual(judgeStatusChange("Arrived", "Checked In"), { ok: true, noop: true, next: "Checked In" });
assert.deepEqual(judgeStatusChange("Confirmed", "Confirmed"), { ok: true, noop: true, next: "Confirmed" });
for (const from of ["In Chair", "Checking Out", "Completed", "Cancelled", "No Show", "Rescheduled"]) {
  assert.equal(judgeStatusChange(from, "Checked In").ok, false, `Arrived from ${from}`);
  assert.equal(judgeStatusChange(from, "Confirmed").ok, false, `Confirm from ${from}`);
}
// A patient who is already here is not "confirmed" back.
assert.deepEqual(judgeStatusChange("Checked In", "Confirmed"), { ok: false, reason: "wrongStage", current: "Checked In" });

// Completed (the desk: paid and left) from the chair or from checking out; never before.
assert.deepEqual(judgeStatusChange("Checking Out", "Completed"), { ok: true, noop: false, next: "Completed" });
assert.deepEqual(judgeStatusChange("In Chair", "Completed"), { ok: true, noop: false, next: "Completed" });
for (const from of ["Scheduled", "Confirmed", "Checked In", "Cancelled", "No Show"]) assert.equal(judgeStatusChange(from, "Completed").ok, false, from);
assert.deepEqual(judgeStatusChange("Completed", "Completed"), { ok: true, noop: true, next: "Completed" });
assert.equal(statusVia("Completed"), "appointments/status:completed");
assert.equal(statusChangeFields("Completed", { status: "Checking Out" }, "Hoda", new Date()).stampCheckOut, true);

// Nothing else may be set through this door: not Cancelled, not back to Scheduled.
for (const next of ["No Show", "Scheduled", "", null, 7, "in chair"]) {
  const verdict = judgeStatusChange("In Chair", next);
  assert.equal(verdict.ok, false, `next ${String(next)}`);
  assert.equal(!verdict.ok && verdict.reason, "badStatus");
}

// The fields are the ones the website's own dashboards write.
const now = new Date("2026-12-16T10:00:00Z");
const start = statusChangeFields("In Chair", { status: "Checked In" }, "Ali Samir", now);
assert.deepEqual(start, {
  status: "In Chair",
  modifiedBy: "Ali Samir",
  statusHistoryEntry: { status: "In Chair", timestamp: now, modifiedBy: "Ali Samir" },
  stampCheckOut: false,
  stampCheckIn: false,
  setWaitingMood: false,
});
// Arrived stamps the check-in and a neutral mood, once.
const arrive = statusChangeFields("Checked In", { status: "Scheduled" }, "Mona", now);
assert.equal(arrive.stampCheckIn, true);
assert.equal(arrive.setWaitingMood, true);
assert.equal(statusChangeFields("Checked In", { checkInTime: now, waitingMood: "happy" }, "Mona", now).stampCheckIn, false);
assert.equal(statusChangeFields("Checked In", { checkInTime: now, waitingMood: "happy" }, "Mona", now).setWaitingMood, false);
assert.equal(statusChangeFields("Confirmed", {}, "Mona", now).stampCheckIn, false);
assert.equal(statusVia("Checked In"), "appointments/status:arrived");
assert.equal(statusVia("In Chair"), "appointments/status:start");
// Done stamps the check-out time once: a time the desk already stamped is kept.
assert.equal(statusChangeFields("Checking Out", { status: "In Chair" }, "Ali Samir", now).stampCheckOut, true);
assert.equal(statusChangeFields("Checking Out", { status: "In Chair", checkOutTime: new Date() }, "Ali Samir", now).stampCheckOut, false);
// A blank name is signed "System", as the dashboards do.
assert.equal(statusChangeFields("In Chair", {}, "  ", now).modifiedBy, "System");

console.log("appointment status change: ok");
