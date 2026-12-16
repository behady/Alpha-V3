// The made-up data the app is looked at with must be data the app's own rules agree about: if a
// field name here drifts from what the screens read, this fails before anyone opens a browser.
import assert from "node:assert/strict";
import { gateFor, clinicRolesOf, type ClinicAccess, type StaffMe } from "../../apps/staff/src/logic/access";
import { noteView, tagsOf } from "../../apps/staff/src/logic/card";
import { dayView, stageOf } from "../../apps/staff/src/logic/today";
import { seedData } from "../../scripts/staff-app-seed-data";

const now = new Date(2026, 11, 16, 13, 10).getTime();
const seed = seedData("2026-12-16", "2026-12-17", now);

function accessOf(uid: string): ClinicAccess[] {
  const user = seed.users.find((u) => u.uid === uid)!;
  return clinicRolesOf(user.doc).map((r) => {
    const row = seed.staff.find((s) => s.clinicId === r.clinicId && s.doc.uid === uid);
    const staff: StaffMe | null = row ? { staffId: row.id, name: String(row.doc.name), isDentist: row.doc.isDentist === true, commissionPct: Number(row.doc.commissionPercentage) || 0 } : null;
    return { clinicId: r.clinicId, clinicName: String(seed.clinics.find((c) => c.id === r.clinicId)!.doc.name), role: r.role, staff };
  });
}
const rowsOf = (clinicId: string, date: string) => seed.appointments.filter((a) => a.clinicId === clinicId && a.doc.date === date).map((a) => ({ id: a.id, ...a.doc }));

// Who gets in.
assert.equal(gateFor(accessOf("u-ali"), null).kind, "pick");
assert.deepEqual(gateFor(accessOf("u-karim"), null), { kind: "enter", clinicId: "c-two" });
assert.deepEqual(gateFor(accessOf("u-hoda"), null), { kind: "none", role: "Receptionist", clinicName: "Alpha Dental Clinic" });
assert.deepEqual(gateFor(accessOf("u-omar"), null), { kind: "unlinked", clinicName: "Alpha Dental Clinic" });

// The prototype's day.
const one = dayView(rowsOf("c-one", "2026-12-16"), { staffId: "s-ali", name: "Dr Ali Samir", commissionPct: 40 }, true);
assert.deepEqual([one.total, one.done, one.hero?.id], [4, 0, "p1"]);
assert.deepEqual(stageOf(one.hero!, now), { stage: "waiting", minutes: 3 });
assert.deepEqual(one.items.map((r) => r.id), ["p2", "p3", "p4"]);
assert.deepEqual(tagsOf(one.hero!, "en").map((t) => t.label), ["Old patient", "Follow-up"]);
assert.equal(noteView(one.hero!, false, now, "en").moreLabel, "+1 more");
assert.equal(noteView(one.hero!, false, now, "en").shown[0].sub, "— Mona (desk) · today 9:10 AM");
assert.equal(dayView(rowsOf("c-one", "2026-12-17"), { staffId: "s-ali", name: "Dr Ali Samir", commissionPct: 40 }, false).total, 2);

// The awkward day.
const two = dayView(rowsOf("c-two", "2026-12-16"), { staffId: "s-ali2", name: "Dr Ali Samir", commissionPct: 35 }, true);
assert.deepEqual([two.total, two.done, two.hero?.id], [7, 2, "a1"]);
assert.deepEqual(stageOf(two.hero!, now), { stage: "chair", minutes: 4 });
assert.deepEqual(two.items.map((r) => r.id), ["a6", "a7", "a8", "a2", "a4", "a3", "a5"]);
assert.equal(stageOf(two.items[3], now).stage, "late");
assert.equal(noteView(two.hero!, true, now, "en").shown.length, 3);

for (const a of seed.appointments) assert.match(String(a.doc.date), /^\d{4}-\d{2}-\d{2}$/);
// Nothing here may point at a real clinic or a real person's address.
const all = JSON.stringify(seed);
assert.ok(!all.includes("SmtW6r6jKaFhfRWYcxsG"));
for (const u of seed.users) assert.match(u.email, /@test\.example$/);
console.log("staff app seed shape: ok");
