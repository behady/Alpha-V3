/**
 * Dentist web part 8: a plan job's state is read from its clinical notes, never stored on the plan.
 *
 *   npm run test:plan-progress
 *
 * Planned (no note) · Charged (first visit's note Planned) · Started (a note Ongoing, or a visit
 * done with more to go) · Done (the last visit's note Completed) · Cancelled (`cancelled` on the
 * plan line). Orphans: a charged note whose line left the plan. The link-ask match rules.
 */
import assert from "node:assert/strict";
import {
  doneCountWords,
  lineStates,
  matchPlannedLine,
  nextAction,
  orphanNotes,
  planDiscountShare,
  planDoneCount,
  stateWords,
  type ClinicalNoteLite,
  type LedgerLite,
} from "../src/lib/planProgress";
import { blankLine, buildSchedule, legacyCopy, optionTotals, plannedLinesForChart, planWritePayload, toPlanLine, type PlanLine, type PlanV2 } from "../src/lib/plansV2";

let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

const L = (id: string, serviceId: string, teeth: number[], o: Partial<PlanLine> = {}): PlanLine =>
  blankLine({ id, serviceId, serviceName: serviceId, teeth, unitPrice: 1000, ...o });
const plan = (lines: PlanLine[], o: Partial<PlanV2> = {}): PlanV2 => ({
  planVersion: 2,
  title: "Implant plan",
  planStatus: "active",
  options: [{ id: "A", letter: "A", name: "", lines }],
  chosenOptionId: "A",
  dentistId: "dr",
  dentistName: "Ali",
  planDiscount: { value: 0, mode: "pct" },
  ...o,
});
const N = (id: string, lineId: string, visit: number, status: string, o: Partial<ClinicalNoteLite> = {}): ClinicalNoteLite => ({
  id, planId: "P1", planOptionId: "A", planLineId: lineId, planVisit: visit, status, ...o,
});

const P = plan([
  L("a", "fill", [16]),
  L("b", "crown", [26], { visits: 2 }),
  L("c", "rct", [36], { visits: 3 }),
  L("d", "scale", []),
  L("e", "fill", [46], { cancelled: true }),
  L("f", "fill", [47]),
]);
const notes: ClinicalNoteLite[] = [
  N("n-b1", "b", 1, "Planned", { ledgerId: "g-b" }),
  N("n-c1", "c", 1, "Completed", { ledgerId: "g-c" }),
  N("n-c2", "c", 2, "Ongoing"),
  N("n-d1", "d", 1, "Completed", { ledgerId: "g-d" }),
  N("n-f1", "f", 1, "Ongoing", { ledgerId: "g-f" }),
  // Another plan's note on a line with the same id: ignored.
  { id: "x", planId: "P2", planLineId: "a", planVisit: 1, status: "Completed" },
  // An old note (no plan fields): ignored.
  { id: "old", status: "Completed", serviceId: "fill", tooth: "16" },
];
const ledger: LedgerLite[] = [
  { id: "g-b", type: "procedure", cost: 900, clinicalNoteId: "n-b1" },
  { id: "g-c", type: "procedure", cost: 2000, clinicalNoteId: "n-c1" },
  { id: "g-d", type: "procedure", cost: 500, clinicalNoteId: "n-d1" },
  { id: "g-f", type: "procedure", cost: 800, clinicalNoteId: "n-f1" },
  { id: "pay1", type: "payment", paid: 500, procedureId: "g-d" },
  { id: "pay2", type: "payment", paid: 300, procedureId: "g-c" },
  { id: "pay3", type: "payment", paid: 100, procedureId: "unrelated" },
];

check("every state from the notes", () => {
  const s = lineStates("P1", P, notes, ledger);
  assert.equal(s.get("a")!.state, "planned");
  assert.equal(s.get("b")!.state, "charged");
  assert.equal(s.get("c")!.state, "started");
  assert.equal(s.get("d")!.state, "done");
  assert.equal(s.get("e")!.state, "cancelled");
  assert.equal(s.get("f")!.state, "started");
});

check("multi-visit: the current visit, the next action per state", () => {
  const s = lineStates("P1", P, notes, ledger);
  const c = s.get("c")!;
  assert.equal(c.currentVisit, 2);
  assert.equal(c.notesByVisit.get(1)!.id, "n-c1");
  assert.equal(c.firstNoteId, "n-c1");
  assert.deepEqual(nextAction(c, P.options[0].lines[2]), { kind: "complete", noteId: "n-c2", visit: 2 });
  // Visit 2 done, a 3rd to go: Start visit 3 continues from visit 2's note.
  const s2 = lineStates("P1", P, [...notes.filter((n) => n.id !== "n-c2"), N("n-c2", "c", 2, "Completed")], ledger);
  assert.equal(s2.get("c")!.state, "started");
  assert.deepEqual(nextAction(s2.get("c")!, P.options[0].lines[2]), { kind: "continue", fromNoteId: "n-c2", visit: 3 });
  // All three Completed: done.
  const s3 = lineStates("P1", P, [...notes.filter((n) => n.id !== "n-c2"), N("n-c2", "c", 2, "Completed"), N("n-c3", "c", 3, "Completed")], ledger);
  assert.equal(s3.get("c")!.state, "done");
  assert.deepEqual(nextAction(s3.get("c")!, P.options[0].lines[2]), { kind: "none" });
  assert.deepEqual(nextAction(s.get("a")!, P.options[0].lines[0]), { kind: "create" });
  assert.deepEqual(nextAction(s.get("b")!, P.options[0].lines[1]), { kind: "start", noteId: "n-b1", visit: 1 });
  assert.deepEqual(nextAction(s.get("f")!, P.options[0].lines[5]), { kind: "complete", noteId: "n-f1", visit: 1 });
  assert.deepEqual(nextAction(s.get("e")!, P.options[0].lines[4]), { kind: "none" });
});

check("money: the charge, what was paid against it, what is left", () => {
  const s = lineStates("P1", P, notes, ledger);
  assert.deepEqual(s.get("d")!.chargeRowIds, ["g-d"]);
  assert.equal(s.get("d")!.charged, 500);
  assert.equal(s.get("d")!.paid, 500);
  assert.equal(s.get("d")!.balance, 0);
  assert.equal(s.get("c")!.paid, 300);
  assert.equal(s.get("c")!.balance, 1700);
  assert.equal(s.get("a")!.charged, 0);
  assert.deepEqual(s.get("a")!.chargeRowIds, []);
  // No ledger (a dentist without money access): states still work, money is unknown (0).
  assert.equal(lineStates("P1", P, notes).get("b")!.state, "charged");
});

check("a charge found by either link direction (note.ledgerId or ledger.clinicalNoteId)", () => {
  const s = lineStates("P1", P, [N("n-a1", "a", 1, "Planned", { ledgerId: "g-a" })], [{ id: "g-a", type: "procedure", cost: 700 }]);
  assert.deepEqual(s.get("a")!.chargeRowIds, ["g-a"]);
  assert.equal(s.get("a")!.balance, 700);
});

check("the latest note of a visit counts when a visit has two (Continue pressed elsewhere)", () => {
  const s = lineStates("P1", P, [N("v1", "b", 1, "Completed"), N("v2a", "b", 2, "Ongoing", { createdMs: 1 }), N("v2b", "b", 2, "Completed", { createdMs: 2 })]);
  assert.equal(s.get("b")!.notesByVisit.get(2)!.id, "v2b");
  assert.equal(s.get("b")!.state, "done");
});

check("orphans: a charged note whose line left the plan, shown once per line", () => {
  const o = orphanNotes("P1", P, [...notes, N("z1", "gone", 1, "Planned", { ledgerId: "g-z" }), N("z2", "gone", 2, "Ongoing")]);
  assert.deepEqual(o.map((x) => [x.lineId, x.note.id]), [["gone", "z1"]]);
  assert.deepEqual(orphanNotes("P1", P, notes), []);
});

check("done count and its words: x of y done (cancelled lines not counted)", () => {
  assert.deepEqual(planDoneCount("P1", P, notes), { done: 1, total: 5 });
  assert.equal(doneCountWords({ done: 1, total: 5 }, "en"), "1 of 5 done");
  assert.equal(doneCountWords({ done: 1, total: 5 }, "ar"), "1 من 5 خلصوا");
  assert.equal(doneCountWords({ done: 0, total: 0 }, "en"), "empty");
});

check("state words (EN / AR)", () => {
  const s = lineStates("P1", P, notes, ledger);
  assert.equal(stateWords(s.get("a")!, P.options[0].lines[0], "en"), "Planned · not charged yet");
  assert.equal(stateWords(s.get("b")!, P.options[0].lines[1], "en"), "Charged · not started");
  assert.equal(stateWords(s.get("c")!, P.options[0].lines[2], "en"), "Started · visit 2 of 3");
  assert.equal(stateWords(s.get("d")!, P.options[0].lines[3], "en"), "Done");
  assert.equal(stateWords(s.get("e")!, P.options[0].lines[4], "en"), "Cancelled");
  assert.equal(stateWords(s.get("a")!, P.options[0].lines[0], "ar"), "متخطط · لسه متحسبش");
  assert.equal(stateWords(s.get("d")!, P.options[0].lines[3], "ar"), "خلص");
});

check("discount share: deterministic per line, shares never add up to more than the plan discount, 0-net line", () => {
  const lines = [L("p", "a", [11], { unitPrice: 333.33 }), L("q", "a", [12], { unitPrice: 333.33 }), L("r", "a", [13], { unitPrice: 333.34 }), L("z", "a", [14], { unitPrice: 0 })];
  const opt = { id: "A", letter: "A", name: "", lines };
  for (const disc of [{ value: 100, mode: "amount" as const }, { value: 7, mode: "pct" as const }, { value: 99.99, mode: "amount" as const }]) {
    const shares = lines.map((l) => planDiscountShare(opt, disc, l.id));
    const sum = Math.round(shares.reduce((a, b) => a + b, 0) * 100) / 100;
    const planOff = optionTotals(opt, disc).planOff;
    assert.ok(sum <= planOff + 0.02, `${JSON.stringify(disc)} ${sum} vs ${planOff}`);
    assert.equal(planDiscountShare(opt, disc, "z"), 0, "a 0-net line takes no share");
  }
  // A cancelled line takes no share and is not in the denominator.
  const withCancel = { ...opt, lines: [...lines.slice(0, 3), L("x", "a", [15], { unitPrice: 1000, cancelled: true })] };
  assert.equal(planDiscountShare(withCancel, { value: 100, mode: "amount" }, "x"), 0);
  assert.equal(planDiscountShare(withCancel, { value: 100, mode: "amount" }, "p"), 33.33);
});

check("link-ask match: same service, ALL the line's teeth, a real charge, not charged, not cancelled, the chosen option of an Active plan", () => {
  const active = [{ id: "P1", plan: P }];
  const real = { ledgerId: "g-new", cost: 900 };
  // f is started (has a note), a is free.
  assert.deepEqual(matchPlannedLine(active, { serviceId: "fill", tooth: "16", ...real }, notes), { planId: "P1", optionId: "A", lineId: "a", title: "Implant plan" });
  assert.equal(matchPlannedLine(active, { serviceId: "fill", tooth: "47", ...real }, notes), null, "f already has a note");
  assert.equal(matchPlannedLine(active, { serviceId: "fill", tooth: "46", ...real }, notes), null, "e is cancelled");
  assert.equal(matchPlannedLine(active, { serviceId: "fill", tooth: "15", ...real }, notes), null, "no shared tooth");
  assert.equal(matchPlannedLine(active, { serviceId: "crown", tooth: "16", ...real }, notes), null, "another service");
  const mouth = plan([L("m", "scale", [])]);
  assert.equal(matchPlannedLine([{ id: "P9", plan: mouth }], { serviceId: "scale", tooth: "Gen", ...real }, [])?.lineId, "m", "both no teeth");
  assert.equal(matchPlannedLine([{ id: "P9", plan: mouth }], { serviceId: "scale", tooth: "11", ...real }, [])?.lineId, "m", "a line with no teeth: any treatment covers it");
  assert.equal(matchPlannedLine([{ id: "P9", plan: { ...mouth, planStatus: "draft" } }], { serviceId: "scale", tooth: "Gen", ...real }, []), null, "a Draft plan is not asked");
  assert.equal(matchPlannedLine([{ id: "P9", plan: { ...mouth, chosenOptionId: "" } }], { serviceId: "scale", tooth: "Gen", ...real }, []), null, "no option chosen yet: not asked");
  assert.equal(matchPlannedLine(active, { serviceId: "fill", tooth: "16, 17", ...real }, notes)?.lineId, "a", "more teeth than the line: covers it");
  const two = plan([L("w", "crown", [14, 15])]);
  assert.equal(matchPlannedLine([{ id: "P8", plan: two }], { serviceId: "crown", tooth: "14", ...real }, []), null, "only part of the line's teeth: never");
  assert.equal(matchPlannedLine([{ id: "P8", plan: two }], { serviceId: "crown", tooth: "14,15", ...real }, [])?.lineId, "w");
  assert.equal(matchPlannedLine(active, { serviceId: "", tooth: "16", ...real }, notes), null, "no service, no ask");
  // No real charge of its own: saved off the account, a 0 price, a continued visit.
  assert.equal(matchPlannedLine(active, { serviceId: "fill", tooth: "16" }, notes), null, "no charge link");
  assert.equal(matchPlannedLine(active, { serviceId: "fill", tooth: "16", ledgerId: "g", cost: 0 }, notes), null, "price 0");
  assert.equal(matchPlannedLine(active, { serviceId: "fill", tooth: "16", ...real, isContinued: true, continuedFromNoteId: "n" }, notes), null, "a continued visit");
  // A note saved from a plan is never asked about.
  assert.equal(matchPlannedLine(active, { serviceId: "fill", tooth: "16", planId: "P1", ...real }, notes), null);
});

check("ortho money stays out of plan jobs: an ortho row never counts as a plan charge or payment", () => {
  const p = plan([L("o", "fill", [18])]);
  const s = lineStates("P1", p, [N("no", "o", 1, "Planned", { ledgerId: "go" })], [
    { id: "go", type: "procedure", cost: 900 },
    // An ortho payment (orthoCaseId) — even one that names the plan charge — and an ortho work row.
    { id: "op", type: "payment", paid: 500, procedureId: "go", orthoCaseId: "case1" },
    { id: "ow", type: "orthoWork", cost: 3000, clinicalNoteId: "no" },
  ]);
  const o = s.get("o")!;
  assert.deepEqual(o.chargeRowIds, ["go"]);
  assert.equal(o.paid, 0);
  assert.equal(o.balance, 900);
  assert.equal(o.anyPayment, false);
});

check("an insurer job: the company's charge is off the patient's balance, Bill and Paid", () => {
  const p = plan([L("i", "fill", [18], { payerId: "gasco" }), L("j", "fill", [19])]);
  const s = lineStates("P1", p, [N("ni", "i", 1, "Planned", { ledgerId: "gi" }), N("nj", "j", 1, "Planned", { ledgerId: "gj" })], [
    { id: "gi", type: "procedure", cost: 900, payerId: "gasco" },
    { id: "gj", type: "procedure", cost: 900, payerId: "private" },
    { id: "pi", type: "payment", paid: 900, procedureId: "gi" },
  ]);
  const i = s.get("i")!;
  assert.equal(i.insurerPays, true);
  assert.deepEqual(i.patientChargeRowIds, []);
  assert.equal(i.balance, 0);
  assert.equal(i.anyPayment, true, "the company's payment still counts as a payment for Cancel");
  const j = s.get("j")!;
  assert.equal(j.insurerPays, false);
  assert.equal(j.balance, 900);
  assert.equal(j.anyPayment, false);
});

check("cancelled lines leave money, visits, the chart and the legacy copy; saved with the key only when cancelled", () => {
  const p = plan([L("a", "fill", [16]), L("e", "fill", [46], { cancelled: true })]);
  assert.equal(optionTotals(p.options[0]).total, 1000);
  assert.deepEqual(buildSchedule(p.options[0]).flatMap((v) => v.lines.map((l) => l.lineId)), ["a"]);
  assert.deepEqual(legacyCopy(p).steps.map((s) => s.id), ["a"]);
  assert.deepEqual(plannedLinesForChart([{ id: "P1", data: planWritePayload(p) as Record<string, unknown> }]).map((l) => l.id), ["a"]);
  const lines = (planWritePayload(p).options as Array<{ lines: Array<Record<string, unknown>> }>)[0].lines;
  assert.equal(lines[1].cancelled, true, "the cancelled line is kept, marked");
  assert.equal("cancelled" in lines[0], false, "a line never cancelled gains no key");
  assert.equal(toPlanLine({ id: "x", serviceName: "X" }).cancelled, undefined);
  assert.equal(toPlanLine({ id: "x", serviceName: "X", cancelled: true }).cancelled, true);
});

console.log(`plan progress: ${passed} passed`);
