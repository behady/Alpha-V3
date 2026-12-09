// Ortho work in the work totals: never-stored `orthoWork` rows carry each case's work done per day
// into the daily sheet and the report totals, so a 30,000 case counts month by month.
//
// The failures that matter: a case's whole value counted on the day it started, an ortho row read
// as a payment or a charge, and any existing report figure moving for a clinic with no ortho rows.
//
// Run with tsx: npm run test:ortho-work
import assert from "node:assert/strict";
import { groupOrthoPayments, orthoPaymentFromLedger, orthoWorkRows } from "../src/lib/ortho/workRows";
import { summarizeLedger } from "../src/lib/reports/ledgerStats";
import { dailySheet } from "../src/lib/dailySheet";
import type { OrthoCase, OrthoPayment } from "../src/lib/ortho/types";

let checks = 0;
function eq<T>(actual: T, expected: T, message: string) {
  assert.deepEqual(actual, expected, message);
  checks++;
}

const base: OrthoCase = {
  id: "case1", patientId: "p1", patientName: "Mona", doctorId: "d2", doctorName: "Dr Sara",
  doctorHistory: [{ doctorId: "d1", doctorName: "Dr Ali", from: "2026-01-05" }, { doctorId: "d2", doctorName: "Dr Sara", from: "2026-03-01" }],
  total: 30000, downPayment: 6000, months: 12, dueDay: 5, startDate: "2026-01-05",
  openingPaid: 0, labBills: [], status: "active", branchId: "b1",
};
let seq = 0;
const pay = (amount: number, date: string): OrthoPayment => ({ id: `pay${++seq}`, date, amount, createdAtMs: seq });
const owner = () => [pay(6000, "2026-01-05"), pay(2000, "2026-02-05"), pay(6000, "2026-03-05")];

// --- 1. The rows -------------------------------------------------------------------------------
{
  const rows = orthoWorkRows([base], { case1: owner() }, {}, { start: "2026-03-01", end: "2026-03-31" }, "2026-03-31");
  eq(rows, [{
    id: "orthoWork:case1:2026-03-05", type: "orthoWork", orthoCaseId: "case1", patientId: "p1", patientName: "Mona",
    doctorId: "d2", date: "2026-03-05", amount: 6000, branchId: "b1",
  }], "the owner's example over March: one row of 6000 on the 5th");

  const jan = orthoWorkRows([base], { case1: owner() }, {}, { start: "2026-01-01", end: "2026-01-31" }, "2026-03-31");
  eq(jan.map((r) => [r.date, r.amount, r.doctorId]), [["2026-01-05", 6000, "d1"]], "January: the down payment's day, under the orthodontist of that day");
  eq("branchId" in orthoWorkRows([{ ...base, branchId: undefined }], { case1: owner() }, {}, { start: "2026-01-01", end: "2026-01-31" }, "2026-03-31")[0], false, "no branch: the field is left out");

  const all = orthoWorkRows([base], { case1: owner() }, {}, { start: "2026-01-01", end: "2026-12-31" }, "2026-03-31");
  eq(all.reduce((s, r) => s + r.amount, 0), 14000, "never past today: only the work done so far");
  eq(orthoWorkRows([base], {}, {}, { start: "2026-03-01", end: "2026-03-31" }, "2026-03-04"), [], "nothing paid, nothing due yet: no rows");
}

// --- 2. Ledger rows into payments --------------------------------------------------------------
{
  const ts = { toMillis: () => 1234 };
  eq(orthoPaymentFromLedger({ id: "L1", type: "payment", category: "Ortho Payment", orthoCaseId: "case1", date: "2026-03-05", paid: 6000, amount: 6000, createdAt: ts }),
    { id: "L1", date: "2026-03-05", amount: 6000, createdAtMs: 1234 }, "an ortho payment");
  eq(orthoPaymentFromLedger({ id: "L2", type: "expense", category: "Ortho Refund", orthoCaseId: "case1", date: "2026-04-01", amount: 500, createdAt: 99 }),
    { id: "L2", date: "2026-04-01", amount: 500, createdAtMs: 99 }, "a refund, `amount` when there is no `paid`, millis as given");
  eq(orthoPaymentFromLedger({ id: "L3", type: "payment", category: "Ortho Payment", orthoCaseId: "case1", date: "2026-03-05", paid: 10 })?.createdAtMs, 0, "no createdAt: 0");
  eq(orthoPaymentFromLedger({ id: "L4", type: "payment", category: "Treatment", date: "2026-03-05", paid: 10 }), null, "not ortho: null");
  eq(orthoPaymentFromLedger({ id: "L5", type: "payment", category: "Ortho Payment", orthoCaseId: "case1", date: "2026-03-05", paid: 10, status: "deleted" }), null, "a deleted row is not a payment");

  const g = groupOrthoPayments([
    { id: "a", type: "payment", category: "Ortho Payment", orthoCaseId: "c1", date: "2026-03-05", paid: 100 },
    { id: "b", type: "expense", category: "Ortho Refund", orthoCaseId: "c1", date: "2026-03-06", paid: 50 },
    { id: "c", type: "payment", category: "Ortho Payment", orthoCaseId: "c2", date: "2026-03-07", paid: 70 },
    { id: "d", type: "payment", category: "Ortho Payment", date: "2026-03-07", paid: 70 },
  ]);
  eq(Object.keys(g.paymentsByCase).sort(), ["c1", "c2"], "payments by case; a row with no case is dropped");
  eq(g.refundsByCase.c1.map((p) => p.id), ["b"], "refunds by case");
}

// --- 3. summarizeLedger -----------------------------------------------------------------------
{
  const proc = { id: "x", type: "procedure", patientId: "p9", cost: 1000, date: "2026-03-05" };
  const work = { id: "orthoWork:case1:2026-03-05", type: "orthoWork", orthoCaseId: "case1", patientId: "p1", date: "2026-03-05", amount: 6000 };
  const t = summarizeLedger([proc, work]);
  eq(t.charged, 7000, "ortho work is added to the work total");
  eq(t.orthoWork, 6000, "and shown as its own figure");
  eq(t.patients, 2, "the ortho patient is counted");
  eq([t.procedures, t.payments, t.income], [1, 0, 0], "not a treatment, not a payment, not income");

  // Without ortho rows every figure is what it was before ortho existed.
  eq(summarizeLedger([proc]), {
    income: 0, charged: 1000, commissions: 0, labFees: 0, expenses: 0, discounts: 0, net: 0, procedures: 1, payments: 0, patients: 1, orthoWork: 0,
  }, "no ortho rows: the totals as before, orthoWork 0");

  const stop = { id: "orthoWork:case1:2026-05-01", type: "orthoWork", patientId: "p1", date: "2026-05-01", amount: -2000 };
  eq(summarizeLedger([proc, stop]).charged, -1000, "a stop adjustment can be negative and is simply added");
}

// --- 4. The daily sheet -----------------------------------------------------------------------
{
  const { lines, totals } = dailySheet([
    { id: "orthoWork:case1:2026-03-05", type: "orthoWork", orthoCaseId: "case1", patientId: "P1", patientName: "Mona", date: "2026-03-05", amount: 6000 },
    { id: "L1", type: "payment", category: "Ortho Payment", orthoCaseId: "case1", patientId: "P1", patientName: "Mona", date: "2026-03-05", paid: 6000, method: "Cash", createdAt: 5 },
  ] as never);
  eq(lines.length, 1, "one line for the patient that day");
  eq([lines[0].work, lines[0].paid, lines[0].total, lines[0].remaining, lines[0].company], [6000, 6000, 6000, 0, 0], "work 6000, paid 6000, nothing left");
  eq(totals.work, 6000, "the day's work total");

  const due = dailySheet([{ id: "w", type: "orthoWork", patientId: "P1", patientName: "Mona", date: "2026-04-05", amount: 2000 }] as never);
  eq([due.lines[0].work, due.lines[0].total, due.lines[0].paid, due.lines[0].remaining], [2000, 0, 0, 0], "work paid for earlier: not a charge, nothing owed");
  const neg = dailySheet([{ id: "w", type: "orthoWork", patientId: "P1", patientName: "Mona", date: "2026-05-01", amount: -2000 }] as never);
  eq(neg.totals.work, -2000, "a stop adjustment is simply added");
}

console.log(`orthoWork: ${checks} checks passed`);
