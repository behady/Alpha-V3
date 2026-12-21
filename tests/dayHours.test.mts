/**
 * Per-day hours and two shifts (lib/dayHours, lib/clinicSchedule, lib/hoursText).
 *
 *   npx tsx tests/dayHours.test.mts
 */
import assert from "node:assert/strict";
import { openRangesOn, parseClinicSchedule, weekDayOf } from "../src/lib/clinicSchedule";
import { daysFromSingleRange, daysProblem, daysTextFrom, withDays } from "../src/lib/dayHours";
import { arabicHoursText } from "../src/lib/hoursText";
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

console.log("dayHours: all checks passed");
