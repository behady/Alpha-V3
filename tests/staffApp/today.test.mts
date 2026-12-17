// What a dentist sees on Today: only their own bookings, the right patient on the big card, the
// stage each booking is at, and a day that rolls over at midnight. The stages and their words are
// the approved prototype's (design/prototype/Main.dc.html).
import assert from "node:assert/strict";
import { dentistOf, dayCacheKey, dayKeys, dayStatus, dayView, heroLabel, mainAction, movedFrom, staleDayKeys, stageLabel, stageOf } from "../../apps/staff/src/logic/today";

type Row = Record<string, unknown>;
const me = { staffId: "s1", name: "Dr Mona", commissionPct: 0 };
const a = (id: string, time: string, status: string, extra: Row = {}): Row => ({ id, doctorId: "s1", time, status, ...extra });
const ids = (rows: Row[]) => rows.map((r) => r.id);
const now = 1_800_000_000_000;
const min = 60_000;

// --- stages ---------------------------------------------------------------------------------
assert.deepEqual(stageOf(a("1", "", "Scheduled"), now), { stage: "booked", minutes: null });
assert.deepEqual(stageOf(a("1", "", "Confirmed"), now), { stage: "booked", minutes: null });
assert.deepEqual(stageOf(a("1", "", ""), now), { stage: "booked", minutes: null });
assert.deepEqual(stageOf(a("1", "", "Checked In", { checkInTime: { __ms: now - 7 * min } }), now), { stage: "waiting", minutes: 7 });
assert.deepEqual(stageOf(a("1", "", "Checked In", { checkInTime: { toMillis: () => now - 14 * min } }), now), { stage: "waiting", minutes: 14 });
assert.deepEqual(stageOf(a("1", "", "Checked In", { checkInTime: { __ms: now - 15 * min } }), now), { stage: "late", minutes: 15 });
assert.deepEqual(stageOf(a("1", "", "Checked In"), now), { stage: "waiting", minutes: null });
// A check-in stamped in the future (a phone with a wrong clock) is zero minutes, never negative.
assert.deepEqual(stageOf(a("1", "", "Checked In", { checkInTime: { __ms: now + 5 * min } }), now), { stage: "waiting", minutes: 0 });
assert.deepEqual(
  stageOf(a("1", "", "In Chair", { statusHistory: [{ status: "Checked In", timestamp: { __ms: now - 30 * min } }, { status: "In Chair", timestamp: { __ms: now - 20 * min } }, { status: "In Chair", timestamp: { __ms: now - 4 * min } }] }), now),
  { stage: "chair", minutes: 4 }
);
assert.deepEqual(stageOf(a("1", "", "In Chair"), now), { stage: "chair", minutes: null });
assert.deepEqual(stageOf(a("1", "", "In Chair", { statusHistory: "junk" }), now), { stage: "chair", minutes: null });
assert.deepEqual(stageOf(a("1", "", "Checking Out"), now), { stage: "leaving", minutes: null });
assert.deepEqual(stageOf(a("1", "", "Completed"), now), { stage: "done", minutes: null });
assert.deepEqual(stageOf(a("1", "", "No Show"), now), { stage: "noShow", minutes: null });

// --- the day --------------------------------------------------------------------------------
const day = [
  a("late", "03:00 PM", "Scheduled"),
  a("chair", "01:00 PM", "In Chair"),
  a("in", "02:00 PM", "Checked In"),
  a("early", "09:00 AM", "Completed"),
  a("out", "10:00 AM", "Checking Out"),
  a("gone", "11:00 AM", "No Show"),
  a("x", "12:00 PM", "Cancelled"),
  a("r", "12:30 PM", "Rescheduled"),
  a("junk", "soon", "Scheduled"),
  { id: "other", doctorId: "s2", time: "08:00 AM", status: "Scheduled" },
  { id: "byName", doctor: "dr mona", time: "04:00 PM", status: "Scheduled" },
];
const v = dayView(day, me, true);
assert.equal(v.total, 7); // everything of mine except cancelled, rescheduled and the no-show
assert.equal(v.done, 2); // completed + sent to the desk
assert.equal(v.hero?.id, "chair");
// The rest in time order, finished ones in their place, an unreadable time last.
assert.deepEqual(ids(v.items), ["early", "out", "gone", "in", "late", "byName", "junk"]);

// "Every dentist's bookings" on: the others' join the list in time order, named, but the day's
// count and the big card stay my own.
const everyone = dayView(day, me, true, null, true);
assert.deepEqual([everyone.total, everyone.done, everyone.hero?.id], [7, 2, "chair"]);
assert.deepEqual(ids(everyone.items), ["other", "early", "out", "gone", "in", "late", "byName", "junk"]);
assert.deepEqual(everyone.theirs, ["other"]);
assert.deepEqual(v.theirs, []);
// Nothing of mine, only a colleague's: no big card for somebody else's patient.
const onlyTheirs = dayView([{ id: "o1", doctorId: "s2", doctor: "Dr Sara", time: "09:00 AM", status: "Checked In" }, { id: "o2", doctorId: "s2", time: "10:00 AM", status: "Cancelled" }], me, true, null, true);
assert.deepEqual([onlyTheirs.hero, ids(onlyTheirs.items), onlyTheirs.theirs, onlyTheirs.total], [null, ["o1"], ["o1"], 0]);
assert.equal(dentistOf({ doctor: " Dr Sara " }), "Dr Sara");
assert.equal(dentistOf({ doctorName: "Dr Omar" }), "Dr Omar");
assert.equal(dentistOf({}), "");

// Nobody in the chair: the patient in the waiting room outranks an earlier booking not here yet.
assert.equal(dayView([a("in", "02:00 PM", "Checked In"), a("b", "09:00 AM", "Scheduled")], me, true).hero?.id, "in");
// Two waiting: the earlier booking first.
assert.equal(dayView([a("w2", "02:00 PM", "Checked In"), a("w1", "01:00 PM", "Checked In")], me, true).hero?.id, "w1");
// Nobody here: the earliest readable time, never the unreadable one.
assert.equal(dayView([a("junk", "soon", "Scheduled"), a("b", "09:00 AM", "Scheduled")], me, true).hero?.id, "b");
assert.equal(dayView([a("junk", "", "Scheduled")], me, true).hero?.id, "junk");
// Everyone finished: no card.
const fin = dayView([a("e", "09:00 AM", "Completed"), a("o", "10:00 AM", "Checking Out")], me, true);
assert.equal(fin.hero, null);
assert.deepEqual([fin.total, fin.done], [2, 2]);
// Tomorrow has no big card: every booking is a row.
const tom = dayView([a("t2", "11:00 AM", "Scheduled"), a("t1", "09:00 AM", "Scheduled")], me, false);
assert.equal(tom.hero, null);
assert.deepEqual(ids(tom.items), ["t1", "t2"]);
assert.deepEqual(dayView([], me, true), { total: 0, done: 0, hero: null, items: [], theirs: [] });
// Another dentist's day never leaks in.
assert.deepEqual(dayView([{ id: "o", doctorId: "s2", time: "09:00 AM", status: "In Chair" }], me, true), { total: 0, done: 0, hero: null, items: [], theirs: [] });

// --- words ----------------------------------------------------------------------------------
assert.equal(heroLabel("booked", null, "en"), "Not arrived yet");
assert.equal(heroLabel("waiting", 3, "en"), "Waiting · 3 min");
assert.equal(heroLabel("waiting", null, "en"), "Waiting");
assert.equal(heroLabel("late", 16, "en"), "Waiting 16 min — getting restless");
assert.equal(heroLabel("chair", 4, "en"), "In the chair · 4 min");
assert.equal(heroLabel("chair", null, "en"), "In the chair");
assert.equal(heroLabel("leaving", null, "en"), "Visit closed — to the desk");
assert.equal(heroLabel("waiting", 3, "ar"), "في الانتظار · 3 دقائق");
assert.equal(heroLabel("waiting", 1, "ar"), "في الانتظار · 1 دقيقة");
assert.equal(heroLabel("waiting", 12, "ar"), "في الانتظار · 12 دقيقة");
assert.equal(stageLabel("booked", "en"), "Not arrived");
assert.equal(stageLabel("waiting", "en"), "Waiting");
assert.equal(stageLabel("late", "en"), "Waiting");
assert.equal(stageLabel("chair", "en"), "In the chair");
assert.equal(stageLabel("leaving", "en"), "To the desk");
assert.equal(stageLabel("done", "en"), "Done");
assert.equal(stageLabel("noShow", "en"), "No show");
for (const s of ["booked", "waiting", "late", "chair", "leaving", "done", "noShow"] as const) {
  for (const lang of ["en", "ar"] as const) {
    assert.ok(stageLabel(s, lang).trim(), s);
    assert.ok(heroLabel(s, 5, lang).trim(), s);
    assert.doesNotMatch(heroLabel(s, 5, "ar"), /[٠-٩]/);
  }
}

// --- moved from (a tag, as in the prototype) --------------------------------------------------
assert.equal(movedFrom({ date: "2026-12-16", time: "03:00 PM", previousDate: "2026-12-16", previousTime: "01:30 PM" }, "en"), "Moved from 1:30 PM");
assert.equal(movedFrom({ date: "2026-12-16", time: "03:00 PM", previousDate: "2026-12-15", previousTime: "01:30 PM" }, "en"), "Moved from Tue 15 Dec · 1:30 PM");
assert.equal(movedFrom({ date: "2026-12-16", time: "03:00 PM", previousDate: "2026-12-16", previousTime: "13:30" }, "ar"), "نُقل من 1:30 م");
assert.equal(movedFrom({ date: "2026-12-16", time: "03:00 PM", previousDate: "2026-12-16", previousTime: "03:00 PM" }, "en"), null);
assert.equal(movedFrom({ date: "2026-12-16", time: "03:00 PM", previousDate: "2026-12-16", previousTime: "15:00" }, "en"), null);
assert.equal(movedFrom({ date: "2026-12-16", time: "03:00 PM" }, "en"), null);
assert.equal(movedFrom({ date: "2026-12-16", time: "03:00 PM", previousTime: "soon" }, "en"), null);

// --- the day rolls over; a saved list never crosses logins or clinics ----------------------------
assert.deepEqual(dayKeys(new Date(2026, 11, 31, 23, 59)), { today: "2026-12-31", tomorrow: "2027-01-01" });
assert.deepEqual(dayKeys(new Date(2027, 0, 1, 0, 0)), { today: "2027-01-01", tomorrow: "2027-01-02" });
assert.deepEqual(dayKeys(new Date(2028, 1, 28, 12, 0)), { today: "2028-02-28", tomorrow: "2028-02-29" });
assert.notEqual(dayCacheKey("u1", "c1", "2026-12-16"), dayCacheKey("u2", "c1", "2026-12-16"));
assert.notEqual(dayCacheKey("u1", "c1", "2026-12-16"), dayCacheKey("u1", "c2", "2026-12-16"));
assert.notEqual(dayCacheKey("u1", "c1", "2026-12-16"), dayCacheKey("u1", "c1", "2026-12-17"));
assert.ok(dayCacheKey("u1", "c1", "2026-12-16").startsWith("day:"));
// What the screen is given: the live list, else the saved one, else nothing — and whether to keep waiting.
const liveRows = [{ id: "a" }], savedRows = [{ id: "b" }];
assert.deepEqual(dayStatus({ live: liveRows, saved: savedRows, connected: true, failed: false }), { rows: liveRows, from: "live", loading: false });
assert.deepEqual(dayStatus({ live: null, saved: savedRows, connected: false, failed: false }), { rows: savedRows, from: "saved", loading: false });
// The saved copy has not been read yet: still loading, whatever the signal.
assert.equal(dayStatus({ live: null, saved: undefined, connected: false, failed: false }).loading, true);
// Nothing saved: wait while there may be signal, stop when the phone says there is none…
assert.equal(dayStatus({ live: null, saved: null, connected: true, failed: false }).loading, true);
assert.equal(dayStatus({ live: null, saved: null, connected: null, failed: false }).loading, true);
assert.deepEqual(dayStatus({ live: null, saved: null, connected: false, failed: false }), { rows: [], from: "none", loading: false });
// …and stop when the list was refused or broke: a grey loading screen for ever tells the dentist nothing.
assert.deepEqual(dayStatus({ live: null, saved: null, connected: true, failed: true }), { rows: [], from: "none", loading: false });
assert.equal(dayStatus({ live: null, saved: savedRows, connected: true, failed: true }).from, "saved");

// Patient names do not stay on the phone for days: every saved list older than yesterday goes.
assert.deepEqual(
  staleDayKeys(["day:u1:c1:2026-12-16", "day:u1:c1:2026-12-15", "day:u1:c1:2026-12-14", "day:u2:c9:2026-11-30", "day:u1:c1:2026-12-17", "session:u1", "last:u1", "day:broken"], "2026-12-16"),
  ["day:u1:c1:2026-12-14", "day:u2:c9:2026-11-30", "day:broken"]
);
// Over a month or a year end, "yesterday" is still kept.
assert.deepEqual(staleDayKeys(["day:u:c:2026-12-31", "day:u:c:2026-12-30"], "2027-01-01"), ["day:u:c:2026-12-30"]);

// --- Start and Done (part 2) ----------------------------------------------------------------
// One yellow button: Start before the chair, "Done — to the desk" in it, nothing once it is over.
for (const stage of ["booked", "waiting", "late"] as const) assert.deepEqual(mainAction(stage), { next: "In Chair", labelKey: "today.start" });
assert.deepEqual(mainAction("chair"), { next: "Checking Out", labelKey: "today.done" });
for (const stage of ["leaving", "done", "noShow"] as const) assert.equal(mainAction(stage), null);
// Right after Done the patient stays on the big card for a moment (the walking-out scene), though
// their stage no longer earns it; then the next patient takes the card.
{
  const rows = [a("x", "10:00", "Checking Out"), a("y", "11:00", "Checked In")];
  assert.equal(dayView(rows, me, true).hero?.id, "y");
  const held = dayView(rows, me, true, "x");
  assert.equal(held.hero?.id, "x");
  assert.deepEqual(ids(held.items), ["y"]);
  assert.equal(held.done, 1);
  // A held id that is not on the list (moved to another dentist meanwhile) holds nothing.
  assert.equal(dayView(rows, me, true, "gone").hero?.id, "y");
  // Tomorrow has no big card, held or not.
  assert.equal(dayView(rows, me, false, "x").hero, null);
}
assert.equal(heroLabel("leaving", null, "en"), "Visit closed — to the desk");

console.log("staff app today: ok");
