/**
 * Which days an ortho visit can be booked, and the next-visit date.
 *
 *   npx tsx tests/orthoDays.test.mts
 *
 * Pure: no database. Covers cleaning the dentist's ortho weekdays, the weekday of a calendar date
 * (no time zone drift), the booking rule (ortho days, clinic days off, emergencies), and the next
 * visit four weeks on, landing on an ortho day that is not a clinic day off.
 */

import assert from "node:assert/strict";

const d = await import("../src/lib/ortho/orthoDays");

let passed = 0;
function ok(cond: unknown, msg: string) {
  assert.ok(cond, msg);
  passed++;
}
function eq<T>(a: T, b: T, msg: string) {
  assert.deepEqual(a, b, msg);
  passed++;
}

// --- 1. The dentist's ortho weekdays ----------------------------------------------------------------

eq(d.normalizeOrthoDays([6, "2", 2, 9, -1, 1.5, null]), [2, 6], "days: unique whole 0..6, sorted; strings, junk and out-of-range dropped");
eq(d.normalizeOrthoDays("x"), [], "days: not a list → []");
eq(d.normalizeOrthoDays(undefined), [], "days: missing → []");
eq(d.normalizeOrthoDays([0, 6, 0, 3]), [0, 3, 6], "days: Sunday 0 kept, duplicates once");

// --- 2. Weekday of a calendar date ------------------------------------------------------------------

eq(d.weekdayOf("2026-12-11"), 5, "weekday: 11 Dec 2026 is a Friday");
eq(d.weekdayOf("2026-12-05"), 6, "weekday: 5 Dec 2026 is a Saturday");
eq(d.weekdayOf("2027-01-03"), 0, "weekday: 3 Jan 2027 is a Sunday");
eq(d.weekdayOf("2028-02-29"), 2, "weekday: leap day 2028 is a Tuesday");
ok(Number.isNaN(d.weekdayOf("2026-13-40")), "weekday: a bad date is NaN");

// --- 3. May an ortho visit be booked on this day? ---------------------------------------------------

{
  const SAT = "2026-12-12";
  const SUN = "2026-12-13";
  const FRI = "2026-12-11";
  const satOnly = { orthoDays: [6], clinicOffDays: ["friday"] };
  ok(d.isOrthoBookable({ date: SAT, ...satOnly, emergency: false }), "bookable: a Saturday for a Saturday-only dentist");
  ok(!d.isOrthoBookable({ date: SUN, ...satOnly, emergency: false }), "bookable: not a Sunday");
  ok(d.isOrthoBookable({ date: SUN, ...satOnly, emergency: true }), "bookable: the same Sunday for an emergency");
  ok(!d.isOrthoBookable({ date: FRI, ...satOnly, emergency: true }), "bookable: never on the clinic's day off, even an emergency");
  ok(!d.isOrthoBookable({ date: SAT, orthoDays: [6], clinicOffDays: ["saturday"], emergency: false }), "bookable: an ortho day that is a clinic day off is not bookable");
  ok(d.isOrthoBookable({ date: SUN, orthoDays: [], clinicOffDays: ["friday"], emergency: false }), "bookable: no ortho days set → any working day");
  ok(d.isOrthoBookable({ date: "2026-12-15", orthoDays: [], clinicOffDays: [], emergency: false }), "bookable: no ortho days, no days off → yes");
  ok(!d.isOrthoBookable({ date: FRI, orthoDays: [], clinicOffDays: ["friday"], emergency: false }), "bookable: no ortho days still respects the day off");
  ok(!d.isOrthoBookable({ date: "nope", orthoDays: [], clinicOffDays: [], emergency: true }), "bookable: a bad date is never bookable");
}

// --- 4. The next visit ------------------------------------------------------------------------------

eq(d.nextOrthoVisitDate({ from: "2026-12-05", orthoDays: [6], clinicOffDays: [] }), "2027-01-02", "next: four weeks on, across the year, a Saturday");
eq(d.nextOrthoVisitDate({ from: "2026-12-05", orthoDays: [], clinicOffDays: [] }), "2027-01-02", "next: no ortho days → exactly +28");
eq(d.nextOrthoVisitDate({ from: "2026-12-07", orthoDays: [6], clinicOffDays: [] }), "2027-01-09", "next: from a Monday, the first Saturday on or after +28");
// Clinic days off are weekday names, so a day off is every week. The Saturday falls on one, the
// dentist also sees ortho on Sundays → the Sunday after it.
eq(d.nextOrthoVisitDate({ from: "2026-12-05", orthoDays: [0, 6], clinicOffDays: ["saturday"] }), "2027-01-03", "next: the Saturday is a clinic day off → the next ortho day (Sunday)");
eq(d.nextOrthoVisitDate({ from: "2026-12-05", orthoDays: [], clinicOffDays: ["saturday"] }), "2027-01-03", "next: no ortho days, +28 is a day off → the day after");
eq(d.nextOrthoVisitDate({ from: "2026-12-05", orthoDays: [6], clinicOffDays: ["saturday"] }), "2027-01-02", "next: nothing bookable within 60 days → from + gap");
eq(d.nextOrthoVisitDate({ from: "2026-12-05", orthoDays: [6], clinicOffDays: [], gapDays: 14 }), "2026-12-19", "next: a two-week gap");
eq(d.nextOrthoVisitDate({ from: "2026-12-05", orthoDays: [6], clinicOffDays: [], gapDays: 0 }), "2026-12-05", "next: gap 0 → the same day if bookable");
eq(d.nextOrthoVisitDate({ from: "2026-12-05", orthoDays: [], clinicOffDays: [], gapDays: -3 }), "2027-01-02", "next: a negative gap falls back to 28");

console.log(`${passed} checks passed`);
