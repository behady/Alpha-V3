// "Up next" and the treatment history on a booking's card (Today).
import assert from "node:assert/strict";
import { noteFromDoc } from "../../apps/staff/src/logic/file";
import { treatView } from "../../apps/staff/src/logic/treat";

const TODAY = "2026-12-16";
const n = (id: string, date: string, tooth: string, procedure: string, status: string, cost: number, extra: Record<string, unknown> = {}) => noteFromDoc(id, { date, tooth, procedure, status, cost, ...extra });
const notes = [
  n("old", "2026-10-12", "48", "Extraction", "Completed", 800),
  n("fill", "2026-11-03", "17", "Composite filling", "Completed", 900),
  n("rct", "2026-12-02", "16", "Root canal", "Ongoing", 2500),
  n("crown", "2026-12-16", "16", "Zirconia crown", "Planned", 4500, { appointmentId: "next-week" }),
  n("implant", "2026-12-16", "36", "Implant", "Planned", 15000),
];
const base = { isToday: true, showMoney: true, numbering: "palmer" as const, today: TODAY, lang: "en" as const };

// Nothing is tied to this booking: the treatment in progress is what the visit is for.
const v = treatView(notes, "today-booking", base);
assert.deepEqual(v.next, { tooth: "UR6", name: "Root canal", price: "2,500 EGP" });
assert.equal(v.nextLabel, "Up next · this visit");
assert.equal(v.summary, "Treatment history · 2 done · 2 left");
assert.deepEqual(v.groups.map((g) => [g.title, g.rows.map((r) => [r.tooth, r.name, r.meta, r.price, r.tap])]), [
  ["Done before", [["UR7", "Composite filling", "3 Nov · done", "900 EGP", "edit"], ["LR8", "Extraction", "12 Oct · done", "800 EGP", "edit"]]],
  ["Still left after this visit", [["UR6", "Zirconia crown", "planned · tap to do it", "4,500 EGP", "do"], ["LL6", "Implant", "planned · tap to do it", "15,000 EGP", "do"]]],
]);
// An insurer's approval does not open from here (it has its own screen); a plan's visit that has its note does.
const tiedUp = treatView([n("p", "2026-12-16", "36", "Implant", "Planned", 15000, { planId: "pl1" }), n("c", "2026-12-01", "26", "Filling", "Completed", 0, { claimId: "c1" })], "x", base);
assert.deepEqual(tiedUp.groups.map((g) => g.rows.map((r) => [r.meta, r.tap])), [[["1 Dec · done", ""]], [["planned · tap to do it", "do"]]]);
// A dentist who may not write treatments is offered no tap.
assert.ok(treatView(notes, "today-booking", { ...base, canWrite: false }).groups.every((g) => g.rows.every((r) => r.tap === "" && !r.meta.includes("tap"))));
assert.ok(v.groups[0].rows[0].art, "a tooth with a known treatment has its drawing");
assert.deepEqual([v.leftLabel, v.leftTotal], ["Left: 2 treatments", "19,500 EGP"]);

// A treatment booked FOR this visit wins over the one in progress, which then counts as done before.
const booked = treatView(notes, "next-week", { ...base, isToday: false });
assert.deepEqual(booked.next, { tooth: "UR6", name: "Zirconia crown", price: "4,500 EGP" });
assert.equal(booked.nextLabel, "Planned for this visit");
assert.equal(booked.summary, "Treatment history · 3 done · 1 left");
assert.deepEqual([booked.groups[0].rows[0].name, booked.groups[0].rows[0].meta], ["Root canal", "2 Dec · ongoing"]);
assert.deepEqual([booked.leftLabel, booked.leftTotal], ["Left: 1 treatment", "15,000 EGP"]);

// A dentist who may not see patient money sees no price anywhere.
const quiet = treatView(notes, "today-booking", { ...base, showMoney: false });
assert.equal(quiet.next.price, "");
assert.ok(quiet.groups.every((g) => g.rows.every((r) => r.price === "")));
assert.equal(quiet.leftTotal, "");

// A first visit.
const first = treatView([], "b", base);
assert.deepEqual(first.next, { tooth: "—", name: "Nothing planned", price: "" });
assert.equal(first.summary, "Treatment history · 0 done · 0 left");
assert.deepEqual(first.groups.map((g) => [g.title, g.rows.map((r) => [r.tooth, r.name, r.art])]), [["Done before", [["—", "Nothing yet — first visit", null]]]]);
assert.deepEqual([first.leftLabel, first.leftTotal], ["Nothing left after this visit", ""]);

// Only finished work, nothing agreed: nothing planned, and it says so.
assert.equal(treatView([notes[0]], "b", base).next.name, "Nothing planned");

// Arabic, in the clinic's FDI numbers.
const ar = treatView(notes, "today-booking", { ...base, numbering: "fdi", lang: "ar" });
assert.deepEqual([ar.nextLabel, ar.summary, ar.next.tooth], ["التالي · هذه الزيارة", "سجل العلاج · 2 تم · 2 متبقٍ", "16"]);
assert.deepEqual(ar.groups.map((g) => g.title), ["تم سابقًا", "المتبقي بعد هذه الزيارة"]);
assert.equal(ar.leftLabel, "المتبقي: 2 علاج");

console.log("staff app treatment box: ok");
