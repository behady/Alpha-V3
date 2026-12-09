// "Whose booking is this?" — one rule, in two copies (the app and the Cloud Functions package).
// Both copies are run against the same table so they cannot drift apart.
// Run: npm run test:dentist-of
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dentistUidFor as appCopy, type StaffLite } from "../src/lib/alerts/dentistOf";

const fnCopy = (createRequire(import.meta.url)("../functions/dentistOf.js") as { dentistUidFor: typeof appCopy }).dentistUidFor;

const staff: StaffLite[] = [
  { id: "s-ali", uid: "u-ali", name: "Ali Samir", role: "Dentist" },
  { id: "s-ahmed1", uid: "u-ahmed1", name: "Ahmed Fathy", role: "Dentist" },
  { id: "s-ahmed2", uid: "u-ahmed2", name: "Ahmed Roshdy", role: "Dentist" },
  { id: "s-mona", uid: "u-mona", name: "د. منى", role: "Dentist" },
  { id: "s-nouid", name: "Karim Nabil", role: "Dentist" },
  { id: "s-hagar", uid: "u-hagar", name: "Hagar", role: "Receptionist" },
];

const rows: [string, Parameters<typeof appCopy>[0], string | null][] = [
  ["by doctorId", { doctorId: "s-ali", doctor: "someone else" }, "u-ali"],
  ["'Dr Ali' finds staff 'Ali Samir'", { doctor: "Dr Ali" }, "u-ali"],
  ["'Dr. ali samir ' (case, spaces)", { doctor: "  Dr. ali samir " }, "u-ali"],
  ["doctorName is read too", { doctorName: "Ali Samir" }, "u-ali"],
  ["Arabic 'د/منى' finds 'د. منى'", { doctor: "د/منى" }, "u-mona"],
  ["'General' is nobody", { doctor: "General" }, null],
  ["'Any' is nobody", { doctor: "any" }, null],
  ["empty is nobody", { doctor: "" }, null],
  ["nothing at all is nobody", {}, null],
  ["a staff row with no uid → nobody", { doctor: "Karim Nabil" }, null],
  ["doctorId of a row with no uid → nobody", { doctorId: "s-nouid" }, null],
  ["'Ahmed' with two Ahmeds → nobody (never guess)", { doctor: "Ahmed" }, null],
  ["full name picks the right Ahmed", { doctor: "Dr Ahmed Roshdy" }, "u-ahmed2"],
  ["doctorId of a missing row falls back to the name", { doctorId: "s-gone", doctor: "Dr Ali" }, "u-ali"],
  ["a name nobody has → nobody", { doctor: "Dr Zeinab" }, null],
  ["a non-string doctor is ignored", { doctor: 42 }, null],
];

let passed = 0;
for (const [name, rec, want] of rows) {
  assert.equal(appCopy(rec, staff), want, `app copy: ${name}`);
  assert.equal(fnCopy(rec, staff), want, `functions copy: ${name}`);
  passed += 1;
  console.log(`  ok  ${name}`);
}
// Two rows for the same person (one per branch) are one person, not an ambiguity.
const twoBranches: StaffLite[] = [
  { id: "a", uid: "u-x", name: "Sara Adel" },
  { id: "b", uid: "u-x", name: "Sara Adel" },
];
assert.equal(appCopy({ doctor: "Dr Sara" }, twoBranches), "u-x");
assert.equal(fnCopy({ doctor: "Dr Sara" }, twoBranches), "u-x");
passed += 1;
console.log("  ok  the same person on two staff rows is still one person");

console.log(`dentistOf: ${passed} checks passed (both copies)`);
