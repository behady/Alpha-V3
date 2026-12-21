// Who may open the dentist phone app, and which clinic they land in. The role is the USER document's
// (what the server judges); the staff row only says "also a dentist" and which bookings are theirs.
import assert from "node:assert/strict";
import { clinicRolesOf, gateFor, mayUseDentistApp } from "../../apps/staff/src/logic/access";

const dr = { staffId: "s1", name: "Dr Mona", isDentist: false, commissionPct: 0 };
assert.equal(mayUseDentistApp("Dentist", dr), true);
assert.equal(mayUseDentistApp("Dentist", null), false);
assert.equal(mayUseDentistApp("Owner", { ...dr, isDentist: true }), true);
assert.equal(mayUseDentistApp("Admin", { ...dr, isDentist: true }), true);
assert.equal(mayUseDentistApp("Admin", dr), false);
assert.equal(mayUseDentistApp("Receptionist", { ...dr, isDentist: true }), false);
assert.equal(mayUseDentistApp("", dr), false);

assert.deepEqual(clinicRolesOf({ clinicRoles: { a: "Dentist", b: "", c: "Patient", d: 5 }, role: "Owner", defaultClinicId: "z" }), [
  { clinicId: "a", role: "Dentist" },
]);
assert.deepEqual(clinicRolesOf(null), []);
assert.deepEqual(clinicRolesOf({ clinicRoles: "x" }), []);

assert.deepEqual(gateFor([], null), { kind: "none", role: "", clinicName: "" });
assert.deepEqual(gateFor([{ clinicId: "a", clinicName: "Alpha", role: "Receptionist", staff: dr }], null), {
  kind: "none",
  role: "Receptionist",
  clinicName: "Alpha",
});
assert.deepEqual(gateFor([{ clinicId: "a", clinicName: "Alpha", role: "Dentist", staff: null }], null), { kind: "unlinked", clinicName: "Alpha" });
assert.deepEqual(gateFor([{ clinicId: "a", clinicName: "Alpha", role: "Dentist", staff: dr }], "zzz"), { kind: "enter", clinicId: "a" });
assert.deepEqual(
  gateFor(
    [
      { clinicId: "b", clinicName: "Beta", role: "Dentist", staff: dr },
      { clinicId: "a", clinicName: "Alpha", role: "Owner", staff: { ...dr, isDentist: true } },
      { clinicId: "c", clinicName: "Gamma", role: "Receptionist", staff: dr },
    ],
    "b"
  ),
  { kind: "pick", clinics: [{ clinicId: "a", clinicName: "Alpha", last: false }, { clinicId: "b", clinicName: "Beta", last: true }] }
);
// A linked clinic wins over an unlinked one: the dentist gets in where they can.
assert.deepEqual(
  gateFor(
    [
      { clinicId: "a", clinicName: "Alpha", role: "Dentist", staff: null },
      { clinicId: "b", clinicName: "Beta", role: "Dentist", staff: dr },
    ],
    null
  ),
  { kind: "enter", clinicId: "b" }
);
console.log("staff app access: ok");
