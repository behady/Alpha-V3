/**
 * The phone's Plan tab: what it lists, and every plan record it writes. The records are built with
 * the website's own plan functions, so this also holds the phone's writes equal to the website's.
 * Run: npx tsx tests/staffApp/plan.test.mts
 */
import assert from "node:assert/strict";

import { blankLine, blankOption, planWritePayload, hasUndefined, toPlanV2, type PlanLine, type PlanV2 } from "../../src/lib/plansV2";
import {
  addLineFields,
  chooseFields,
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
