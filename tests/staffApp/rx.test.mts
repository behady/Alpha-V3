// The patient file's Prescriptions and Ortho tabs: what a saved prescription shows, what a new one
// writes (the website's own record, field for field), and the ortho case as plain figures.
import assert from "node:assert/strict";
import { orthoView } from "../../apps/staff/src/logic/ortho";
import { addDrug, canSaveRx, dropDrug, drugChoices, newRx, rxFields, rxListView, setDose } from "../../apps/staff/src/logic/rx";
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
assert.deepEqual(list[0], { id: "new", day: "Today", doctor: "", diagnosis: "", drugs: [{ name: "Brufen 400", dose: "" }, { name: "Flagyl 500", dose: "1 tab every 8 h" }], empty: "" });
assert.deepEqual([list[2].day, list[2].doctor, list[2].diagnosis, list[2].drugs], ["2 Nov", "Dr Ali", "Pericoronitis 38", [{ name: "Augmentin 1 g", dose: "1 tab every 12 h for 5 days" }]]);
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

console.log("staff app prescriptions + ortho: ok");
