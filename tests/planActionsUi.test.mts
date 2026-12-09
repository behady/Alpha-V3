/**
 * Dentist web part 8: the Plan tab's job buttons (Start / Charge / Complete / Bill / Cancel) and the
 * link-ask on a treatment saved by hand.
 *
 *   npm run test:plan-actions-ui
 *
 * 1. The button rules, run on the pure step builder the screen uses (jobActions.ts): which lines a
 *    button applies to, the steps it runs, refusals with the owner's words, Bill oldest first.
 * 2. Source pins: the buttons and their permissions, colours, the unsaved-plan gate, money only
 *    through lib/moneyApi, a charged line locked.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PLAN_JOB_WORDS,
  actionGate,
  actionToast,
  allocateOldestFirst,
  canDo,
  cancelLines,
  isLocked,
  stepsFor,
  type BillRow,
} from "../src/components/patients/plan-v2/jobActions";
import { lineStates, type ClinicalNoteLite, type LedgerLite } from "../src/lib/planProgress";
import { blankLine, planWritePayload, type PlanLine, type PlanV2 } from "../src/lib/plansV2";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

const L = (id: string, o: Partial<PlanLine> = {}): PlanLine => blankLine({ id, serviceId: `s-${id}`, serviceName: id, teeth: [16], unitPrice: 1000, ...o });
const plan = (lines: PlanLine[], o: Partial<PlanV2> = {}): PlanV2 => ({
  planVersion: 2,
  title: "Plan",
  planStatus: "active",
  options: [{ id: "A", letter: "A", name: "", lines }],
  chosenOptionId: "A",
  dentistId: "dr",
  dentistName: "Ali",
  planDiscount: { value: 0, mode: "pct" },
  ...o,
});
const N = (id: string, lineId: string, visit: number, status: string, o: Partial<ClinicalNoteLite> = {}): ClinicalNoteLite => ({
  id, planId: "P", planOptionId: "A", planLineId: lineId, planVisit: visit, status, ...o,
});

const lines = [
  L("planned"),
  L("charged"),
  L("started"),
  L("multi", { visits: 3 }),
  L("done"),
  L("paid"),
  L("cancelled", { cancelled: true }),
];
const P = plan(lines);
const notes = [
  N("n-ch", "charged", 1, "Planned", { ledgerId: "g-ch" }),
  N("n-st", "started", 1, "Ongoing", { ledgerId: "g-st" }),
  N("n-m1", "multi", 1, "Completed", { ledgerId: "g-m" }),
  N("n-dn", "done", 1, "Completed", { ledgerId: "g-dn" }),
  N("n-pd", "paid", 1, "Ongoing", { ledgerId: "g-pd" }),
];
const ledger: LedgerLite[] = [
  { id: "g-ch", type: "procedure", cost: 1000 },
  { id: "g-st", type: "procedure", cost: 1000 },
  { id: "g-m", type: "procedure", cost: 3000 },
  { id: "g-dn", type: "procedure", cost: 1000 },
  { id: "g-pd", type: "procedure", cost: 1000 },
  { id: "pay", type: "payment", paid: 400, procedureId: "g-pd" },
  { id: "pay2", type: "payment", paid: 1000, procedureId: "g-dn" },
];
const prog = lineStates("P", P, notes, ledger);
const ops = (kind: Parameters<typeof stepsFor>[0]) => stepsFor(kind, lines, prog).map((s) => `${s.lineId}:${s.op}${"status" in s ? `:${s.status}` : ""}${s.op === "continue" ? `:${s.visit}` : ""}`);

/* ------------------------------------------------------------------ 1. the button rules */

check("Charge: Planned jobs only, status Planned (a charged job is never charged again)", () => {
  assert.deepEqual(ops("charge"), ["planned:create:Planned"]);
});

check("Start: Planned → first visit Ongoing; Charged → its note Ongoing; a visit done with more to go → Continue", () => {
  assert.deepEqual(ops("start"), ["planned:create:Ongoing", "charged:status:Ongoing", "multi:continue:2"]);
});

check("Complete: the current visit's note → Completed (only where a visit is Ongoing)", () => {
  assert.deepEqual(ops("complete"), ["started:status:Completed", "paid:status:Completed"]);
});

check("Cancel: not charged → plan only; charged unpaid → delete path; paid / done → refused with the owner's words", () => {
  const steps = stepsFor("cancel", lines, prog);
  assert.deepEqual(steps.map((s) => `${s.lineId}:${s.op}`), [
    "planned:cancelPlanned",
    "charged:deleteJob",
    "started:deleteJob",
    "multi:refuse",
    "done:refuse",
    "paid:refuse",
  ]);
  const words = (id: string) => (steps.find((s) => s.lineId === id) as { words: { en: string; ar: string } }).words;
  assert.equal(words("paid").en, "This treatment has a payment. Refund it from the Money tab first.");
  assert.equal(words("paid").ar, "العلاج ده عليه دفعة. رجّعها من تبويب الفلوس الأول.");
  assert.equal(words("done").en, "Done treatments can't be cancelled.");
  assert.equal(words("done").ar, "العلاج اللي خلص مينفعش يتلغي.");
  assert.equal(words("multi").en, "Done treatments can't be cancelled.", "a job with a visit already done keeps its charge");
  assert.deepEqual((steps.find((s) => s.lineId === "charged") as { noteIds: string[] }).noteIds, ["n-ch"]);
});

check("Cancel of a started multi-visit job deletes later visits first, the charged first visit last", () => {
  const p2 = plan([L("m", { visits: 3 })]);
  const pr = lineStates("P", p2, [N("v1", "m", 1, "Planned", { ledgerId: "g" }), N("v2", "m", 2, "Ongoing")], [{ id: "g", type: "procedure", cost: 900 }]);
  // v1 is Planned (charged), v2 Ongoing: nothing Completed, nothing paid.
  assert.deepEqual((stepsFor("cancel", p2.options[0].lines, pr)[0] as { noteIds: string[] }).noteIds, ["v2", "v1"]);
});

check("quick-button counts (canDo) and locks", () => {
  const n = (k: Parameters<typeof canDo>[0]) => lines.filter((l) => canDo(k, prog.get(l.id), l)).map((l) => l.id);
  assert.deepEqual(n("charge"), ["planned"]);
  assert.deepEqual(n("start"), ["planned", "charged", "multi"]);
  assert.deepEqual(n("complete"), ["started", "paid"]);
  assert.deepEqual(n("bill"), ["charged", "started", "multi", "paid"], "a paid-in-full job shows Paid, not Bill");
  assert.deepEqual(n("cancel"), ["planned", "charged", "started", "multi", "paid"]);
  assert.deepEqual(lines.filter((l) => isLocked(prog.get(l.id))).map((l) => l.id), ["charged", "started", "multi", "done", "paid"]);
  assert.equal(prog.get("paid")!.balance, 600);
  assert.equal(prog.get("done")!.balance, 0);
});

check("the gate: unsaved plan → 'Save the plan first.'; not Active or not the chosen option → choose first", () => {
  assert.deepEqual(actionGate({ saved: false, plan: P, optionId: "A" }), PLAN_JOB_WORDS.saveFirst);
  assert.equal(PLAN_JOB_WORDS.saveFirst.en, "Save the plan first.");
  assert.equal(PLAN_JOB_WORDS.saveFirst.ar, "احفظ الخطة الأول.");
  assert.equal(actionGate({ saved: true, plan: P, optionId: "A" }), null);
  assert.deepEqual(actionGate({ saved: true, plan: { ...P, planStatus: "draft" }, optionId: "A" }), PLAN_JOB_WORDS.chooseFirst);
  const two = { ...P, options: [...P.options, { id: "B", letter: "B", name: "", lines: [] }] };
  assert.deepEqual(actionGate({ saved: true, plan: two, optionId: "B" }), PLAN_JOB_WORDS.chooseFirst);
});

check("Bill: one amount spread oldest charge first, never more than each owes", () => {
  const rows: BillRow[] = [
    { chargeId: "late", lineId: "a", name: "A", charged: 500, paid: 0, balance: 500, date: "2026-12-09", order: 0 },
    { chargeId: "early", lineId: "b", name: "B", charged: 300, paid: 100, balance: 200, date: "2026-12-01", order: 1 },
    { chargeId: "same", lineId: "c", name: "C", charged: 100, paid: 0, balance: 100, date: "2026-12-09", order: 2 },
  ];
  assert.deepEqual(allocateOldestFirst(rows, 650), [{ chargeId: "early", amount: 200 }, { chargeId: "late", amount: 450 }]);
  assert.deepEqual(allocateOldestFirst(rows, 800), [{ chargeId: "early", amount: 200 }, { chargeId: "late", amount: 500 }, { chargeId: "same", amount: 100 }]);
  assert.deepEqual(allocateOldestFirst(rows, 5000).reduce((a, r) => a + r.amount, 0), 800, "never more than is owed");
  assert.deepEqual(allocateOldestFirst(rows, 0), []);
});

check("Cancel's plan write: only `cancelled: true` on those lines; the rest of the plan unchanged", () => {
  const before = planWritePayload(P) as { options: Array<{ lines: Array<Record<string, unknown>> }> };
  const after = planWritePayload(cancelLines(P, ["planned"])) as { options: Array<{ lines: Array<Record<string, unknown>> }> };
  assert.equal(after.options[0].lines[0].cancelled, true);
  assert.deepEqual({ ...after.options[0].lines[0], cancelled: undefined }, { ...before.options[0].lines[0], cancelled: undefined });
  assert.deepEqual(after.options[0].lines.slice(1), before.options[0].lines.slice(1));
});

check("toasts (EN / AR)", () => {
  assert.equal(actionToast("charge", ["Zirconia crown UR6"], 3821.19, "en"), "Zirconia crown UR6 charged · 3,821.19 added to the balance");
  assert.equal(actionToast("start", ["A", "B"], 0, "en"), "2 treatments started");
  assert.equal(actionToast("complete", ["A"], 0, "ar"), "A خلص");
  assert.equal(actionToast("cancel", ["A"], 0, "en"), "A cancelled");
});

/* ------------------------------------------------------------------ 2. source pins */

const dir = "src/components/patients/plan-v2";
const sheet = src(`${dir}/PlanSheet.tsx`);
const builder = src(`${dir}/PlanBuilder.tsx`);
const dialog = src(`${dir}/BillDialog.tsx`);

check("row order Cancel · Start · treatment; Bill turns Paid; started blue, done green", () => {
  const cancel = sheet.indexOf('aria-label={ar ? "إلغاء العلاج ده" : "Cancel this treatment"}');
  const start = sheet.indexOf('jobs.run(next.kind === "complete" ? "complete" : "start", [line.id])');
  const treatment = sheet.indexOf('empty={ar ? "اختار علاج…" : "Choose a treatment…"}');
  assert.ok(cancel > 0 && start > cancel && treatment > start, "Cancel · Start · treatment");
  assert.ok(sheet.includes('{ar ? "اتدفع" : "Paid"}') && sheet.includes('jobs.run("bill", [line.id])'));
  assert.ok(sheet.includes('p?.state === "started" ? "bg-info-tint" : p?.state === "done" ? "bg-ok-tint"'));
  for (const q of ['en: "Charge"', 'en: "Start"', 'en: "Complete"', 'en: "Bill"', 'en: "Cancel"']) assert.ok(sheet.includes(q), q);
});

check("buttons hidden when not allowed: the routes' own permissions", () => {
  assert.ok(builder.includes('const canEdit = can("clinical.edit");'));
  assert.ok(builder.includes('const canDelete = can("clinical.delete");'));
  assert.ok(builder.includes('const canBill = can("finance.add");'));
  assert.ok(builder.includes("isAdmin || listHoldsPermission(user?.permissions, p)"));
  assert.ok(sheet.includes('kind === "bill" ? jobs.can.bill : kind === "cancel" && p && p.state !== "planned" ? jobs.can.edit && jobs.can.delete : jobs.can.edit'));
});

check("a charged line is locked for treatment, teeth, dentist, payer, price and discount, and cannot be removed", () => {
  assert.equal((sheet.match(/locked=\{locked \|\| cancelled\}/g) || []).length, 4, "four pickers");
  assert.equal((sheet.match(/disabled=\{locked \|\| cancelled\}/g) || []).length, 3, "price, discount, discount mode");
  assert.ok(sheet.includes("ticked: s.ticked.filter((id) => !isLocked(prog(id)))"), "Remove from plan skips charged lines");
  assert.ok(sheet.includes('aria-label={ar ? "شيل السطر" : "Remove this line"}\n                    disabled={locked}'));
});

check("the builder runs every step through lib/moneyApi and the gate before anything", () => {
  assert.ok(builder.includes("const gate = actionGate({ saved, plan: st.plan, optionId: option.id });"));
  assert.ok(builder.includes("if (r.repeat && step.status === \"Ongoing\") await setProcedureStatus(r.noteId, \"Ongoing\");"), "a repeat only moves the state");
  assert.ok(builder.includes("await writeCancelled(toCancel);"));
  assert.ok(builder.includes("allocateOldestFirst(bill, amount)"));
  assert.ok(builder.includes("await requireBranchForMoney()"));
  assert.ok(dialog.includes('{ id: "Instapay", en: "Instapay", ar: "انستاباي" }'));
  assert.ok(!/text-accent(?![-\w])/.test(sheet + builder + dialog), "yellow is a fill only");
});

console.log(`plan actions ui: ${passed} passed`);
