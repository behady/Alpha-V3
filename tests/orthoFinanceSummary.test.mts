// The owner's view of ortho money on the Finance page: what fell due this month, what came in this
// month, what is still to come over every case, and who is late.
//
// The failures that matter: a dropped (stopped) instalment counted as due, a written-off case
// chased as late, a finished case's paper balance counted as money still to come, and one bad
// case document blanking the whole Finance page.
//
// Run with tsx: npm run test:ortho-finance
import assert from "node:assert/strict";
import { orthoFinanceSummary } from "../src/lib/ortho/financeSummary";
import { orthoWorkRows } from "../src/lib/ortho/workRows";
import type { OrthoCase, OrthoPayment } from "../src/lib/ortho/types";

let checks = 0;
function eq<T>(actual: T, expected: T, message: string) {
  assert.deepEqual(actual, expected, message);
  checks++;
}

let seq = 0;
const pay = (amount: number, date: string): OrthoPayment => ({ id: `pay${++seq}`, date, amount, createdAtMs: seq });
const kase = (over: Partial<OrthoCase> & Pick<OrthoCase, "id">): OrthoCase => ({
  patientId: `p-${over.id}`, patientName: `Patient ${over.id}`, doctorId: "d1", doctorName: "Dr Sara",
  doctorHistory: [], total: 0, downPayment: 0, months: 0, dueDay: 1, startDate: "2026-01-01",
  openingPaid: 0, labBills: [], status: "active", ...over,
});

const APRIL = { start: "2026-04-01", end: "2026-04-30" };
const TODAY = "2026-04-15";

// A: on time. 30,000 = 6,000 down + 12 × 2,000 on the 5th. Paid every month up to April.
const onTime = kase({ id: "A", total: 30000, downPayment: 6000, months: 12, dueDay: 5, startDate: "2026-01-05" });
// B: two instalments late. 12,000 = 2,000 down + 10 × 1,000 on the 10th. Paid down + Feb, then 300 on 12 April.
// The 300 goes to March (700 still short), April's 1,000 is untouched: 1,700 late over 2 instalments.
const late = kase({ id: "B", patientName: "Mona", doctorName: "Dr Ali", total: 12000, downPayment: 2000, months: 10, dueDay: 10, startDate: "2026-01-10" });
// C: stopped and written off in March. Its unpaid rows are dropped: never due, never late.
const writtenOff = kase({ id: "C", total: 10000, downPayment: 1000, months: 9, dueDay: 1, startDate: "2026-01-01", status: "stopped",
  stop: { date: "2026-03-15", ending: "writeOff", note: "", by: "u1" } });
// E: stopped in February, keep what is owed: February's 1,000 stays owed (late), the rest is dropped.
const keepOwed = kase({ id: "E", total: 6000, downPayment: 0, months: 6, dueDay: 20, startDate: "2026-01-20", status: "stopped",
  stop: { date: "2026-02-25", ending: "keepOwed", note: "", by: "u1" } });
// D: finished with 5,000 on paper still unpaid (due in May): a finished case has nothing still to come.
const finished = kase({ id: "D", total: 5000, downPayment: 0, months: 1, dueDay: 1, startDate: "2026-04-01", status: "finished" });

const payments: Record<string, OrthoPayment[]> = {
  A: [pay(6000, "2026-01-05"), pay(2000, "2026-02-05"), pay(2000, "2026-03-05"), pay(2000, "2026-04-05")],
  B: [pay(2000, "2026-01-10"), pay(1000, "2026-02-10"), pay(300, "2026-04-12")],
  C: [pay(1000, "2026-01-01")],
};

// --- 1. Two cases: one on time, one two instalments late -----------------------------------------
{
  const s = orthoFinanceSummary([onTime, late], payments, {}, APRIL, TODAY);
  eq(s.dueThisMonth, 3000, "due in April: A's 2,000 on the 5th + B's 1,000 on the 10th");
  eq(s.collectedThisMonth, 2300, "collected in April: A's 2,000 + B's 300");
  eq(s.stillToCome, 18000 + 8700, "still to come: A 30,000 − 12,000, B 12,000 − 3,300");
  eq(s.late, [{ caseId: "B", patientId: "p-B", patientName: "Mona", doctorName: "Dr Ali", amount: 1700, count: 2 }], "only B is late: 1,700 over 2 instalments");
  eq(s.lateThisMonth, { amount: 1000, patients: 1 }, "late this month: only April's own 1,000 (March's 700 was due last month)");
}

// --- 2. Stopped and finished cases -------------------------------------------------------------
{
  const s = orthoFinanceSummary([onTime, late, writtenOff, keepOwed, finished], payments, {}, APRIL, TODAY);
  eq(s.dueThisMonth, 3000, "dropped rows of stopped cases are not due; the finished case's 0 down payment adds nothing");
  eq(s.collectedThisMonth, 2300, "no other April money");
  eq(s.stillToCome, 18000 + 8700 + 1000, "keep-owed counts its 1,000; written-off and finished count 0");
  eq(s.late.map((l) => [l.caseId, l.amount, l.count]), [["B", 1700, 2], ["E", 1000, 1]], "late list: largest first; the written-off case is not on it");
  eq(s.lateThisMonth, { amount: 1000, patients: 1 }, "E's late money is from February, not this month");
}

// --- 3. Payments and refunds outside the month, refunds never subtracted ------------------------
{
  const s = orthoFinanceSummary([onTime], payments, { A: [pay(500, "2026-04-20")] }, APRIL, TODAY);
  eq(s.collectedThisMonth, 2000, "a refund in the month is not taken off what was collected");
  const march = orthoFinanceSummary([onTime], payments, {}, { start: "2026-03-01", end: "2026-03-31" }, TODAY);
  eq([march.dueThisMonth, march.collectedThisMonth], [2000, 2000], "another month reads its own due and collected");
}

// --- 4. One bad document cannot break the page ---------------------------------------------------
{
  // No start date: the engine throws drawing the table. No figures at all: they read as NaN.
  const broken = { id: "X", patientId: "p-X", patientName: "Broken", months: 2 } as unknown as OrthoCase;
  const empty = { id: "Y", patientId: "p-Y", patientName: "Empty" } as unknown as OrthoCase;
  const origError = console.error;
  let logged = 0;
  console.error = () => { logged++; };
  try {
    const s = orthoFinanceSummary([broken, empty, onTime, late], payments, {}, APRIL, TODAY);
    eq([s.dueThisMonth, s.stillToCome, s.late.length], [3000, 26700, 1], "the malformed cases are skipped, the others still add up");
    orthoFinanceSummary([broken, empty], payments, {}, APRIL, TODAY);
    const work = orthoWorkRows([broken, onTime], payments, {}, APRIL, TODAY);
    eq(work.map((r) => [r.orthoCaseId, r.amount]), [["A", 2000]], "the daily sheet's work rows skip it too");
  } finally {
    console.error = origError;
  }
  eq(logged, 2, "each bad case is logged once, not on every redraw");
}

// --- 5. Nothing at all ---------------------------------------------------------------------------
eq(orthoFinanceSummary([], {}, {}, APRIL, TODAY), { dueThisMonth: 0, collectedThisMonth: 0, stillToCome: 0, late: [], lateThisMonth: { amount: 0, patients: 0 } }, "no cases: all zeros");

console.log(`orthoFinanceSummary: ${checks} checks passed`);
