// The Teeth tab (chart + clinical notes), the notebook and the Money tab of the patient file.
import assert from "node:assert/strict";
import { notebookEntryFrom } from "../../src/lib/patientNotebook";
import { chartView, clinicalView, marksOf, selView } from "../../apps/staff/src/logic/chart";
import { noteFromDoc } from "../../apps/staff/src/logic/file";
import { moneyView } from "../../apps/staff/src/logic/money";
import { notebookView } from "../../apps/staff/src/logic/notebook";

const TODAY = "2026-12-16";
const n = (id: string, data: Record<string, unknown>) => noteFromDoc(id, data);
const notes = [
  n("n1", { date: "2026-11-18", tooth: "16", procedure: "Exam", status: "Completed", cost: 300 }),
  n("n2", { date: "2026-11-25", tooth: "16", procedure: "Root canal", status: "Ongoing", cost: 2400, payerName: "AXA" }),
  n("n3", { date: "2026-11-03", tooth: "17", procedure: "Composite filling", status: "Completed", cost: 900 }),
  n("n4", { date: "2026-10-01", tooth: "47", procedure: "Extraction", status: "Completed", cost: 500 }),
  n("n5", { date: "2026-12-01", tooth: "16", procedure: "Zirconia crown", status: "Planned", cost: 4500, appointmentId: "a-next" }),
  n("n6", { date: "2026-12-01", tooth: "37", procedure: "Composite filling", status: "Planned", cost: 900 }),
  n("n7", { date: "2026-11-25", tooth: "Gen", procedure: "Scaling", status: "Completed", cost: 600 }),
  n("n8", { date: "2026-09-01", tooth: "17", procedure: "حشو عصب", status: "Completed" }),
];
const teethData = { "18": { statuses: ["surg_missing"] }, "12": "caries_moderate", "17": { status: "caries_severe" }, "26": { statuses: ["pulp_normal"] } };

// What each tooth shows: work in progress first, else the latest finished work, else what is planned.
const marks = marksOf(notes, teethData, TODAY, "en");
assert.deepEqual(marks["16"].rec, { t: "rct", k: "ongoing" }, "the root canal in progress, not the planned crown");
assert.deepEqual(marks["17"].rec, { t: "fill", k: "done" }, "the newest finished treatment wins over the old root canal and the decay finding");
assert.deepEqual(marks["47"].rec, { t: "gone" }, "an extraction that is done leaves a gap");
assert.deepEqual(marks["37"].rec, { t: "fill", k: "planned" });
assert.deepEqual(marks["18"].rec, { t: "gone" });
assert.deepEqual(marks["12"].rec, { t: "decay" });
assert.equal(marks["26"], undefined, "a finding that is neither missing nor decay draws nothing");
assert.equal(marks["16"].name, "Root canal · ongoing");
assert.deepEqual(marksOf([], undefined, TODAY, "en"), {});

// The chart: four rows of eight, the upper right running 8 → 1 toward the middle.
const chart = chartView(marks, "16", "palmer", "en");
assert.deepEqual(chart.UR.map((c) => c.fdi), ["18", "17", "16", "15", "14", "13", "12", "11"]);
assert.deepEqual(chart.UL.map((c) => c.fdi), ["21", "22", "23", "24", "25", "26", "27", "28"]);
assert.deepEqual(chart.LR.map((c) => c.fdi), ["48", "47", "46", "45", "44", "43", "42", "41"]);
assert.deepEqual(chart.LL.map((c) => c.num), ["1", "2", "3", "4", "5", "6", "7", "8"]);
const ur6 = chart.UR[2];
assert.deepEqual([ur6.picked, ur6.aria, ur6.flip], [true, "UR6, Root canal · ongoing", "translate(0 96) scale(1 -1)"]);
assert.equal(ur6.layers[0].f, "#FEF3C7", "the picked tooth sits on its yellow tile");
assert.equal(chart.LL[0].flip, "translate(0 0)");
assert.deepEqual(chartView(marks, null, "fdi", "en").UR.slice(0, 2).map((c) => [c.num, c.aria]), [["18", "18, Missing"], ["17", "17, Composite filling · 3 Nov"]]);

assert.deepEqual(selView("16", marks, "palmer", "en"), { code: "UR6", name: "upper right first molar", layers: selView("16", marks, "palmer", "en")!.layers, flip: "translate(0 96) scale(1 -1)" });
assert.equal(selView("16", marks, "fdi", "ar")!.name, "ضرس أول · علوي يمين");
assert.equal(selView(null, marks, "palmer", "en"), null);

// The notes under the chart: what is still to do first, then the days, newest first.
const appts = [{ id: "a-next", date: "2026-12-20", time: "01:30 PM", status: "Scheduled" }];
const base = { notes, appts, marks, sel: null as string | null, q: "", chip: "all" as const, insurer: null as string | null, numbering: "palmer" as const, lang: "en" as const, showMoney: true, today: TODAY };
const c = clinicalView(base);
assert.deepEqual(c.groups.map((g) => [g.title, g.sub, g.rows.length]), [
  ["Booked visit", "Booked · Sun 20 Dec 1:30 PM", 1],
  ["Agreed · no visit yet", "not booked yet", 1],
  ["25 Nov", "2 notes", 2],
  ["18 Nov", "1 note", 1],
  ["3 Nov", "1 note", 1],
  ["1 Oct", "1 note", 1],
  ["1 Sep", "1 note", 1],
]);
assert.deepEqual([c.groups[1].warn, c.groups[0].warn, c.groups[0].ring, c.groups[2].dot], [true, false, "dashed", "#111318"]);
const rctRow = c.groups[2].rows[0];
assert.deepEqual([rctRow.tooth, rctRow.name, rctRow.pill.label, rctRow.pill.bg, rctRow.ins?.name, rctRow.ins?.mono, rctRow.price], ["UR6", "Root canal", "Ongoing", "#DBEAFE", "AXA", "AX", "2,400 EGP"]);
// A row carries what was written on the treatment, and how it opens.
assert.deepEqual([rctRow.tap, rctRow.text], ["edit", notes.find((n) => n.id === rctRow.id)!.text]);
assert.equal(c.groups[1].rows[0].tap, "do");
assert.equal(clinicalView({ ...base, canWrite: false }).groups[2].rows[0].tap, "");
assert.deepEqual(c.chips.map((x) => x.label), ["All 8", "Ongoing 1", "Planned 2", "Done 5"]);
assert.deepEqual(c.insChips, [{ name: "AXA", label: "AXA 1", mono: "AX", bg: "#1D4ED8", on: false }]);
assert.equal(c.empty, "");
// A picked tooth keeps only its own notes.
const picked = clinicalView({ ...base, sel: "16" });
assert.deepEqual(picked.groups.map((g) => g.rows.map((r) => r.name)).flat(), ["Zirconia crown", "Root canal", "Exam"]);
assert.equal(clinicalView({ ...base, sel: "18" }).empty, "UR8 is missing. Nothing else recorded.");
assert.equal(clinicalView({ ...base, sel: "11" }).empty, "Nothing recorded on UR1 yet.");
assert.equal(clinicalView({ ...base, sel: "11", chip: "planned" }).empty, "Nothing planned on UR1.");
// Search: a tooth, or words; an insurer chip.
assert.deepEqual(clinicalView({ ...base, q: "17", numbering: "fdi" }).groups.map((g) => g.title), ["3 Nov", "1 Sep"]);
assert.deepEqual(clinicalView({ ...base, q: "axa" }).groups.map((g) => g.rows[0].name), ["Root canal"]);
assert.deepEqual(clinicalView({ ...base, insurer: "AXA" }).groups.length, 1);
assert.equal(clinicalView({ ...base, q: "zzz" }).empty, 'Nothing found for "zzz".');
assert.equal(clinicalView({ ...base, notes: [] }).empty, "No clinical notes yet.");
assert.equal(clinicalView({ ...base, showMoney: false }).groups[2].rows[0].price, "");
assert.deepEqual(clinicalView({ ...base, lang: "ar" }).groups.slice(0, 3).map((g) => [g.title, g.sub]), [["زيارة محجوزة", "محجوز · الأحد 20 ديسمبر 1:30 م"], ["متفق عليه · بدون زيارة", "لم يُحجز بعد"], ["25 نوفمبر", "2 ملاحظة"]]);

// The notebook: hidden entries left out, newest first, signed.
const at = (m: number, d: number) => new Date(2026, m - 1, d, 10).getTime();
const entries = [
  notebookEntryFrom("e1", { patientId: "p1", text: "Strong gag reflex.", uid: "u-ali", name: "Dr Ali", role: "Dentist", at: at(10, 12) }),
  notebookEntryFrom("e2", { patientId: "p1", text: "Prefers mornings.", uid: "u-desk", name: "Hoda", role: "Receptionist", at: at(11, 20) }),
  notebookEntryFrom("e3", { patientId: "p1", text: "Hidden one.", uid: "u-ali", name: "Dr Ali", role: "Dentist", at: at(11, 21), hiddenAt: at(11, 22) }),
];
const nb = notebookView(entries, { uid: "u-ali", role: "Dentist" }, { name: "Mona Adel", gender: "Female" }, "Dr Ali", TODAY, "en");
assert.deepEqual([nb.count, nb.last, nb.lastSign, nb.aria], ["2 notes", "Prefers mornings.", "— Hoda (desk), 20 Nov", "Open the notebook, 2 notes"]);
assert.deepEqual(nb.list.map((e) => [e.id, e.sign, e.canHide]), [["e2", "— Hoda (desk), 20 Nov", false], ["e1", "— Dr Ali, 12 Oct", true]]);
assert.deepEqual([nb.who, nb.placeholder, nb.save], ["Mona Adel · for everyone who treats her", "Write a note about Mona…", "Save note · signed Dr Ali"]);
const nb0 = notebookView([], { uid: "u-ali", role: "Dentist" }, { name: "Youssef Fathy", gender: "" }, "Dr Ali", TODAY, "en");
assert.deepEqual([nb0.count, nb0.last, nb0.lastSign, nb0.empty, nb0.who], ["empty", "Write anything everyone should know about Youssef.", "", true, "Youssef Fathy · for everyone who treats them"]);
assert.equal(notebookView(entries, { uid: "u-x", role: "Owner" }, { name: "Mona Adel", gender: "Female" }, "Dr X", TODAY, "en").list.every((e) => e.canHide), true, "the owner may hide any entry");
assert.equal(notebookView(entries, { uid: "u-ali", role: "Dentist" }, { name: "Mona Adel", gender: "Female" }, "Dr Ali", TODAY, "ar").count, "2 ملاحظة");

// Money: the route's own totals, worded; nothing recomputed here.
const answer = {
  totals: { cost: 2700, paid: 1500, awaitingInsurer: 600, balance: 600 },
  rows: [
    { id: "r4", type: "payment" as const, date: "2026-11-26", description: "AXA settlement", paid: 500, payerName: "AXA" },
    { id: "r3", type: "payment" as const, date: "2026-11-25", description: "Cash", paid: 1000 },
    { id: "r2", type: "procedure" as const, date: "2026-11-25", description: "Root canal (16)", cost: 2400, doctorName: "Dr Ali Samir", payerName: "AXA" },
    { id: "r1", type: "procedure" as const, date: "2026-11-18", description: "Exam", cost: 300 },
    { id: "r0", type: "procedure" as const, date: "2026-11-18", description: "Free check", cost: 0 },
  ],
};
const mv = moneyView(answer, notes, "palmer", TODAY, "en");
assert.deepEqual(mv.boxes, [{ label: "Treatments", value: "2,700 EGP", warn: false }, { label: "Paid", value: "1,500 EGP", warn: false }, { label: "Still owed", value: "600 EGP", warn: true }]);
assert.equal(mv.awaiting, "Insurance still owes the clinic 600 EGP. It is not counted as the patient's debt.");
assert.deepEqual(mv.charged.rows.map((r) => [r.tag, r.name, r.meta, r.amount]), [["25 Nov", "Root canal (16)", "Dr Ali Samir · AXA", "2,400 EGP"], ["18 Nov", "Exam", "", "300 EGP"]]);
assert.deepEqual([mv.charged.count, mv.charged.total], ["2 items", "2,700 EGP"]);
assert.deepEqual(mv.pays.rows.map((r) => [r.tag, r.name, r.meta, r.amount]), [["INS", "AXA settlement", "26 Nov · AXA", "500 EGP"], ["PAID", "Cash", "25 Nov", "1,000 EGP"]]);
assert.deepEqual([mv.pays.count, mv.pays.total], ["2 payments", "1,500 EGP"]);
assert.deepEqual(mv.split, { patient: "1,000 EGP", insurer: "500 EGP", insurerName: "AXA", patientPct: 67, insurerPct: 33 });
assert.deepEqual(mv.owed, { label: "Still owed by the patient", value: "600 EGP", bg: "#FEF3C7", ink: "#7A5C00" });
assert.deepEqual(mv.agreed.rows.map((r) => [r.tag, r.name, r.amount]), [["UR6", "Zirconia crown", "4,500 EGP"], ["LL7", "Composite filling", "900 EGP"]]);
assert.equal(mv.agreed.total, "5,400 EGP");
const credit = moneyView({ totals: { cost: 100, paid: 400, awaitingInsurer: 0, balance: -300 }, rows: [] }, [], "palmer", TODAY, "en");
assert.deepEqual([credit.owed.label, credit.owed.value, credit.owed.bg, credit.split, credit.awaiting], ["Paid in advance (credit)", "300 EGP", "#DCFCE7", null, ""]);
assert.equal(moneyView({ totals: { cost: 0, paid: 0, awaitingInsurer: 0, balance: 0 }, rows: [] }, [], "palmer", TODAY, "en").owed.label, "All paid");
assert.equal(moneyView(answer, notes, "palmer", TODAY, "ar").boxes[2].label, "المتبقي");

console.log("staff app chart, notebook, money: ok");
