/**
 * Per-day hours and two shifts (lib/dayHours, lib/clinicSchedule, lib/hoursText).
 *
 *   npx tsx tests/dayHours.test.mts
 */
import assert from "node:assert/strict";
import { branchHasOwnHours, openRangesOn, parseClinicSchedule, scheduleForBranch, weekDayOf } from "../src/lib/clinicSchedule";
import { daysFromSingleRange, daysProblem, daysTextFrom, withDays } from "../src/lib/dayHours";
import { arabicHoursText, arabicHoursTextByBranch } from "../src/lib/hoursText";
import { buildDaySlots } from "../src/lib/bookingSlots";
import { scheduleDocFrom } from "../src/lib/setupWizard";

// 2026-12-19 is a Saturday, 2026-12-25 a Friday.
assert.equal(weekDayOf("2026-12-19"), "saturday");
assert.equal(weekDayOf("2026-12-25"), "friday");

// 1. A clinic that never switched per-day on behaves exactly as before.
const old = parseClinicSchedule({ schedule: { start: "15:00", end: "23:00", slotDuration: "30", offDays: ["Friday"] } });
assert.equal(old.days, undefined);
assert.deepEqual(openRangesOn(old, "saturday"), [{ start: 900, end: 1380 }]);
assert.deepEqual(openRangesOn(old, "friday"), []);
assert.equal(arabicHoursText(old).split("\n").length, 2, "one line of hours + the day off");
assert.ok(arabicHoursText(old).includes("الإجازة: الجمعة"));

// 2. Switching on starts from the one range, closed days stay closed.
const base = { start: "10:00", end: "22:00", slotDuration: "30", offDays: ["Friday"], days: null };
const startDays = daysFromSingleRange(base);
assert.deepEqual(startDays.friday, []);
assert.deepEqual(startDays.saturday, [{ start: "10:00", end: "22:00" }]);

// 3. Two shifts on Saturday, short Thursday, Friday closed: the envelope follows.
const days = { ...startDays, saturday: [{ start: "10:00", end: "14:00" }, { start: "17:00", end: "21:00" }], thursday: [{ start: "09:00", end: "13:00" }] };
const saved = withDays(base, days);
assert.equal(saved.start, "09:00", "earliest opening of the week");
assert.equal(saved.end, "22:00", "latest closing of the week");
assert.deepEqual(saved.offDays, ["Friday"]);

const doc = scheduleDocFrom(saved);
assert.ok(doc.days, "days are written");
assert.equal(scheduleDocFrom(base).days, null, "off writes null, never undefined");

const parsed = parseClinicSchedule({ schedule: doc });
assert.deepEqual(openRangesOn(parsed, "saturday"), [{ start: 600, end: 840 }, { start: 1020, end: 1260 }]);
assert.deepEqual(openRangesOn(parsed, "friday"), []);
assert.deepEqual(daysTextFrom(doc.days), days, "round trip");

// 4. The desk time grid skips the break; a day without a date keeps the whole envelope.
const sat = buildDaySlots(parsed, "2026-12-19");
assert.ok(sat.includes("10:00 AM") && sat.includes("01:30 PM") && sat.includes("05:00 PM"));
assert.ok(!sat.includes("02:00 PM") && !sat.includes("04:30 PM"), "no times in the break");
assert.equal(buildDaySlots(parsed, "2026-12-25").length, 0, "Friday closed");

// 5. The bot's hours text lists the shifts.
const text = arabicHoursText(parsed);
assert.ok(text.includes("السبت: من 10:00 ص إلى 2:00 م و من 5:00 م إلى 9:00 م"), text);
assert.ok(text.includes("الإجازة: الجمعة"), text);

// 6. Mistakes are caught before saving.
assert.equal(daysProblem(days), null);
assert.deepEqual(daysProblem({ ...days, monday: [{ start: "14:00", end: "10:00" }] }), { day: "monday", code: "order" });
assert.deepEqual(daysProblem({ ...days, monday: [{ start: "10:00", end: "15:00" }, { start: "14:00", end: "18:00" }] }), { day: "monday", code: "overlap" });

// 7. Every day closed is still a valid save (all days off).
const allOff = withDays(base, daysFromSingleRange({ ...base, offDays: ["Saturday", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"] }));
assert.equal(allOff.offDays.length, 7);

// --- hours per branch (schedule.branchDays) ---------------------------------------------------
{
  const week = (start: string, end: string, closed: string[] = ["friday"]) =>
    Object.fromEntries(["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].map((d) => [d, closed.includes(d) ? [] : [{ start, end }]]));
  const clinicDoc = { schedule: { start: "15:00", end: "23:00", slotDuration: "30", offDays: ["Friday"] } };
  const plain = parseClinicSchedule(clinicDoc);
  const branches = [{ id: "loc_a", name: "فرع المعادي" }, { id: "loc_b", name: "فرع مدينة نصر" }];

  // A clinic with no branch hours: nothing is added, the very same object comes back, and the
  // hours text is what it always was — with or without branches.
  assert.equal(plain.branchDays, undefined);
  assert.equal(scheduleForBranch(plain, "loc_a"), plain);
  assert.equal(scheduleForBranch(plain, null), plain);
  assert.equal(arabicHoursTextByBranch(plain, branches), arabicHoursText(plain));
  assert.equal(arabicHoursTextByBranch(plain, undefined), arabicHoursText(plain));

  // One branch keeps its own week (mornings, closed Friday and Saturday); null = follows the clinic.
  const withBranch = parseClinicSchedule({
    schedule: { ...clinicDoc.schedule, branchDays: { loc_b: week("10:00", "14:00", ["friday", "saturday"]), loc_a: null, loc_gone: "junk" } },
  });
  assert.deepEqual(Object.keys(withBranch.branchDays ?? {}), ["loc_b"]);
  assert.equal(branchHasOwnHours(withBranch, "loc_b"), true);
  assert.equal(branchHasOwnHours(withBranch, "loc_a"), false);

  // The clinic's own hours do not move, for no branch and for the branch that follows the clinic.
  assert.equal(scheduleForBranch(withBranch, ""), withBranch);
  assert.equal(scheduleForBranch(withBranch, "loc_a"), withBranch);
  assert.deepEqual(openRangesOn(withBranch, "saturday"), [{ start: 900, end: 1380 }]);

  // The branch with its own hours: its shifts, its days off, and a matching one-range envelope.
  const b = scheduleForBranch(withBranch, "loc_b");
  assert.deepEqual(openRangesOn(b, "sunday"), [{ start: 600, end: 840 }]);
  assert.deepEqual(openRangesOn(b, "saturday"), []);
  assert.deepEqual([b.startHour, b.startMinute, b.endHour, b.endMinute], [10, 0, 14, 0]);
  assert.deepEqual([...b.offDays].sort(), ["friday", "saturday"]);
  assert.equal(b.slotDuration, 30);
  assert.deepEqual(buildDaySlots(b, "2026-12-20").slice(0, 2).length, 2); // Sunday: open
  assert.equal(buildDaySlots(b, "2026-12-20").length, 8); // 10:00–14:00 in half hours

  // What a patient is told: each branch under its name, the follower with the clinic's hours.
  const told = arabicHoursTextByBranch(withBranch, branches);
  assert.ok(told.startsWith("فرع المعادي:\n" + arabicHoursText(withBranch)));
  assert.ok(told.includes("فرع مدينة نصر:\n"));
  assert.ok(told.includes(arabicHoursText(b)));
  // One branch only: no names, just the clinic's text.
  assert.equal(arabicHoursTextByBranch(withBranch, [branches[0]]), arabicHoursText(withBranch));
}

console.log("dayHours: all checks passed");
