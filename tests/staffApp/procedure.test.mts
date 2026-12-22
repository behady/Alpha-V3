// The procedure note: picking teeth, a treatment, who pays, the discount, and what goes to the website.
import assert from "node:assert/strict";
import { computeProcedurePricing } from "../../src/lib/procedurePricing";
import { parsePayers } from "../../src/lib/payers";
import { parseDiscountSettings, parsePriceLists } from "../../src/lib/priceLists";
import { noteFromDoc } from "../../apps/staff/src/logic/file";
import { archOf, jobNotesOf, newState, nextPayer, pickService, pricing, procView, saveBody, savedLine, serviceFromDoc, stateFromNote, tapArch, tapTooth, type Catalog, type ProcCtx, type ProcState } from "../../apps/staff/src/logic/procedure";

const TODAY = "2026-12-16";
const services = [
  serviceFromDoc("s-rct", { name: "Root canal", price: 2400, prices: { axa: 2040 } })!,
  serviceFromDoc("s-fill", { name: "Composite filling", nameAr: "حشو كومبوزيت", price: 900, pricingMode: "per_tooth" })!,
  serviceFromDoc("s-scale", { name: "Scaling and polishing", price: 600, pricingMode: "flat" })!,
  serviceFromDoc("s-white", { name: "Whitening", price: 3000, pricingMode: "per_arch" })!,
  serviceFromDoc("s-crown", { name: "Zirconia crown", price: "4500" })!,
];
assert.equal(serviceFromDoc("x", { name: "  " }), null, "a nameless row is not a treatment");
assert.deepEqual([services[0].mode, services[2].mode, services[4].price], ["per_tooth", "flat", 4500]);
const catalog: Catalog = {
  services,
  lists: parsePriceLists({ lists: [{ id: "standard", name: "Standard", isDefault: true }, { id: "axa", name: "AXA" }] }),
  payers: parsePayers({ payers: [{ id: "private", name: "Private", isDefault: true, active: true }, { id: "axa", name: "AXA", priceListId: "axa", format: "axa", active: true, services: ["s-rct", "s-fill", "s-scale"] }, { id: "gasco", name: "GASCO", active: true }, { id: "old", name: "Old insurer", active: false }] }),
  discounts: parseDiscountSettings({ maxDiscountPercentNonAdmin: 20 }),
  staffLimit: 10,
  mostUsed: ["Root canal", "Scaling and polishing", "Gone treatment"],
};
const svc = (name: string) => services.find((s) => s.name === name)!;
const rawNotes = [
  { id: "n-rct", data: { patientId: "p1", tooth: "16", procedure: "Root canal", procedures: ["Root canal"], status: "Ongoing", cost: 2160, unitCost: 2400, discountMode: "percent", discountValue: 10, discountReason: "Promotion", payerId: "axa", payerName: "AXA", doctorId: "st-omar", date: "2026-12-02", note: "Canals dressed.", appointmentId: "a-old", pricingMode: "per_tooth" } },
  { id: "n-crown", data: { patientId: "p1", tooth: "16", procedure: "Zirconia crown", status: "Planned", cost: 4500, unitCost: 4500, date: "2026-12-01", appointmentId: "a-today", doctorId: "st-ali" } },
  { id: "n-plan", data: { patientId: "p1", tooth: "36", procedure: "Implant", status: "Planned", cost: 15000, planId: "pl1", date: "2026-12-01" } },
  { id: "n-claim", data: { patientId: "p1", tooth: "26", procedure: "Composite filling", status: "Planned", cost: 0, claimId: "c1", date: "2026-12-01" } },
  { id: "n-done", data: { patientId: "p1", tooth: "Gen", procedure: "Scaling and polishing", status: "Completed", cost: 600, date: "2026-11-25" } },
];
const notes = rawNotes.map((r) => noteFromDoc(r.id, r.data));
const ctx: ProcCtx = {
  catalog, notes, jobs: jobNotesOf(rawNotes), apptId: "a-today", clinicId: "c-one", patient: { id: "p1", name: "Mona Adel" }, time: "10:30 AM",
  me: { staffId: "st-ali", name: "Dr Ali Samir" }, role: "Dentist", permissions: [], showMoney: true, numbering: "palmer", lang: "en", today: TODAY,
  requestKey: "k_12345678", mode: "new", startStatus: null, error: "", saved: false, busy: false,
};
const view = (s: ProcState, over: Partial<ProcCtx> = {}) => procView(s, { ...ctx, ...over });

// ── Teeth ────────────────────────────────────────────────────────────────
let s = newState(catalog.payers, null);
assert.deepEqual([s.payerId, s.status, s.teeth, s.service, s.dmode], ["private", "done", [], null, "egp"]);
assert.equal(newState(catalog.payers, "planned").status, "planned");
s = tapTooth(s, "16");
s = tapTooth(s, "15");
assert.deepEqual(s.teeth, ["16", "15"]);
assert.deepEqual(tapTooth(s, "16").teeth, ["15"], "a second tap takes the tooth off");
const upper = tapArch(newState(catalog.payers, null), "upper");
assert.equal(upper.teeth.length, 16);
assert.equal(archOf(upper.teeth, false), "upper");
assert.deepEqual(tapArch(upper, "upper").teeth, [], "the same tick again clears it");
assert.deepEqual(tapTooth(upper, "36").teeth, ["36"], "a tooth tapped after a jaw tick starts a new pick");
assert.equal(archOf(tapArch(upper, "full").teeth, false), "full");
const milk = tapArch({ ...newState(catalog.payers, null), child: true }, "lower");
assert.deepEqual([milk.teeth.length, archOf(milk.teeth, true), milk.teeth.includes("85")], [10, "lower", true]);
assert.equal(view(upper).pickedText, "Upper");
assert.equal(view(s).pickedText, "UR6, UR5");
assert.equal(view(s, { numbering: "fdi" }).pickedText, "16, 15");
assert.equal(view(newState(catalog.payers, null)).pickedText, "nothing yet");
assert.deepEqual(view(s).ticks.map((t) => [t.label, t.on]), [["Upper", false], ["Lower", false], ["Full mouth", false]]);
// One tooth picked: what already stands on it.
assert.deepEqual(view(tapTooth(newState(catalog.payers, null), "16")).info, { tooth: "UR6", text: "Root canal · ongoing", dot: "#2563EB" });
assert.deepEqual(view(tapTooth(newState(catalog.payers, null), "11")).info, { tooth: "UR1", text: "Nothing on this tooth yet", dot: "#CBD5E1" });
assert.equal(view(s).info, null);
assert.deepEqual(view(s).mouthChips, [{ label: "Scaling and polishing · done 25 Nov", stage: "done" }]);
assert.equal(view(s).chart.UR.filter((c) => c.picked).length, 2);

// ── Treatment, who pays, price ───────────────────────────────────────────
assert.deepEqual([view(s).resultsTitle, view(s).results.map((r) => [r.name, r.price])], ["Your most used", [["Root canal", "2,400 EGP"], ["Scaling and polishing", "600 EGP"]]]);
assert.deepEqual([view({ ...s, query: "fill" }).resultsTitle, view({ ...s, query: "fill" }).results.map((r) => r.name)], ["Matches", ["Composite filling"]]);
assert.deepEqual(view({ ...s, query: "حشو" }).results.map((r) => r.name), ["Composite filling"]);
assert.deepEqual(view({ ...s, query: "حشو" }, { lang: "ar" }).results.map((r) => r.label), ["حشو كومبوزيت"]);
assert.deepEqual([view({ ...s, query: "zzz" }).resultsTitle, view({ ...s, query: "zzz" }).results], ["No treatment with that name", []]);
assert.deepEqual(view({ ...s, query: "o", payerId: "axa" }).results.map((r) => r.name), ["Root canal", "Composite filling", "Scaling and polishing"], "an insurer's menu holds only what it covers");
assert.equal(view({ ...s, mostUsed: undefined } as ProcState, { catalog: { ...catalog, mostUsed: [] } }).resultsTitle, "Treatments");

s = pickService(s, svc("Root canal"), catalog);
assert.deepEqual([s.service, s.price, s.query], ["Root canal", "2400", ""]);
assert.equal(view(s).payerLabel, "Private");
const axa = nextPayer(s, catalog);
assert.deepEqual([axa.payerId, axa.price, view(axa).payerLabel], ["axa", "2040", "AXA · needs approval"]);
const gasco = nextPayer(axa, catalog);
assert.deepEqual([gasco.payerId, gasco.price, view(gasco).payerLabel], ["gasco", "2400", "GASCO"]);
assert.equal(nextPayer(gasco, catalog).payerId, "private", "a retired insurer is never offered");

assert.deepEqual(pricing(s, catalog), { mode: "per_tooth", units: 2, unit: 2400, base: 4800, off: 0, final: 4800, percent: 0 });
assert.deepEqual([view(s).priceLabel, view(s).payNote, view(s).payTotal], ["Price per tooth · EGP", "2,400 × 2 teeth = 4,800 EGP", "4,800 EGP"]);
const off10 = { ...s, discount: "10", dmode: "pct" as const, reason: "Promotion" };
assert.deepEqual(pricing(off10, catalog), { mode: "per_tooth", units: 2, unit: 2400, base: 4800, off: 480, final: 4320, percent: 10 });
assert.deepEqual([view(off10).payNote, view(off10).payTotal, view(off10).over, view(off10).discLine], ["2,400 × 2 teeth = 4,800 EGP · 10% off", "4,320 EGP", false, "Your discount limit: up to 10% · set by the owner"]);
const off25 = { ...off10, discount: "25" };
assert.deepEqual([view(off25).over, view(off25).payTotal, view(off25).payNote, view(off25).saveLabel, view(off25).discLine], [true, "4,800 EGP", "Saved at full price until the owner approves · asking for 25% off", "Save · ask the owner", "Over your 10% limit · the owner must approve this discount"]);
// A step of a plan option: the same discount box, but a plan has no "ask the owner" — a discount
// over the dentist's limit is not added, and no reason is asked for.
const opt10 = { ...off10, reason: "" };
assert.deepEqual([view(opt10, { option: true }).canSave, view(opt10, { option: true }).reasons, view(opt10, { option: true }).payTotal, view(opt10, { option: true }).footHint], [true, [], "4,320 EGP", "Signed automatically · Dr Ali Samir"]);
assert.equal(view(opt10).canSave, false, "a procedure note still asks for the reason");
const opt25 = { ...off25, reason: "" };
assert.deepEqual([view(opt25, { option: true }).canSave, view(opt25, { option: true }).over, view(opt25, { option: true }).discLine, view(opt25, { option: true }).payNote], [false, true, "Over your 10% limit · lower it to add this to the plan", "2,400 × 2 teeth = 4,800 EGP · 25% off"]);
assert.equal(view(opt25, { option: true, lang: "ar" }).discLine, "أعلى من حدّك 10% · قلّله عشان يتضاف للخطة");
assert.equal(view(opt25, { option: true, role: "Owner" }).canSave, true);
const egp = { ...tapTooth(tapTooth(newState(catalog.payers, null), "16"), "16"), teeth: ["16"], service: "Root canal", price: "2400", discount: "200", dmode: "egp" as const, reason: "Staff" };
assert.deepEqual([view(egp).payNote, view(egp).payTotal], ["Patient pays · 200 EGP off", "2,200 EGP"]);
assert.equal(view({ ...egp, payerId: "gasco" }).payNote, "Billed to GASCO · 200 EGP off");
assert.equal(view({ ...egp, discount: "", price: "0" }).payTotal, "Included");
// The owner and an admin have no limit: no limit line at all.
assert.equal(view(off25, { role: "Owner" }).discLine, "");
assert.equal(view(off25, { role: "Owner" }).over, false);
// No personal limit: the clinic's rule (20%).
assert.equal(view(off25, { catalog: { ...catalog, staffLimit: null } }).discLine, "Over your 20% limit · the owner must approve this discount");
// Flat and per-jaw treatments.
const scale = pickService(upper, svc("Scaling and polishing"), catalog);
assert.deepEqual([pricing(scale, catalog).units, view(scale).priceLabel, view(scale).payNote, view(scale).payTotal], [1, "Price · EGP", "Patient pays", "600 EGP"]);
const white = pickService(tapArch(upper, "full"), svc("Whitening"), catalog);
assert.deepEqual([pricing(white, catalog).units, view(white).priceLabel, view(white).payNote], [2, "Price per jaw · EGP", "3,000 × 2 jaws = 6,000 EGP"]);
assert.equal(view(pickService(upper, svc("Whitening"), catalog)).payNote, "Patient pays", "one jaw: nothing to multiply");

// The phone's preview is the website's own arithmetic.
for (const name of services.map((x) => x.name)) {
  for (const teeth of [["16"], ["16", "15", "36"], upper.teeth, tapArch(upper, "full").teeth]) {
    for (const [dmode, discount] of [["egp", ""], ["egp", "250"], ["pct", "12.5"], ["pct", "100"], ["egp", "999999"]] as const) {
      for (const payerId of ["private", "axa"]) {
        const st = { ...pickService({ ...newState(catalog.payers, null), teeth, payerId }, svc(name), catalog), dmode, discount };
        const mine = pricing(st, catalog);
        const web = computeProcedurePricing({ procedures: [name], services: services.map((x) => ({ id: x.id, name: x.name, price: x.price, prices: x.prices, pricingMode: x.mode })), selectedTeeth: teeth, typedUnitCost: Number(st.price), priceListId: payerId === "axa" ? "axa" : "standard", discountMode: discount ? (dmode === "pct" ? "percent" : "fixed") : null, discountValue: discount ? Number(discount) : null });
        assert.deepEqual([mine.base, mine.off, mine.final, mine.units], [web.listPrice, web.discountAmount, web.cost, web.pricingUnits], `${name} × ${teeth.length} ${dmode} ${discount} ${payerId}`);
      }
    }
  }
}

// ── Saving ───────────────────────────────────────────────────────────────
const blank = newState(catalog.payers, null);
assert.deepEqual([view(blank).canSave, view(blank).saveLabel, view(blank).footHint], [false, "Save procedure", "Pick a tooth and a treatment to save"]);
assert.deepEqual([view(s).canSave, view(s).footHint], [true, "Signed automatically · Dr Ali Samir"]);
assert.deepEqual([view({ ...off10, reason: "" }).canSave, view({ ...off10, reason: "" }).footHint], [false, "Pick a reason for the discount"]);
assert.deepEqual(view(off10).reasons.slice(0, 2).map((r) => [r.id, r.label, r.on]), [["Promotion", "Promotion", true], ["Family & friends", "Family & friends", false]]);
assert.deepEqual(view(s).reasons, [], "no discount, no reason to ask for");
assert.equal(view({ ...s, status: "planned" }).saveLabel, "Add to plan");
assert.equal(view(s, { error: "no internet" }).saveLabel, "Try again");
assert.equal(view(s, { error: "no internet" }).errorLine, "Not saved · no internet. Everything you typed is kept here.");
assert.equal(view(s, { saved: true }).saveLabel, "Saved ✓");
assert.equal(view(s, { saved: true }).canSave, false);
assert.deepEqual([view(s).title, view(s).who], ["Procedure note", "Mona Adel · 10:30 AM visit"]);
assert.equal(view(s, { time: "" }).who, "Mona Adel");
assert.equal(view(s, { startStatus: "planned" }).title, "Add to plan");

assert.deepEqual(saveBody({ ...off10, details: " Canals sealed. " }, ctx), {
  action: "create", clinicId: "c-one", patientId: "p1", appointmentId: "a-today", procedures: ["Root canal"], selectedTeeth: ["16", "15"], unitCost: 2400,
  doctorId: "st-ali", status: "Completed", note: "Canals sealed.", date: TODAY, payerId: "private", discountMode: "percent", discountValue: 10, discountReason: "Promotion", requestKey: "k_12345678",
});
const plain = saveBody({ ...s, status: "planned" }, { ...ctx, apptId: "" });
assert.deepEqual([plain.status, plain.appointmentId, plain.discountMode, plain.discountValue, plain.discountReason], ["Planned", null, "none", null, null]);
// Without the money permission the phone names no price and no discount: the server prices it.
const quiet = saveBody(off10, { ...ctx, showMoney: false });
assert.deepEqual(["unitCost" in quiet, quiet.discountMode], [false, "none"]);
const quietView = view(off10, { showMoney: false });
assert.deepEqual([quietView.showMoney, quietView.results.every((r) => r.price === ""), quietView.payTotal, quietView.reasons, quietView.canSave], [false, true, "", [], true]);

// ── Editing, and the one-tap cards ───────────────────────────────────────
assert.deepEqual(ctx.jobs.map((n) => n.id), ["n-rct", "n-crown"], "no plan jobs, no insurance approvals, nothing finished");
assert.deepEqual(view(blank).jobs.map((j) => [j.id, j.text, j.tag, j.price, j.on, j.booked]), [
  ["n-crown", "UR6 · Zirconia crown", "Booked for today · one tap fills it in", "4,500 EGP", false, true],
  ["n-rct", "UR6 · Root canal", "Started · tap to carry on", "2,160 EGP", false, false],
]);
assert.equal(view(blank).jobsHint, "Tap the one you do today. It fills in the tooth, treatment and price.");
assert.equal(view(blank, { showMoney: false }).jobs[0].price, "");
assert.deepEqual(view(blank, { mode: "edit" }).jobs, [], "an edit is about one treatment");
assert.deepEqual(view(blank, { startStatus: "planned" }).jobs, []);

const edit = stateFromNote("n-rct", rawNotes[0].data, false);
assert.deepEqual([edit.teeth, edit.service, edit.price, edit.discount, edit.dmode, edit.reason, edit.payerId, edit.status, edit.details, edit.noteId, edit.fromJob], [["16"], "Root canal", "2400", "10", "pct", "Promotion", "axa", "ongoing", "Canals dressed.", "n-rct", false]);
const ev = view(edit, { mode: "edit" });
assert.deepEqual([ev.title, ev.saveLabel, ev.payTotal], ["Edit procedure", "Save changes", "2,160 EGP"]);
assert.deepEqual(saveBody({ ...edit, status: "done", details: "Sealed." }, { ...ctx, mode: "edit" }), {
  action: "update", clinicId: "c-one", noteId: "n-rct", patientId: "p1", procedures: ["Root canal"], selectedTeeth: ["16"], unitCost: 2400,
  doctorId: "st-omar", status: "Completed", note: "Sealed.", date: "2026-12-02", payerId: "axa", discountMode: "percent", discountValue: 10, discountReason: "Promotion", pricingMode: "per_tooth",
});
// An edit without the money permission hands the stored price and discount back untouched.
const blind = saveBody(edit, { ...ctx, mode: "edit", showMoney: false });
assert.deepEqual([blind.unitCost, blind.discountMode, blind.discountValue, blind.discountReason], [2400, "percent", 10, "Promotion"]);
// A fixed discount, a whole-mouth note and a note with nobody's name on it.
const fixed = stateFromNote("x", { tooth: "Gen", procedures: ["Scaling and polishing"], status: "Completed", unitCost: 600, discountMode: "fixed", discountValue: 100, discountReason: "Staff", date: "2026-11-25" }, false);
assert.deepEqual([fixed.teeth, fixed.discount, fixed.dmode, fixed.payerId], [[], "100", "egp", "private"]);
assert.equal(saveBody(fixed, { ...ctx, mode: "edit" }).doctorId, null, "a General treatment stays General");
assert.equal(view(fixed, { mode: "edit" }).canSave, true, "a whole-mouth note needs no tooth to be saved again");
// A one-tap card: the same note, finished today.
const job = stateFromNote("n-crown", rawNotes[1].data, true);
assert.deepEqual([job.status, job.fromJob, job.noteId], ["done", true, "n-crown"]);
const jv = view(job);
assert.deepEqual([jv.title, jv.saveLabel, jv.jobs[0].on, jv.jobsHint], ["Procedure note", "Save procedure", true, "Saving finishes that treatment, so it is not counted twice."]);
assert.equal(saveBody(job, ctx).action, "update");
assert.equal(saveBody(job, ctx).date, "2026-12-01", "the note keeps its own day; the website stamps the day it was finished");

// ── After the save ───────────────────────────────────────────────────────
assert.equal(savedLine({ ok: true }, "en"), "Saved");
assert.equal(savedLine({ ok: true, discountRequested: true }, "en"), "Saved at full price · the owner was asked about the discount");
assert.equal(savedLine({ ok: true }, "ar"), "تم الحفظ");

// ── Arabic ───────────────────────────────────────────────────────────────
const ar = view(off10, { lang: "ar", numbering: "fdi" });
assert.deepEqual([ar.title, ar.pickedText, ar.payerLabel, ar.priceLabel, ar.saveLabel], ["تسجيل إجراء", "16, 15", "خاص", "سعر السن · جنيه", "حفظ الإجراء"]);
assert.equal(ar.reasons[0].label, "عرض");
assert.deepEqual(ar.statuses.map((x) => x.label), ["مخطط", "جارٍ", "تم"]);

// An x-ray is filed in the patient's gallery, which the clinic's rules keep for "Edit patients".
// Without it the X-ray button is not offered: a picture that can never be filed would block the save.
assert.deepEqual(view(blank).shotKinds, ["photo"]);
assert.deepEqual(procView(blank, { ...ctx, permissions: ["patients.edit"] }).shotKinds, ["photo", "xray"]);
assert.deepEqual(procView(blank, { ...ctx, role: "Admin" }).shotKinds, ["photo", "xray"]);

console.log("staff app procedure note: ok");
