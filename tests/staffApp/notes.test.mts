// "My notes · due" on Today: the follow-up notes that are the signed-in person's to do, dated today
// or earlier. Whose note it is, and the order, are the website's own rules (lib/callReminders); the
// words and colours are the approved prototype's (design/prototype/Main.dc.html, noteView).
import assert from "node:assert/strict";
import type { CallReminder } from "../../src/lib/callReminders";
import { dueHeader, dueNotes, dueRowView, dueSheetView } from "../../apps/staff/src/logic/notes";

const TODAY = "2026-12-16";
const me = { uid: "u-ali", role: "Dentist", branchIds: ["b1"] };
const n = (id: string, over: Partial<CallReminder> = {}): CallReminder => ({
  id, kind: "call", patientId: "p", patientName: "Hassan Omar", patientPhone: "+201001234567", branchId: null, reason: "Check the swelling after the extraction.",
  source: "patient", date: TODAY, time: null, fireAtMs: 1000, recipient: { kind: "person", uid: "u-ali", name: "Dr Ali" }, status: "open",
  createdBy: { uid: "u-mona", name: "Mona" }, createdAtMs: 1, ...over,
});

const rows = [
  n("today-timed", { time: "14:30", fireAtMs: 5000 }),
  n("late", { date: "2026-12-14", fireAtMs: 100 }),
  n("tomorrow", { date: "2026-12-17", fireAtMs: 9000 }),
  n("done", { status: "done" }),
  n("someone-else", { recipient: { kind: "person", uid: "u-sara", name: "Dr Sara" } }),
  n("my-role", { kind: "reminder", recipient: { kind: "role", role: "Dentist" }, fireAtMs: 6000 }),
  n("my-role-other-branch", { recipient: { kind: "role", role: "Dentist" }, branchId: "b2" }),
  n("desk", { recipient: { kind: "role", role: "Receptionist" } }),
];
const due = dueNotes(rows, me, TODAY);
// Mine, open, today or earlier; the late one first.
assert.deepEqual(due.map((r) => r.id), ["late", "today-timed", "my-role"]);
// Someone who works everywhere sees their role's notes at every branch.
assert.ok(dueNotes(rows, { uid: "u-ali", role: "Dentist", branchIds: [] }, TODAY).some((r) => r.id === "my-role-other-branch"));
assert.deepEqual(dueNotes([], me, TODAY), []);

// The header line: "My notes · 3 due · 1 late".
assert.deepEqual(dueHeader(due, TODAY, false, "en"), { count: "3 due", late: "1 late", aria: "My notes, 3 due, 1 late. Tap to open" });
assert.deepEqual(dueHeader(due.slice(1), TODAY, true, "en"), { count: "2 due", late: null, aria: "My notes, 2 due. Tap to close" });
assert.deepEqual(dueHeader(due, TODAY, false, "ar"), { count: "3 مستحقة", late: "1 متأخرة", aria: "ملاحظاتي، 3 مستحقة، 1 متأخرة. اضغط للفتح" });

// A row: late is red with the day it was for; today shows its time, or "Today".
assert.deepEqual(dueRowView(due[0], me, TODAY, "en"), {
  patient: "Hassan Omar", reason: "Check the swelling after the extraction.", isCall: true, late: true,
  when: "Late · Mon 14 Dec", whenInk: "#B91C1C", iconBg: "#FEE2E2", iconInk: "#B91C1C", forLabel: null, aria: "Call Hassan Omar",
});
assert.equal(dueRowView(n("y", { date: "2026-12-15" }), me, TODAY, "en").when, "Late · Yesterday");
const timed = dueRowView(due[1], me, TODAY, "en");
assert.equal(timed.when, "2:30 PM");
assert.equal(timed.whenInk, "#0F172A");
assert.deepEqual([timed.iconBg, timed.iconInk], ["#FEF3C7", "#7A5C00"]);
const role = dueRowView(due[2], me, TODAY, "en");
assert.equal(role.when, "Today");
assert.equal(role.isCall, false);
assert.deepEqual([role.iconBg, role.iconInk], ["#E0F2FE", "#0369A1"]);
assert.equal(role.forLabel, "Dentists", "a note for my role says who it is for, in the website's word");
assert.equal(role.aria, "Reminder about Hassan Omar");
assert.equal(dueRowView(due[1], me, TODAY, "ar").when, "2:30 م");
assert.equal(dueRowView(due[2], me, TODAY, "ar").when, "اليوم");
assert.equal(dueRowView(due[0], me, TODAY, "ar").when, "متأخرة · الاثنين 14 ديسمبر");

// The sheet: chip, title, the line under it, the phone on the Call button.
assert.deepEqual(dueSheetView(due[1], me, TODAY, "en"), {
  kind: "Call", kindBg: "#FEF3C7", kindInk: "#7A5C00", title: "Call Hassan Omar", meta: "2:30 PM today · for Me · set by Mona", metaInk: "#64748B",
  reason: "Check the swelling after the extraction.", previous: null, phone: "+201001234567", callLabel: "Call +201001234567", canCall: true,
});
const late = dueSheetView(n("l", { date: "2026-12-14", previousNote: "No answer.", kind: "reminder", patientPhone: "", recipient: { kind: "role", role: "Dentist" } }), me, TODAY, "en");
assert.equal(late.kind, "Reminder");
assert.equal(late.title, "Hassan Omar");
assert.equal(late.meta, "Late · Mon 14 Dec · for Dentists · set by Mona");
assert.equal(late.metaInk, "#B91C1C");
assert.equal(late.previous, "No answer.");
assert.equal(late.canCall, false, "no phone, or not a call: no Call button");
// Arabic: the phone number keeps its left-to-right order inside a right-to-left line, and "for me" is one word.
{
  const ar = dueSheetView(due[1], me, TODAY, "ar");
  assert.equal(ar.callLabel, "اتصل \u2066+201001234567\u2069");
  assert.ok(ar.meta.includes("· لي ·"), ar.meta);
  assert.equal(dueSheetView(due[1], me, TODAY, "en").callLabel, "Call +201001234567");
}
assert.equal(dueSheetView(n("c", { patientPhone: "" }), me, TODAY, "en").canCall, false);
console.log("staff app notes: ok");
