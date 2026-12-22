// Me → "Phone alerts": six switches over the website's own per-person mute list
// (users/{uid}.notificationMutes[clinicId]). Every id must be a real alert a dentist receives.
import assert from "node:assert/strict";
import { NOTIFY_EVENTS, isMutedFor } from "../../src/lib/notificationCatalog";
import { ALERT_GROUPS, alertRows, alertSummary, toggleGroup } from "../../apps/staff/src/logic/alerts";

const dentist = new Set(NOTIFY_EVENTS.filter((e) => e.roles.includes("Dentist")).map((e) => e.id));
assert.deepEqual(ALERT_GROUPS.map((g) => g.id), ["patient", "booking", "lab", "notes", "clock", "disc"]);
for (const g of ALERT_GROUPS) for (const id of g.events) assert.ok(dentist.has(id), `${id} is an alert a dentist gets`);
assert.equal(new Set(ALERT_GROUPS.flatMap((g) => g.events)).size, ALERT_GROUPS.flatMap((g) => g.events).length, "no alert sits in two groups");

const all = alertRows([], "en");
assert.deepEqual(all.map((r) => [r.label, r.on]), [["My patient arrived", true], ["Booking changes", true], ["Lab cases", true], ["Follow-up notes", true], ["Clock-in reminders", true], ["Discount answers", true]]);
assert.equal(all[0].sub, "When the desk marks your patient as here");
assert.equal(alertSummary([], "en"), "All on");

// Switching a group off mutes every alert in it, and nothing else; on again clears them.
const off = toggleGroup(["somethingElse"], "lab");
assert.deepEqual(off, ["dentistLabCaseBack", "dentistLabCaseLate", "dentistLabChangeAnswered", "somethingElse"]);
assert.equal(alertRows(off, "en")[2].on, false);
assert.equal(alertSummary(off, "en"), "5 of 6 on");
for (const id of ["dentistLabCaseBack", "dentistLabCaseLate", "dentistLabChangeAnswered"]) assert.ok(isMutedFor(id, { c1: off }, "c1"), "the website reads it as muted");
assert.deepEqual(toggleGroup(off, "lab"), ["somethingElse"]);
// A group with one of its alerts muted (from the website) reads as off; the switch turns all of it on.
assert.equal(alertRows(["shiftEndingSoon"], "en")[4].on, false);
assert.deepEqual(toggleGroup(["shiftEndingSoon"], "clock"), []);
assert.equal(alertSummary(toggleGroup(toggleGroup([], "patient"), "disc"), "ar"), "4 من 6 شغّالة");
assert.equal(alertRows([], "ar")[3].label, "ملاحظات المتابعة");
assert.deepEqual(toggleGroup([], "nope"), []);

console.log("staff app alerts: ok");
