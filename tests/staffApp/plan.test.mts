/**
 * The phone's Plan tab: what it lists, and every plan record it writes. The records are built with
 * the website's own plan functions, so this also holds the phone's writes equal to the website's.
 * Run: npx tsx tests/staffApp/plan.test.mts
 */
import assert from "node:assert/strict";

import { blankLine, blankOption, planWritePayload, hasUndefined, toPlanV2, type PlanLine, type PlanV2 } from "../../src/lib/plansV2";
import {
  addLineFields,
  addOptionsFields,
  aiLines,
  copyOptionFields,
  newPlanWith,
  removeOptionFields,
  sentFields,
  sheetOf,
  chooseFields,
  defaultVisits,
  stepVisits,
  visitsFor,
  jobRequest,
  lastOptionId,
  lineFromForm,
  newOptionFields,
  newPlanFields,
  optionTarget,
  optionSheet,
  planTabView,
  renameFields,
  showCards,
  startJob,
  type PlanInput,
} from "../../apps/staff/src/logic/plan";
import type { Svc } from "../../apps/staff/src/logic/procedure";

const TODAY = "2026-12-16";

const line = (over: Partial<PlanLine>): PlanLine => blankLine({ pricingMode: "per_tooth", ...over });
const plan = (over: Partial<PlanV2>): PlanV2 => ({
  planVersion: 2,
  title: "Treatment plan",
  planStatus: "draft",
  options: [],
  chosenOptionId: "",
  dentistId: "st-ali",
  dentistName: "Dr Ali Samir",
  planDiscount: { value: 0, mode: "pct" },
  ...over,
});
const doc = (id: string, p: PlanV2, made: number) => ({ id, data: { ...planWritePayload(p), patientId: "pt-1", createdAt: { seconds: made } } as Record<string, unknown> });

// Plan 1: two options to compare, nothing chosen.
const crownA = { ...blankOption(0, ""), id: "opt-a", lines: [line({ id: "ln-z", serviceId: "sv-zir", serviceName: "Zirconia crown", teeth: [16], unitPrice: 4500, visits: 2, waitDays: 7 })] };
const crownB = { ...blankOption(1, "Cheaper crown"), id: "opt-b", lines: [line({ id: "ln-m", serviceId: "sv-pfm", serviceName: "Metal-ceramic crown", teeth: [16], unitPrice: 3200, visits: 2, waitDays: 7 })] };
const compare = doc("pl-compare", plan({ title: "Crown for 16", options: [crownA, crownB] }), 200);

// Plan 2: agreed and running. Root canal (3 visits) has visit 1 done; the filling is untouched;
// the scaling is charged (its note is still Planned); the whitening was cancelled.
const runOpt = {
  ...blankOption(0, "Fix the lower left"),
  id: "opt-run",
  lines: [
    line({ id: "ln-rct", serviceId: "sv-rct", serviceName: "Root canal", teeth: [36], unitPrice: 2400, visits: 3, waitDays: 7 }),
    line({ id: "ln-fill", serviceId: "sv-fill", serviceName: "Composite filling", teeth: [37], unitPrice: 900 }),
    line({ id: "ln-scale", serviceId: "sv-scale", serviceName: "Scaling and polish", teeth: [], pricingMode: "flat", unitPrice: 600 }),
    line({ id: "ln-white", serviceId: "sv-white", serviceName: "Whitening", teeth: [], pricingMode: "flat", unitPrice: 3000, cancelled: true }),
  ],
};
const running = doc("pl-run", plan({ title: "Lower left", planStatus: "active", chosenOptionId: "opt-run", options: [runOpt] }), 100);

const note = (id: string, data: Record<string, unknown>) => ({ id, data: { date: "2026-12-09", ...data } });
const notes = [
  note("n-rct1", { planId: "pl-run", planOptionId: "opt-run", planLineId: "ln-rct", planVisit: 1, status: "Completed", serviceName: "Root canal", tooth: "36", cost: 2400 }),
  note("n-scale", { planId: "pl-run", planOptionId: "opt-run", planLineId: "ln-scale", planVisit: 1, status: "Planned", serviceName: "Scaling and polish", tooth: "", cost: 600 }),
  note("n-implant", { status: "Planned", serviceName: "Implant", tooth: "46", cost: 15000 }),
  note("n-old", { status: "Completed", serviceName: "Extraction", tooth: "48", cost: 800 }),
  note("n-axa", { status: "Planned", serviceName: "Crown", tooth: "26", cost: 4000, claimId: "cl-1" }),
];

const input: PlanInput = { plans: [compare, running], notes, appts: [], showMoney: true, numbering: "fdi", lang: "en", today: TODAY };

// ── Agreed — still to do ─────────────────────────────────────────────────────
const tab = planTabView(input);
assert.deepEqual(
  tab.rows.map((r) => [r.tooth, r.name, r.sub, r.price, r.tap]),
  [
    ["36", "Root canal", "Visit 2 of 3 · tap to start", "", { kind: "start", planId: "pl-run", lineId: "ln-rct" }],
    ["37", "Composite filling", "tap when you do it", "900 EGP", { kind: "start", planId: "pl-run", lineId: "ln-fill" }],
    ["Full", "Scaling and polish", "tap when you do it", "600 EGP", { kind: "note", noteId: "n-scale" }],
    ["46", "Implant", "tap when you do it", "15,000 EGP", { kind: "note", noteId: "n-implant" }],
  ],
);
// A later visit of a treatment already charged adds nothing to what is still to pay for.
assert.equal(tab.total, "16,500 EGP");
assert.equal(tab.count, 4);
assert.equal(tab.from, "Option A · Fix the lower left");
// The progress ring: the agreed option's treatments, finished out of all (the website's own count).
assert.deepEqual(tab.ring, { done: 0, all: 3, share: 0, pct: "0%", text: "0 of 3 done", sub: "Option A · 3 still to do" });
assert.equal(planTabView({ ...input, plans: [compare] }).ring, null, "nothing agreed: no ring");
const rctDone = [2, 3].map((v) => note(`n-rct${v}`, { planId: "pl-run", planOptionId: "opt-run", planLineId: "ln-rct", planVisit: v, status: "Completed", serviceName: "Root canal", tooth: "36", cost: 0 }));
assert.deepEqual(planTabView({ ...input, notes: [...notes, ...rctDone] }).ring, { done: 1, all: 3, share: 1 / 3, pct: "33%", text: "1 of 3 done", sub: "Option A · 2 still to do" });
assert.equal(planTabView({ ...input, lang: "ar" }).ring!.text, "0 من 3 خلص");
assert.equal(planTabView({ ...input, lang: "ar" }).ring!.sub, "اختيار A · 3 لسه");

// A visit booked for a job shows its day; booked for today it says so.
const booked = planTabView({
  ...input,
  appts: [{ id: "a-1", date: "2026-12-21", status: "Scheduled", planItems: [{ planId: "pl-run", optionId: "opt-run", lineId: "ln-fill", visit: 1, serviceName: "Composite filling", teeth: [37], minutes: 30 }] }],
});
assert.equal(booked.rows[1].sub, "Booked · Mon 21 Dec");

// Without "See patient money": no price and no total anywhere.
const blind = planTabView({ ...input, showMoney: false });
assert.ok(blind.rows.every((r) => r.price === ""));
assert.equal(blind.total, "");
assert.ok(blind.cards.every((c) => c.total === ""));

// ── Plan options ─────────────────────────────────────────────────────────────
assert.deepEqual(
  tab.cards.map((c) => [c.planId, c.optionId, c.letter, c.title, c.pill, c.total, c.meta]),
  [
    ["pl-compare", "opt-a", "A", "Zirconia crown", "draft", "4,500 EGP", "2 visits · about 1 week · 1 step"],
    ["pl-compare", "opt-b", "B", "Cheaper crown", "draft", "3,200 EGP", "2 visits · about 1 week · 1 step"],
    ["pl-run", "opt-run", "A", "Fix the lower left", "chosen", "3,900 EGP", "5 visits · about 4 weeks · 3 steps"],
  ],
);
assert.equal(tab.cardsHint, "Patient has chosen");
assert.equal(planTabView({ ...input, plans: [compare] }).cardsHint, "2 to compare");
assert.equal(tab.canShow, true);
assert.equal(planTabView({ ...input, plans: [running] }).canShow, false);
assert.equal(tab.cards[0].teeth.length, 1);

// An old plan (before the builder) is not the phone's to open: it is left out, never rewritten.
assert.equal(planTabView({ ...input, plans: [{ id: "old", data: { title: "Old", steps: [{ procedure: "Crown" }], patientId: "pt-1" } }] }).cards.length, 0);

// ── One option, opened ───────────────────────────────────────────────────────
const sheetA = optionSheet(input, "pl-compare", "opt-a")!;
assert.equal(sheetA.title, "Zirconia crown");
assert.deepEqual(
  sheetA.visits.map((v) => [v.label, v.when, v.steps.map((s) => [s.tooth, s.name, s.price])]),
  [
    ["Visit 1", "first", [["16", "Zirconia crown", "4,500 EGP"]]],
    ["Visit 2", "1 week after Visit 1", [["16", "Zirconia crown", "Included"]]],
  ],
);
assert.equal(sheetA.total, "4,500 EGP");
assert.equal(sheetA.startLabel, "Patient agreed · start this plan");
assert.equal(sheetA.canEdit, true);
const sheetRun = optionSheet(input, "pl-run", "opt-run")!;
assert.equal(sheetRun.locked, true);
assert.equal(sheetRun.canEdit, false);
assert.equal(optionSheet(input, "pl-compare", "nope"), null);

// ── The patient chooses ──────────────────────────────────────────────────────
// The record is exactly what the website writes for "Choose this option".
const chosen = chooseFields(input, "pl-compare", "opt-b");
assert.ok(chosen.fields);
assert.deepEqual(chosen.fields, planWritePayload({ ...toPlanV2(compare.data), chosenOptionId: "opt-b", planStatus: "active" }, compare.data.status));
assert.equal(hasUndefined(chosen.fields), false);
assert.equal(chosen.fields!.total, 3200);
// Switching away from an option that already has charged work is refused, in words.
const two = doc("pl-two", plan({ planStatus: "active", chosenOptionId: "opt-run", options: [runOpt, { ...crownB, id: "opt-other" }] }), 50);
const refused = chooseFields({ ...input, plans: [two], notes: notes.map((n) => ((n.data as Record<string, unknown>).planId ? { id: n.id, data: { ...n.data, planId: "pl-two" } } : n)) }, "pl-two", "opt-other");
assert.equal(refused.fields, null);
assert.equal(refused.why, "This option has charged treatments. Cancel them first.");
assert.deepEqual(showCards(input).map((c) => [c.letter, c.title, c.lines.map((l) => `${l.visit}: ${l.text}`)]), [
  ["A", "Zirconia crown", ["Visit 1: Zirconia crown · 16", "Visit 2: Zirconia crown · 16"]],
  ["B", "Cheaper crown", ["Visit 1: Metal-ceramic crown · 16", "Visit 2: Metal-ceramic crown · 16"]],
]);

// ── Doing a job ──────────────────────────────────────────────────────────────
// Untouched job: Start makes its first visit (charged once by the website).
assert.deepEqual(startJob(input, "pl-run", "ln-fill"), {
  why: "",
  title: "37 · Composite filling",
  price: "900 EGP",
  charges: true,
  step: { op: "create", lineId: "ln-fill", status: "Ongoing" },
  ref: { planId: "pl-run", optionId: "opt-run", lineId: "ln-fill", visit: 1 },
  note: "",
});
// A later visit carries on from the visit before it, at no charge.
const carry = startJob(input, "pl-run", "ln-rct");
assert.deepEqual(carry.step, { op: "continue", lineId: "ln-rct", fromNoteId: "n-rct1", visit: 2 });
assert.equal(carry.charges, false);
assert.equal(carry.ref!.visit, 2);
// The requests are the website's own, field for field.
const at = { clinicId: "c-1", patientId: "pt-1", today: TODAY };
assert.deepEqual(jobRequest(startJob(input, "pl-run", "ln-fill"), at), {
  action: "create", clinicId: "c-1", patientId: "pt-1", procedures: ["plan"], selectedTeeth: [], doctorId: null, status: "Ongoing", date: TODAY,
  plan: { planId: "pl-run", optionId: "opt-run", lineId: "ln-fill", visit: 1 },
});
assert.deepEqual(jobRequest(carry, at), {
  action: "continue", clinicId: "c-1", noteId: "n-rct1", plan: { planId: "pl-run", optionId: "opt-run", lineId: "ln-rct", visit: 2 }, requestKey: "pv_pl-run_ln-rct_2",
});
assert.equal(jobRequest(startJob(input, "pl-run", "nope"), at), null);
// The note written on the plan's treatment opens as the new procedure's note.
{
  const noted = { ...runOpt, lines: runOpt.lines.map((l) => (l.id === "ln-fill" ? { ...l, note: "Deep — warn about sensitivity" } : l)) };
  const withNote = { ...input, plans: input.plans.map((d) => (d.id === "pl-run" ? doc("pl-run", plan({ title: "Lower left", planStatus: "active", chosenOptionId: "opt-run", options: [noted] }), 100) : d)) };
  const job = startJob(withNote, "pl-run", "ln-fill");
  assert.equal(job.note, "Deep — warn about sensitivity");
  assert.equal(jobRequest(job, at)!.note, "Deep — warn about sensitivity");
  assert.equal("note" in jobRequest(startJob(input, "pl-run", "ln-fill"), at)!, false);
  // The option's sheet shows it once, under the treatment's first visit.
  const notes = optionSheet(withNote, "pl-run", "opt-run")!.visits.flatMap((v) => v.steps.map((x) => x.note)).filter(Boolean);
  assert.deepEqual(notes, ["Deep — warn about sensitivity"]);
}
// Booked for today: the new note lands on that visit.
const today = startJob({ ...input, appts: [{ id: "a-today", date: TODAY, status: "Checked In", planItems: [{ planId: "pl-run", optionId: "opt-run", lineId: "ln-fill", visit: 1, serviceName: "Composite filling", teeth: [37], minutes: 30 }] }] }, "pl-run", "ln-fill");
assert.deepEqual(today.step, { op: "create", lineId: "ln-fill", status: "Ongoing", appointmentId: "a-today" });
assert.equal(jobRequest(today, at)!.appointmentId, "a-today");
// A plan with no dentist cannot be charged: it says so instead of failing on the server.
const noDentist = doc("pl-nd", plan({ planStatus: "active", chosenOptionId: "opt-run", dentistId: "", dentistName: "", options: [runOpt] }), 10);
assert.equal(startJob({ ...input, plans: [noDentist], notes: [] }, "pl-nd", "ln-fill").why, "Pick a dentist first.");

// ── Adding to an option ──────────────────────────────────────────────────────
const svc: Svc = { id: "sv-rct", name: "Root canal", nameAr: "حشو عصب", price: 2400, prices: null, mode: "per_tooth", visits: 3, waitDays: 7, durationMinutes: 60 };
const made = lineFromForm({ service: svc, teeth: ["46", "47"], price: 2400, discount: 10, dmode: "pct", payerId: "private" });
assert.deepEqual(
  [made.serviceId, made.serviceName, made.teeth, made.pricingMode, made.unitPrice, made.discount, made.visits, made.waitDays, made.minutes, made.payerId],
  ["sv-rct", "Root canal", [47, 46], "per_tooth", 2400, { value: 10, mode: "pct" }, 3, 7, 60, ""],
);
// The dentist's own number of visits and a note travel with the treatment; with neither it is as before.
const mine = lineFromForm({ service: svc, teeth: ["46"], price: 2400, discount: 300, dmode: "egp", payerId: "private", visits: 2, note: "  Calcified canals — book long visits " });
assert.deepEqual([mine.visits, mine.note, mine.discount], [2, "Calcified canals — book long visits", { value: 300, mode: "amount" }]);
assert.equal("note" in made, false);
assert.equal(lineFromForm({ service: svc, teeth: ["46"], price: 2400, discount: 0, dmode: "egp", payerId: "private", visits: 0 }).visits, 3, "0 visits is not a number of visits: the price list's own");
assert.equal(lineFromForm({ service: svc, teeth: ["46"], price: 2400, discount: 0, dmode: "egp", payerId: "private", visits: 99 }).visits, 20);
assert.equal(defaultVisits(svc, 2), 3);
assert.equal(defaultVisits({ ...svc, visits: undefined }, 1), 1);
// A one-visit treatment on several teeth is one tooth a visit until the dentist says otherwise; it
// splits evenly, so four fillings are 1, 2 or 4 visits — never 3.
const fill: Svc = { id: "sv-fill", name: "Composite filling", nameAr: "", price: 900, prices: null, mode: "per_tooth", visits: 1, waitDays: 0, durationMinutes: 30 };
const four = ["14", "15", "16", "17"];
assert.equal(defaultVisits(fill, 4), 4);
assert.deepEqual([1, 2, 3, 4, 9].map((w) => visitsFor(fill, 4, w)), [{ visits: 1, perVisit: 4 }, { visits: 2, perVisit: 2 }, { visits: 2, perVisit: 2 }, { visits: 4, perVisit: 1 }, { visits: 4, perVisit: 1 }]);
assert.deepEqual([stepVisits(fill, 4, null, -1), stepVisits(fill, 4, 2, -1), stepVisits(fill, 4, 1, -1), stepVisits(fill, 4, 2, 1), stepVisits(fill, 4, 4, 1)], [2, 1, 1, 4, 4]);
assert.deepEqual([stepVisits(svc, 1, null, 1), stepVisits(svc, 1, null, -1), stepVisits(svc, 1, 1, -1), stepVisits(svc, 1, 20, 1)], [4, 2, 1, 20]);
const halves = lineFromForm({ service: fill, teeth: four, price: 900, discount: 0, dmode: "egp", payerId: "private", visits: 2 });
assert.deepEqual([halves.visits, halves.perVisit], [2, 2]);
assert.deepEqual([made.visits, made.perVisit], [3, 1]);
const added = addLineFields(input, "pl-compare", "opt-a", made);
assert.ok(added.fields);
assert.equal(hasUndefined(added.fields), false);
const after = toPlanV2(added.fields);
assert.deepEqual(after.options[0].lines.map((l) => l.serviceName), ["Zirconia crown", "Root canal"]);
assert.equal(after.options[1].lines.length, 1);
assert.equal(after.planStatus, "draft");
// Agreed work joins the running plan: still Active, the same option chosen, nothing charged.
const joined = toPlanV2(addLineFields(input, "pl-run", "opt-run", made).fields);
// (The cancelled whitening stays on the plan, greyed, as the website keeps it.)
assert.deepEqual([joined.planStatus, joined.chosenOptionId, joined.options[0].lines.length, joined.options[0].lines[3].cancelled], ["active", "opt-run", 5, true]);
assert.deepEqual(optionTarget(input), { planId: "pl-compare" });
assert.equal(optionTarget({ ...input, plans: [running] }), null);
const thirdFields = newOptionFields(input, "pl-compare", made).fields!;
const third = toPlanV2(thirdFields);
assert.equal(lastOptionId(thirdFields), third.options[2].id);
assert.deepEqual(third.options.map((o) => [o.letter, o.lines.length]), [["A", 1], ["B", 1], ["C", 1]]);
// A Finished plan takes nothing more.
const finished = doc("pl-fin", plan({ planStatus: "finished", chosenOptionId: "opt-run", options: [runOpt] }), 5);
assert.equal(addLineFields({ ...input, plans: [finished] }, "pl-fin", "opt-run", made).why, "This plan is Finished. Set it Active to work on it.");

const renamed = renameFields(input, "pl-compare", "opt-a", "  Best crown ");
assert.equal(toPlanV2(renamed.fields).options[0].name, "Best crown");

// A patient with no plan yet: the first option starts a new Draft plan under this dentist.
const fresh = newPlanFields({ dentistId: "st-ali", dentistName: "Dr Ali Samir", line: made, lang: "en" });
assert.equal(hasUndefined(fresh), false);
const freshPlan = toPlanV2(fresh);
assert.deepEqual([freshPlan.planStatus, freshPlan.options.length, freshPlan.options[0].letter, freshPlan.options[0].lines.length, freshPlan.dentistId, freshPlan.title], ["draft", 1, "A", 1, "st-ali", "Treatment plan"]);
assert.equal(fresh.planVersion, 2);

// ── Part 9: copy an option, remove one, the AI's suggestions, sent to the patient ──────────
const copied = toPlanV2(copyOptionFields(input, "pl-compare", "opt-b").fields);
assert.deepEqual(copied.options.map((o) => [o.letter, o.name, o.lines.length]), [["A", "", 1], ["B", "Cheaper crown", 1], ["C", "", 1]]);
const copyLine = copied.options[2].lines[0];
assert.deepEqual([copyLine.serviceId, copyLine.teeth, copyLine.unitPrice, copyLine.visits], ["sv-pfm", [16], 3200, 2]);
assert.notEqual(copyLine.id, "ln-m", "a copied treatment is its own treatment");
assert.notEqual(copied.options[2].id, "opt-b");
assert.equal(copied.chosenOptionId, "", "copying chooses nothing");
// A cancelled treatment is not carried into the copy; the plan stays on the option the patient agreed.
const copiedRun = toPlanV2(copyOptionFields(input, "pl-run", "opt-run").fields);
assert.deepEqual(copiedRun.options[1].lines.map((l) => l.serviceId), ["sv-rct", "sv-fill", "sv-scale"]);
assert.equal(copiedRun.chosenOptionId, "opt-run");
assert.equal(copyOptionFields({ ...input, plans: [finished] }, "pl-fin", "opt-run").why, "This plan is Finished. Set it Active to work on it.");
assert.equal(copyOptionFields(input, "pl-compare", "nope").why, "The plan changed meanwhile. Open it again.");

const removed = toPlanV2(removeOptionFields(input, "pl-compare", "opt-a").fields);
assert.deepEqual(removed.options.map((o) => [o.id, o.letter]), [["opt-b", "A"]], "the options left take the letters in order");
assert.equal(removeOptionFields(input, "pl-run", "opt-run").why, "The patient agreed this option. It stays.");
assert.equal(removeOptionFields({ ...input, lang: "ar" }, "pl-run", "opt-run").why, "المريض وافق على الاختيار ده. مش هيتشال.");
const single = doc("pl-one", plan({ options: [crownA] }), 300);
assert.equal(removeOptionFields({ ...input, plans: [single] }, "pl-one", "opt-a").why, "This is the plan's only option. Change it instead.");
assert.equal(removeOptionFields({ ...input, plans: [finished] }, "pl-fin", "opt-run").why, "This plan is Finished. Set it Active to work on it.");
assert.equal(removeOptionFields(input, "pl-compare", "nope").why, "The plan changed meanwhile. Open it again.");

// The AI answers in visits of steps (the website's route, priced on the clinic's list). The phone
// keeps each treatment once: a root canal the AI spread over two visits is one treatment of two visits.
const catalog: Svc[] = [
  svc,
  { id: "sv-fill", name: "Composite filling", nameAr: "حشو كومبوزيت", price: 900, prices: null, mode: "per_tooth", visits: 1, waitDays: 0, durationMinutes: 30 },
  { id: "sv-scale", name: "Scaling and polish", nameAr: "تنظيف", price: 600, prices: null, mode: "flat", visits: 1, waitDays: 0, durationMinutes: 30 },
];
const aiOption = {
  title: "Save the tooth",
  visits: [
    { steps: [{ serviceId: "sv-rct", serviceName: "Root canal", teeth: "36", unitPrice: 2500 }, { serviceId: "sv-fill", serviceName: "Composite filling", teeth: "37, 38", unitPrice: 950 }] },
    { steps: [{ serviceId: "sv-rct", serviceName: "Root canal", teeth: "36", unitPrice: 2500 }, { serviceId: "", serviceName: "Laser magic", teeth: "", unitPrice: 0 }] },
    { steps: [{ serviceId: "sv-scale", serviceName: "Scaling and polish", teeth: "upper arch", unitPrice: 600 }, { serviceId: "sv-gone", serviceName: "Not on the list", teeth: "11", unitPrice: 100 }] },
  ],
};
const ai = aiLines(aiOption, catalog);
assert.equal(ai.skipped, 2, "a step that is not on the clinic's price list is left out, and counted");
assert.deepEqual(
  ai.lines.map((l) => [l.serviceId, l.teeth, l.unitPrice, l.visits, l.joinPrev, l.pricingMode]),
  [
    ["sv-rct", [36], 2500, 2, false, "per_tooth"],
    ["sv-fill", [37, 38], 950, 1, true, "per_tooth"],
    ["sv-scale", [], 600, 1, false, "flat"],
  ],
);
assert.equal(ai.lines[0].waitDays, 7, "waits and minutes come from the price list, as for a treatment added by hand");
assert.deepEqual(aiLines({ title: "x", visits: [] }, catalog), { lines: [], skipped: 0 });
assert.deepEqual(aiLines({ title: "x", visits: [{ steps: [{ serviceId: "sv-rct", serviceName: "Root canal", teeth: "99, 6", unitPrice: -5 }] }] }, catalog).lines.map((l) => [l.teeth, l.unitPrice]), [[[], 0]]);

// Onto the plan still being compared: the next letters, named as the AI named them.
const withAi = toPlanV2(addOptionsFields(input, "pl-compare", [{ name: "Save the tooth", lines: ai.lines }, { name: "Empty", lines: [] }]).fields);
assert.deepEqual(withAi.options.map((o) => [o.letter, o.name]), [["A", ""], ["B", "Cheaper crown"], ["C", "Save the tooth"]], "an option with no treatment is not added");
assert.equal(addOptionsFields(input, "pl-compare", [{ name: "Empty", lines: [] }]).why, "The AI found nothing it could price from the clinic's list.");
assert.equal(addOptionsFields({ ...input, plans: [finished] }, "pl-fin", [{ name: "x", lines: ai.lines }]).why, "This plan is Finished. Set it Active to work on it.");
// No plan yet: a new Draft plan holding the AI's options.
const freshAi = newPlanWith({ dentistId: "st-ali", dentistName: "Dr Ali Samir", options: [{ name: "Save the tooth", lines: ai.lines }, { name: "Other", lines: [ai.lines[2]] }], lang: "en" });
assert.equal(hasUndefined(freshAi), false);
assert.deepEqual(toPlanV2(freshAi).options.map((o) => [o.letter, o.name, o.lines.length]), [["A", "Save the tooth", 3], ["B", "Other", 1]]);
assert.equal(toPlanV2(freshAi).planStatus, "draft");

// Sending an option to the patient marks a Draft plan as shown, exactly as the website does; an agreed plan is left alone.
assert.deepEqual(sentFields(input, "pl-compare"), { status: "presented" });
assert.equal(sentFields(input, "pl-run"), null);
assert.equal(sentFields(input, "nope"), null);

// What the sheet for the patient lists: the option's treatments by visit, in the clinic's numbering.
const sheet = sheetOf({ ...input, numbering: "palmer" }, "pl-compare", "opt-a", catalog);
assert.ok(sheet);
assert.deepEqual([sheet.letter, sheet.title, sheet.total], ["A", "Zirconia crown", 4500]);
assert.deepEqual(sheet.visits.map((v) => v.rows.map((r) => [r.name, r.teeth, r.qty, r.unit])), [[["Zirconia crown", "UR6", 1, 4500]]]);
const sheetAr = sheetOf({ ...input, lang: "ar" }, "pl-run", "opt-run", catalog);
assert.ok(sheetAr);
assert.deepEqual(sheetAr.visits.flatMap((v) => v.rows.map((r) => r.name)), ["حشو عصب", "حشو كومبوزيت", "تنظيف"], "names from the price list in the sheet's language; a cancelled treatment is not on it");
assert.equal(sheetAr.total, 3900);
assert.equal(sheetOf({ ...input, showMoney: false }, "pl-compare", "opt-a", catalog)?.total, 0, "a login that may not see money sends a sheet with no prices");
assert.equal(sheetOf(input, "pl-compare", "nope", catalog), null);

// ── Arabic, and the clinic's own tooth numbering ─────────────────────────────
const ar = planTabView({ ...input, lang: "ar", numbering: "palmer" });
assert.deepEqual(ar.rows.map((r) => [r.tooth, r.sub]), [
  ["LL6", "زيارة 2 من 3 · اضغط للبدء"],
  ["LL7", "اضغط عند التنفيذ"],
  ["عام", "اضغط عند التنفيذ"],
  ["LR6", "اضغط عند التنفيذ"],
]);
assert.equal(ar.cards[0].meta, "زيارتين · حوالي أسبوع · خطوة واحدة");
assert.equal(ar.cardsHint, "المريض اختار");

console.log("staff app plan tab: ok");
