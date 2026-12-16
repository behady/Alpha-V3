// Times, dates and counts as the prototype writes them: 12-hour clock, Western digits in Arabic,
// and a dash for a time nobody can read. No Intl in the app's own formatter: the phone's engine and
// Node disagree on it.
import assert from "node:assert/strict";
import { localYmd as websiteLocalYmd } from "../../src/lib/clinicDate";
import { countLabel, dayHeader, langFor, localYmd, time12, timeParts } from "../../apps/staff/src/logic/format";

assert.deepEqual(timeParts("01:30 PM", "en"), { t: "1:30", ap: "PM" });
assert.deepEqual(timeParts("13:30", "en"), { t: "1:30", ap: "PM" });
assert.deepEqual(timeParts("09:05 AM", "ar"), { t: "9:05", ap: "ص" });
assert.deepEqual(timeParts("1:30 م", "ar"), { t: "1:30", ap: "م" });
assert.deepEqual(timeParts("00:10", "en"), { t: "12:10", ap: "AM" });
for (const junk of ["", null, undefined, "soon", "25:00", 5, {}]) {
  assert.equal(timeParts(junk, "en"), null);
  assert.equal(time12(junk, "en"), "—");
}
assert.equal(time12("01:30 PM", "en"), "1:30 PM");
assert.equal(time12("09:05 AM", "ar"), "9:05 ص");

assert.equal(dayHeader("2026-12-16", "en"), "Wednesday, 16 Dec");
assert.equal(dayHeader("2026-12-06", "en"), "Sunday, 6 Dec");
assert.equal(dayHeader("2026-12-16", "ar"), "الأربعاء، 16 ديسمبر");
assert.equal(dayHeader("soon", "en"), "soon");
assert.equal(dayHeader("2026-13-45", "en"), "2026-13-45");

assert.equal(countLabel("today", 0, 4, "en"), "0 of 4 done");
assert.equal(countLabel("today", 1, 4, "ar"), "1 من 4 تم");
assert.equal(countLabel("tomorrow", 0, 2, "en"), "2 booked");
assert.equal(countLabel("tomorrow", 0, 2, "ar"), "2 محجوز");

assert.equal(langFor("ar", "en-US"), "ar");
assert.equal(langFor("en", "ar-EG"), "en");
assert.equal(langFor(undefined, "ar-EG"), "ar");
assert.equal(langFor("fr", "fr-FR"), "en");
assert.equal(langFor(null, ""), "en");

// The app's own day key is the website's, for every day of a year and at both ends of a day.
for (let i = 0; i < 366; i++) {
  for (const [h, m] of [[0, 0], [12, 0], [23, 59]]) {
    const d = new Date(2026, 0, 1 + i, h, m);
    assert.equal(localYmd(d), websiteLocalYmd(d));
  }
}
assert.equal(localYmd(new Date(2027, 0, 1, 0, 0)), "2027-01-01");
console.log("staff app format: ok");
