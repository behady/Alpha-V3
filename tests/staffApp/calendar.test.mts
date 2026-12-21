// The "Pick a day" calendar on Today — design/prototype/Main.dc.html (calWeeks, calQuick). Weeks
// start on Saturday, as the prototype's do. Days outside the allowed range are greyed and cannot
// be picked.
import assert from "node:assert/strict";
import { addDaysYmd, canStepMonth, dayRange, monthGrid, monthOf, monthTitle, quickDays, stepMonth, weekdayLabels } from "../../apps/staff/src/logic/calendar";

const TODAY = "2026-12-16"; // a Wednesday
assert.equal(addDaysYmd(TODAY, 1), "2026-12-17");
assert.equal(addDaysYmd(TODAY, 16), "2027-01-01");
assert.equal(addDaysYmd("2026-03-01", -1), "2026-02-28");
assert.equal(addDaysYmd("2028-03-01", -1), "2028-02-29");
assert.equal(addDaysYmd("not a day", 1), "not a day");

assert.deepEqual(weekdayLabels("en"), ["Sat", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri"]);
assert.equal(weekdayLabels("ar").length, 7);
assert.equal(monthTitle(2026, 11, "en"), "December 2026");
assert.equal(monthTitle(2027, 0, "ar"), "يناير 2027");
assert.deepEqual(monthOf(TODAY), { year: 2026, month0: 11 });

const range = dayRange(TODAY);
assert.deepEqual(range, { min: "2026-10-17", max: "2027-04-15" }); // 60 days back, 120 ahead

// December 2026 starts on a Tuesday: three blanks (Sat, Sun, Mon), then 1.
const dec = monthGrid(2026, 11, TODAY, "2026-12-18", range);
assert.equal(dec.length, 5);
assert.ok(dec.every((w) => w.length === 7));
assert.deepEqual(dec[0].map((c) => c?.label ?? ""), ["", "", "", "1", "2", "3", "4"]);
assert.deepEqual(dec[4].map((c) => c?.label ?? ""), ["26", "27", "28", "29", "30", "31", ""]);
const cell = (ymd: string) => dec.flat().find((c) => c?.ymd === ymd)!;
assert.deepEqual(cell(TODAY), { ymd: TODAY, label: "16", off: false, today: true, picked: false });
assert.deepEqual(cell("2026-12-18"), { ymd: "2026-12-18", label: "18", off: false, today: false, picked: true });
// Out of range: greyed.
const oct = monthGrid(2026, 9, TODAY, null, range);
assert.equal(oct.flat().find((c) => c?.ymd === "2026-10-16")!.off, true);
assert.equal(oct.flat().find((c) => c?.ymd === "2026-10-17")!.off, false);
// February in a non-leap year that starts on a Saturday... 2027-02-01 is a Monday: 2 blanks, 28 days → 5 weeks.
assert.equal(monthGrid(2027, 1, TODAY, null, range).length, 5);
// A month that needs six rows: August 2026 starts on a Saturday (5 rows), May 2026 on a Friday (6 rows).
assert.equal(monthGrid(2026, 4, TODAY, null, range).length, 6);

// The arrows stop at the ends of the range.
assert.deepEqual(stepMonth(2026, 11, 1), { year: 2027, month0: 0 });
assert.deepEqual(stepMonth(2027, 0, -1), { year: 2026, month0: 11 });
assert.equal(canStepMonth(2026, 9, -1, range), false);
assert.equal(canStepMonth(2026, 10, -1, range), true);
assert.equal(canStepMonth(2027, 3, 1, range), false);
assert.equal(canStepMonth(2027, 2, 1, range), true);

assert.deepEqual(quickDays(TODAY), [
  { key: "today", ymd: "2026-12-16" },
  { key: "tomorrow", ymd: "2026-12-17" },
  { key: "week", ymd: "2026-12-23" },
  { key: "twoWeeks", ymd: "2026-12-30" },
]);
console.log("staff app calendar: ok");
