// The desk (reception) phone app: who may open it, which pages they see, and what the To-do page
// shows. Pure functions only (apps/staff/src/logic), no emulator.
import assert from "node:assert/strict";

import type { CallReminder } from "../../src/lib/callReminders";
import { gateFor, mayUseApp, mayUseDeskApp } from "../../apps/staff/src/logic/access";
import { deskPages } from "../../apps/staff/src/logic/desk/pages";
import { CALM_SCENES, dentistColor, minutesWord, RESTLESS_SCENES, sceneFor, todoDate, todoView } from "../../apps/staff/src/logic/desk/todo";
import { answerBody, answerLabel, answerToast, CALL_ANSWERS, dialable, mainLabel, statusBody, statusToast } from "../../apps/staff/src/logic/desk/actions";
import { sessionFor } from "../../apps/staff/src/logic/session";

// --- who may open it ---------------------------------------------------------------------------
const row = { staffId: "s1", name: "Hoda", isDentist: false, commissionPct: 0 };
assert.equal(mayUseDeskApp("Receptionist"), true);
assert.equal(mayUseDeskApp("Admin"), true);
assert.equal(mayUseDeskApp("Owner"), true);
assert.equal(mayUseDeskApp("Dentist"), false);
assert.equal(mayUseDeskApp("Assistant"), false);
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
assert.equal(ids(deskPages("Owner", undefined)), "index,calendar,chats,patients,money,calls,recalls,lab,insurance,me");
assert.equal(ids(deskPages("Admin", [])), "index,calendar,chats,patients,money,calls,recalls,lab,insurance,me");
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
assert.deepEqual(actOf("b4"), { main: null, call: false });
const later = todoView([appt("x1", "15:00", "Confirmed"), appt("x2", "", "Scheduled")], [], now, "2026-12-18", "en");
assert.deepEqual(later.upcoming.map((b) => (b.kind === "booking" ? [b.id, b.act.main] : [])), [["x1", null], ["x2", "arrive"]]);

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

console.log("desk app: ok");
