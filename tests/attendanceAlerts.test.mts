// Who the owner hears about as late or absent, and when.
// Run: npm run test:attendance-alerts
import assert from "node:assert/strict";
import { attendanceAlertsDue, shiftRemindersDue, type RosterRow } from "../src/lib/alerts/attendanceAlerts";
import { notifyEvent, notifyTiming } from "../src/lib/notificationCatalog";

let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

const at = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
const roster: RosterRow[] = [{ uid: "sohila", name: "sohila ahmed", start: "14:00" }];
const both = { late: { on: true, graceMinutes: 15 }, absent: { on: true, hours: 2 } };
const due = (time: string, opts: Partial<typeof both> = {}, punched: string[] = [], rows = roster) =>
  attendanceAlertsDue({ roster: rows, punched: new Set(punched), minutesNow: at(time), ...both, ...opts });

console.log("attendanceAlertsDue");

// DENT INN, 23 Nov 2026: five receptionists rostered from 14:00 were all called absent at 11:00,
// then all clocked in between 13:58 and 14:21.
check("nobody is late or absent before their shift has even started", () => {
  assert.deepEqual(due("11:00"), []);
  assert.deepEqual(due("13:59"), []);
});

check("inside the grace minutes after the shift starts: nothing yet", () => {
  assert.deepEqual(due("14:14"), []);
});

check("past the grace minutes with no clock-in: late, not absent", () => {
  const out = due("14:15");
  assert.equal(out.length, 1);
  assert.equal(out[0].event, "staffLate");
  assert.equal(out[0].uid, "sohila");
});

check("the absent hours after the shift starts: absent, and no late alongside it", () => {
  const out = due("16:00");
  assert.equal(out.length, 1);
  assert.equal(out[0].event, "staffAbsent");
});

check("someone who clocked in is never late or absent", () => {
  assert.deepEqual(due("14:30", {}, ["sohila"]), []);
  assert.deepEqual(due("18:00", {}, ["sohila"]), []);
});

check("each person is measured from their own shift", () => {
  const rows: RosterRow[] = [
    { uid: "morning", name: "Faten", start: "09:00" },
    { uid: "evening", name: "Norhan", start: "17:00" },
  ];
  const out = due("11:00", {}, [], rows);
  assert.deepEqual(out.map((a) => `${a.event}:${a.uid}`), ["staffAbsent:morning"]);
});

check("a row with no start time is skipped, never guessed", () => {
  assert.deepEqual(due("20:00", {}, [], [{ uid: "x", name: "X", start: null }]), []);
  assert.deepEqual(due("20:00", {}, [], [{ uid: "x", name: "X", start: "soon" }]), []);
});

check("late switched off: absent still comes at its time", () => {
  assert.deepEqual(due("14:30", { late: { on: false, graceMinutes: 15 } }), []);
  assert.equal(due("16:00", { late: { on: false, graceMinutes: 15 } })[0].event, "staffAbsent");
});

check("absent switched off: late keeps its place for the rest of the day", () => {
  const out = due("19:00", { absent: { on: false, hours: 2 } });
  assert.equal(out.length, 1);
  assert.equal(out[0].event, "staffLate");
});

check("a grace longer than the absent gap: absent wins, no late", () => {
  const out = due("16:30", { late: { on: true, graceMinutes: 180 } });
  assert.deepEqual(out.map((a) => a.event), ["staffAbsent"]);
});

check("the wording is Arabic and names the shift start", () => {
  const late = due("14:20")[0];
  assert.equal(late.title, "⏰ sohila ahmed: لسه مفيش تسجيل حضور");
  assert.equal(late.body, "الشيفت بدأ 14:00 — عدّى 20 دقيقة");
  const absent = due("16:05")[0];
  assert.equal(absent.title, "🚫 sohila ahmed: غياب النهارده");
  assert.equal(absent.body, "الشيفت بدأ 14:00 — عدّى 2 ساعة ومفيش تسجيل حضور");
});

console.log("shiftRemindersDue");

const shift: RosterRow[] = [{ uid: "sohila", name: "sohila ahmed", start: "10:00", end: "18:00" }];
const allOn = { notClockedIn: true, endingSoon: true, forgot: true };
const remind = (time: string, o: { punched?: string[]; open?: string[]; on?: Partial<typeof allOn>; rows?: RosterRow[] } = {}) =>
  shiftRemindersDue({
    roster: o.rows ?? shift,
    punched: new Set(o.punched ?? []),
    open: new Set(o.open ?? []),
    minutesNow: at(time),
    on: { ...allOn, ...(o.on ?? {}) },
  });

check("four minutes into the shift: nothing yet", () => {
  assert.deepEqual(remind("10:04"), []);
});

check("five minutes in with no clock-in: the person is reminded", () => {
  const out = remind("10:05");
  assert.equal(out.length, 1);
  assert.equal(out[0].event, "shiftNotClockedIn");
  assert.equal(out[0].uid, "sohila");
  assert.equal(out[0].title, "Your shift started at 10:00 AM");
  assert.equal(out[0].body, "You haven't clocked in yet.");
});

check("an hour in, the window has closed (the owner's late/absent alerts take over)", () => {
  assert.deepEqual(remind("11:00"), []);
});

check("clocked in: no reminder to clock in", () => {
  assert.deepEqual(remind("10:05", { punched: ["sohila"] }), []);
});

check("ten minutes before the end, still clocked in: shift ending", () => {
  const out = remind("17:50", { punched: ["sohila"], open: ["sohila"] });
  assert.deepEqual(out.map((r) => r.event), ["shiftEndingSoon"]);
  assert.equal(out[0].title, "Your shift ends at 6:00 PM");
  assert.equal(out[0].body, "Clock out before you leave.");
  assert.deepEqual(remind("17:49", { punched: ["sohila"], open: ["sohila"] }), []);
  assert.deepEqual(remind("18:00", { punched: ["sohila"], open: ["sohila"] }), []);
});

check("already clocked out: no end-of-shift reminders", () => {
  assert.deepEqual(remind("17:55", { punched: ["sohila"] }), []);
  assert.deepEqual(remind("18:30", { punched: ["sohila"] }), []);
});

check("half an hour after the end, still clocked in: forgot to clock out", () => {
  const out = remind("18:30", { punched: ["sohila"], open: ["sohila"] });
  assert.deepEqual(out.map((r) => r.event), ["forgotClockOut"]);
  assert.equal(out[0].title, "You're still clocked in");
  assert.equal(out[0].body, "Your shift ended at 6:00 PM. Clock out now or tell the desk.");
  assert.deepEqual(remind("18:29", { punched: ["sohila"], open: ["sohila"] }), []);
});

check("a shift with no end time: no ending or forgot reminder", () => {
  const rows: RosterRow[] = [{ uid: "sohila", name: "s", start: "10:00", end: null }];
  assert.deepEqual(remind("17:55", { rows, punched: ["sohila"], open: ["sohila"] }), []);
  assert.deepEqual(remind("23:00", { rows, punched: ["sohila"], open: ["sohila"] }), []);
});

check("nobody rostered: nothing", () => {
  assert.deepEqual(remind("10:05", { rows: [] }), []);
});

check("each switch is respected", () => {
  assert.deepEqual(remind("10:05", { on: { notClockedIn: false } }), []);
  assert.deepEqual(remind("17:55", { open: ["sohila"], punched: ["sohila"], on: { endingSoon: false } }), []);
  assert.deepEqual(remind("18:45", { open: ["sohila"], punched: ["sohila"], on: { forgot: false } }), []);
});

console.log("catalogue");

check("the three shift reminders are personal and off until the owner switches them on", () => {
  for (const id of ["shiftNotClockedIn", "shiftEndingSoon", "forgotClockOut"]) {
    const e = notifyEvent(id);
    assert.ok(e, `${id} is missing from the catalogue`);
    assert.equal(e!.rolesFixed, true);
    assert.equal(e!.bell, false);
    assert.equal(e!.push, false);
    assert.equal(e!.roles.length, 5, `${id} can reach anyone on shift`);
  }
});

check("absent is measured in hours after the shift, two by default", () => {
  assert.equal(notifyTiming("staffAbsent", "hours", {}), 2);
  assert.equal(notifyTiming("staffAbsent", "hours", { timings: { staffAbsent: { hours: 3 } } }), 3);
});

console.log(`\n${passed} passed`);
