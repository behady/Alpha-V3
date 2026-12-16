// "My notes · due" on Today: the follow-up notes that are the signed-in person's to do, dated today
// or earlier. Whose note it is, and the order, are the website's own rules (lib/callReminders); the
// words and colours are the approved prototype's (design/prototype/Main.dc.html, noteView).
import assert from "node:assert/strict";
import type { CallReminder } from "../../src/lib/callReminders";
import { validateReminderInput, type ReminderInput } from "../../src/lib/callReminders";
import { againBody, againView, askDesk, closedText, dueHeader, dueNotes, dueRowView, dueSheetView, forGroups, myNotes, newNote, newNoteView, noteCreateBody, surgeryAsk, timeChoices } from "../../apps/staff/src/logic/notes";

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

// --- a new follow-up note (the file's "Follow-up" button) ---------------------------------------
{
  const team = [
    { uid: "u-ali", name: "Dr Ali Samir", role: "Dentist" },
    { uid: "u-hoda", name: "Hoda", role: "Receptionist" },
    { uid: "", name: "No login", role: "Assistant" },
    { uid: "u-own", name: "Ahmed", role: "Owner" },
  ];
  const who = { uid: "u-ali", name: "Dr Ali Samir" };
  const fresh = newNote(TODAY);
  assert.deepEqual(fresh, { kind: "call", reason: "", date: "2026-12-17", time: null, to: "me" });

  const groups = forGroups(team, who, "en");
  assert.deepEqual(groups.map((g) => g.title), ["You", "A role · everyone in it sees it", "A person"]);
  assert.deepEqual(groups[1].rows.map((r) => r.label), ["Reception", "Assistant", "Admin"]);
  assert.deepEqual(groups[2].rows.map((r) => r.id), ["uid:u-hoda", "uid:u-own"], "people with a login, never yourself");
  assert.equal(groups[2].rows[0].sub, "Reception");

  const empty = newNoteView(fresh, team, who, TODAY, "en");
  assert.equal(empty.canSave, false);
  assert.equal(empty.saveLabel, "Write what it is for");
  assert.equal(empty.daySub, "TOMORROW");
  assert.equal(empty.dayLabel, "Thu 17 Dec");
  assert.equal(empty.timeLabel, "Pick a time");
  assert.equal(empty.forLabel, "Me");
  assert.equal(empty.placeholder, "e.g. Check on him after the extraction");
  assert.match(empty.hint, /^You get a phone alert in the morning/);

  const note = { ...fresh, reason: " Check the socket ", time: "17:30", to: "role:Receptionist" };
  const v = newNoteView(note, team, who, TODAY, "en");
  assert.equal(v.canSave, true);
  assert.equal(v.saveLabel, "Set the call · Tomorrow");
  assert.equal(v.timeLabel, "5:30 PM");
  assert.equal(v.forLabel, "Reception");
  assert.equal(v.forSub, "Everyone at the desk");
  assert.match(v.hint, /^Reception gets it/);
  assert.equal(newNoteView({ ...note, kind: "reminder", date: "2026-12-23" }, team, who, TODAY, "en").saveLabel, "Set the reminder · Wed 23 Dec");
  assert.equal(newNoteView({ ...note, date: "2026-12-23" }, team, who, TODAY, "en").daySub, "IN A WEEK");
  assert.equal(newNoteView(note, team, who, TODAY, "ar").saveLabel, "سجّل المكالمة · بكرة");

  const body = noteCreateBody(note, { clinicId: "c1", patientId: "pt-1", me: who, team, source: "patient", sourceNoteId: "" });
  assert.deepEqual(body, { clinicId: "c1", action: "create", kind: "call", patientId: "pt-1", date: "2026-12-17", time: "17:30", reason: "Check the socket", recipient: { kind: "role", role: "Receptionist" }, source: "patient" });
  assert.equal(validateReminderInput(body as unknown as ReminderInput, TODAY).ok, true, "the website accepts it");
  const mine = noteCreateBody({ ...note, to: "me" }, { clinicId: "c1", patientId: "pt-1", me: who, team, source: "treatment", sourceNoteId: "n7" });
  assert.deepEqual(mine.recipient, { kind: "person", uid: "u-ali", name: "Dr Ali Samir" });
  assert.equal(mine.sourceNoteId, "n7");
  assert.deepEqual(noteCreateBody({ ...note, to: "uid:u-hoda" }, { clinicId: "c1", patientId: "pt-1", me: who, team, source: "patient", sourceNoteId: "" }).recipient, { kind: "person", uid: "u-hoda", name: "Hoda" });

  assert.equal(timeChoices("en")[0].label, "8:00 AM");
  assert.equal(timeChoices("en").some((c) => c.id === "17:30"), true);
}

// --- "Call Mona tomorrow?" after surgery ----------------------------------------------------------
{
  const ask = surgeryAsk("Surgical extraction", "Mona Adel", "female", "48", "en");
  assert.ok(ask);
  assert.equal(ask.title, "Call Mona tomorrow to check on her?");
  assert.equal(ask.sub, "After the surgical extraction (48). The desk can make the call, or you can.");
  assert.equal(ask.reason, "Check on her after the surgical extraction (48). Pain? Bleeding? Swelling?");
  assert.equal(surgeryAsk("Implant placement", "Omar", "", "36", "en")?.title, "Call Omar tomorrow to check on him?");
  assert.equal(surgeryAsk("Composite filling", "Omar", "male", "36", "en"), null);
  assert.equal(surgeryAsk("خلع جراحي", "منى عادل", "female", "48", "ar")?.title, "نتصل بـ منى بكرة نطمن عليها؟");
}
// --- Me → "My notes": the five groups ---------------------------------------------------------
{
  const mk = (id: string, over: Partial<CallReminder>): CallReminder => ({
    id, kind: "call", patientId: "p1", patientName: "Mona Adel", patientPhone: "+201002457781", branchId: null, reason: "Check on her.", source: "patient",
    date: "2026-12-16", time: null, fireAtMs: 0, recipient: { kind: "person", uid: "u-ali", name: "Dr Ali Samir" }, status: "open", createdBy: { uid: "u-hoda", name: "Hoda" }, createdAtMs: 1, ...over,
  });
  const viewer = { uid: "u-ali", role: "Dentist", branchIds: [], isAdmin: false } as never;
  const open = [
    mk("t1", { time: "14:30" }),
    mk("l1", { date: "2026-12-14" }),
    mk("u1", { date: "2026-12-18", time: "17:30", kind: "reminder" }),
    mk("role", { recipient: { kind: "role", role: "Dentist" } }),
    mk("asked", { recipient: { kind: "role", role: "Receptionist" }, createdBy: { uid: "u-ali", name: "Dr Ali Samir" }, date: "2026-12-17" }),
    mk("theirs", { recipient: { kind: "person", uid: "u-hoda", name: "Hoda" } }),
  ];
  const closed = [
    mk("d1", { status: "done", note: "No pain.", handledBy: { uid: "u-ali", name: "Dr Ali Samir" }, handledAtMs: 50 }),
    mk("d2", { status: "rescheduled", handledBy: { uid: "u-ali", name: "Dr Ali Samir" }, handledAtMs: 90 }),
    mk("d3", { status: "done", recipient: { kind: "person", uid: "u-hoda", name: "Hoda" }, handledBy: { uid: "u-hoda", name: "Hoda" }, handledAtMs: 70 }),
  ];
  const g = myNotes(open, closed, viewer, "2026-12-16", "today", "en");
  assert.deepEqual(g.chips.map((c) => [c.id, c.label, c.on, c.late]), [["today", "Today 2", true, false], ["late", "Late 1", false, true], ["upcoming", "Upcoming 1", false, false], ["done", "Done 2", false, false], ["asked", "I asked others 1", false, false]]);
  assert.deepEqual(g.rows.map((r) => r.id), ["t1", "role"]);
  assert.equal(g.rows[0].when, "2:30 PM");
  assert.equal(g.rows[1].forLabel, "Dentists");
  const up = myNotes(open, closed, viewer, "2026-12-16", "upcoming", "en");
  assert.deepEqual(up.rows.map((r) => [r.id, r.when]), [["u1", "Fri 18 Dec"]]);
  const done = myNotes(open, closed, viewer, "2026-12-16", "done", "en");
  assert.deepEqual(done.rows.map((r) => [r.id, r.when]), [["d2", "Moved"], ["d1", "Done"]], "newest first");
  assert.equal(done.rows[0].whenInk, "#64748B");
  const asked = myNotes(open, closed, viewer, "2026-12-16", "asked", "en");
  assert.deepEqual(asked.rows.map((r) => [r.id, r.forLabel, r.when]), [["asked", "Reception", "Tomorrow"]]);
  // A group with nothing in it has no chip, unless it is the one on screen; Today always shows.
  const none = myNotes([], [], viewer, "2026-12-16", "late", "en");
  assert.deepEqual(none.chips.map((c) => c.label), ["Today 0", "Late 0"]);
  assert.equal(none.rows.length, 0);
  assert.equal(myNotes(open, closed, viewer, "2026-12-16", "late", "ar").chips[1].label, "متأخرة 1");

  // The sheet of a closed note says how it ended.
  assert.equal(closedText(closed[0], "en"), "Done by Dr Ali Samir · “No pain.”");
  assert.equal(closedText(closed[1], "en"), "Moved to another day by Dr Ali Samir");
  assert.equal(closedText(mk("b", { status: "booked", handledBy: { uid: "u-hoda", name: "Hoda" } }), "en"), "Booked by Hoda");
  assert.equal(closedText(open[0], "en"), "");

  // "Call again later": a day must be picked; what was said travels with the next call.
  assert.deepEqual(againView(null, "2026-12-16", "en"), { daySub: "DAY", dayLabel: "Pick a day", canSave: false, saveLabel: "Pick a day first" });
  assert.deepEqual(againView("2026-12-17", "2026-12-16", "en"), { daySub: "TOMORROW", dayLabel: "Thu 17 Dec", canSave: true, saveLabel: "Move to Thu 17 Dec" });
  assert.equal(againView("2026-12-20", "2026-12-16", "ar").saveLabel, "انقلها ليوم الأحد 20 ديسمبر");
  assert.deepEqual(againBody("c-one", open[0], "2026-12-17", "  No answer. "), { clinicId: "c-one", action: "reschedule", id: "t1", date: "2026-12-17", time: null, note: "No answer." });

  // "Ask the desk to book": a reminder for reception today, then this note is closed.
  const ask = askDesk("c-one", open[1], "2026-12-16", "en");
  assert.deepEqual(ask.create, { clinicId: "c-one", action: "create", kind: "reminder", patientId: "p1", date: "2026-12-16", time: null, reason: "Book a visit for Mona Adel. Check on her.", recipient: { kind: "role", role: "Receptionist" }, source: "patient" });
  assert.deepEqual(ask.done, { clinicId: "c-one", action: "done", id: "l1", note: "Asked the desk to book." });
  assert.equal(validateReminderInput(ask.create as never, "2026-12-16").ok, true, "the website accepts it");
  assert.equal(ask.toast, "Sent to the desk · they will book Mona Adel");
  assert.equal(askDesk("c-one", mk("x", { reason: "r".repeat(300) }), "2026-12-16", "en").create.reason.length <= 300, true, "kept inside the website's length");
  assert.equal(askDesk("c-one", open[1], "2026-12-16", "ar").done.note, "اتطلب من الاستقبال يحجز.");
}

console.log("staff app notes: ok");
