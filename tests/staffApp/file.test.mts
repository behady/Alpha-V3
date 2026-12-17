// The patient file's rules: the header, the visits timeline, and its search.
import assert from "node:assert/strict";
import { chipsOf, dayTitle, factsOf, historyView, isBirthday, mediaFromDocs, money, nextVisit, noteFromDoc, noteTap, shownTooth, tabsOf, toothAsked } from "../../apps/staff/src/logic/file";

const TODAY = "2026-12-16";

// A clinical note, as the website saves it.
const rct = noteFromDoc("n2", { date: "2026-11-25", tooth: "16", procedure: "Root canal", status: "Ongoing", cost: 2400, doctor: "Dr Ali Samir", note: "Canals dressed.", payerName: "AXA", appointmentId: "a-old" });
assert.deepEqual(rct, { id: "n2", ymd: "2026-11-25", teeth: ["16"], tooth: "16", name: "Root canal", text: "Canals dressed.", doctor: "Dr Ali Samir", stage: "ongoing", cost: 2400, payer: "AXA", apptId: "a-old", planId: "", claimId: "", photos: [] });
const exam = noteFromDoc("n1", { date: "2026-11-18", tooth: "16", procedures: ["Exam", "Periapical x-ray"], status: "Completed", cost: "300" });
assert.deepEqual([exam.name, exam.stage, exam.cost, exam.payer], ["Exam + Periapical x-ray", "done", 300, ""]);
const scale = noteFromDoc("n3", { date: "2026-11-25", tooth: "Gen", serviceName: "Scaling and polishing", procedure: "scaling", cost: 0, payerName: "Private" });
assert.deepEqual([scale.name, scale.teeth, scale.stage, scale.payer], ["Scaling and polishing", [], "done", ""], "no status = done (old notes); Private is no insurer");
const crown = noteFromDoc("n4", { date: "2026-12-01", tooth: "16, 15", procedure: "Zirconia crown", status: "Planned", cost: 4500 });
assert.deepEqual(crown.teeth, ["16", "15"]);
assert.equal(noteFromDoc("n5", { tooth: "weird", procedure: "", createdAt: { toMillis: () => new Date(2026, 10, 3, 9).getTime() } }).ymd, "2026-11-03", "no date: the day it was written");
assert.equal(noteFromDoc("n5", {}).name, "Treatment", "a note with no name still has a row");

// The tooth as the clinic reads it.
assert.equal(shownTooth(rct, "palmer", "en"), "UR6");
assert.equal(shownTooth(rct, "fdi", "en"), "16");
assert.equal(shownTooth(crown, "palmer", "en"), "UR6 +1");
assert.equal(shownTooth(scale, "palmer", "en"), "Full");
assert.equal(shownTooth(scale, "fdi", "ar"), "عام");
// What a search for a tooth means, in either numbering.
assert.equal(toothAsked("ur6"), "16");
assert.equal(toothAsked(" 16 "), "16");
assert.equal(toothAsked("LLE"), "75");
assert.equal(toothAsked("crown"), null);
assert.equal(toothAsked("99"), null);

// Days and money as words.
assert.equal(dayTitle(TODAY, TODAY, "en"), "Today");
assert.equal(dayTitle("2026-12-15", TODAY, "en"), "Yesterday");
assert.equal(dayTitle("2026-11-25", TODAY, "en"), "25 Nov");
assert.equal(dayTitle("2025-11-25", TODAY, "en"), "25 Nov 2025");
assert.equal(dayTitle("2026-11-25", TODAY, "ar"), "25 نوفمبر");
assert.equal(dayTitle("", TODAY, "en"), "No date");
assert.equal(money(2400, true, "en"), "2,400 EGP");
assert.equal(money(0, true, "en"), "Included");
assert.equal(money(2400, false, "en"), "", "without the money permission a price is not shown");
assert.equal(money(null, true, "en"), "");
assert.equal(money(2400, true, "ar"), "2,400 ج.م");

// The line under the name.
assert.equal(factsOf({ dateOfBirth: "1992-03-10", gender: "Female", fileId: "1027" }, TODAY, "en"), "34 · Female · File 1027");
assert.equal(factsOf({ age: "41", gender: "Male" }, TODAY, "ar"), "41 · ذكر");
assert.equal(factsOf({ dateOfBirth: "1992-12-20" }, TODAY, "en"), "33", "the birthday has not come yet this year");
assert.equal(factsOf({}, TODAY, "en"), "");
assert.equal(isBirthday({ dateOfBirth: "1992-12-16" }, TODAY), true);
assert.equal(isBirthday({ dateOfBirth: "1992-12-17" }, TODAY), false);
assert.equal(isBirthday({ age: "30" }, TODAY), false);

// The next booking: today's if it is not over, else the nearest later day. Cancelled ones do not count.
const appts = [
  { id: "a-old", patientId: "p1", date: "2026-11-25", time: "10:00 AM", status: "Completed", treatment: "Root canal", noteLines: [{ id: "l1", text: "Nervous patient.", uid: "u-desk", name: "Mona", role: "Receptionist", at: new Date(2026, 10, 25, 9, 10).getTime() }] },
  { id: "a-x", patientId: "p1", date: "2026-12-17", time: "09:00 AM", status: "Cancelled" },
  { id: "a-next", patientId: "p1", date: "2026-12-20", time: "01:30 PM", status: "Scheduled", treatment: "Crown fitting" },
  { id: "a-today", patientId: "p1", date: TODAY, time: "10:30 AM", status: "Scheduled", treatment: "Root canal — finish" },
];
assert.deepEqual(nextVisit(appts, TODAY, "en"), { id: "a-today", label: "Today 10:30 AM", what: "Root canal — finish" });
assert.deepEqual(nextVisit(appts.filter((a) => a.id !== "a-today"), TODAY, "en"), { id: "a-next", label: "Sun 20 Dec 1:30 PM", what: "Crown fitting" });
assert.equal(nextVisit(appts.map((a) => (a.id === "a-today" ? { ...a, status: "Completed" } : a)), TODAY, "en")?.id, "a-next", "a finished visit is not 'next'");
assert.equal(nextVisit([], TODAY, "en"), null);

assert.deepEqual(chipsOf({ birthday: true, next: "Today 10:30 AM", isNew: false }, "en").map((c) => c.label), ["Birthday today", "Next · Today 10:30 AM"]);
assert.deepEqual(chipsOf({ birthday: false, next: "", isNew: true }, "en"), [{ label: "New patient", bg: "#F1F5F9", ink: "#334155" }]);
// Whoever pays for this patient's treatments, each once, before the next visit (the prototype's order).
assert.deepEqual(chipsOf({ birthday: true, next: "Today 10:30 AM", isNew: false, insurers: ["AXA", "GASCO", "AXA", ""] }, "en"), [
  { label: "Birthday today", bg: "#FEF3C7", ink: "#7A5C00" },
  { label: "AXA", bg: "#EEF2FF", ink: "#3730A3" },
  { label: "GASCO", bg: "#EEF2FF", ink: "#3730A3" },
  { label: "Next · Today 10:30 AM", bg: "#FEF3C7", ink: "#7A5C00" },
]);
assert.deepEqual(tabsOf({ photos: 3 }, true, "en").map((t) => [t.id, t.label]), [["history", "History"], ["teeth", "Teeth"], ["photos", "Photos 3"], ["plan", "Plan"], ["rx", "Rx"], ["money", "Money"]]);
// Prescriptions is always there; Ortho for someone the owner lets into the ortho pages.
assert.deepEqual(tabsOf({ photos: 0, rx: 2 }, true, "en", true).map((t) => [t.id, t.label]), [["history", "History"], ["teeth", "Teeth"], ["photos", "Photos"], ["plan", "Plan"], ["rx", "Rx 2"], ["ortho", "Ortho"], ["money", "Money"]]);
assert.deepEqual(tabsOf({ photos: 0 }, false, "ar", true).map((t) => t.label), ["السجل", "الأسنان", "الصور", "الخطة", "روشتات", "التقويم"]);
assert.deepEqual(tabsOf({ photos: 0, plan: 4 }, false, "ar").map((t) => t.label), ["السجل", "الأسنان", "الصور", "الخطة 4", "روشتات"]);

// Pictures: the gallery's own, plus the photographs attached to a treatment. Newest first.
const media = mediaFromDocs(
  [
    { id: "m1", url: "https://x/1.jpg", category: "X-Ray", notes: "Working length", createdAt: { toMillis: () => new Date(2026, 10, 25, 11).getTime() } },
    { id: "m2", url: "https://x/2.jpg", category: "Clinical Photo", filename: "IMG_1.jpg", createdAt: new Date(2026, 10, 18, 11).getTime() },
    { id: "m3", category: "X-Ray" },
  ],
  [noteFromDoc("n9", { date: "2026-12-01", tooth: "16", procedure: "Crown prep", photos: [{ url: "https://firebasestorage.googleapis.com/v0/b/x/o/9.jpg", path: "clinics/c/x" }, { url: "https://elsewhere/1.jpg", path: "p" }] })],
  "en",
);
assert.deepEqual(media.map((m) => [m.id, m.kind, m.label, m.ymd]), [["n9:0", "photo", "Crown prep", "2026-12-01"], ["m1", "xray", "Working length", "2026-11-25"], ["m2", "photo", "Clinical Photo", "2026-11-18"]], "a picture with no address is left out");

// History: one card per day, newest first; planned work in its own card on top.
const notes = [exam, rct, scale, crown];
const base = { notes, appts, media, today: TODAY, q: "", chip: "all" as const, numbering: "palmer" as const, lang: "en" as const, showMoney: true };
const h = historyView(base);
assert.equal(h.anyVisits, true);
assert.equal(h.title, "Visits");
assert.deepEqual(h.visits.map((v) => [v.date, v.count]), [
  ["Planned · not done yet", "1 treatment"],
  ["1 Dec", "1 picture"],
  ["25 Nov", "2 treatments · 2 notes · 1 picture"],
  ["18 Nov", "1 treatment · 1 picture"],
]);
assert.deepEqual(h.visits[2].rows.map((r) => [r.tooth, r.name, r.meta, r.price, !!r.art]), [["UR6", "Root canal", "ongoing", "2,400 EGP", true], ["Full", "Scaling and polishing", "done", "Included", false]]);
assert.deepEqual(h.visits[2].notes.map((n) => [n.text, n.sign]), [["Canals dressed.", "— Dr Ali Samir · 25 Nov"], ["Nervous patient.", "— Mona (desk) · 25 Nov"]]);
assert.equal(h.visits[2].mediaTitle, "Picture from this visit · tap to open");
assert.deepEqual([h.visits[0].ring, h.visits[0].dot, h.visits[1].dot], ["dashed", "#FFFFFF", "#111318"]);
assert.deepEqual(h.chips.map((c) => [c.id, c.label, c.on]), [["all", "All 9", true], ["ongoing", "Ongoing 1", false], ["planned", "Planned 1", false], ["done", "Done 2", false], ["notes", "Notes 2", false], ["pics", "Pictures 3", false]]);
// Every treatment opens from the History: a planned one to be done, any other to be read and changed.
assert.deepEqual(h.visits[2].rows.map((r) => r.tap), ["edit", "edit"]);
assert.equal(h.visits[0].rows[0].tap, "do");
assert.deepEqual(historyView({ ...base, canWrite: false }).visits[2].rows.map((r) => r.tap), ["", ""], "a login that may not write treatments opens none");
assert.equal(noteTap(noteFromDoc("c1", { claimId: "cl-1", status: "Completed" }), true), "", "an insurer's approval is changed on its own screen");

// A chip keeps only its kind.
const onlyNotes = historyView({ ...base, chip: "notes" });
assert.deepEqual(onlyNotes.visits.map((v) => [v.date, v.rows.length, v.notes.length, v.media.length]), [["25 Nov", 0, 2, 0]]);
assert.equal(onlyNotes.title, "2 results · 1 visit");
// A tooth, typed either way, finds everything about it.
const tooth = historyView({ ...base, q: "ur6" });
assert.equal(tooth.toothHint, "Showing everything about tooth UR6");
assert.deepEqual(tooth.visits.map((v) => v.rows.map((r) => r.name)).flat(), ["Zirconia crown", "Root canal", "Exam + Periapical x-ray"]);
assert.equal(historyView({ ...base, q: "16", numbering: "fdi" }).toothHint, "Showing everything about tooth 16");
// Words: all of them, in any order, Arabic letter forms folded.
assert.deepEqual(historyView({ ...base, q: "canal root" }).visits.map((v) => v.date), ["25 Nov"]);
assert.deepEqual(historyView({ ...base, q: "nervous" }).visits[0].notes.map((n) => n.text), ["Nervous patient."]);
const none = historyView({ ...base, q: "zzz" });
assert.deepEqual([none.visits.length, none.noHits], [0, 'Nothing found for "zzz".']);
assert.equal(historyView({ ...base, q: "zzz", chip: "done" }).noHits, 'Nothing found for "zzz" in this filter.');
// Without the money permission the prices are gone, everything else stays.
assert.deepEqual(historyView({ ...base, showMoney: false }).visits[2].rows.map((r) => r.price), ["", ""]);
// A new patient.
const empty = historyView({ ...base, notes: [], appts: [], media: [] });
assert.deepEqual([empty.anyVisits, empty.visits.length], [false, 0]);
// Arabic.
const ar = historyView({ ...base, lang: "ar" });
assert.deepEqual([ar.title, ar.visits[0].date, ar.visits[2].count, ar.visits[2].rows[0].meta], ["الزيارات", "مخطط · لم يتم بعد", "2 علاج · 2 ملاحظة · 1 صورة", "جارٍ"]);

console.log("staff app patient file: ok");
