// What a booking's card says beside the name: reception's tags, the visit note folded to its newest
// line, and who wrote each line and when — worded as the prototype words them.
import assert from "node:assert/strict";
import { initialsOf, itemLook, noteAt, noteView, tagsOf, withPatientTags } from "../../apps/staff/src/logic/card";
import { toPlain } from "../../apps/staff/src/logic/plain";

const now = new Date(2026, 11, 16, 14, 0).getTime();
const at = (y: number, mo: number, d: number, h = 9, mi = 10) => new Date(y, mo - 1, d, h, mi).getTime();

// --- tags: patient, work, then "moved from" ------------------------------------------------------
assert.deepEqual(tagsOf({ patientKind: "old", workKind: "followup" }, "en"), [
  { label: "Old patient", kind: "plain" },
  { label: "Follow-up", kind: "plain" },
]);
assert.deepEqual(tagsOf({ patientKind: "new", workKind: "new" }, "ar").map((t) => t.label), ["مريض جديد", "شغل جديد"]);
assert.deepEqual(
  tagsOf({ patientKind: "old", date: "2026-12-16", time: "03:00 PM", previousDate: "2026-12-16", previousTime: "01:30 PM" }, "en").map((t) => t.label),
  ["Old patient", "Moved from 1:30 PM"]
);
assert.deepEqual(tagsOf({}, "en"), []);
assert.deepEqual(tagsOf({ patientKind: "sometimes", workKind: 7 }, "en"), []);

// --- when a line was written ---------------------------------------------------------------------
assert.equal(noteAt(at(2026, 12, 16), now, "en"), "today 9:10 AM");
assert.equal(noteAt(at(2026, 12, 16, 13, 5), now, "ar"), "اليوم 1:05 م");
assert.equal(noteAt(at(2026, 12, 2), now, "en"), "2 Dec");
assert.equal(noteAt(at(2026, 12, 2), now, "ar"), "2 ديسمبر");
assert.equal(noteAt(at(2025, 10, 15), now, "en"), "15 Oct 2025");
assert.equal(noteAt(0, now, "en"), "");
assert.equal(noteAt(NaN, now, "en"), "");

// --- the note box ----------------------------------------------------------------------------------
const line = (id: string, text: string, name: string, role: string, ms: number, kind?: string) => ({ id, text, uid: kind ? null : "u", name, role, at: ms, ...(kind ? { kind } : {}) });
const two = {
  noteLines: [line("a", "UR6 canals dressed.", "Dr Ali", "Dentist", at(2026, 12, 2)), line("b", "Nervous patient.", "Mona", "Receptionist", at(2026, 12, 16))],
};
const folded = noteView(two, false, now, "en");
assert.equal(folded.empty, false);
assert.equal(folded.canExpand, true);
assert.equal(folded.clamp, true);
assert.equal(folded.moreLabel, "+1 more");
// Newest first; one line while folded.
assert.deepEqual(folded.shown, [{ id: "b", text: "Nervous patient.", sub: "— Mona (desk) · today 9:10 AM", mine: false }]);
const open = noteView(two, true, now, "en");
assert.equal(open.moreLabel, "Less");
assert.equal(open.clamp, false);
assert.deepEqual(open.shown.map((l) => l.sub), ["— Mona (desk) · today 9:10 AM", "— Dr Ali · 2 Dec"]);
// Arabic has no "+": inside right-to-left text a leading plus jumps to the wrong side of the number ("2+").
assert.equal(noteView(two, false, now, "ar").moreLabel, "1 أخرى");
assert.equal(noteView(two, false, now, "ar").shown[0].sub, "— Mona (الاستقبال) · اليوم 9:10 ص");

const short = noteView({ noteLines: [line("a", "Short.", "Dr Ali", "Dentist", at(2026, 12, 2))] }, false, now, "en");
assert.equal(short.canExpand, false);
const long = noteView({ noteLines: [line("a", "x".repeat(71), "Dr Ali", "Dentist", at(2026, 12, 2))] }, false, now, "en");
assert.equal(long.canExpand, true);
assert.equal(long.moreLabel, "More");

assert.deepEqual(noteView({}, false, now, "en"), { empty: true, canExpand: false, clamp: true, moreLabel: "More", shown: [] });
// The system's own line is signed as the system; an old unsigned note shows its date alone.
assert.equal(noteView({ noteLines: [line("s", "Moved by the desk.", "System", "system", at(2026, 12, 2), "system")] }, false, now, "en").shown[0].sub, "— System · 2 Dec");
assert.equal(noteView({ noteLines: [line("s", "Moved by the desk.", "System", "system", at(2026, 12, 2), "system")] }, false, now, "ar").shown[0].sub, "— النظام · 2 ديسمبر");
assert.equal(noteView({ notes: "Old free text", createdAt: { toMillis: () => at(2026, 12, 2) } }, false, now, "en").shown[0].sub, "— 2 Dec");
assert.equal(noteView({ notes: "Old free text" }, false, now, "en").shown[0].sub, "");
// The same note read back from the phone's saved copy keeps its date.
const savedCopy = JSON.parse(JSON.stringify(toPlain({ notes: "Old free text", createdAt: { toMillis: () => at(2026, 12, 2) } })));
assert.equal(noteView(savedCopy, false, now, "en").shown[0].sub, "— 2 Dec");

// --- a row's colours (prototype: first open row yellow, the rest pale, finished grey) ---------------
assert.deepEqual(itemLook("booked", true), { timeBg: "#FACC15", timeInk: "#1A1206", dot: "#94A3B8", opacity: 1 });
assert.deepEqual(itemLook("waiting", false), { timeBg: "#FEF3C7", timeInk: "#1A1206", dot: "#F59E0B", opacity: 1 });
assert.deepEqual(itemLook("late", false).dot, "#EA580C");
assert.deepEqual(itemLook("chair", false).dot, "#2563EB");
assert.deepEqual(itemLook("done", true), { timeBg: "#F1F5F9", timeInk: "#64748B", dot: "#16A34A", opacity: 0.6 });
assert.deepEqual(itemLook("leaving", false), { timeBg: "#F1F5F9", timeInk: "#64748B", dot: "#16A34A", opacity: 0.6 });
assert.deepEqual(itemLook("noShow", false), { timeBg: "#F1F5F9", timeInk: "#64748B", dot: "#94A3B8", opacity: 0.6 });

assert.equal(initialsOf("Dr Ali Samir"), "AS");
assert.equal(initialsOf("Dr. Mona"), "M");
assert.equal(initialsOf("د. منى عادل"), "مع");
assert.equal(initialsOf(""), "");
// Folded, the dentist sees what a PERSON last wrote: a newer line the system wrote (a moved booking)
// must not push it out of sight. Opened, everything is there, newest first.
const mixed = { noteLines: [line("p", "Allergic to penicillin.", "Dr Ali", "Dentist", at(2026, 12, 2)), line("s", "Moved by the desk.", "System", "system", at(2026, 12, 6), "system")] };
assert.equal(noteView(mixed, false, now, "en").shown[0].id, "p");
assert.equal(noteView(mixed, false, now, "en").moreLabel, "+1 more");
assert.deepEqual(noteView(mixed, true, now, "en").shown.map((x) => x.id), ["s", "p"]);

// --- whose line it is (part 2: a person may change only what they wrote) -------------------
{
  const mineRow = {
    noteLines: [
      { id: "a", text: "Old desk text", uid: null, name: "", role: "", at: at(2026, 12, 1), kind: "legacy" },
      { id: "b", text: "Mine.", uid: "u-ali", name: "Dr Ali", role: "Dentist", at: at(2026, 12, 2) },
      { id: "c", text: "Hers.", uid: "u-mona", name: "Mona", role: "Receptionist", at: at(2026, 12, 3) },
      { id: "d", text: "Booked online.", uid: "u-ali", name: "System", role: "system", at: at(2026, 12, 3), kind: "system" },
    ],
  };
  const seen = noteView(mineRow, true, now, "en", "u-ali").shown;
  assert.deepEqual(seen.map((l) => [l.id, l.mine]), [["d", false], ["c", false], ["b", true], ["a", false]]);
  // Nobody signed in, or the old way of calling: nothing is anyone's.
  assert.ok(noteView(mineRow, true, now, "en").shown.every((l) => !l.mine));
  assert.ok(noteView(mineRow, true, now, "en", "").shown.every((l) => !l.mine));
}
// Who pays for this patient, and what the patient still owes: the first before the booking's own tags, the second after.
assert.deepEqual(withPatientTags([{ label: "Old patient", kind: "plain" }], ["AXA", "", "AXA", "GASCO"], 450, "en"), [
  { label: "AXA", kind: "plain" },
  { label: "GASCO", kind: "plain" },
  { label: "Old patient", kind: "plain" },
  { label: "Balance 450", kind: "money" },
]);
assert.deepEqual(withPatientTags([], [], 12500, "ar"), [{ label: "المتبقي 12,500", kind: "money" }]);
assert.deepEqual(withPatientTags([], [], 0, "en"), [], "nothing owed, no tag");
assert.deepEqual(withPatientTags([], [], -200, "en"), [], "credit is not a debt");
assert.deepEqual(withPatientTags([], [], null, "en"), [], "money not known (or not allowed): no tag");
console.log("staff app card: ok");
