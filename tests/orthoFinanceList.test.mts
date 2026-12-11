/**
 * The Finance Ortho tab's filters, Payments and Cases lists, and Excel rows.
 *
 *   npx tsx tests/orthoFinanceList.test.mts
 *
 * Pure: plain case and ledger objects, no database. Covers the month boundaries, the orthodontist
 * filter (a case moved between dentists splits its payments by date), the method and name search
 * (Arabic and English, any case), refunds kept apart, deleted rows left out, empty states, and that
 * the figures with no filter are exactly the tab's old current-month figures.
 */

import assert from "node:assert/strict";

const fl = await import("../src/lib/ortho/financeList");
const { orthoFinanceSummary } = await import("../src/lib/ortho/financeSummary");
const { groupOrthoPayments } = await import("../src/lib/ortho/workRows");
type OrthoCase = import("../src/lib/ortho/types").OrthoCase;

let passed = 0;
function eq<T>(a: T, b: T, msg: string) {
  assert.deepEqual(a, b, msg);
  passed++;
}

const kase = (over: Partial<OrthoCase> & Pick<OrthoCase, "id">): OrthoCase => ({
  patientId: `p-${over.id}`, patientName: `Patient ${over.id}`, doctorId: "d1", doctorName: "Dr Sara",
  doctorHistory: [{ doctorId: over.doctorId || "d1", doctorName: over.doctorName || "Dr Sara", from: over.startDate || "2026-01-01" }],
  total: 0, downPayment: 0, months: 0, dueDay: 1, startDate: "2026-01-01",
  openingPaid: 0, labBills: [], status: "active", ...over,
});

let seq = 0;
const payRow = (caseId: string, date: string, amount: number, over: Record<string, unknown> = {}) => ({
  id: `r${++seq}`, category: "Ortho Payment", type: "payment", orthoCaseId: caseId, date, paid: amount, amount,
  method: "Cash", receivedBy: "Mona desk", createdAt: seq, ...over,
});
const refundRow = (caseId: string, date: string, amount: number, over: Record<string, unknown> = {}) => ({
  id: `r${++seq}`, category: "Ortho Refund", type: "expense", orthoCaseId: caseId, date, paid: 0, amount, cost: amount,
  method: "Cash", addedBy: "Owner", createdAt: seq, ...over,
});

const TODAY = "2026-12-11";
const base = fl.defaultOrthoFinanceFilters(TODAY);

// A: Ahmed (English name), 12,000 = 2,000 down + 10 × 1,000 on the 5th, with Dr Sara the whole time.
const ahmed = kase({ id: "A", patientName: "Ahmed Hassan", total: 12000, downPayment: 2000, months: 10, dueDay: 5, startDate: "2026-09-05" });
// B: فاطمة (Arabic name), moved from Dr Sara to Dr Omar on 2026-11-15.
const fatma = kase({
  id: "B", patientName: "فاطمة الزهراء", total: 6000, downPayment: 0, months: 6, dueDay: 1, startDate: "2026-10-01",
  doctorId: "d2", doctorName: "Dr Omar",
  doctorHistory: [{ doctorId: "d1", doctorName: "Dr Sara", from: "2026-10-01" }, { doctorId: "d2", doctorName: "Dr Omar", from: "2026-11-15" }],
});
// C: finished case, D: stopped with a refund.
const finished = kase({ id: "C", patientName: "Omar Finished", total: 1000, downPayment: 1000, months: 0, startDate: "2026-06-01", status: "finished" });
const stopped = kase({ id: "D", patientName: "Laila Stopped", total: 4000, downPayment: 1000, months: 3, dueDay: 1, startDate: "2026-08-01", status: "stopped",
  stop: { date: "2026-11-20", ending: "refund", refundAmount: 300, note: "", by: "u1" } });
const cases = [ahmed, fatma, finished, stopped];

const rows: Record<string, unknown>[] = [
  payRow("A", "2026-09-05", 2000),
  payRow("A", "2026-10-05", 1000, { method: "InstaPay" }),
  payRow("A", "2026-11-30", 1000),              // last day of November
  payRow("A", "2026-12-01", 1000, { method: "Visa", receivedBy: "Hoda" }),   // first day of December
  payRow("B", "2026-11-01", 1000),              // Dr Sara still held B
  payRow("B", "2026-11-15", 1000),              // the move's day: Dr Omar
  payRow("B", "2026-12-01", 1000, { patientName: "فاطمه الزهراء" }),
  payRow("C", "2026-06-01", 1000),
  payRow("D", "2026-08-01", 1000),
  refundRow("D", "2026-11-20", 300, { patientName: "Laila Stopped" }),
  payRow("A", "2026-11-10", 999, { status: "deleted" }),       // deleted: never shown
  payRow("A", "2026-11-11", 555, { status: "Cancelled" }),     // cancelled: never shown
  payRow("ZZ", "2026-11-12", 777),                             // a case not on screen (another branch)
  payRow("", "2026-11-13", 111),                               // no case
  { id: "x1", category: "Treatment", type: "payment", date: "2026-11-14", paid: 500 },   // not ortho
];

// --- month boundaries ------------------------------------------------------------------------------
{
  const dec = fl.orthoPaymentLines(cases, rows, base);
  eq(dec.map((l) => [l.caseId, l.date, l.amount]), [["B", "2026-12-01", 1000], ["A", "2026-12-01", 1000]], "December: the two payments on the 1st, the later-entered first");
  const nov = fl.orthoPaymentLines(cases, rows, { ...base, month: "2026-11" });
  eq(nov.map((l) => l.date), ["2026-11-30", "2026-11-20", "2026-11-15", "2026-11-01"], "November: 1st and 30th in, newest first; deleted, cancelled, foreign and caseless rows out");
  eq(fl.monthBounds("2026-02"), { start: "2026-02-01", end: "2026-02-28" }, "February has 28 days in 2026");
  eq(fl.monthBounds("2028-02").end, "2028-02-29", "a leap February");
  const all = fl.orthoPaymentLines(cases, rows, { ...base, month: fl.ALL_TIME });
  eq(all.length, 10, "all time: every live ortho row of the cases on screen");
  eq(all[0].date >= all[all.length - 1].date, true, "newest first");
}

// --- refunds -------------------------------------------------------------------------------------
{
  const nov = fl.orthoPaymentLines(cases, rows, { ...base, month: "2026-11" });
  const refund = nov.find((l) => l.kind === "refund")!;
  eq([refund.amount, refund.receivedBy, refund.patientName], [300, "Owner", "Laila Stopped"], "a refund: positive amount, marked refund, who added it");
  eq(fl.orthoPaymentTotals(nov), { collected: 3000, refunds: 300, payments: 3, refundCount: 1 }, "collected and refunds kept apart; the refund is not taken off");
}

// --- orthodontist filter, a case moved between dentists ------------------------------------------
{
  const sara = fl.orthoPaymentLines(cases, rows, { ...base, month: fl.ALL_TIME, doctorId: "d1" });
  eq(sara.filter((l) => l.caseId === "B").map((l) => l.date), ["2026-11-01"], "Dr Sara keeps B's payment from before the move");
  const omar = fl.orthoPaymentLines(cases, rows, { ...base, month: fl.ALL_TIME, doctorId: "d2" });
  eq(omar.map((l) => [l.caseId, l.date, l.doctorName]), [["B", "2026-12-01", "Dr Omar"], ["B", "2026-11-15", "Dr Omar"]], "Dr Omar: B from the move's day on");
  eq(fl.orthoDoctorOptions(cases), [{ id: "d2", name: "Dr Omar" }, { id: "d1", name: "Dr Sara" }], "both orthodontists offered, the one moved from included");
  // The Cases list follows who holds the case now.
  eq(fl.orthoCaseLines(cases, rows, { ...base, doctorId: "d1" }, TODAY).map((l) => l.caseId), ["A"], "cases held by Dr Sara now: A only");
  eq(fl.orthoCaseLines(cases, rows, { ...base, doctorId: "d2" }, TODAY).map((l) => l.caseId), ["B"], "cases held by Dr Omar now: B");
}

// --- method and search -----------------------------------------------------------------------------
{
  const visa = fl.orthoPaymentLines(cases, rows, { ...base, month: fl.ALL_TIME, method: "Visa" });
  eq(visa.map((l) => [l.caseId, l.receivedBy]), [["A", "Hoda"]], "method: Visa only");
  const insta = fl.orthoPaymentLines(cases, rows, { ...base, month: fl.ALL_TIME, method: "InstaPay" });
  eq(insta.map((l) => l.date), ["2026-10-05"], "method: InstaPay only");
  eq(fl.orthoPaymentLines(cases, rows, { ...base, month: fl.ALL_TIME, search: "ahMED" }).length, 4, "English, any case");
  eq(fl.orthoPaymentLines(cases, rows, { ...base, month: fl.ALL_TIME, search: "hassan ahmed" }).length, 4, "words in any order");
  eq(fl.orthoPaymentLines(cases, rows, { ...base, month: fl.ALL_TIME, search: "فاطمة" }).length, 3, "Arabic: ة and ه spellings both found");
  eq(fl.orthoPaymentLines(cases, rows, { ...base, month: fl.ALL_TIME, search: "  الزهراء " }).length, 3, "Arabic, spaces around");
  eq(fl.nameMatches("أحمد", "احمد"), true, "alef with hamza folds");
  eq(fl.orthoPaymentLines(cases, rows, { ...base, month: fl.ALL_TIME, search: "nobody" }), [], "no match: empty");
  eq(fl.orthoCaseLines(cases, rows, { ...base, search: "FATMA" }, TODAY), [], "no match in cases: empty");
  eq(fl.orthoCaseLines(cases, rows, { ...base, search: "فاطمه" }, TODAY).map((l) => l.caseId), ["B"], "cases search in Arabic");
}

// --- cases list ------------------------------------------------------------------------------------
{
  const active = fl.orthoCaseLines(cases, rows, base, TODAY);
  eq(active.map((l) => l.caseId), ["A", "B"], "default: active cases, by name");
  const a = active[0];
  eq([a.total, a.paid, a.remaining, a.nextDue], [12000, 5000, 7000, { date: "2027-01-05", amount: 1000 }], "A: paid, remaining and next instalment from the case engine");
  eq(fl.orthoCaseLines(cases, rows, { ...base, status: "finished" }, TODAY).map((l) => l.caseId), ["C"], "finished");
  eq(fl.orthoCaseLines(cases, rows, { ...base, status: "stopped" }, TODAY).map((l) => [l.caseId, l.remaining]), [["D", 0]], "stopped with a refund owes nothing");
  eq(fl.orthoCaseLines(cases, rows, { ...base, status: "all" }, TODAY).length, 4, "all statuses");
  eq(fl.orthoCaseTotals(active), { total: 18000, paid: 8000, remaining: 10000 }, "case totals add up");
}

// --- figures ---------------------------------------------------------------------------------------
{
  const { paymentsByCase, refundsByCase } = groupOrthoPayments(rows);
  const old = orthoFinanceSummary(cases, paymentsByCase, refundsByCase, { start: "2026-12-01", end: "2026-12-31" }, TODAY);
  eq(fl.orthoFilteredSummary(cases, rows, base, TODAY), old, "current month, no orthodontist: exactly the old figures");
  const nov = fl.orthoFilteredSummary(cases, rows, { month: "2026-11", doctorId: "" }, TODAY);
  eq(nov.collectedThisMonth, 3000, "November collected: refunds not taken off");
  const all = fl.orthoFilteredSummary(cases, rows, { month: fl.ALL_TIME, doctorId: "" }, TODAY);
  eq(all.collectedThisMonth, 10000, "all time: every payment collected");
  // Due all time, up to today: A's down + Oct, Nov, Dec (5,000), B's Nov + Dec (2,000), D's down (its unpaid rows were
  // dropped by the refund stop: 1,000). The finished case C is left out.
  eq(all.dueThisMonth, 8000, "all time: everything fallen due up to today");
  eq(all.stillToCome, old.stillToCome, "still to come is not month-bound");
  const omar = fl.orthoFilteredSummary(cases, rows, { month: fl.ALL_TIME, doctorId: "d2" }, TODAY);
  eq(omar.collectedThisMonth, 2000, "Dr Omar collected: B from the move on");
  eq(omar.dueThisMonth, 1000, "Dr Omar due: B's December only (November's fell due before the move)");
  eq(omar.stillToCome, 3000, "Dr Omar still to come: B, which he holds now");
  const sara = fl.orthoFilteredSummary(cases, rows, { month: "2026-11", doctorId: "d1" }, TODAY);
  eq(sara.collectedThisMonth, 2000, "Dr Sara in November: A's 1,000 + B's 1,000 before the move");
  eq(sara.stillToCome, 7000, "Dr Sara still to come: A only");
}

// --- empty states and the Excel rows --------------------------------------------------------------
{
  eq(fl.orthoPaymentLines([], rows, base), [], "no cases: no payments");
  eq(fl.orthoCaseLines([], [], base, TODAY), [], "no cases: no lines");
  eq(fl.orthoPaymentTotals([]), { collected: 0, refunds: 0, payments: 0, refundCount: 0 }, "empty totals");
  const empty = fl.orthoFilteredSummary([], [], base, TODAY);
  eq([empty.dueThisMonth, empty.collectedThisMonth, empty.stillToCome, empty.late.length], [0, 0, 0, 0], "empty figures");

  const label = (id: string, ar: boolean) => (id === "Visa" ? (ar ? "كارت" : "Card") : id);
  const nov = fl.orthoPaymentLines(cases, rows, { ...base, month: "2026-11" });
  const [pay, cs] = fl.orthoExcelSheets(nov, fl.orthoCaseLines(cases, rows, base, TODAY), false, label);
  eq([pay.name, cs.name], ["Payments", "Cases"], "two sheets");
  eq(pay.rows.length, 1 + nov.length + 3, "header, one row per payment, a gap, collected and refunds");
  eq(pay.rows.find((r) => r[3] === "Refund")?.[4], -300, "a refund is negative in the file");
  eq(pay.rows[pay.rows.length - 2], ["Collected", "", "", "", 3000, "", ""], "collected total");
  eq(pay.rows[pay.rows.length - 1], ["Refunds", "", "", "", -300, "", ""], "refunds total");
  eq(cs.rows[1], ["Ahmed Hassan", "Dr Sara", 12000, 5000, 7000, "2027-01-05", 1000, "Active"], "a case row");
  const [payAr] = fl.orthoExcelSheets([], [], true, label);
  eq([payAr.name, payAr.rows[0][0]], ["المدفوعات", "التاريخ"], "Arabic headers");
  eq([fl.orthoExcelFileName("2026-12"), fl.orthoExcelFileName(fl.ALL_TIME)], ["ortho-2026-12.xlsx", "ortho-all.xlsx"], "file names");
  const months = fl.orthoMonthOptions(cases, rows, TODAY);
  eq([months[0], months[months.length - 1]], ["2026-12", "2026-06"], "months: now back to the earliest case or payment");
}

console.log(`orthoFinanceList: ${passed} checks passed`);
