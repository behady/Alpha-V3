// The patient file's Prescriptions and Ortho tabs: what a saved prescription shows, what a new one
// writes (the website's own record, field for field), and the ortho case as plain figures.
import assert from "node:assert/strict";
import { orthoView } from "../../apps/staff/src/logic/ortho";
import { cleanMoney, newOrthoStart, orthoRefusalText, orthoStartBody, orthoStartOffer, orthoStartPreview, orthoStartProblem } from "../../apps/staff/src/logic/orthoStart";
import { addDrug, addOwnDrug, canSaveRx, doseText, dropDrug, drugChoices, newRx, noteText, rxFields, rxListView, setDose, setNote } from "../../apps/staff/src/logic/rx";
import { ageSexLabel, rxDateLabel, rxSendText, rxSheetHtml } from "../../apps/staff/src/logic/rxSheet";
import { mergeDrugList } from "../../src/lib/drugList";

const TODAY = "2026-12-17";

// ── The list ─────────────────────────────────────────────────────────────────
const docs = [
  { id: "old", date: "2026-11-02", doctor: "Dr Ali", diagnosis: "Pericoronitis 38", drugs: [{ id: "a", name: "Augmentin 1 g", dose: "1 tab every 12 h for 5 days", doseAr: "قرص كل ١٢ ساعة" }], createdAt: { seconds: 100 } },
  { id: "new", date: "2026-12-17", doctor: "", diagnosis: "", drugs: [{ name: "Brufen 400" }, { name: "Flagyl 500", dose: "1 tab every 8 h" }], createdAt: { seconds: 900 } },
  { id: "photo", date: "2026-12-01", mode: "photo", drugs: [], createdAt: { seconds: 500 } },
];
const list = rxListView(docs, TODAY, "en");
assert.deepEqual(list.map((r) => r.id), ["new", "photo", "old"], "newest first");
assert.deepEqual(list[0], {
  id: "new", day: "Today", doctor: "", diagnosis: "", drugs: [{ name: "Brufen 400", dose: "", note: "" }, { name: "Flagyl 500", dose: "1 tab every 8 h", note: "" }], empty: "",
  sheet: { date: "2026-12-17", doctor: "", diagnosis: "", items: [{ name: "Brufen 400", dose: "", doseAr: "", note: "", noteAr: "" }, { name: "Flagyl 500", dose: "1 tab every 8 h", doseAr: "", note: "", noteAr: "" }] },
});
assert.deepEqual([list[2].day, list[2].doctor, list[2].diagnosis, list[2].drugs], ["2 Nov", "Dr Ali", "Pericoronitis 38", [{ name: "Augmentin 1 g", dose: "1 tab every 12 h for 5 days", note: "" }]]);
assert.equal(list[1].empty, "No medicines typed · open it on the website");
// Arabic shows the Arabic dose line when the record has one.
assert.equal(rxListView(docs, TODAY, "ar")[2].drugs[0].dose, "قرص كل ١٢ ساعة");
assert.deepEqual(rxListView([], TODAY, "en"), []);

// ── A new one ────────────────────────────────────────────────────────────────
const drugs = mergeDrugList([{ id: "d1", name: "My mouthwash", dose: "Rinse twice a day", doseAr: "مضمضة مرتين" }]);
const found = drugChoices(drugs, "my mouth", [], "en");
assert.deepEqual([found.length, found[0].name, found[0].dose], [1, "My mouthwash", "Rinse twice a day"]);
assert.ok(drugChoices(drugs, "", [], "en").length <= 8, "a short list until he types");
let rx = newRx();
assert.equal(canSaveRx(rx), false);
rx = addDrug(rx, found[0], 1);
rx = addDrug(rx, { key: "typed", name: "  Panadol Extra ", dose: "", doseAr: "", sub: "" }, 2);
assert.deepEqual(rx.items.map((i) => [i.name, i.dose, i.doseAr]), [["My mouthwash", "Rinse twice a day", "مضمضة مرتين"], ["Panadol Extra", "", ""]]);
assert.equal(addDrug(rx, { key: "x", name: "   ", dose: "", doseAr: "", sub: "" }, 3).items.length, 2, "a blank name adds nothing");
// A drug already on the prescription is not offered again.
assert.equal(drugChoices(drugs, "my mouth", rx.items, "en").length, 0);
rx = setDose(rx, rx.items[1].id, "2 tabs when needed");
assert.equal(rx.items[1].dose, "2 tabs when needed");
assert.equal(canSaveRx(rx), true);
const fields = rxFields({ ...rx, diagnosis: "  Post-extraction 46 " }, { patientId: "p1", patientName: "Mona Adel", doctor: "Dr Ali Samir", uid: "u1", today: TODAY });
assert.deepEqual(fields, {
  patientId: "p1", patientName: "Mona Adel", date: TODAY, doctor: "Dr Ali Samir", diagnosis: "Post-extraction 46", mode: "typed", createdByUid: "u1", createdByName: "Dr Ali Samir",
  drugs: [
    { id: rx.items[0].id, name: "My mouthwash", dose: "Rinse twice a day", doseAr: "مضمضة مرتين", note: "", noteAr: "" },
    { id: rx.items[1].id, name: "Panadol Extra", dose: "2 tabs when needed", doseAr: "", note: "", noteAr: "" },
  ],
});
assert.equal(dropDrug(rx, rx.items[0].id).items.length, 1);

// ── Written by hand ───────────────────────────────────────────────────────────────────────────
// A medicine that is on no list: its name, how to take it, and a line of advice.
let own = addOwnDrug(newRx(), { name: " Chlorhexidine gel ", dose: "Apply twice a day", note: "After brushing" }, 5);
assert.deepEqual(own.items.map((i) => [i.name, i.dose, i.doseAr, i.note, i.noteAr]), [["Chlorhexidine gel", "Apply twice a day", "", "After brushing", ""]]);
// Arabic words go on the sheet's Arabic line, so the website prints them right to left.
own = addOwnDrug(own, { name: "مضمضة", dose: "مرتين في اليوم", note: "بعد الأكل" }, 6);
assert.deepEqual([own.items[1].dose, own.items[1].doseAr, own.items[1].note, own.items[1].noteAr], ["", "مرتين في اليوم", "", "بعد الأكل"]);
// The box shows what was typed whichever language the app is in.
assert.deepEqual([doseText(own.items[1], "en"), noteText(own.items[1], "en"), doseText(own.items[0], "ar")], ["مرتين في اليوم", "بعد الأكل", "Apply twice a day"]);
assert.equal(addOwnDrug(own, { name: "  ", dose: "x", note: "" }, 7).items.length, 2, "no name, no medicine");
own = setNote(own, own.items[0].id, "Stop if it burns");
own = setDose(own, own.items[0].id, "مرة قبل النوم");
assert.deepEqual([own.items[0].note, own.items[0].dose, own.items[0].doseAr], ["Stop if it burns", "", "مرة قبل النوم"]);
const ownFields = rxFields(own, { patientId: "p1", patientName: "Mona", doctor: "Dr Ali", uid: "u1", today: TODAY }) as { drugs: Array<Record<string, string>> };
assert.deepEqual(ownFields.drugs[0], { id: own.items[0].id, name: "Chlorhexidine gel", dose: "", doseAr: "مرة قبل النوم", note: "Stop if it burns", noteAr: "" });
// The list shows the advice line too.
assert.deepEqual(rxListView([{ id: "x", date: TODAY, drugs: ownFields.drugs }], TODAY, "en")[0].drugs[1], { name: "مضمضة", dose: "مرتين في اليوم", note: "بعد الأكل" });

// ── The sheet (PDF) ───────────────────────────────────────────────────────────────────────────
assert.equal(rxDateLabel("2026-12-17"), "17/12/2026");
assert.equal(ageSexLabel({ dateOfBirth: "1988-12-18", gender: "female" }, TODAY), "37 Y / F", "the birthday is tomorrow");
assert.equal(ageSexLabel({ dateOfBirth: "1988-12-17", gender: "female" }, TODAY), "38 Y / F");
assert.equal(ageSexLabel({ age: "34", gender: "Male" }, TODAY), "34 Y / M", "an age typed as a number is the age");
assert.equal(ageSexLabel({ gender: "male" }, TODAY), "M");
assert.equal(ageSexLabel({}, TODAY), "—");
const page = {
  clinic: { name: "Alpha <Dental>", address: "12 Nile St", phone: "0100 123 4567", rxHeader: "", logoUrl: "javascript:alert(1)" },
  patientName: "Mona Adel", ageSex: "38 Y / F",
  rx: { date: "2026-12-17", doctor: "Ali Samir", diagnosis: "Post-extraction 46", items: [{ name: "Augmentin 1 g", dose: "1 tab every 12 h", doseAr: "قرص كل ١٢ ساعة", note: "After food", noteAr: "" }, { name: "Brufen 400", dose: "", doseAr: "", note: "", noteAr: "" }] },
};
const html = rxSheetHtml(page);
for (const part of ["Alpha &lt;Dental&gt;", "17/12/2026", "Mona Adel", "38 Y / F", "Post-extraction 46", "1.</span>Augmentin 1 g", "• 1 tab every 12 h", "• قرص كل ١٢ ساعة", "After food", "2.</span>Brufen 400", "12 Nile St", "Dr. Ali Samir", "size:A5"]) {
  assert.ok(html.includes(part), `the sheet shows ${part}`);
}
assert.ok(html.includes('<bdi dir="ltr">0100 123 4567</bdi>'), "a phone number keeps its order beside Arabic");
assert.ok(!html.includes("<img") && !html.includes("javascript:"), "only an https logo is drawn");
assert.ok(!html.includes("<script"), "nothing runs inside the sheet");
assert.ok(rxSheetHtml({ ...page, clinic: { ...page.clinic, logoUrl: "https://example.com/logo.png", rxHeader: "Oral surgery\nCairo University" } }).includes('<img src="https://example.com/logo.png"'));
assert.ok(!rxSheetHtml({ ...page, rx: { ...page.rx, diagnosis: " " } }).includes("Diagnosis"), "no diagnosis, no box for it");
assert.equal(rxSendText("sent", "x", "en"), "Prescription sent to the patient on WhatsApp as a PDF");
assert.equal(rxSendText("failed", "Sending plans on WhatsApp is not part of this clinic's subscription.", "en"), "Sending prescriptions on WhatsApp is not part of this clinic's subscription.");
assert.equal(rxSendText("failed", "This patient has no phone number.", "en"), "This patient has no phone number.");

// ── Ortho ────────────────────────────────────────────────────────────────────
const cases = [{ status: "active" as const, doctorName: "Dr Sara", startDate: "2026-09-01", total: 30000, paid: 9000, remaining: 21000, nextDue: { date: "2027-01-01", amount: 1500 }, late: { amount: 1500, count: 1 }, lastPayment: { date: "2026-11-03", amount: 1500 } }];
const o = orthoView(cases, TODAY, "en");
assert.equal(o.length, 1);
assert.deepEqual([o[0].status, o[0].who, o[0].pct], ["Active", "Dr Sara · started 1 Sep 2026", 30]);
assert.deepEqual(o[0].boxes, [{ label: "Case total", value: "30,000 EGP" }, { label: "Paid", value: "9,000 EGP" }, { label: "Still to pay", value: "21,000 EGP" }]);
assert.deepEqual([o[0].late, o[0].next, o[0].last], ["Late · 1,500 EGP · 1 instalment", "Next instalment · 1,500 EGP · 1 Jan 2027", "Last payment · 1,500 EGP · 3 Nov 2026"]);
const done = orthoView([{ status: "finished" as const, startDate: "2025-01-10", total: 20000, paid: 20000, remaining: 0 }], TODAY, "ar");
assert.deepEqual([done[0].status, done[0].who, done[0].late, done[0].next, done[0].last, done[0].pct], ["انتهت", "بدأت 10 يناير 2025", "", "", "", 100]);
assert.deepEqual(orthoView(undefined, TODAY, "en"), []);


// ── Starting a case ───────────────────────────────────────────────────────────────────────────
const team = [{ id: "s1", name: "Dr Ali", uid: "u1" }, { id: "s2", name: "Dr Sara", uid: "u2" }];
let form = newOrthoStart(TODAY, team, "u2");
assert.deepEqual(form, { total: "", down: "", months: "12", dueDay: 17, startDate: TODAY, doctorId: "s2", paidBefore: false, opening: "" });
assert.equal(newOrthoStart("2026-12-31", team, "nobody").dueDay, 28, "the instalment day stops at 28");
assert.equal(newOrthoStart(TODAY, team, "nobody").doctorId, "", "two dentists and neither is me: he chooses");
assert.equal(newOrthoStart(TODAY, [team[0]], "nobody").doctorId, "s1", "one dentist: that one");
assert.deepEqual([cleanMoney("30,000"), cleanMoney("٣٠٠٠٠"), cleanMoney("12.345"), cleanMoney("1.2.3"), cleanMoney("abc")], ["30000", "30000", "12.34", "1.23", ""]);
// The website's own checks, in its own words.
assert.equal(orthoStartProblem(form, "en"), "Enter a total greater than zero.");
form = { ...form, total: "30000", down: "40000" };
assert.equal(orthoStartProblem(form, "en"), "The down payment must be between 0 and the total.");
form = { ...form, down: "6000", months: "0" };
assert.equal(orthoStartProblem(form, "ar"), "عدد الشهور لازم يكون رقم صحيح من 1 لـ 60.");
form = { ...form, months: "12", paidBefore: true, opening: "99999" };
assert.equal(orthoStartProblem(form, "en"), "Already paid must be between 0 and the total.");
form = { ...form, paidBefore: false };
assert.equal(orthoStartProblem(form, "en"), null, "money typed and then the box unticked does not count");
assert.equal(orthoStartProblem({ ...form, doctorId: "" }, "en"), "Choose the orthodontist.");
// The table before saving, drawn by the website's engine: 6,000 down, then twelve of 2,000.
const preview = orthoStartPreview(form, TODAY, "en");
assert.ok(preview);
assert.equal(preview.remaining, "30,000 EGP");
assert.deepEqual(preview.rows, [
  { label: "Down payment", day: "17 Dec 2026", amount: "6,000 EGP", paid: false },
  { label: "Instalment 1", day: "17 Jan 2027", amount: "2,000 EGP", paid: false },
  { label: "Instalment 2", day: "17 Feb 2027", amount: "2,000 EGP", paid: false },
  { label: "Instalment 3", day: "17 Mar 2027", amount: "2,000 EGP", paid: false },
]);
assert.equal(preview.more, "and 9 more · the last one 2,000 EGP on 17 Dec 2027");
assert.equal(orthoStartPreview({ ...form, doctorId: "" }, TODAY, "en")?.rows.length, 4, "the table shows before the orthodontist is chosen");
assert.equal(orthoStartPreview({ ...form, total: "" }, TODAY, "en"), null);
// Money paid before the case was entered here covers the first rows.
const before = orthoStartPreview({ ...form, paidBefore: true, opening: "8000" }, TODAY, "en");
assert.deepEqual([before?.remaining, before?.rows[0].paid, before?.rows[1].paid, before?.rows[2].paid], ["22,000 EGP", true, true, false]);
assert.deepEqual(orthoStartBody(form, { clinicId: "c1", patientId: "p1" }), { action: "start-case", clinicId: "c1", patientId: "p1", doctorId: "s2", total: 30000, downPayment: 6000, months: 12, dueDay: 17, startDate: TODAY });
assert.equal(orthoStartBody({ ...form, paidBefore: true, opening: "8000" }, { clinicId: "c1", patientId: "p1" }).openingPaid, 8000);
// The route answers in both languages at once.
const both = "This patient already has an active ortho case. / المريض ده عنده حالة تقويم شغّالة بالفعل.";
assert.deepEqual([orthoRefusalText(both, "en"), orthoRefusalText(both, "ar"), orthoRefusalText("Plain words", "ar"), orthoRefusalText(null, "en")], ["This patient already has an active ortho case.", "المريض ده عنده حالة تقويم شغّالة بالفعل.", "Plain words", ""]);
// What the tab offers.
assert.deepEqual(orthoStartOffer({ moduleOn: true, hasActive: false, canAdd: true }, "en"), { button: true, note: "" });
assert.deepEqual(orthoStartOffer({ moduleOn: true, hasActive: true, canAdd: true }, "en"), { button: false, note: "" });
assert.equal(orthoStartOffer({ moduleOn: true, hasActive: false, canAdd: false }, "en").note, "Starting an ortho case needs permission to add payments.");
assert.equal(orthoStartOffer({ moduleOn: false, hasActive: false, canAdd: true }, "en").note, "Ortho plans are not switched on for this clinic.");

console.log("staff app prescriptions + ortho: ok");
