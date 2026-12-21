// Clock in / out on the phone: the card on Me, the reminder bar on Today and the orange dot on the
// Me tab. The sentences are the approved prototype's (design/prototype/Me.dc.html clock card,
// Main.dc.html reminder bar); the clinic's own rules (where, which phone) stay on the server.
import assert from "node:assert/strict";
import { clockCard, clockInToast, clockOutToast, hm, meDot, myClock, punchFromDoc, punchRefusalText, remindOf, remindView, shiftToday } from "../../apps/staff/src/logic/clock";

// --- today's shift, from the Team page's weekly hours ------------------------------------------
const week = { "3": { active: true, start: "10:00", end: "18:00" }, "4": { active: false, start: "10:00", end: "18:00" }, "5": { active: true, start: "22:00", end: "02:00" }, "6": { active: true, start: "09:00" } };
assert.deepEqual(shiftToday(week, 3), { start: 600, end: 1080 });
assert.equal(shiftToday(week, 4), null, "a day switched off");
assert.equal(shiftToday(week, 0), null, "a day never set");
// A shift that runs past midnight, or has no end: the start is known, the end is not guessed.
assert.deepEqual(shiftToday(week, 5), { start: 1320, end: null });
assert.deepEqual(shiftToday(week, 6), { start: 540, end: null });
for (const bad of [null, undefined, "x", [], { "3": "10-18" }, { "3": { active: true, start: "25:99", end: "18:00" } }]) assert.equal(shiftToday(bad, 3), null);

// --- the reminder bar ------------------------------------------------------------------------
const shift = { start: 600, end: 1080 };
const at = (minutesNow: number, clockedIn: boolean, punchedToday: boolean, s: { start: number; end: number | null } | null = shift) => remindOf({ shift: s, minutesNow, clockedIn, punchedToday });
assert.equal(at(599, false, false), null, "before the shift");
assert.deepEqual(at(600, false, false), { kind: "in", minutes: 0, at: 600 });
assert.deepEqual(at(1079, false, false), { kind: "in", minutes: 479, at: 600 });
assert.equal(at(1080, false, false), null, "the shift is over: nothing to clock in to");
assert.equal(at(700, false, true), null, "clocked in and out already today");
assert.equal(at(700, true, true), null, "clocked in, mid-shift");
assert.equal(at(1069, true, true), null);
assert.deepEqual(at(1070, true, true), { kind: "out", minutes: 10, at: 1080 });
assert.deepEqual(at(1079, true, true), { kind: "out", minutes: 1, at: 1080 });
assert.deepEqual(at(1080, true, true), { kind: "over", minutes: 0, at: 1080 });
assert.deepEqual(at(1200, true, true), { kind: "over", minutes: 120, at: 1080 });
assert.equal(at(700, false, false, null), null, "no shift today: no bar");
// No known end: the clock-in reminder stays for eight hours, and no "ends in" is ever shown.
assert.deepEqual(at(1330, false, false, { start: 1320, end: null }), { kind: "in", minutes: 10, at: 1320 });
assert.equal(at(1020, false, false, { start: 540, end: null }), null);
assert.equal(at(1439, true, true, { start: 1320, end: null }), null);

assert.deepEqual(remindView({ kind: "in", minutes: 4, at: 600 }, "en"), {
  text: "Your shift started at 10:00 AM · you haven't clocked in", cta: "Clock in", bg: "#FEF3C7", ink: "#7A5C00", ctaBg: "#111318", ctaInk: "#FFFFFF",
});
assert.deepEqual(remindView({ kind: "out", minutes: 10, at: 1080 }, "en"), {
  text: "Your shift ends in 10 minutes · 6:00 PM", cta: "Clock out", bg: "#111318", ink: "#F5F6F8", ctaBg: "#FACC15", ctaInk: "#1A1206",
});
assert.equal(remindView({ kind: "out", minutes: 1, at: 1080 }, "en").text, "Your shift ends in 1 minute · 6:00 PM");
assert.equal(remindView({ kind: "over", minutes: 30, at: 1080 }, "en").text, "Your shift ended at 6:00 PM · you're still clocked in");
assert.equal(remindView({ kind: "in", minutes: 4, at: 600 }, "ar").cta, "تسجيل حضور");

// --- the orange dot on the Me tab --------------------------------------------------------------
assert.equal(meDot({ shift, minutesNow: 500, clockedIn: false, punchedToday: false }), true, "a shift today and no punch yet");
assert.equal(meDot({ shift, minutesNow: 700, clockedIn: true, punchedToday: true }), false);
assert.equal(meDot({ shift, minutesNow: 700, clockedIn: false, punchedToday: true }), false);
assert.equal(meDot({ shift, minutesNow: 1100, clockedIn: false, punchedToday: false }), false, "the shift is over");
assert.equal(meDot({ shift: null, minutesNow: 700, clockedIn: false, punchedToday: false }), false);

// --- what the clinic's attendance rows say about me --------------------------------------------
const day = (h: number, m: number) => new Date(2026, 11, 16, h, m).getTime();
const stamp = (ms: number) => ({ toMillis: () => ms });
const open = punchFromDoc("r2", { status: "active", date: "2026-12-16", checkIn: stamp(day(14, 0)), checkOut: null, durationMinutes: 0, checkInDistanceM: 32 });
const closed = punchFromDoc("r1", { status: "completed", date: "2026-12-16", checkIn: stamp(day(10, 4)), checkOut: stamp(day(13, 0)), durationMinutes: 176 });
assert.deepEqual(open, { id: "r2", status: "active", date: "2026-12-16", checkInMs: day(14, 0), checkOutMs: null, durationMinutes: 0, distanceM: 32 });
assert.equal(closed.distanceM, null);
// The same row arrives from both listeners: counted once.
const mine = myClock([closed, open, open], "2026-12-16", day(15, 30));
assert.deepEqual(mine, { open: { checkInMs: day(14, 0), distanceM: 32 }, lastOutMs: day(13, 0), workedTodayMin: 176 + 90, punchedToday: true });
assert.deepEqual(myClock([], "2026-12-16", day(9, 0)), { open: null, lastOutMs: null, workedTodayMin: 0, punchedToday: false });
// Yesterday's row left open (a forgotten clock-out) still means "clocked in"; only today's minutes count.
const stale = punchFromDoc("r0", { status: "active", date: "2026-12-15", checkIn: stamp(new Date(2026, 11, 15, 10, 0).getTime()), checkOut: null });
const forgot = myClock([stale], "2026-12-16", day(9, 0));
assert.equal(forgot.open?.checkInMs, new Date(2026, 11, 15, 10, 0).getTime());
assert.equal(forgot.punchedToday, false);
assert.equal(forgot.workedTodayMin, 540, "since midnight");

// --- the card on Me -----------------------------------------------------------------------------
assert.equal(hm(252, "en"), "4 h 12 m");
assert.equal(hm(12, "en"), "12 m");
assert.equal(hm(0, "en"), "0 m");
assert.equal(hm(252, "ar"), "4 س 12 د");
const base = { shift, busy: false, now: day(15, 30), radiusM: null as number | null, locationChecked: true };
assert.deepEqual(clockCard({ ...base, ...myClock([], "2026-12-16", day(9, 0)) }, "en"), {
  state: "none", title: "Not clocked in", sub: "Today's shift · 10:00 AM – 6:00 PM", worked: "", button: "Clock in", dot: "#F59E0B", warn: true,
  where: "Your location is checked against the clinic when you tap",
});
const inCard = clockCard({ ...base, ...mine, radiusM: 100 }, "en");
assert.deepEqual(inCard, {
  state: "in", title: "Clocked in · 2:00 PM", sub: "Today's shift · 10:00 AM – 6:00 PM", worked: "4 h 26 m", button: "Clock out", dot: "#16A34A", warn: false,
  where: "32 m from the clinic ✓ · inside the 100 m circle",
});
// After the app restarts the circle's size is not known any more: the distance alone.
assert.equal(clockCard({ ...base, ...mine }, "en").where, "32 m from the clinic ✓");
const outCard = clockCard({ ...base, ...myClock([closed], "2026-12-16", day(15, 30)) }, "en");
assert.deepEqual([outCard.state, outCard.title, outCard.sub, outCard.button, outCard.dot, outCard.warn], ["out", "Clocked out at 1:00 PM", "Worked today · 2 h 56 m", "Clock in again", "#94A3B8", false]);
assert.equal(clockCard({ ...base, ...mine, busy: true }, "en").title, "One moment");
assert.equal(clockCard({ ...base, shift: null, ...myClock([], "2026-12-16", day(9, 0)) }, "en").sub, "No shift set for today");
assert.equal(clockCard({ ...base, shift: { start: 540, end: null }, ...myClock([], "2026-12-16", day(9, 0)) }, "en").sub, "Today's shift · from 9:00 AM");
// A clinic that does not check location says nothing about location.
assert.equal(clockCard({ ...base, locationChecked: false, ...myClock([], "2026-12-16", day(9, 0)) }, "en").where, "");

// --- the message after a tap ----------------------------------------------------------------------
assert.equal(clockInToast(day(10, 4), shift, "en"), "Clocked in · 10:04 AM · 4 minutes late");
assert.equal(clockInToast(day(10, 1), shift, "en"), "Clocked in · 10:01 AM · 1 minute late");
assert.equal(clockInToast(day(9, 55), shift, "en"), "Clocked in · 9:55 AM");
assert.equal(clockInToast(day(9, 55), null, "en"), "Clocked in · 9:55 AM");
// An hour or more reads in hours, and only the first clock-in of the day can be late (back from a break is not).
assert.equal(clockInToast(day(18, 45), shift, "en"), "Clocked in · 6:45 PM · 8 h 45 m late");
assert.equal(clockInToast(day(14, 0), shift, "en", false), "Clocked in · 2:00 PM");
assert.equal(clockOutToast(day(18, 2), 478, "en"), "Clocked out · 6:02 PM · 7 h 58 m today");

// --- a refusal, in words the dentist can act on ---------------------------------------------------
assert.equal(punchRefusalText("outside", { distance: 420, radius: 100 }, "en"), "You are about 420 m from the clinic. Clocking in works within 100 m.");
assert.equal(punchRefusalText("wrongDevice", {}, "en"), "This is not the phone you first clocked in with. Ask the clinic admin to reset your phone on the Team page.");
assert.equal(punchRefusalText("alreadyIn", {}, "en"), "You are already clocked in.");
assert.equal(punchRefusalText("denied", {}, "en"), "Location is switched off for this app. Allow it in the phone's settings, then try again.");
assert.equal(punchRefusalText("offline", {}, "en"), "No internet. Try again when you have signal.");
assert.equal(punchRefusalText("somethingNew", {}, "en"), "It didn't work. Try again.");
for (const reason of ["noProfile", "noDevice", "notIn", "noLocationSet", "noLocation", "inaccurate", "timeout"]) {
  assert.notEqual(punchRefusalText(reason, {}, "en"), "It didn't work. Try again.", reason);
  assert.ok(punchRefusalText(reason, {}, "ar").trim(), reason);
}
console.log("staff app clock: ok");
