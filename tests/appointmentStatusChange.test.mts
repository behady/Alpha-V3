/**
 * The two status changes a dentist makes from the chair (website dentist home and the phone app):
 * Start seats the patient, Done sends them to the desk. Pure rules; the route is tested separately
 * (tests/appointmentStatusRoute.test.mts).
 */
import assert from "node:assert/strict";
import { judgeStatusChange, statusChangeFields } from "../src/lib/appointmentStatusChange";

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

// Nothing else may be set through this door: not check-in (the desk's), not Completed, not Cancelled.
for (const next of ["Checked In", "Completed", "Cancelled", "No Show", "Scheduled", "", null, 7, "in chair"]) {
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
});
// Done stamps the check-out time once: a time the desk already stamped is kept.
assert.equal(statusChangeFields("Checking Out", { status: "In Chair" }, "Ali Samir", now).stampCheckOut, true);
assert.equal(statusChangeFields("Checking Out", { status: "In Chair", checkOutTime: new Date() }, "Ali Samir", now).stampCheckOut, false);
// A blank name is signed "System", as the dashboards do.
assert.equal(statusChangeFields("In Chair", {}, "  ", now).modifiedBy, "System");

console.log("appointment status change: ok");
