// The desk (reception) phone app: who may open it, which pages they see, and what the To-do page
// shows. Pure functions only (apps/staff/src/logic), no emulator.
import assert from "node:assert/strict";

import type { CallReminder } from "../../src/lib/callReminders";
import { gateFor, mayUseApp, mayUseDeskApp } from "../../apps/staff/src/logic/access";
import { deskPages } from "../../apps/staff/src/logic/desk/pages";
import { CALM_SCENES, dentistColor, minutesWord, RESTLESS_SCENES, sceneFor, todoDate, todoView } from "../../apps/staff/src/logic/desk/todo";
import { answerBody, answerLabel, answerToast, CALL_ANSWERS, dialable, mainLabel, statusBody, statusToast } from "../../apps/staff/src/logic/desk/actions";
import { sessionFor } from "../../apps/staff/src/logic/session";
import * as cal from "../../apps/staff/src/logic/desk/calendar";
import { parseClinicSchedule } from "../../src/lib/clinicSchedule";
import * as visit from "../../apps/staff/src/logic/desk/visit";
import * as pats from "../../apps/staff/src/logic/desk/patients";
import * as cash from "../../apps/staff/src/logic/desk/money";
import * as chats from "../../apps/staff/src/logic/desk/chats";
import * as rec from "../../apps/staff/src/logic/desk/recalls";
import * as deskLab from "../../apps/staff/src/logic/desk/lab";
import * as alerts from "../../apps/staff/src/logic/desk/alerts";
import * as agreed from "../../apps/staff/src/logic/desk/agreed";
import * as ins from "../../apps/staff/src/logic/desk/insurance";
import * as ptabs from "../../apps/staff/src/logic/desk/patientTabs";
import * as nudge from "../../apps/staff/src/logic/desk/nudge";
import * as delBook from "../../apps/staff/src/logic/desk/deleteBooking";
import * as claimLink from "../../apps/staff/src/logic/desk/claimLink";
import * as scan from "../../apps/staff/src/logic/desk/approvalScan";
import { parsePayers } from "../../src/lib/payers";
import { notifyEvent } from "../../src/lib/notificationCatalog";
import { blankOption, planWritePayload, blankLine } from "../../src/lib/plansV2";
import { toLabCase } from "../../src/lib/labCases";
import { newPatientDoc, parseNewPatientBody } from "../../src/lib/deskPatient";

// --- who may open it ---------------------------------------------------------------------------
const row = { staffId: "s1", name: "Hoda", isDentist: false, commissionPct: 0 };
assert.equal(mayUseDeskApp("Receptionist"), true);
assert.equal(mayUseDeskApp("Admin"), true);
assert.equal(mayUseDeskApp("Owner"), true);
assert.equal(mayUseDeskApp("Dentist"), false);
assert.equal(mayUseDeskApp("Assistant"), true);
assert.equal(mayUseDeskApp(""), false);
// The dentist app's own rule is untouched.
assert.equal(mayUseApp("dentist", "Receptionist", row), false);
assert.equal(mayUseApp("dentist", "Dentist", row), true);
assert.equal(mayUseApp("desk", "Dentist", row), false);

const alpha = { clinicId: "a", clinicName: "Alpha", role: "Receptionist", staff: row };
const beta = { clinicId: "b", clinicName: "Beta", role: "Dentist", staff: row };
assert.deepEqual(gateFor([alpha, beta], null, "desk"), { kind: "enter", clinicId: "a" });
assert.deepEqual(gateFor([beta], null, "desk"), { kind: "none", role: "Dentist", clinicName: "Beta" });
// "Your login isn't linked yet" is the dentist app's: the desk needs no Team row.
assert.deepEqual(gateFor([{ ...beta, staff: null }], null, "desk"), { kind: "none", role: "Dentist", clinicName: "Beta" });
assert.deepEqual(gateFor([{ ...beta, staff: null }], null), { kind: "unlinked", clinicName: "Beta" });
const gate = gateFor([alpha, { ...alpha, clinicId: "c", clinicName: "Cairo", role: "Owner", staff: null }], "c", "desk");
assert.equal(gate.kind, "pick");
if (gate.kind === "pick") assert.deepEqual(gate.clinics.map((c) => [c.clinicName, c.last]), [["Alpha", false], ["Cairo", true]]);

// An owner with no Team row enters the desk app under their profile name.
const owner = sessionFor({
  authReady: true,
  uid: "u1",
  userDoc: { clinicRoles: { c: "Owner" } },
  access: [{ clinicId: "c", clinicName: "Cairo", role: "Owner", staff: null }],
  lastClinicId: null,
  chosenClinicId: null,
  app: "desk",
  personName: "Ahmed",
});
assert.equal(owner.phase, "in");
if (owner.phase === "in") assert.deepEqual(owner.me, { staffId: "", name: "Ahmed", isDentist: false, commissionPct: 0 });
// The same owner in the dentist app is turned away (not a dentist).
assert.equal(
  sessionFor({ authReady: true, uid: "u1", userDoc: { clinicRoles: { c: "Owner" } }, access: [{ clinicId: "c", clinicName: "Cairo", role: "Owner", staff: null }], lastClinicId: null, chosenClinicId: null }).phase,
  "gate"
);

// --- pages -------------------------------------------------------------------------------------
const ids = (list: Array<{ id: string }>) => list.map((p) => p.id).join(",");
assert.equal(ids(deskPages("Owner", undefined)), "index,calendar,chats,patients,money,calls,recalls,lab,stock,insurance,me");
assert.equal(ids(deskPages("Admin", [])), "index,calendar,chats,patients,money,calls,recalls,lab,stock,insurance,me");
assert.equal(ids(deskPages("Receptionist", ["access.appointments", "access.patients"])), "index,calendar,chats,patients,calls,recalls,me");
assert.equal(ids(deskPages("Receptionist", ["access.finance", "access.lab"])), "index,money,calls,lab,insurance,me");

// --- To-do -------------------------------------------------------------------------------------
assert.equal(minutesWord(12, "en"), "12 min");
assert.equal(minutesWord(65, "en"), "1 h 5 min");
assert.equal(minutesWord(120, "en"), "2 h");
assert.equal(minutesWord(65, "ar"), "1 س 5 د");
assert.equal(dentistColor("Dr Sara"), dentistColor("Dr Sara"));
assert.match(dentistColor(""), /^#[0-9A-F]{6}$/);
for (let mix = 0; mix < 20; mix++) {
  assert.ok((CALM_SCENES as readonly string[]).includes(sceneFor("b5", false, mix)));
  assert.ok((RESTLESS_SCENES as readonly string[]).includes(sceneFor("b5", true, mix)));
}
assert.equal(todoDate(new Date(2026, 11, 18, 10), "en"), "Friday 18 Dec");
assert.equal(todoDate(new Date(2026, 11, 18, 10), "ar"), "الجمعة 18 ديسمبر");

// 11:02 AM on a made-up day.
const now = new Date(2026, 11, 18, 11, 2);
const at = (h: number, m: number) => new Date(2026, 11, 18, h, m).getTime();
const appt = (id: string, time: string, status: string, extra: Record<string, unknown> = {}) => ({ id, time, status, patientName: `P ${id}`, doctor: "Dr Sara", treatment: "Filling", ...extra });
const rows = [
  appt("b1", "09:00", "Completed"),
  appt("b2", "09:30", "No Show"),
  appt("b3", "10:30", "In Chair", { statusHistory: [{ status: "In Chair", timestamp: at(10, 40) }] }),
  appt("b4", "10:45", "Checked In", { checkInTime: at(10, 44) }),
  appt("b5", "11:00", "Checked In", { checkInTime: at(10, 58) }),
  appt("b6", "10:50", "Scheduled"),
  appt("b7", "12:00", "Confirmed"),
  appt("b8", "12:30", "Scheduled"),
  appt("b9", "13:00", "Cancelled"),
  appt("b10", "09:15", "Checking Out"),
];
const note = (id: string, date: string, time: string | null, kind: "call" | "reminder" = "call"): CallReminder => ({
  id, kind, patientId: "p", patientName: "Ahmed Samy", patientPhone: "", branchId: null, reason: "After-surgery check", source: "patient",
  date, time, fireAtMs: 0, recipient: { kind: "role", role: "Receptionist" }, status: "open", createdBy: { uid: "u", name: "Dr Sara" }, createdAtMs: 0,
});
const v = todoView(rows, [note("c1", "2026-12-18", "11:45"), note("c2", "2026-12-17", null), note("r1", "2026-12-18", null, "reminder")], now, "2026-12-18", "en");

// Cancelled is not counted; no-shows are not either.
assert.equal(v.total, 8);
assert.equal(v.done, 2); // Completed + Checking Out
assert.deepEqual(v.inClinic.map((b) => b.id), ["b10", "b3", "b4", "b5"]);
assert.deepEqual(v.earlier.map((b) => b.id), ["b1", "b2"]);
// Notes with no time (today) or from an earlier day lead; timed ones sit at their time.
assert.deepEqual(v.upcoming.map((x) => x.id), ["c2", "r1", "b6", "c1", "b7", "b8"]);
const chip = (id: string) => [...v.inClinic, ...v.earlier, ...v.upcoming].find((x) => x.id === id);
const look = (id: string) => {
  const x = chip(id);
  return x && x.kind === "booking" ? x.chip.text : "";
};
assert.equal(look("b1"), "Finished");
assert.equal(look("b2"), "No show");
assert.equal(look("b3"), "In chair · 22 min");
assert.equal(look("b4"), "Waiting · 18 min");
assert.equal(look("b5"), "Waiting · 4 min");
assert.equal(look("b6"), "Late 12 min");
assert.equal(look("b7"), "Confirmed");
assert.equal(look("b8"), "Not confirmed");
assert.equal(look("b10"), "Finished · at the desk");
const c2 = chip("c2");
assert.ok(c2 && c2.kind === "task" && c2.time.t === "Late" && c2.name === "Call Ahmed Samy" && c2.sub === "After-surgery check · asked by Dr Sara");
const r1 = chip("r1");
assert.ok(r1 && r1.kind === "task" && r1.time.t === "Today" && r1.name === "Ahmed Samy" && !r1.call);
const c1 = chip("c1");
assert.ok(c1 && c1.kind === "task" && c1.time.t === "11:45" && c1.time.ap === "AM");

// The waiting room: longest wait first; 15 minutes turns a seat restless and adds a "Now" card.
assert.equal(v.waitingCount, 2);
assert.equal(v.longestWait, 18);
assert.deepEqual(v.seats.map((s) => [s.id, s.name, s.minutes, s.restless]), [["b4", "P", 18, true], ["b5", "P", 4, false]]);
assert.deepEqual(v.nowCards.map((c) => [c.id, c.title, c.sub]), [["wb4", "P b4 · waiting 18 min", "Dr Sara · Filling"]]);
assert.deepEqual(v.lastTime, { t: "12:30", ap: "PM" });

// Arabic words, Western digits.
const va = todoView(rows, [], now, "2026-12-18", "ar");
const aChip = va.inClinic.find((b) => b.id === "b4");
assert.equal(aChip?.chip.text, "منتظر · 18 د");

// The buttons under a booking: Arrived from an hour before (or late, or no time), else Mark confirmed while unconfirmed.
const actOf = (id: string) => {
  const x = chip(id);
  return x && x.kind === "booking" ? x.act : null;
};
assert.deepEqual(actOf("b6"), { main: "arrive", call: true });
assert.deepEqual(actOf("b7"), { main: "arrive", call: true }); // 12:00 is 58 min away
assert.deepEqual(actOf("b8"), { main: "confirm", call: true });
// In the clinic: waiting → Send in, in the chair → Done, at the desk → Left.
assert.deepEqual(actOf("b4"), { main: "send", call: false });
{
  const inside = todoView([appt("c1", "09:00", "In Chair"), appt("c2", "09:00", "Checking Out")], [], now, "2026-12-18", "en").inClinic;
  assert.deepEqual(inside.map((b) => [b.id, b.act.main]).sort(), [["c1", "done"], ["c2", "left"]]);
  assert.deepEqual(statusBody("c", "a", "send").status, "In Chair");
  assert.deepEqual(statusBody("c", "a", "left").status, "Completed");
  assert.equal(mainLabel("done", "en"), "Done");
}
const later = todoView([appt("x1", "15:00", "Confirmed"), appt("x2", "", "Scheduled")], [], now, "2026-12-18", "en");
assert.deepEqual(later.upcoming.map((b) => (b.kind === "booking" ? [b.id, b.act.main] : [])), [["x1", "arrive"], ["x2", "arrive"]]);

// What the buttons send and say.
assert.deepEqual(statusBody("c-one", "b6", "arrive"), { clinicId: "c-one", appointmentId: "b6", status: "Checked In" });
assert.deepEqual(statusBody("c-one", "b8", "confirm"), { clinicId: "c-one", appointmentId: "b8", status: "Confirmed" });
assert.equal(statusToast("arrive", "Mona Adel", "Dr Ali", "en"), "Mona is in the waiting room · Dr Ali told");
assert.equal(statusToast("confirm", "Mona Adel", "", "en"), "Mona confirmed");
assert.equal(mainLabel("arrive", "ar"), "وصل");
const n = note("c9", "2026-12-18", null);
assert.deepEqual(answerBody("later", "c-one", n, "2026-12-19", "en"), { clinicId: "c-one", action: "reschedule", id: "c9", date: "2026-12-19", time: null, note: "Asked to be called later." });
assert.deepEqual(answerBody("noAnswer", "c-one", n, "2026-12-19", "en"), { clinicId: "c-one", action: "reschedule", id: "c9", date: "2026-12-19", time: null, note: "No answer." });
assert.deepEqual(answerBody("booked", "c-one", n, "2026-12-19", "en"), { clinicId: "c-one", action: "done", id: "c9", note: "Booked a visit." });
assert.deepEqual(answerBody("done", "c-one", n, "2026-12-19", "en"), { clinicId: "c-one", action: "done", id: "c9", note: "" });
assert.equal(answerToast("noAnswer", n, "en"), "No answer · moved to tomorrow");
assert.deepEqual(CALL_ANSWERS.map((a) => answerLabel(a, "en")), ["Booked", "Call later", "No answer", "Done"]);
assert.equal(dialable("+20 100 123-4567"), "+201001234567");
assert.equal(dialable("0100 123 4567"), "01001234567");
assert.equal(dialable(undefined), "");

// An empty day.
const empty = todoView([], [], now, "2026-12-18", "en");
assert.equal(empty.total, 0);
assert.equal(empty.lastTime, null);
assert.equal(empty.seats.length, 0);

// --- Calendar (part 3) --------------------------------------------------------------------------
{
  const team: cal.TeamMember[] = [
    { id: "st-sara", name: "Dr Sara", role: "Dentist", active: true },
    { id: "st-ali", name: "Dr Ali", role: "Dentist", active: true },
    { id: "st-own", name: "Dr Owner", role: "Owner", isDentist: true, active: true },
    { id: "st-boss", name: "Boss", role: "Owner", active: true },
    { id: "st-old", name: "Dr Gone", role: "Dentist", active: false },
    { id: "st-hoda", name: "Hoda", role: "Receptionist", active: true },
  ];
  const day = [
    { id: "a1", doctorId: "st-sara", doctor: "Dr Sara", patientName: "Mona Adel", time: "10:00 AM", duration: 45, status: "Confirmed", treatment: "Check-up" },
    { id: "a2", doctor: "Dr Ali", patientName: "Omar", time: "11:30 AM", status: "Scheduled" },
    { id: "a3", patientName: "Walk in", time: "07:00 PM", status: "Scheduled" },
    { id: "a4", doctorId: "st-sara", patientName: "Gone", time: "12:00 PM", status: "Cancelled" },
    { id: "a5", doctor: "Dr Hand", patientName: "Typed", time: "01:00 PM", status: "Scheduled" },
    { id: "a6", doctorId: "st-sara", patientName: "Late night", time: "10:30 PM", duration: 30, status: "Scheduled" },
  ];
  // Columns: dentists by name, an unknown dentist, then General. Cancelled bookings are off the grid.
  const cols = cal.columnsFor(team, day, "en");
  assert.deepEqual(cols.map((c) => c.id), ["st-ali", "st-own", "st-sara", "name:dr hand", "" ]);
  assert.equal(cols.at(-1)!.name, "General");
  assert.equal(cal.columnOf(day[1], team), "st-ali", "matched by name when there is no doctorId");
  assert.equal(cal.columnsFor([], [], "ar")[0].name, "عام", "an empty clinic still has a column to book in");
  // The drawn day: the clinic's hours, stretched to a late booking.
  const sched = parseClinicSchedule({ schedule: { start: "09:30", end: "21:00", slotDuration: "30", offDays: ["friday"] } });
  const b = cal.dayBounds(sched, day);
  assert.deepEqual(b, { start: 540, end: 1380 });
  assert.equal(cal.clock(615, "en"), "10:15 AM");
  assert.equal(cal.clock(0, "ar"), "12:00 ص");
  assert.equal(cal.hourLabels(b, "en")[0].t, "9 AM");
  // Blocks: Dr Sara's two (cancelled hidden), placed cal.PX (112) px an hour.
  const sara = cal.blocksFor(day, "st-sara", team, b, Date.now(), "en");
  assert.deepEqual(sara.map((x) => x.id), ["a1", "a6"]);
  assert.equal(sara[0].y, cal.PX + 1);
  assert.equal(sara[0].h, (45 / 60) * cal.PX - 2);
  // A half hour is tall enough for the name and the time on two lines.
  assert.ok((30 / 60) * cal.PX - 2 >= cal.COMPACT_H);
  assert.equal(sara[0].sub, "10:00 AM · Check-up");
  assert.equal(sara[0].kind, "ok");
  assert.equal(sara[1].kind, "no");
  assert.equal(sara[1].look.dashed, true);
  // All dentists = ONE column: every booking by time, side by side only when they share a time.
  {
    const busy = [
      ...day,
      { id: "m1", doctorId: "st-ali", patientName: "Same time", time: "10:00 AM", duration: 30, status: "Scheduled" },
      { id: "m2", doctorId: "st-own", patientName: "Overlap", time: "10:15 AM", duration: 30, status: "Scheduled" },
    ];
    const one = cal.mergedBlocks(busy, cal.columnsFor(team, busy, "en"), team, b, Date.now(), "en");
    assert.deepEqual(one.map((x) => x.id), ["a1", "m1", "m2", "a2", "a5", "a3", "a6"]);
    const at = (id: string) => one.find((x) => x.id === id)!;
    assert.deepEqual([at("a1").lane, at("m1").lane, at("m2").lane, at("a1").lanes], [0, 1, 2, 3]);
    assert.deepEqual([at("a2").lane, at("a2").lanes], [0, 1], "a booking alone takes the whole width");
    assert.equal(at("m1").sub, "10:00 AM · Dr Ali");
    assert.equal(at("a3").dentist, "", "no dentist: no name on it");
    // A free half hour books the first dentist free then.
    const free = cal.mergedFree(busy, cal.columnsFor(team, busy, "en"), team, b, false, 0, Date.now(), "en");
    assert.equal(free.find((f) => f.t === 600), undefined, "10:00: every dentist is busy");
    assert.equal(free.find((f) => f.t === 540)?.column, "st-ali");
  }
  assert.equal(cal.blockKind({ status: "In Chair", inChairAt: Date.now() }, Date.now()), "chair");
  assert.equal(cal.blockKind({ status: "Checked In" }, Date.now()), "waiting");
  assert.equal(cal.blockKind({ status: "Completed" }, Date.now()), "done");
  assert.equal(cal.movable("chair"), false);
  assert.equal(cal.movable("no"), true);
  // Free half-hours skip the booked ones; on today the past ones are marked.
  const free = cal.freeSlots(sara, b, true, 11 * 60 + 5);
  assert.ok(!free.some((s) => s.t === 600 || s.t === 630), "10:00 and 10:30 are Mona's (45 min)");
  assert.ok(free.some((s) => s.t === 660));
  assert.equal(free.find((s) => s.t === 540)!.past, true);
  assert.equal(free.find((s) => s.t === 660)!.past, false, "11:00 is still running at 11:05");
  // A held booking moves in quarter hours, inside the day.
  assert.equal(cal.snapMove(600, 45, cal.PX, b), 660);
  assert.equal(cal.snapMove(600, 45, cal.PX / 4, b), 615);
  assert.equal(cal.snapMove(600, 45, -9999, b), 540);
  assert.equal(cal.snapMove(600, 45, 99999, b), 1380 - 45);
  // The week runs Saturday to Friday.
  assert.deepEqual(cal.weekDays("2026-12-18"), ["2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"]);
  assert.equal(cal.weekStart("2026-12-19"), "2026-12-19");
  assert.equal(cal.shortWeekday("2026-12-19", "en"), "Sat");
  assert.equal(cal.dayLabel("2026-12-18", "2026-12-18", 6, "Dr Sara", "en"), "Friday 18 Dec · today · 6 bookings with Dr Sara");
  assert.equal(cal.dayLabel("2026-12-19", "2026-12-18", 1, null, "ar"), "السبت 19 ديسمبر · حجز واحد");
  // The week view: each day's bookings by time, all dentists or one.
  const dated = day.map((r, i) => ({ ...r, date: i % 2 ? "2026-12-15" : "2026-12-14" }));
  const wk = cal.weekAgenda(dated, cal.weekDays("2026-12-14"), team, null, Date.now(), "en");
  assert.equal(wk.length, 7);
  const withRows = wk.find((d) => d.items.length)!;
  assert.deepEqual(withRows.items.map((x) => x.at), [...withRows.items.map((x) => x.at)].sort((p, q) => p - q));
  assert.ok(withRows.items.every((x) => x.row.status !== "Cancelled"));
  const saraWeek = cal.weekAgenda(dated, cal.weekDays("2026-12-14"), team, "st-sara", Date.now(), "en").flatMap((d) => d.items.map((x) => x.id));
  assert.deepEqual(saraWeek.sort(), ["a1", "a6"]);
  assert.equal(cal.weekLabel("2026-12-12", "2026-12-18", 3, "en"), "12 – 18 Dec · 3 bookings");
  // Day chips: today, then open days (Friday off), and the booking's own day.
  const days = cal.bookingDays("2026-12-17", sched, null, 4);
  assert.deepEqual(days, ["2026-12-17", "2026-12-19", "2026-12-20", "2026-12-21"]);
  assert.equal(cal.bookingDays("2026-12-17", sched, "2026-12-01", 2)[0], "2026-12-01");
  assert.equal(cal.dayChipWord("2026-12-18", "2026-12-17", "ar"), "بكرة");
  // Time slots for 45 minutes with Dr Sara: anything overlapping Mona is taken; the past too.
  const groups = cal.slotGroups({ schedule: sched, rows: day, column: "st-sara", team, len: 45, exceptId: null, isToday: false, nowMin: 0, picked: 660, lang: "en" });
  assert.deepEqual(groups.map((g) => g.key), ["morning", "afternoon", "evening"]);
  const cells = groups.flatMap((g) => g.slots);
  assert.equal(cells[0].t, 570, "the clinic opens at 9:30");
  assert.equal(cells.find((c) => c.t === 570)!.taken, true, "9:30 + 45 min would run into Mona at 10:00");
  assert.equal(cells.find((c) => c.t === 600)!.taken, true);
  assert.equal(cells.find((c) => c.t === 690)!.taken, false, "Mona is gone by 10:45");
  assert.equal(cells.find((c) => c.t === 630)!.taken, true);
  assert.equal(cells.find((c) => c.t === 660)!.picked, true);
  assert.equal(cells.find((c) => c.t === 600)!.label, "10:00");
  // Editing Mona herself frees her own time; General is never taken.
  assert.equal(cal.slotGroups({ schedule: sched, rows: day, column: "st-sara", team, len: 45, exceptId: "a1", isToday: false, nowMin: 0, picked: null, lang: "en" }).flatMap((g) => g.slots).find((c) => c.t === 600)!.taken, false);
  assert.equal(cal.slotGroups({ schedule: sched, rows: day, column: "", team, len: 30, exceptId: null, isToday: true, nowMin: 600, picked: null, lang: "en" }).flatMap((g) => g.slots).find((c) => c.t === 630)!.taken, false);
  // Status chips.
  assert.equal(cal.deskStatusOf({ status: "Scheduled" }), "Booked");
  assert.equal(cal.deskStatusOf({ status: "Arrived" }), "Arrived");
  assert.equal(cal.deskStatusOf({ status: "In Chair" }), "In Chair");
  assert.equal(cal.deskStatusOf({ status: "Completed" }), "Left");
  assert.equal(cal.deskStatusOf({ status: "Rescheduled" }), null);
  assert.deepEqual(cal.deskStatusChoices("In Chair"), ["In Chair", "Done", "Left"]);
  assert.deepEqual(cal.deskStatusChoices("Left"), []);
  assert.equal(cal.deskStatusWord("No Show", "ar"), "مجاش");
  // What Book sends.
  const form: cal.BookForm = { patientId: "p1", newPatient: null, column: "st-sara", date: "2026-12-20", time: 930, len: 30, reason: "Check-up", patientKind: "old", workKind: "new", status: "Booked", note: " hi " };
  const create = cal.saveCalls(form, null, team, "key-12345678");
  assert.deepEqual(create, { book: { action: "create", patientId: "p1", doctorId: "st-sara", date: "2026-12-20", time: "15:30", duration: 30, treatment: "Check-up", patientKind: "old", workKind: "new", note: "hi", requestKey: "key-12345678" }, status: null });
  assert.deepEqual(cal.saveCalls({ ...form, column: "" }, null, team, "k") as cal.SaveCalls, { ...(create as cal.SaveCalls), book: { ...(create as cal.SaveCalls).book!, doctorId: null, requestKey: "k" } });
  assert.deepEqual(cal.saveCalls({ ...form, patientId: null }, null, team, "k"), { missing: "patient" });
  assert.deepEqual(cal.saveCalls({ ...form, time: null }, null, team, "k"), { missing: "time" });
  assert.deepEqual(cal.saveCalls({ ...form, patientId: null, newPatient: { name: " ", phone: "" } }, null, team, "k"), { missing: "name" });
  // A new booking may start Confirmed or Arrived (one status call after the booking), at a branch and room.
  const walkIn = cal.saveCalls({ ...form, status: "Arrived", branchId: "br-1", roomId: "rm-1" }, null, team, "k") as cal.SaveCalls;
  assert.deepEqual(walkIn.status, { status: "Checked In" });
  assert.equal(walkIn.book!.branchId, "br-1");
  assert.equal(walkIn.book!.roomId, "rm-1");
  assert.equal((cal.saveCalls(form, null, team, "k") as cal.SaveCalls).status, null);
  // In the chair: only the stage moves, the booking is not sent.
  const seated = { id: "a9", status: "In Chair", date: "2026-12-20", time: "09:30", doctorId: "st-sara", duration: 30, treatment: "Check-up" };
  assert.deepEqual(cal.saveCalls({ ...form, status: "Left", date: "2026-12-25" }, seated, team, "k"), { book: null, status: { status: "Completed" } });
  assert.deepEqual(cal.saveCalls({ ...form, status: "In Chair" }, seated, team, "k"), { book: null, status: null });
  // Moving a booking to another room.
  const roomed = { ...seated, status: "Scheduled", branchId: "br-1", roomId: "rm-1" };
  const moveRoom = cal.saveCalls({ ...form, time: 570, status: "Booked", branchId: "br-1", roomId: "rm-2" }, roomed, team, "k") as cal.SaveCalls;
  assert.equal(moveRoom.book!.roomId, "rm-2");
  assert.equal("branchId" in moveRoom.book!, false);
  const np = cal.saveCalls({ ...form, patientId: null, newPatient: { name: " Salma ", phone: "010" } }, null, team, "k") as cal.SaveCalls;
  assert.deepEqual(np.book!.newPatient, { name: "Salma", phone: "010" });
  // Editing: only what changed; Cancel through the booking, Confirmed / Arrived through the status door.
  const mona = { ...day[0], date: "2026-12-20" };
  const same: cal.BookForm = { ...form, column: "st-sara", date: "2026-12-20", time: 600, len: 45, reason: "Check-up", status: "Confirmed", note: "" };
  assert.deepEqual(cal.saveCalls(same, mona, team, "k"), { book: null, status: null });
  assert.deepEqual(cal.saveCalls({ ...same, time: 660, column: "" }, mona, team, "k"), { book: { action: "edit", appointmentId: "a1", time: "11:00", doctorId: null }, status: null });
  assert.deepEqual(cal.saveCalls({ ...same, status: "Cancelled" }, mona, team, "k"), { book: { action: "edit", appointmentId: "a1", status: "Cancelled" }, status: null });
  assert.deepEqual(cal.saveCalls({ ...same, status: "Arrived" }, mona, team, "k"), { book: null, status: { status: "Checked In" } });
  assert.deepEqual(cal.saveCalls({ ...same, patientKind: "new" }, mona, team, "k"), { book: { action: "edit", appointmentId: "a1", patientKind: "new" }, status: null });
  // Plan jobs (part 11): sent on a new booking when ticked; on an edit only when they changed.
  const job = { planId: "pl", optionId: "o", lineId: "ln", visit: 1, serviceName: "Root canal", teeth: [46], minutes: 60 };
  assert.deepEqual((cal.saveCalls({ ...form, planItems: [job] }, null, team, "k") as cal.SaveCalls).book!.planItems, [job]);
  assert.equal("planItems" in (cal.saveCalls({ ...form, planItems: [] }, null, team, "k") as cal.SaveCalls).book!, false);
  assert.deepEqual(cal.saveCalls({ ...same, planItems: [] }, mona, team, "k"), { book: null, status: null });
  assert.deepEqual(cal.saveCalls({ ...same, planItems: [job] }, mona, team, "k"), { book: { action: "edit", appointmentId: "a1", planItems: [job] }, status: null });
  assert.deepEqual(cal.saveCalls({ ...same, planItems: [job] }, { ...mona, planItems: [job] }, team, "k"), { book: null, status: null });
  // Insurance approval links: sent on a new booking when ticked; on an edit only when they changed ([] unlinks).
  const L = [{ claimId: "c1", claimLine: 1 }];
  assert.deepEqual((cal.saveCalls({ ...form, claimLinks: L }, null, team, "k") as cal.SaveCalls).book!.claimLinks, L);
  assert.equal("claimLinks" in (cal.saveCalls({ ...form, claimLinks: [] }, null, team, "k") as cal.SaveCalls).book!, false);
  assert.equal("claimLinks" in (cal.saveCalls({ ...form, patientId: null, newPatient: { name: "N", phone: "" }, claimLinks: L }, null, team, "k") as cal.SaveCalls).book!, false, "a new patient has no approval");
  assert.deepEqual(cal.saveCalls({ ...same, claimLinks: L }, mona, team, "k"), { book: { action: "edit", appointmentId: "a1", claimLinks: L }, status: null });
  assert.deepEqual(cal.saveCalls({ ...same, claimLinks: L }, { ...mona, claimLinks: L }, team, "k"), { book: null, status: null });
  assert.deepEqual(cal.saveCalls({ ...same, claimLinks: [] }, { ...mona, claimId: "c1", claimLine: 1 }, team, "k"), { book: { action: "edit", appointmentId: "a1", claimLinks: [] }, status: null }, "an old single link is unlinked too");
  // Toasts.
  assert.equal(cal.savedToast("new", "Mona", 600, "sent", form, "en"), "Mona booked · 10:00 AM · WhatsApp sent");
  assert.equal(cal.savedToast("new", "Mona", 600, "skipped", form, "en"), "Mona booked · 10:00 AM");
  assert.equal(cal.savedToast("edit", "Mona", 600, "none", { ...form, status: "Cancelled" }, "en"), "Booking cancelled");
  assert.equal(cal.moveToast(660, false, "en"), "Moved to 11:00 AM");
  assert.equal(cal.firstName("Mona Adel"), "Mona");
}

// --- Booking pop-up: Service, Payment, History (part 4) ----------------------------------------
{
  const L = (id: string, x: Record<string, unknown>) => ({ id, ...x });
  const rows = [
    L("c1", { type: "procedure", date: "2026-12-01", description: "Root canal (T: 26)", cost: 2000, doctorName: "Dr Ali" }),
    L("c2", { type: "procedure", date: "2026-12-10", description: "Filling (T: 14)", cost: 600, doctorName: "Dr Ali", appointmentId: "ap1" }),
    L("c3", { type: "procedure", date: "2026-12-11", description: "Crown", cost: 3000, insurerCovered: 2000, doctorName: "Dr Ali" }),
    L("c4", { type: "procedure", date: "2026-12-12", description: "Scaling", cost: 400, status: "deleted" }),
    L("c5", { type: "procedure", date: "2026-12-12", description: "Company check-up", cost: 500, payerId: "gasco" }),
    L("p1", { type: "payment", date: "2026-12-02", paid: 1500, method: "Cash", procedureId: "c1" }),
    L("p2", { type: "payment", date: "2026-12-12", paid: 2000, method: "Insurance", procedureId: "c3" }),
    L("o1", { type: "payment", date: "2026-12-12", paid: 999, orthoCaseId: "oc1" }),
  ];
  const owing = visit.owingOf(rows);
  // Root canal 500 left; filling 600; crown: the patient's part is 1000 (the insurer's 2000 is theirs);
  // the deleted scaling and the company row are not the patient's to pay.
  assert.deepEqual(owing.map((o) => [o.id, o.due]), [["c1", 500], ["c2", 600], ["c3", 1000]]);
  assert.equal(owing[0].service, "Root canal");
  assert.equal(owing[0].teeth, "26");
  assert.equal(owing[0].linked, 1500);

  const t = visit.totalsOf(rows);
  assert.equal(t.paid, 3500, "ortho money is the ortho case's");
  assert.ok(t.total >= 6100);

  // Service tab: the booking's own rows (linked, or same day + dentist with no booking).
  const svc = visit.visitServices(rows, { id: "ap1", date: "2026-12-10", doctorName: "Dr Ali" }, "en");
  assert.deepEqual(svc.map((s) => [s.id, s.tooth, s.tx, s.price]), [["c2", "14", "Filling", "600 EGP"]]);

  const base = { clinicId: "c-one", patient: { id: "pt1", name: "Mona Adel" }, owing, method: "Cash" as const, lang: "en" as const };
  // Nothing typed.
  assert.deepEqual(visit.payCall({ ...base, ticked: ["c1"], amount: "" }), { ok: false, warn: "Type the amount" });
  // One ticked, the money fits it: one row linked to it.
  const one = visit.payCall({ ...base, ticked: ["c1"], amount: "500" });
  assert.ok(one.ok);
  if (one.ok) {
    assert.equal(one.body.procedureId, "c1");
    assert.equal(one.body.category, "Treatment Payment");
    assert.equal(one.body.action, "create-payment");
    assert.equal(one.body.amount, 500);
    assert.equal(one.body.allocations, undefined);
  }
  // Two ticked, 800: oldest first — root canal 500, filling 300, one receipt.
  const two = visit.payCall({ ...base, ticked: ["c2", "c1"], amount: "800" });
  assert.ok(two.ok);
  if (two.ok) {
    assert.deepEqual(two.body.allocations, [
      { procedureId: "c1", amount: 500 },
      { procedureId: "c2", amount: 300 },
    ]);
    assert.equal(two.body.procedureId, null);
  }
  // More than the one ticked owes: the rest goes on account under the same receipt.
  const over = visit.payCall({ ...base, ticked: ["c1"], amount: "700" });
  assert.ok(over.ok);
  if (over.ok) assert.deepEqual(over.body.allocations, [{ procedureId: "c1", amount: 500 }, { procedureId: null, amount: 200 }]);
  assert.equal(visit.overLine(owing, ["c1"], "700", "en"), "200 EGP more goes on account");
  assert.equal(visit.overLine(owing, ["c1"], "500", "en"), "");
  // Nothing ticked: an advance on account.
  const adv = visit.payCall({ ...base, ticked: [], amount: "300" });
  assert.ok(adv.ok);
  if (adv.ok) {
    assert.equal(adv.body.category, "Advance Payment");
    assert.equal(adv.body.procedureId, null);
  }
  assert.equal(visit.tickedTotal(owing, ["c1", "c2"]), 1100);
  // Money on account: the box never asks for more than the patient owes in all.
  assert.equal(visit.startAmount(owing, ["c1", "c2"], 700), 700);
  assert.equal(visit.startAmount(owing, ["c1"], 5000), 500);
  assert.equal(visit.startAmount(owing, ["c1"], -200), 0);
  assert.equal(visit.creditLine(owing, 1500, "Mona", "en"), "Mona already has 600 EGP paid on account");
  assert.equal(visit.creditLine(owing, 2100, "Mona", "en"), "");

  // The receipt, from what was sent and what the website answered.
  if (two.ok) {
    const r = visit.receiptOf(two, owing, { id: "pay123", receiptNumber: "R-2026-0042", date: "2026-12-18" }, "2026-12-18");
    assert.equal(r.number, "R-2026-0042");
    assert.deepEqual(r.lines.map((l) => [l.service, l.amount]), [["Root canal", 500], ["Filling", 300]]);
    const text = visit.receiptText(r, { clinicName: "Alpha", patientName: "Mona Adel", lang: "en" });
    assert.ok(text.includes("Receipt no: R-2026-0042"));
    assert.ok(text.includes("• Root canal (tooth 26): ‎500 EGP"));
    assert.ok(text.includes("Date: 18/12/2026"));
    const ar = visit.receiptText(r, { clinicName: "ألفا", patientName: "منى", lang: "ar" });
    assert.ok(ar.includes("التاريخ: ١٨/١٢/٢٠٢٦"));
    const html = visit.receiptHtml(r, { clinicName: "A<b>", patientName: "Mona", takenBy: "Hoda", lang: "en" });
    assert.ok(html.includes("A&lt;b&gt;") && html.includes("Taken by Hoda"));
  }

  // History: bookings and payments, newest first.
  const hist = visit.historyOf(
    [
      { id: "b1", date: "2026-12-01", time: "10:00 AM", treatment: "Root canal", status: "Completed", doctorName: "Dr Ali" },
      { id: "b2", date: "2026-12-20", time: "11:00 AM", treatment: "Check-up", status: "Scheduled", doctorName: "Dr Ali" },
      { id: "b3", date: "2026-12-05", time: "09:00 AM", treatment: "Filling", status: "No Show" },
    ],
    rows,
    "2026-12-18",
    "en",
  );
  assert.equal(hist[0].key, "b:b2");
  assert.equal(hist[0].what, "Check-up · Booked");
  assert.equal(hist[0].dot, "#FACC15");
  assert.ok(hist.some((h) => h.what === "Filling · No-show"));
  assert.ok(hist.some((h) => h.what === "Paid 1,500 EGP · Cash"));
  assert.ok(!hist.some((h) => h.what.includes("999")), "ortho money stays on the ortho tab");
  const grouped = visit.historyOf([], [L("g1", { type: "payment", date: "2026-12-18", paid: 800, method: "Cash", receiptGroupId: "rg" }), L("g2", { type: "payment", date: "2026-12-18", paid: 700, method: "Cash", receiptGroupId: "rg" })], "2026-12-18", "en");
  assert.deepEqual(grouped.map((h) => h.what), ["Paid 1,500 EGP · Cash"], "one receipt, one line");
  assert.equal(visit.shortDate("2026-12-18", "2026-12-18", "ar"), "النهارده");
  assert.equal(visit.shortDate("2025-03-02", "2026-12-18", "en"), "2 Mar 2025");
  assert.equal(visit.methodWord("InstaPay", "ar"), "إنستاباي");
}

// --- part 5: the Patients page -------------------------------------------------------------------
{
  const now = Date.parse("2026-12-18T10:00:00Z");
  const P = (id: string, o: Partial<pats.ListPatient> = {}): pats.ListPatient => ({ id, name: id, phone: "", alerts: [], fileId: "", createdMs: 0, insured: false, ...o });
  const all = [
    P("mona", { name: "Mona Adel", phone: "+201001234567", fileId: "PT-1043", alerts: ["Allergy: Penicillin"] }),
    P("omar", { name: "Omar Hassan", phone: "01112223333", insured: true, createdMs: now - 2 * 86400000 }),
    P("laila", { name: "Laila Samir", phone: "", createdMs: now - 30 * 86400000 }),
  ];
  const t = (s: string) => ({ "10:30 AM": 630, "09:00 AM": 540 })[s] ?? 9999;
  const today = pats.todayMap([
    { patientId: "omar", time: "10:30 AM", status: "Scheduled" },
    { patientId: "mona", time: "09:00 AM", status: "Confirmed" },
    { patientId: "laila", time: "09:00 AM", status: "Cancelled" },
    { patientId: "omar", time: "09:00 AM", status: "Rescheduled" },
  ], t);
  assert.deepEqual([...today.entries()].sort(), [["mona", "09:00 AM"], ["omar", "10:30 AM"]], "cancelled and moved bookings are not today's");
  const owes = pats.owesMap([{ patientId: "mona", items: [{ left: 500 }, { left: 250.5 }] }, { patientId: "x", items: [] }, null]);
  assert.deepEqual([...owes], [["mona", 750.5]]);
  const f: pats.Facts = { today, owes, nowMs: now };
  assert.deepEqual(pats.shownPatients(all, "today", "", f, t).map((p) => p.id), ["mona", "omar"], "today's by their time");
  assert.deepEqual(pats.shownPatients(all, "owes", "", f, t).map((p) => p.id), ["mona"]);
  assert.deepEqual(pats.shownPatients(all, "ins", "", f, t).map((p) => p.id), ["omar"]);
  assert.deepEqual(pats.shownPatients(all, "new", "", f, t).map((p) => p.id), ["omar"], "a month-old file is not new this week");
  assert.equal(pats.chipCount(all, "all", f), 3);
  // Search: name, phone (any part, with or without the code), file number with or without PT-.
  assert.deepEqual(pats.shownPatients(all, "all", "1043", f, t).map((p) => p.id), ["mona"]);
  assert.deepEqual(pats.shownPatients(all, "all", "pt-1043", f, t).map((p) => p.id), ["mona"]);
  assert.deepEqual(pats.shownPatients(all, "all", "0100123", f, t).map((p) => p.id), ["mona"]);
  assert.deepEqual(pats.shownPatients(all, "all", "laila", f, t).map((p) => p.id), ["laila"]);
  const tags = pats.tagsOf(all[0], f, "en", (n) => `${n} EGP`).map((x) => x.text);
  assert.deepEqual(tags, ["! Allergy: Penicillin", "Owes 750.5 EGP", "Today 09:00 AM"]);
  assert.deepEqual(pats.tagsOf(all[1], f, "ar", String).map((x) => x.text), ["النهارده 10:30 AM", "تأمين", "جديد"]);
  assert.equal(pats.headLine(3, 2, "en"), "3 patients · 2 booked today");
  // Next visit: the nearest one still on, from today.
  const nv = pats.nextVisit([
    { id: "1", date: "2026-12-10", time: "09:00 AM", status: "Scheduled" },
    { id: "2", date: "2026-12-25", time: "10:30 AM", status: "Scheduled" },
    { id: "3", date: "2026-12-20", time: "10:30 AM", status: "Cancelled" },
    { id: "4", date: "2026-12-25", time: "09:00 AM", status: "Confirmed" },
  ], "2026-12-18", t);
  assert.equal(nv?.id, "4");
  assert.equal(pats.waDigits("0100 123 4567"), "201001234567");
  assert.equal(pats.waDigits("+20 100 123 4567"), "201001234567");
  // New patient form.
  assert.deepEqual(pats.sameNumber(all, "0100 123 4567"), { id: "mona", name: "Mona Adel" }, "the same mobile typed without the code");
  assert.equal(pats.sameNumber(all, "0100"), null, "a half-typed number warns about nobody");
  const form = { ...pats.EMPTY_FORM, name: "Hana", phone: "01003334444" };
  assert.equal(pats.formProblem({ ...form, name: " " }, 2026, "en"), "Type the patient's name.");
  assert.equal(pats.formProblem({ ...form, phone: "" }, 2026, "ar"), "اكتب رقم الموبايل.");
  assert.equal(pats.formProblem({ ...form, birthYear: "1890" }, 2026, "en"), "That birth year does not look right.");
  assert.equal(pats.formProblem({ ...form, birthYear: "1996" }, 2026, "en"), "");
  assert.deepEqual(pats.createBody("c1", { ...form, gender: "", birthYear: "1996", referral: "Google" }, "k1", false), { clinicId: "c1", name: "Hana", phone: "01003334444", gender: "Male", birthYear: 1996, referral: "Google", allowDuplicate: false, requestKey: "k1" });
  assert.equal(pats.nextFileId(1043), "PT-1044");
  assert.equal(pats.nextFileId(undefined), "PT-1000");
  // The server's side of it (lib/deskPatient): what is stored, never an undefined value.
  const parsed = parseNewPatientBody({ clinicId: "c1", name: " Hana ", phone: "0100 333 4444", gender: "Female", birthYear: "1996", payerId: "axa", memberNumber: " A1 ", requestKey: "abcdefgh1" }, 2026);
  assert.ok(parsed.ok);
  if (parsed.ok) {
    const d = newPatientDoc(parsed.input, "PT-1000", 2026);
    assert.equal(d.phone, "+201003334444");
    assert.equal(d.age, 30);
    assert.deepEqual(d.insurance, { axa: { memberNumber: "A1" } });
    assert.equal(d.gender, "Female");
    for (const [k, v] of Object.entries(d)) assert.notEqual(v, undefined, `${k} must not be undefined`);
  }
  assert.equal((parseNewPatientBody({ clinicId: "c1", name: "X", phone: "01003334444", requestKey: "short" }, 2026) as { reason: string }).reason, "badKey");
  assert.equal((parseNewPatientBody({ clinicId: "c1", name: "X", phone: "01003334444", payerId: "Bad Id!", requestKey: "abcdefgh1" }, 2026) as { reason: string }).reason, "badPayer");
}

// --- part 6: the Money page ------------------------------------------------------------------------
{
  const R = (id: string, o: Record<string, unknown>, atMs = 0) => ({ id, atMs, ...o });
  const at = (h: number, m = 0) => new Date(2026, 11, 18, h, m).getTime();
  const moves = cash.movesOf([
    R("p1", { type: "payment", patientName: "Mona Adel", patientId: "pt-p1", paid: 800, method: "Cash", receiptGroupId: "rg1", addedBy: "Hoda" }, at(10, 5)),
    R("p2", { type: "payment", patientName: "Mona Adel", patientId: "pt-p1", paid: 700, method: "Cash", receiptGroupId: "rg1", addedBy: "Hoda" }, at(10, 5)),
    R("p3", { type: "payment", patientName: "Karim", paid: 300, method: "InstaPay", addedBy: "Hoda" }, at(11, 30)),
    R("p4", { type: "payment", patientName: "AXA", paid: 5000, method: "Insurance" }, at(12)),
    R("e1", { type: "expense", category: "Supplies", description: "Gloves", cost: 250, amount: 250, method: "Cash", addedBy: "Hoda" }, at(12, 15)),
    R("e2", { type: "expense", category: "Lab", description: "No Description", cost: 900, method: "Card", status: "deleted" }, at(13)),
    R("x1", { type: "procedure", cost: 2500 }, at(9)),
  ], "en");
  assert.deepEqual(moves.map((m) => [m.kind, m.title, m.amount]), [["exp", "Supplies · Gloves", 250], ["pay", "Karim", 300], ["pay", "Mona Adel", 1500]], "newest first; one receipt one line; no insurer money, deleted rows or charges");
  assert.equal(moves[0].sub, "Expense · from drawer · 12:15 PM · Hoda");
  assert.equal(cash.movesOf([R("p", { type: "payment", patientName: "م", paid: 1, method: "Card" }, at(9))], "ar")[0].sub, "فيزا · 9:00 ص");
  assert.deepEqual(cash.readSummary({ cashIn: 1800, cashOut: 250, cardIn: 0, instapayIn: 300, expectedCash: 1550 }).expectedCash, 1550);
  assert.deepEqual(cash.boxes(cash.EMPTY_SUMMARY, "ar").map((b) => b.label), ["فيزا", "إنستاباي", "كاش دخل", "اتصرف"]);
  // Who owes: one line a patient, biggest first.
  const debtors = cash.debtorsOf([
    { patientId: "a", name: "Ali", phone: "+201001112222", items: [{ left: 200, date: "2026-11-02" }] },
    { patientId: "b", name: "Badr", phone: "", items: [{ left: 500, date: "2026-12-01" }, { left: 250, date: "2026-10-05" }] },
    { patientId: "c", name: "Cyrine", items: [{ left: 0 }] },
  ]);
  assert.deepEqual(debtors.map((d) => [d.patientId, d.amount, d.since]), [["b", 750, "2026-10-05"], ["a", 200, "2026-11-02"]]);
  assert.match(cash.remindText({ name: "Badr Salem", amount: 750 }, "Alpha Dental", "en"), /^Hello Badr, this is Alpha Dental\. .*750 EGP/);
  assert.match(cash.remindText({ name: "بدر", amount: 750 }, "ألفا", "ar"), /^أهلاً بدر، معاك ألفا/);
  // Expense form.
  assert.equal(cash.expenseProblem(cash.EMPTY_EXPENSE, "en"), "Choose what it was for.");
  assert.equal(cash.expenseProblem({ ...cash.EMPTY_EXPENSE, category: "Lab", amount: "abc" }, "ar"), "اكتب المبلغ.");
  assert.equal(cash.amountOf("١٬٢٥٠".replace("٬", "")), 1250);
  assert.equal(cash.amountOf("1,250.5"), 1250.5);
  assert.deepEqual(cash.expenseBody("c1", { category: "Supplies", note: " Gloves ", from: "Card", amount: "250" }), { action: "create-entry", clinicId: "c1", type: "expense", amount: 250, description: "Gloves", category: "Supplies", method: "Card" });
  assert.equal((cash.expenseBody("c1", { category: "Lab", note: "", from: "Drawer", amount: "90" }) as { method: string }).method, "Cash");
  // Close the day.
  const notes = { ...cash.EMPTY_NOTES, "200": 7, "50": 1, "5": 2 };
  assert.equal(cash.notesSum(notes), 1460);
  assert.equal(cash.countedOf("", notes), 1460);
  assert.equal(cash.countedOf("1500", notes), 1500, "a typed total wins");
  assert.equal(cash.countedOf("", cash.EMPTY_NOTES), null);
  assert.deepEqual(cash.diffWord(1500, 1550, "en"), { text: "50 EGP short", ok: false });
  assert.deepEqual(cash.diffWord(1550, 1550, "ar"), { text: "مظبوط", ok: true });
  assert.deepEqual(cash.closeBody("c1", "2026-12-18", 1460, 1550, "Counting mistake", notes), { action: "close", clinicId: "c1", date: "2026-12-18", countedCash: 1460, expectedCash: 1550, reason: "Counting mistake", notes });
  assert.deepEqual(cash.closeBody("c1", "2026-12-18", 1550, 1550, " ", null), { action: "close", clinicId: "c1", date: "2026-12-18", countedCash: 1550, expectedCash: 1550 });
  assert.equal(cash.closeRefusal("numbers-changed", "en"), "New money came in meanwhile. Count again.");
}

// --- part 7: Chats ------------------------------------------------------------------------------------
{
  const NOW = new Date("2026-12-18T12:00:00").getTime();
  const m = 60_000;
  const list: chats.Chat[] = [
    { id: "201001", patientName: "Mona Adel", phone: "+201002457781", lastAt: NOW - 4 * m, unreadCount: 2, needsHuman: true, channel: "meta", lastInboundAt: NOW - 4 * m },
    { id: "201002", waName: "Ahmed Gamal", phone: "+201112223333", lastAt: NOW - 12 * m, unreadCount: 1, lastDirection: "out", lastAuthor: "bot", lastText: "Hi" },
    { id: "201003", patientName: "Karim", phone: "+201114502266", lastAt: NOW - 120 * m, assignedTo: "u-hoda", assignedName: "Hoda", botPaused: true, botPausedManual: true },
    { id: "201004", patientName: "Old", lastAt: NOW - 5 * m, archived: true },
    { id: "play_u-hoda", lastAt: NOW - m },
    { id: "201005", staffLine: true, lastAt: NOW - m },
    { id: "201006", patientName: "Never spoke" },
  ];
  assert.deepEqual(chats.shownChats(list, "all", "", "u-hoda").map((c) => c.id), ["201001", "201002", "201003"]);
  // The bot already answered Ahmed (its line is last): not unread for the desk, though nobody opened it.
  assert.deepEqual(chats.shownChats(list, "unread", "", "u-hoda").map((c) => c.id), ["201001"]);
  assert.equal(chats.waitsForReading(list[1]), false);
  assert.equal(chats.waitsForReading({ id: "a", unreadCount: 3, lastDirection: "in" }), true);
  assert.equal(chats.waitsForReading({ id: "b", unreadCount: 1, lastDirection: "out", needsHuman: true }), true);
  assert.equal(chats.waitsForReading({ id: "c", unreadCount: 0, lastDirection: "in" }), false);
  assert.equal(chats.unreadTotal(list), 2);
  assert.deepEqual(chats.shownChats(list, "needs", "", "u-hoda").map((c) => c.id), ["201001"]);
  assert.deepEqual(chats.shownChats(list, "mine", "", "u-hoda").map((c) => c.id), ["201003"]);
  assert.deepEqual(chats.shownChats(list, "mine", "", "").map((c) => c.id), []);
  // The number as the desk says it finds the stored +20 number.
  assert.deepEqual(chats.shownChats(list, "all", "0111 450", "u-hoda").map((c) => c.id), ["201003"]);
  assert.deepEqual(chats.shownChats(list, "all", "ahmed", "u-hoda").map((c) => c.id), ["201002"]);
  assert.equal(chats.chipCountChats(list, "unread", "u-hoda"), 1);
  assert.equal(chats.chatName(list[1], "en"), "Ahmed Gamal");
  assert.equal(chats.chatName({ id: "x" }, "en"), "Hidden number");
  assert.equal(chats.previewOf(list[1], "en"), "Bot: Hi");
  assert.equal(chats.previewOf({ id: "x", lastText: "Hello", lastDirection: "out", lastAuthor: "staff" }, "ar"), "إنت: Hello");
  assert.deepEqual(chats.chatTags(list[2], NOW, "en").map((t) => t.text), ["Bot off", "Hoda"]);
  assert.deepEqual(chats.chatTags(list[0], NOW, "en").map((t) => t.text), ["Needs you"]);
  assert.equal(chats.whenWord(NOW - 4 * m, NOW, "en"), "11:56 AM");
  assert.equal(chats.whenWord(NOW - 24 * 60 * m, NOW, "en"), "Yesterday");
  assert.equal(chats.whenWord(new Date("2026-12-04T10:00:00").getTime(), NOW, "en"), "4 Dec");

  // Lines: mixed time kinds, day breaks, ticks.
  const ts = { toMillis: () => NOW - 30 * m };
  const l1 = chats.lineOf("a", { direction: "in", author: "patient", text: "Hi", at: ts });
  const l2 = chats.lineOf("b", { direction: "out", author: "bot", text: "Hello", at: NOW - 29 * m, status: "read" });
  const l0 = chats.lineOf("c", { direction: "in", text: "Old", at: NOW - 2 * 24 * 60 * m, mime: "image/jpeg", mediaUrl: "u" });
  assert.equal(l1.at, NOW - 30 * m);
  assert.equal(l1.author, "patient");
  assert.equal(chats.authorWord(l2, "en"), "Bot");
  assert.equal(chats.authorWord(l1, "en"), "");
  assert.deepEqual(chats.tickOf("read"), { mark: "✓✓", color: "#0EA5E9" });
  assert.equal(chats.tickOf(""), null);
  assert.equal(chats.mediaWord(l0, "en"), "📷 Photo");
  const groups = chats.dayGroups([l2, l0, l1], NOW, "en");
  assert.deepEqual(groups.map((g) => [g.day, g.lines.map((l) => l.id)]), [["16 Dec", ["c"]], ["Today", ["a", "b"]]]);

  // The box: Meta's 24 hours, a hidden number, an opt-out; the other gateway always sends.
  assert.deepEqual(chats.boxState(list[0], NOW, "en"), { blocked: false, why: "", template: false });
  assert.equal(chats.boxState({ id: "x", channel: "meta", lastInboundAt: NOW - 25 * 60 * m }, NOW, "en").template, true);
  assert.equal(chats.boxState({ id: "x", channel: "wapilot", lastInboundAt: NOW - 25 * 60 * m }, NOW, "en").blocked, false);
  assert.equal(chats.boxState({ id: "lid_1", channel: "meta" }, NOW, "en").blocked, true);
  assert.equal(chats.boxState({ id: "x", optedOut: true }, NOW, "en").template, false);

  // The bot: off by hand, handed over, a staff reply's minutes, or nothing.
  assert.equal(chats.botQuiet(list[2], [], NOW, chats.DEFAULT_CLAIM_MS), true);
  assert.equal(chats.botQuiet(list[0], [], NOW, chats.DEFAULT_CLAIM_MS), true);
  assert.equal(chats.botQuiet({ id: "x", humanActiveAtMs: NOW - 5 * m }, [], NOW, chats.DEFAULT_CLAIM_MS), true);
  assert.equal(chats.botQuiet({ id: "x", humanActiveAtMs: NOW - 20 * m }, [], NOW, chats.DEFAULT_CLAIM_MS), false);
  assert.equal(chats.botQuiet(list[1], [], NOW, chats.DEFAULT_CLAIM_MS), false);
  // An old pause without the hand flag lapses after 12 hours, as the bot reads it.
  assert.equal(chats.botQuiet({ id: "x", botPaused: true, botPausedAtMs: NOW - 13 * 60 * m }, [], NOW, chats.DEFAULT_CLAIM_MS), false);

  // Ready answers and the reply body.
  const ready = chats.readyAnswers({ consultation: "300 EGP", parking: " " }, [{ id: "q1", title: "Hi", text: "Hello {name}" }, { id: "q2", title: "Empty", text: " " }], "en");
  assert.deepEqual(ready.map((r) => r.title), ["Consultation", "Hi"]);
  assert.equal(chats.fillReady("Good morning {name}, welcome", "Mona Adel"), "Good morning Mona, welcome");
  assert.equal(chats.fillReady("Hi {name}!", ""), "Hi !");
  assert.deepEqual(chats.replyBody("c-one", list[0], { text: "Hi" }), { clinicId: "c-one", phone: "+201002457781", patientId: "", patientName: "Mona Adel", text: "Hi" });
}

// --- part 8: Recalls ----------------------------------------------------------------------------------
{
  const got = rec.readRecalls({
    months: 6,
    includesMoney: false,
    groups: {
      checkup: [{ patientId: "p1", name: "Mona Adel", phone: "+201002457781", group: "checkup", whatsappOptOut: false, detail: { lastVisitDate: "2026-05-01", daysOverdue: 47 }, answer: { outcome: "no_answer", tries: 2, atMs: 1, byName: "Hoda" } }],
      plan: [{ patientId: "p2", name: "Karim", phone: "", group: "plan", detail: { planTitle: "Crowns", planTotal: 9000 } }, { name: "no id" }],
      missed: [],
    },
  });
  assert.deepEqual(Object.keys(got.groups), ["checkup", "plan", "missed"]);
  assert.equal(got.groups.plan?.length, 1);
  assert.equal(got.includesMoney, false);
  const mona = got.groups.checkup![0];
  assert.equal(rec.detailLine(mona, "2026-12-18", "en", false), "Last visit 1 May · 47 days overdue");
  assert.equal(rec.detailLine(mona, "2026-12-18", "ar", false), "آخر زيارة 1 مايو · متأخر 47 يوم");
  assert.equal(rec.answerLine(mona, "en"), "No answer ×2 · Hoda");
  const karim = got.groups.plan![0];
  assert.equal(rec.detailLine(karim, "2026-12-18", "en", false), "Crowns");
  assert.equal(rec.detailLine(karim, "2026-12-18", "en", true), "Crowns · 9,000 EGP");
  const missed: rec.RecallCard = { patientId: "p3", name: "S", phone: "", whatsappOptOut: false, group: "missed", detail: { missedDate: "2025-12-01", missedStatus: "Cancelled" } };
  assert.equal(rec.detailLine(missed, "2026-12-18", "en", false), "Cancelled the visit on 1 Dec 2025");
  const owes: rec.RecallCard = { ...missed, group: "owes", detail: { balance: 1250.4 } };
  assert.equal(rec.detailLine(owes, "2026-12-18", "en", true), "Owes 1,250 EGP");
  assert.equal(rec.readRecalls(null).months, 6);

  const NOW = Date.parse("2026-12-18T08:00:00Z");
  assert.equal(rec.laterUntil("hour", "2026-12-18", NOW), NOW + 3600_000);
  // 10 AM Cairo (UTC+2 in December) the next day and a week on.
  assert.equal(new Date(rec.laterUntil("tomorrow", "2026-12-18", NOW)).toISOString(), "2026-12-19T08:00:00.000Z");
  assert.equal(new Date(rec.laterUntil("week", "2026-12-18", NOW)).toISOString(), "2026-12-25T08:00:00.000Z");

  assert.deepEqual(rec.outcomeBody("c1", mona, "no_answer"), { clinicId: "c1", patientId: "p1", group: "checkup", outcome: "no_answer" });
  assert.deepEqual(rec.outcomeBody("c1", mona, "call_later", { laterUntilMs: 5 }), { clinicId: "c1", patientId: "p1", group: "checkup", outcome: "call_later", laterUntilMs: 5 });
  assert.deepEqual(rec.outcomeBody("c1", mona, "not_interested", { reason: "  Too expensive " }), { clinicId: "c1", patientId: "p1", group: "checkup", outcome: "not_interested", reason: "Too expensive" });
  assert.deepEqual(rec.outcomeBody("c1", mona, "not_interested", { reason: " " }), { clinicId: "c1", patientId: "p1", group: "checkup", outcome: "not_interested" });
  assert.deepEqual(rec.undoBody("c1", mona), { clinicId: "c1", patientId: "p1", group: "checkup", undo: true });
  assert.match(rec.recallText(mona, "Alpha Dental", "en"), /^Hello Mona, this is Alpha Dental\. Your regular check-up is due/);
  assert.match(rec.recallText(karim, "", "ar"), /^أهلاً Karim، معاك العيادة/);
}

// --- part 9: Lab ----------------------------------------------------------------------------------------
{
  const today = "2026-12-18";
  const base = { code: "MAD-0001", codeNumber: 1, patientId: "pt-1", patientName: "Mona Adel", doctorName: "Dr Ali", workType: "zirconia", teeth: [26], agreedPrice: 0, needsTryIn: false, labId: "", labName: "", status: "at_lab" };
  const cases = [
    toLabCase("c1", { ...base, status: "requested" }),
    toLabCase("c2", { ...base, code: "MAD-0002", codeNumber: 2, status: "at_lab", labId: "lab-1", labName: "Smile Lab", dueDate: "2026-12-25" }),
    toLabCase("c3", { ...base, code: "MAD-0003", codeNumber: 3, status: "at_lab", labId: "lab-1", labName: "Smile Lab", dueDate: "2026-12-15" }),
    toLabCase("c4", { ...base, code: "MAD-0004", codeNumber: 4, status: "back", labName: "Smile Lab" }),
    toLabCase("c5", { ...base, code: "MAD-0005", codeNumber: 5, status: "fitted" }),
    toLabCase("c6", { ...base, code: "MAD-0006", codeNumber: 6, status: "returned_to_lab", dueDate: "2026-12-18", needsTryIn: true }),
  ];
  const ctx = { numbering: "fdi" as const, lang: "en" as const, today };
  const n = deskLab.labCounts(cases, today);
  assert.deepEqual(n, { send: 1, at: 3, back: 1, late: 1 });
  assert.equal(deskLab.headLine(n, "en"), "1 late at the lab");
  assert.equal(deskLab.headLine({ send: 0, at: 0, back: 2, late: 0 }, "en"), "2 back · call the patient");
  const at = deskLab.deskCases(cases, "at", ctx);
  assert.deepEqual(at.map((r) => r.id), ["c3", "c6", "c2"]);
  assert.equal(at[0].late, true);
  assert.match(at[0].when, /^Late · was due/);
  assert.equal(at[1].when, "Due back today");
  assert.equal(at[1].tryIn, true);
  assert.match(at[2].when, /^Due back/);
  assert.match(at[2].sub, /Smile Lab · Dr Ali · MAD-0002$/);
  assert.equal(deskLab.deskCases(cases, "send", ctx)[0].when, "Dentist's order");
  assert.equal(deskLab.deskCases(cases, "back", ctx)[0].when, "Ready to fit");

  const labs = [{ id: "lab-1", name: "Smile Lab", phone: "0100", turnaroundDays: 5, prices: { zirconia: 1800 } }, { id: "lab-2", name: "Cairo Lab", whatsapp: "0111" }];
  assert.equal(deskLab.defaultDue(labs[0], today), "2026-12-23");
  assert.equal(deskLab.defaultDue(null, today), "2026-12-25");
  const [update, advance] = deskLab.sendBodies("c-one", cases[0], labs[0], "2026-12-23", today);
  assert.deepEqual(update, { clinicId: "c-one", action: "update", caseId: "c1", patch: { labId: "lab-1", labName: "Smile Lab", dueDate: "2026-12-23", agreedPrice: 1800 } });
  assert.deepEqual(advance, { clinicId: "c-one", action: "advance", caseId: "c1", next: "at_lab", date: today });
  // No agreed price with that lab: no price is sent.
  assert.equal("agreedPrice" in (deskLab.sendBodies("c-one", cases[0], labs[1], "2026-12-23", today)[0].patch as object), false);
  assert.deepEqual(deskLab.advanceBody("c-one", "c4", "fitted", today), { clinicId: "c-one", action: "advance", caseId: "c4", next: "fitted", date: today });
  assert.equal(deskLab.advanceToast("back", "Mona", "en"), "Back at the clinic · call Mona");
  assert.equal(deskLab.labNumber(labs, { labId: "lab-1", labName: "" }), "0100");
  assert.equal(deskLab.labNumber(labs, { labId: "", labName: "Cairo Lab" }), "0111");
  assert.equal(deskLab.labNumber(labs, { labId: "x", labName: "y" }), "");
}

// --- part 10: alerts and "Call the desk" -------------------------------------------------------------
{
  assert.equal(alerts.deskAlertPath({ screen: "chats" }), "/chats");
  assert.equal(alerts.deskAlertPath({ screen: "day" }), "/calendar");
  assert.equal(alerts.deskAlertPath({ screen: "lab" }), "/lab");
  assert.equal(alerts.deskAlertPath({ screen: "settings" }), "/");
  assert.equal(alerts.deskAlertPath(null), "/");
  // A message alert opens its chat; a strange id is dropped, not passed on.
  assert.equal(alerts.deskAlertPath({ screen: "chats", chatId: "201001", __id: "n-1" }), "/chats?chat=201001&tap=n-1");
  assert.equal(alerts.deskAlertPath({ screen: "chats", chatId: "fb_123" }), "/chats?chat=fb_123");
  assert.equal(alerts.deskAlertPath({ screen: "chats", chatId: "../x?y" }), "/chats");
  assert.equal(alerts.deskAlertPath({ screen: "lab", chatId: "201001" }), "/lab");
  // Phone alert switches: off mutes the whole group, on clears it; every id is a real alert.
  const rows0 = alerts.deskAlertRows([], "en");
  assert.ok(rows0.every((r) => r.on));
  const offChats = alerts.toggleDeskGroup([], "chats");
  assert.ok(offChats.includes("botHandedOff") && offChats.includes("patientWaitingReply"));
  assert.equal(alerts.deskAlertRows(offChats, "en").find((r) => r.id === "chats")?.on, false);
  assert.deepEqual(alerts.toggleDeskGroup([...offChats, "x"], "chats"), ["x"]);
  for (const g of alerts.DESK_ALERT_GROUPS) for (const id of g.events) assert.ok(notifyEvent(id), `desk alert group ${g.id}: unknown alert ${id}`);
  assert.equal(notifyEvent("whatsappNewMessage")?.bell, false);
  assert.equal(alerts.summonTitle("Dr Ali", "en"), "Dr Ali is calling you");
  assert.equal(alerts.summonTitle(" ", "ar"), "الدكتور بيطلبك");
  assert.equal(alerts.summonAgo(0, 1000, "en"), "Just now");
  assert.equal(alerts.summonAgo(1000, 1000 + 3 * 60000, "en"), "3 min ago");
  const people = alerts.deskPeople(
    [
      { id: "s1", data: { role: "Assistant", name: "Amr", uid: "u1" } },
      { id: "s2", data: { role: "Receptionist", name: "Hoda" } },
      { id: "s3", data: { role: "Receptionist", name: "Aya", uid: "u3", status: "Inactive" } },
      { id: "s4", data: { role: "Dentist", name: "Dr Ali", uid: "u4" } },
      { id: "s5", data: { role: "Receptionist", name: "No login" } },
    ],
    new Map([["s2", "u2"]]),
  );
  assert.deepEqual(people.map((p) => p.name), ["Hoda", "Amr"]);
  assert.equal(people[0].uid, "u2");
}

// --- part 11: agreed plan work in the booking pop-up ------------------------------------------------
{
  const today = "2026-12-18";
  const line = (id: string, name: string, teeth: number[], over: Record<string, unknown> = {}) => blankLine({ id, serviceId: "sv-" + id, serviceName: name, teeth, unitPrice: 1000, ...over });
  const plan = { id: "pl", data: { patientId: "p1", ...planWritePayload({ planVersion: 2, title: "Lower right", planStatus: "active", dentistId: "s", dentistName: "Dr", planDiscount: { value: 0, mode: "pct" }, chosenOptionId: "o", options: [{ ...blankOption(0, ""), id: "o", lines: [line("rct", "Root canal", [46], { visits: 2, waitDays: 7, minutes: 60 }), line("fill", "Filling", [47], { minutes: 30 })] }] }) } };
  const draft = { id: "pd", data: { ...plan.data, planStatus: "draft" } };
  const offer = agreed.agreedOffer([plan, draft], [], [], today, null);
  assert.ok(offer.length >= 1);
  assert.equal(offer[0].preTicked, true);
  assert.equal(agreed.groupTitle(offer[0], "en"), "Lower right · visit 1");
  const first = agreed.firstTicks(offer, null);
  assert.ok(first.some((i) => i.lineId === "rct" && i.visit === 1));
  // Booked in a live appointment: no longer offered; that booking being edited still sees it.
  const booked = { id: "a9", data: { date: "2026-12-20", status: "Scheduled", planItems: first } };
  const after = agreed.agreedOffer([plan], [], [booked], today, null);
  assert.equal(after.flatMap((g) => g.items).some((i) => i.lineId === "rct" && i.visit === 1), false);
  assert.ok(agreed.agreedOffer([plan], [], [booked], today, "a9").flatMap((g) => g.items).some((i) => i.lineId === "rct" && i.visit === 1));
  // A cancelled booking lets its jobs go.
  assert.ok(agreed.agreedOffer([plan], [], [{ id: "a9", data: { ...booked.data, status: "Cancelled" } }], today, null).flatMap((g) => g.items).some((i) => i.lineId === "rct"));
  assert.deepEqual(agreed.firstTicks(offer, { planItems: first }), first);
  const rct = first.find((i) => i.lineId === "rct")!;
  assert.equal(agreed.isTicked(agreed.toggle([], rct), rct), true);
  assert.deepEqual(agreed.toggle([rct], rct), []);
  assert.equal(agreed.lengthFor([rct]), 60);
  assert.equal(agreed.lengthFor([rct, { ...rct, lineId: "x", minutes: 45 }]), 90);
  assert.equal(agreed.lengthFor([]), null);
  assert.equal(agreed.reasonFor([rct, { ...rct, lineId: "y" }]), "Root canal");
  assert.equal(agreed.itemLine(rct, "fdi", "en"), "Root canal · 46");
  assert.deepEqual(agreed.agreedOffer([draft], [], [], today, null), []);
}

// --- part 9b: Insurance (read only) -------------------------------------------------------------------
{
  const today = "2026-12-18";
  const line = (description: string, approvedAmount: number, patientShare: number) => ({ code: "D0", description, unitsRequested: 1, grossPerUnit: approvedAmount + patientShare, grossTotal: approvedAmount + patientShare, unitsApproved: 1, patientShare, approvedAmount, comment: "", confidence: 1 });
  const c = (id: string, x: Record<string, unknown>) => ({ id, data: { insurer: "axa", payerId: "axa", patientId: "p-" + id, patientName: "P " + id, approvalNumber: "AX-" + id, approvalDate: "2026-12-10", status: "approved", treatedDate: null, metlife: {}, lines: [line("Root canal", 2000, 300), line("Filling", 800, 0)], ...x } });
  const claims = ins.readClaims([
    c("1", {}),
    c("2", { approvalDate: "2026-12-15" }),
    c("3", { status: "treated", treatedDate: "2026-12-17", finishedDate: "2026-12-17", lines: [line("Scaling", 600, 0)] }),
    c("4", { status: "sent", treatedDate: "2026-11-20", finishedDate: "2026-11-20" }),
    c("5", { status: "cancelled" }),
    c("1", { patientName: "dup" }),
    { id: "bad", data: { insurer: "nope" } },
  ]);
  assert.equal(claims.length, 5);
  const payers = parsePayers({ payers: [{ id: "axa", name: "AXA", active: true }] });
  assert.deepEqual(ins.insCounts(claims, today), { open: 2, month: 1 });
  const open = ins.insRows(claims, payers, "open", today, "en");
  assert.deepEqual(open.map((r) => r.id), ["2", "1"]);
  assert.equal(open[0].company, "AXA");
  assert.equal(open[0].line, "Root canal + 1 more");
  assert.equal(open[0].amount, "2,800 EGP");
  assert.equal(open[0].share, "Patient's share 300 EGP");
  assert.match(open[0].when, /^Approval AX-2 · /);
  const month = ins.insRows(claims, payers, "month", today, "en");
  assert.deepEqual(month.map((r) => r.id), ["3"]);
  assert.equal(month[0].share, "");
  assert.match(month[0].when, /^Finished /);
  assert.equal(ins.monthLine(claims, today, "en"), "This month: 600 EGP approved, not sent yet");
  assert.equal(ins.monthLine([], today, "en"), "");
}

// --- Patient file: Finance, Insurance, Notes tabs ---------------------------------------------------
{
  const rows = [
    { id: "t1", type: "procedure", date: "2026-12-01", description: "Root canal · 46", cost: 3000, doctorName: "Dr Ali" },
    { id: "t2", type: "procedure", date: "2026-12-10", description: "Filling · 47", cost: 800 },
    { id: "p1", type: "payment", date: "2026-12-02", paid: 1000, method: "Cash", procedureId: "t1" },
    { id: "p2", type: "payment", date: "2026-12-05", paid: 2000, method: "InstaPay", procedureId: "t1" },
    { id: "p3", type: "payment", date: "2026-12-11", paid: 300, method: "Cash" },
    { id: "gone", type: "procedure", date: "2026-12-12", description: "X", cost: 100, status: "deleted" },
  ];
  const f = ptabs.financeOf(rows);
  assert.deepEqual(f.lines.map((l) => l.id), ["t2", "t1"], "newest first, deleted left out");
  const rct = f.lines.find((l) => l.id === "t1")!;
  assert.deepEqual([rct.part, rct.paid, rct.left], [3000, 3000, 0]);
  assert.deepEqual(rct.pays.map((p) => p.id), ["p2", "p1"]);
  assert.deepEqual(f.loose.map((p) => p.id), ["p3"]);
  assert.deepEqual(ptabs.finFilter(f.lines, "open").map((l) => l.id), ["t2"]);
  assert.deepEqual(ptabs.finFilter(f.lines, "paid").map((l) => l.id), ["t1"]);
  assert.equal(ptabs.methodName("InstaPay", "ar"), "إنستاباي");

  const line = (description: string, approvedAmount: number, patientShare: number) => ({ code: "D0", description, unitsRequested: 1, grossPerUnit: approvedAmount + patientShare, grossTotal: approvedAmount + patientShare, unitsApproved: 1, patientShare, approvedAmount, comment: "", confidence: 1 });
  const cards = ptabs.claimCards([{ id: "c1", data: { insurer: "axa", payerId: "axa", patientId: "p", approvalNumber: "AX-1", approvalDate: "2026-12-10", status: "approved", treatedDate: null, metlife: {}, lines: [line("Root canal", 2000, 300), line("Filling", 800, 0)], removedLines: { 1: { at: 1, by: "x" } } } }], [{ id: "axa", name: "AXA" } as never], "en");
  assert.equal(cards.length, 1);
  assert.equal(cards[0].company, "AXA");
  assert.equal(cards[0].status, "Approved · not done yet");

  const notes = ptabs.notesOf(
    {
      clinical: [{ id: "n1", data: { note: "Canal cleaned", procedure: "Root canal", tooth: "46", date: "2026-12-01", createdByName: "Dr Ali" } }, { id: "n2", data: { note: "" } }],
      bookings: [{ id: "b1", date: "2026-12-10", treatment: "Filling", noteLines: [{ id: "l1", text: "Scared of needles", uid: "u", name: "Hoda", role: "Receptionist", at: Date.parse("2026-12-09T10:00:00") }] }],
      patient: { allergies: "Penicillin", teethData: { "16": { notes: "Crack" } } },
    },
    "en",
  );
  assert.deepEqual(notes.map((n) => n.kind), ["visit", "clinical", "tooth", "file"]);
  assert.equal(notes[0].who, "Hoda");
  assert.equal(notes[1].chips[0], "Tooth 46");
}

// --- Money: the month, expense reasons, receipt photo ---------------------------------------------
{
  assert.deepEqual(cash.monthRange("2026-02"), { first: "2026-02-01", last: "2026-02-28" });
  assert.deepEqual(cash.monthRange("2026-12"), { first: "2026-12-01", last: "2026-12-31" });
  assert.equal(cash.shiftMonth("2026-01", -1), "2025-12");
  assert.equal(cash.shiftMonth("2026-12", 1), "2027-01");
  const rows = [
    { id: "a", type: "payment", date: "2026-12-01", paid: 500, method: "Cash", patientName: "Mona", atMs: 1 },
    { id: "b", type: "payment", date: "2026-12-03", paid: 700, method: "InstaPay", patientName: "Salma", atMs: 3 },
    { id: "c", type: "expense", date: "2026-12-03", cost: 200, method: "Cash", category: "Lab", atMs: 4 },
    { id: "d", type: "income", date: "2026-12-02", amount: 50, method: "Vodafone Cash", atMs: 2 },
    { id: "e", type: "payment", date: "2026-12-02", paid: 900, method: "Insurance", atMs: 2 },
  ];
  const moves = cash.movesOf(rows, "en");
  const all = cash.monthView(moves, "all", "all");
  assert.deepEqual(all.days.map((d) => d.date), ["2026-12-03", "2026-12-02", "2026-12-01"]);
  assert.deepEqual([all.inn, all.out, all.count], [1250, 200, 4], "insurer money left out");
  assert.deepEqual(all.days[0].moves.map((m) => m.key), ["e:c", "p:b"]);
  assert.equal(cash.monthView(moves, "exp", "all").count, 1);
  assert.equal(cash.monthView(moves, "all", "InstaPay").inn, 700);
  assert.equal(cash.monthView(moves, "all", "other").days[0].date, "2026-12-02");

  assert.equal(cash.inBranch({ branchId: "b2" }, "b2", "b1"), true);
  assert.equal(cash.inBranch({}, "b1", "b1"), true, "a row with no branch is the first branch's");
  assert.equal(cash.inBranch({}, "b2", "b1"), false);
  assert.equal(cash.inBranch({ branchId: "b2" }, "", "b1"), true, "no branch chosen: every row");
  assert.equal((cash.expenseBody("c1", { category: "Lab", note: "", from: "Drawer", amount: "9" }, "b2") as { branchId?: string }).branchId, "b2");
  assert.equal("branchId" in cash.expenseBody("c1", { category: "Lab", note: "", from: "Drawer", amount: "9" }), false);
  assert.equal((cash.closeBody("c1", "2026-12-18", 100, 100, "", null, "b2") as { branchId?: string }).branchId, "b2");
  assert.ok(cash.EXPENSE_LIST.includes("Rent") && cash.EXPENSE_LIST.includes("Lab"));
  assert.ok(!cash.EXPENSE_LIST.includes("Salary"), "salaries are paid on the Team page");
  const f = { category: "Supplies", note: " Gloves ", from: "Drawer" as const, amount: "250" };
  assert.deepEqual(cash.expenseWithPhotoBody("c1", f, { receiptId: "r1", path: "clinics/c1/expense_receipts/r1/receipt.jpg", url: "u" }), {
    action: "create-receipt-entries",
    clinicId: "c1",
    receiptId: "r1",
    receiptPath: "clinics/c1/expense_receipts/r1/receipt.jpg",
    receiptImageUrl: "u",
    method: "Cash",
    lines: [{ category: "Supplies", amount: 250, description: "Gloves" }],
  });
}

// --- Insurance: mark the month as sent, take the patient's share ------------------------------------
{
  const line = (description: string, approvedAmount: number, patientShare: number) => ({ code: "D0", description, unitsRequested: 1, grossPerUnit: approvedAmount + patientShare, grossTotal: approvedAmount + patientShare, unitsApproved: 1, patientShare, approvedAmount, comment: "", confidence: 1 });
  const doc = (id: string, payerId: string, status: string, extra: Record<string, unknown> = {}) => ({ id, data: { insurer: payerId, payerId, patientId: "p", approvalNumber: id, approvalDate: "2026-12-01", status, treatedDate: "2026-12-10", finishedDate: "2026-12-10", metlife: {}, lines: [line("Root canal", 2000, 300), line("Filling", 800, 0)], ...extra } });
  const payers = [{ id: "axa", name: "AXA" }, { id: "metlife", name: "MetLife" }] as never;
  const claims = ins.readClaims([doc("a1", "axa", "treated"), doc("a2", "axa", "treated"), doc("m1", "metlife", "treated"), doc("a3", "axa", "sent"), doc("a4", "axa", "approved")]);
  const groups = ins.sendGroups(claims, payers, "2026-12-18", "en");
  assert.deepEqual(groups.map((g) => [g.company, g.ids.length]), [["AXA", 2], ["MetLife", 1]], "only treated, this month, biggest first");
  assert.deepEqual(ins.sentPatchBody("c1", "a1"), { clinicId: "c1", claimId: "a1", patch: { status: "sent" } });
  assert.equal(ins.sendGroups(claims, payers, "2027-01-05", "en").length, 0, "last month's work is not this month's");

  const withRows = doc("s1", "axa", "treated", { ledgerIds: { 0: { ledgerId: "L0", noteId: "N0" }, 1: { ledgerId: "L1", noteId: "N1" } }, dentists: { 1: { staffId: "d1", name: "Dr A" } } });
  const ledger = [
    { id: "L0", type: "procedure", cost: 2300, insurerCovered: 2000, paid: 0 },
    { id: "L1", type: "procedure", cost: 800, insurerCovered: 800, paid: 0 },
  ];
  const [card] = ptabs.claimCards([withRows], payers, "en", ledger);
  assert.equal(card.openShare, 300);
  assert.equal(card.canCollect, true);
  assert.deepEqual(card.noDentist, [0], "the root canal has no dentist yet");
  assert.equal(ptabs.claimCards([withRows], payers, "en")[0].openShare, null, "rows still loading");
  const paid = ptabs.claimCards([withRows], payers, "en", [{ ...ledger[0], paid: 300 }, ledger[1]])[0];
  assert.deepEqual([paid.openShare, paid.canCollect], [0, false], "paid at the counter: nothing to take");
  assert.equal(ptabs.claimCards([doc("ap", "axa", "approved")], payers, "en", [])[0].canCollect, false, "not done yet");
}

// --- Remind the dentist -------------------------------------------------------------------------------
{
  assert.equal(nudge.nudgeButton("Dr Ali", "", "", "en"), "Remind Dr Ali");
  assert.equal(nudge.nudgeButton("Dr Ali", "pending", "", "en"), "Sent to Dr Ali · waiting");
  assert.equal(nudge.nudgeButton("Dr Ali", "seen", "five", "en"), "Dr Ali: 5 more minutes ✓");
  assert.equal(nudge.nudgeButton("Dr Ali", "seen", "", "ar"), "Dr Ali شاف ✓");
  assert.equal(nudge.nudgeTitle("Mona", 25, "en"), "Mona has waited 25 min");
  assert.equal(nudge.dentistUid({ uid: "u1" }, new Map([["s1", "u2"]]), "s1"), "u1", "the staff row's own account first");
  assert.equal(nudge.dentistUid({}, new Map([["s1", "u2"]]), "s1"), "u2");
  assert.equal(nudge.dentistUid(null, new Map(), "s1"), "", "no account: nothing to ring");
}

// --- New approval from its paper ----------------------------------------------------------------------
{
  const payers = [
    { id: "private", name: "Private", active: true },
    { id: "axa", name: "AXA", active: true, format: "axa" },
    { id: "old", name: "Old", active: false, format: "metlife" },
  ] as never[];
  assert.deepEqual(scan.scanPayers(payers).map((p: { id: string }) => p.id), ["axa"], "only active insurers with a known paper");
  assert.equal(scan.readingOf({ ok: true }, "axa"), null, "no extraction: not a reading");
  const line = (description: string, gross: number, share: number) => ({ code: "D1", description, unitsRequested: 1, grossPerUnit: gross, grossTotal: gross, unitsApproved: 1, patientShare: share, approvedAmount: gross - share, comment: "", confidence: 1 });
  const r = scan.readingOf(
    {
      docId: "d1",
      format: "axa",
      extraction: { header: { approvalNumber: "7300125", paperPatientName: "KARIM" }, lines: [line("Filling", 1000, 200), line("Scaling", 500, 100)] },
      checks: [{ id: "a", severity: "soft", field: "x", en: "soft one", ar: "خفيفة" }, { id: "b", severity: "hard", field: "y", en: "hard one", ar: "تقيلة" }],
      match: { kind: "candidates", candidates: [{ patientId: "pt-9", name: "Karim", score: 0.95 }] },
    },
    "metlife",
  )!;
  assert.equal(r.format, "axa");
  assert.deepEqual(scan.hardChecks(r).map((c) => c.id), ["b"]);
  assert.deepEqual(scan.softChecks(r).map((c) => c.id), ["a"]);
  assert.equal(scan.checkText(scan.hardChecks(r)[0], "ar"), "تقيلة");
  assert.deepEqual(scan.reviewTotals(r), { approved: 1200, share: 300 });
  assert.deepEqual(scan.firstChoice(r), { kind: "existing", patientId: "pt-9" }, "a close candidate is picked first");
  assert.deepEqual(scan.firstChoice({ ...r, match: { kind: "none" } }), { kind: "new", name: "KARIM", phone: "" }, "no match: a new file in the paper's name");
  const body = scan.scanSaveBody({ clinicId: "c1", payerId: "axa", docPath: "clinics/c1/insurance_docs/d1/approval.jpg", r, who: { kind: "new", name: " Karim ", phone: "" }, dentistId: "s-ali" });
  assert.deepEqual(body.patient, { create: { name: "Karim" } }, "an empty phone is not sent");
  assert.deepEqual(body.lines, { 0: { dentistId: "s-ali", status: "Planned" }, 1: { dentistId: "s-ali", status: "Planned" } });
  assert.equal(body.docId, "d1");
  assert.equal(body.status, undefined, "no status: the server saves the paper as the website does");
  const same = scan.scanSaveBody({ clinicId: "c1", payerId: "axa", docPath: "p", r, who: { kind: "new", name: "K", phone: "010" }, dentistId: "", allowSameCard: true });
  assert.deepEqual(same.patient, { create: { name: "K", phone: "010", allowSameCard: true } });
  assert.equal((same.lines as Record<number, { dentistId: string | null }>)[0].dentistId, null, "no dentist chosen: nobody yet");
  assert.equal(scan.saveRefusal(409, { duplicate: { claimId: "x" } }, "en").text, "This approval is already saved.");
  const taken = scan.saveRefusal(409, { reason: "card_taken", owners: [{ id: "pt-1", name: "Mona", fileId: "A-1" }] }, "en");
  assert.equal(taken.owners?.[0].id, "pt-1");
  assert.equal(scan.saveRefusal(400, { checks: [{ id: "b", severity: "hard", en: "Totals do not add up", ar: "" }] }, "en").text, "Totals do not add up");
}

// Fix or delete a payment: only what changed is sent; the website's two-language refusals are cut to one.
{
  const pe = await import("../../apps/staff/src/logic/desk/payEdit");
  const before = { id: "pay1", amount: 500, method: "Cash", date: "2026-12-18", who: "Mona" };
  assert.deepEqual(pe.fixPatch(before, { amount: "450", method: "Cash" }, "en"), { patch: { paid: 450 } });
  assert.deepEqual(pe.fixPatch(before, { amount: "٥٠٠", method: "Card" }, "en"), { patch: { method: "Card" } });
  assert.deepEqual(pe.fixPatch(before, { amount: "1,200", method: "InstaPay" }, "en"), { patch: { paid: 1200, method: "InstaPay" } });
  assert.equal("problem" in pe.fixPatch(before, { amount: "500", method: "Cash" }, "en"), true, "nothing changed");
  assert.equal("problem" in pe.fixPatch(before, { amount: "0", method: "Cash" }, "en"), true);
  assert.equal("problem" in pe.fixPatch(before, { amount: "5a", method: "Cash" }, "en"), true);
  assert.deepEqual(pe.updateBody("c", "pay1", { paid: 450 }), { clinicId: "c", action: "update", id: "pay1", patch: { paid: 450 } });
  assert.deepEqual(pe.deleteBody("c", "pay1"), { clinicId: "c", action: "delete", id: "pay1" });
  assert.equal(pe.oneLanguage("Choose the dentist first. / اختار الطبيب الأول.", "ar"), "اختار الطبيب الأول.");
  assert.equal(pe.oneLanguage("Choose the dentist first. / اختار الطبيب الأول.", "en"), "Choose the dentist first.");
  assert.equal(pe.oneLanguage("Plain words", "ar"), "Plain words");
  // On the Money page a one-row payment can be fixed; a receipt over two treatments cannot (fix it in the file).
  const money = await import("../../apps/staff/src/logic/desk/money");
  const mv = money.movesOf([
    { id: "r1", atMs: 1, type: "payment", paid: 300, method: "Cash", patientName: "Mona", date: "2026-12-18" },
    { id: "r2", atMs: 2, type: "payment", paid: 200, method: "Card", patientName: "Omar", date: "2026-12-18", receiptGroupId: "g" },
    { id: "r3", atMs: 3, type: "payment", paid: 100, method: "Card", patientName: "Omar", date: "2026-12-18", receiptGroupId: "g" },
  ], "en");
  assert.deepEqual(mv.find((m) => m.title === "Mona")?.fix, { id: "r1", amount: 300, method: "Cash", date: "2026-12-18", who: "Mona" });
  assert.equal(mv.find((m) => m.title === "Omar")?.fix, undefined);
  // An expense opens filled in (its money is `cost`, a placeholder 0 in `amount` is ignored); only changes are sent.
  const [ex] = money.movesOf([{ id: "e1", atMs: 5, type: "expense", cost: 250, amount: 0, paid: 0, category: "Supplies", description: "Gloves", method: "InstaPay", date: "2026-12-18" }], "en");
  const fx = ex.fixExp!;
  assert.deepEqual(fx.form, { category: "Supplies", note: "Gloves", from: "Card", amount: "250" });
  assert.deepEqual(money.expenseFixPatch(fx, { ...fx.form, amount: "300" }, "en"), { patch: { amount: 300 } });
  assert.deepEqual(money.expenseFixPatch(fx, { ...fx.form, from: "Drawer", note: " Masks " }, "en"), { patch: { description: "Masks", method: "Cash" } });
  assert.equal("problem" in money.expenseFixPatch(fx, fx.form, "en"), true, "nothing changed, and InstaPay is kept");
  assert.equal("problem" in money.expenseFixPatch(fx, { ...fx.form, amount: "" }, "en"), true);
  // The receipt photo: a new one counts as a change (the screen adds it after upload); taking it off sends null.
  assert.equal(fx.photo, "");
  const [withPhoto] = money.movesOf([{ id: "e2", atMs: 6, type: "expense", cost: 80, category: "Supplies", receiptImageUrl: "https://x/p.jpg", date: "2026-12-18" }], "en");
  assert.equal(withPhoto.fixExp!.photo, "https://x/p.jpg");
  assert.deepEqual(money.expenseFixPatch(withPhoto.fixExp!, withPhoto.fixExp!.form, "en", "new"), { patch: {} });
  assert.deepEqual(money.expenseFixPatch(withPhoto.fixExp!, withPhoto.fixExp!.form, "en", "removed"), { patch: { receipt: null } });
  assert.deepEqual(money.receiptPatch({ receiptId: "r", path: "p", url: "u" }), { receipt: { receiptId: "r", path: "p", url: "u" } });
  // Other income: opens filled in (money in `paid`; a 0 placeholder in `amount` is ignored), only changes are sent.
  const [inc] = money.movesOf([{ id: "i1", atMs: 7, type: "income", paid: 400, amount: 0, category: "Product sale", description: "Toothbrushes", method: "InstaPay", date: "2026-12-18" }], "en");
  assert.equal(inc.fixExp, undefined);
  const fi = inc.fixInc!;
  assert.deepEqual(fi.form, { category: "Product sale", note: "Toothbrushes", method: "InstaPay", amount: "400" });
  assert.deepEqual(money.incomeFixPatch(fi, { ...fi.form, amount: "450", method: "Cash" }, "en"), { patch: { amount: 450, method: "Cash" } });
  assert.deepEqual(money.incomeFixPatch(fi, { ...fi.form, category: "Other income", note: "" }, "en"), { patch: { category: "Other income", description: "" } });
  assert.equal("problem" in money.incomeFixPatch(fi, fi.form, "en"), true, "nothing changed");
  assert.equal("problem" in money.incomeFixPatch(fi, { ...fi.form, amount: "0" }, "en"), true);
  assert.ok(money.INCOME_LIST.includes("Product sale"));
}

{
  // Deleting a booking: the route's preview is read safely; "delete treatments too" only when none was paid.
  const empty = delBook.previewOf({});
  assert.deepEqual(empty, { services: [], hasPayments: false });
  assert.equal(delBook.mayDeleteServices(empty), false, "nothing to delete");
  const p = delBook.previewOf({ services: [{ noteId: "n1", name: "Filling", tooth: "16", cost: 400, paid: 0 }], hasPayments: false });
  assert.equal(delBook.mayDeleteServices(p), true);
  assert.equal(delBook.mayDeleteServices({ ...p, hasPayments: true }), false, "paid treatment stays");
  assert.equal(delBook.serviceLine(p.services[0], "en"), "Filling · 16 · 400 EGP");
  assert.equal(delBook.serviceLine({ noteId: "", name: "", tooth: "", cost: 0, paid: 0 }, "ar"), "علاج");
  assert.deepEqual(delBook.deleteBookingBody("c", "a1", "keep"), { clinicId: "c", appointmentId: "a1", servicesAction: "keep" });
  assert.ok(delBook.deleteRefusal("HAS_PAYMENTS", "ar"));
  assert.equal(delBook.deleteRefusal("other", "en"), null);
}

{
  // The approval services a visit can be linked to: open ones, plus the ones it already has; cancelled approvals left out.
  const line = (description: string, amount: number) => ({ code: "D1", description, unitsRequested: 1, grossPerUnit: amount, grossTotal: amount, unitsApproved: 1, patientShare: 0, approvedAmount: amount, comment: "", confidence: 1 });
  const claim = (status: string, lineStatus: Record<number, string>) => ({
    insurer: "metlife", payerId: "metlife", status, approvalNumber: "A-77", approvalDate: "2026-12-01", treatedDate: null, patientId: "p1", patientName: "", paperPatientName: "",
    metlife: { policyNumber: "1", employer: "", certificateNumber: "1", dependentCode: "1", paperPatientNameAr: "" },
    lines: [line("Exam", 60), line("Crown", 900)], totals: { requested: 960, approved: 960, patientShare: 0 }, dentists: {}, lineStatus,
  });
  const payers = [{ id: "metlife", name: "MetLife", nameAr: "ميتلايف", active: true } as never];
  const offers = claimLink.linkOffers([{ id: "c1", data: claim("approved", { 0: "Completed", 1: "Planned" }) }, { id: "c2", data: claim("cancelled", {}) }], payers, [], "ar");
  assert.equal(offers.length, 1);
  assert.equal(offers[0].title, "ميتلايف · A-77");
  assert.deepEqual(offers[0].lines.map((l) => l.line), [1], "the done exam is not offered");
  assert.equal(offers[0].lines[0].amount, "900 ج.م");
  const kept = claimLink.linkOffers([{ id: "c1", data: claim("approved", { 0: "Completed", 1: "Planned" }) }], payers, [{ claimId: "c1", claimLine: 0 }], "en");
  assert.deepEqual(kept[0].lines.map((l) => l.line), [0, 1], "a linked service stays, so it can be unticked");
  const on = claimLink.toggleLink([], "c1", 1);
  assert.equal(claimLink.isLinked(on, "c1", 1), true);
  assert.deepEqual(claimLink.toggleLink(on, "c1", 1), []);
  assert.deepEqual(claimLink.linksOf({ claimId: "c1", claimLine: 1 }), [{ claimId: "c1", claimLine: 1 }]);
  assert.deepEqual(claimLink.linksOf(null), []);
}

console.log("desk app: ok");
