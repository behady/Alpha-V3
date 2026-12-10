// The Finance page's PDF report, built without a browser: the chosen dates, the totals and the
// net line the owner reads, in English and Arabic.
//
// The failures that matter: a total that disagrees with its rows, the lab fee left out of the net,
// the wrong period printed, or an Arabic report that silently comes out in English.
//
// Run with tsx: npm run test:finance-pdf
import assert from "node:assert/strict";
import { buildFinancePdfReport, type FinancePdfRow } from "../src/lib/financePdfReport";

let checks = 0;
function ok(condition: unknown, message: string) {
  assert.ok(condition, message);
  checks++;
}
function eq<T>(actual: T, expected: T, message: string) {
  assert.deepEqual(actual, expected, message);
  checks++;
}

// The page's own helpers, copied as they are there.
const pdfText = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const rowNet = (tx: FinancePdfRow, paid: number): number => Math.round((tx.val - (Number(tx.labFee) || 0) - paid) * 100) / 100;

const rows: FinancePdfRow[] = [
  { type: "payment", date: "2026-12-01", val: 1000, description: "Crown", patientName: "Mona Adel", doctorName: "Dr. Karim", method: "Cash", doctorCommissionAmount: 300, labFee: 200 },
  { type: "payment", date: "2026-12-03", val: 500, description: "Filling", patientName: "Omar Said", method: "Visa" },
  { type: "income", date: "2026-12-05", val: 250, description: "Whitening kit", method: "InstaPay" },
  { type: "expense", date: "2026-12-02", val: 400, description: "Dr. Karim payout", category: "Salary", method: "Cash", settlementId: "settle-1" },
  { type: "expense", date: "2026-12-06", val: 100, description: "Gloves", category: "Supplies", method: "Cash" },
  // Outside the chosen dates: must not count.
  { type: "payment", date: "2026-12-09", val: 9999, description: "Later", method: "Cash" },
];

const base = {
  figureRows: rows,
  pdfDateFrom: "2026-12-01",
  pdfDateTo: "2026-12-07",
  dateRange: "2026-12-10",
  pdfSections: { kpis: true, income: true, expenses: true, commissions: true, charts: true },
  pdfText,
  rowNet,
  branches: [],
  scopeBranchId: "",
  user: { name: "Test Owner" },
  now: new Date(2026, 11, 9, 12, 0, 0),
};

const en = buildFinancePdfReport({ ...base, language: "en" });
const ar = buildFinancePdfReport({ ...base, language: "ar" });

// --- 1. The period -------------------------------------------------------------------------------
{
  eq([en.from, en.to], ["2026-12-01", "2026-12-07"], "from/to are the chosen PDF dates");
  ok(en.bodyHtml.includes("Period: 2026-12-01 → 2026-12-07"), "the period line is missing");
  const oneDay = buildFinancePdfReport({ ...base, pdfDateFrom: "", pdfDateTo: "", language: "en" });
  eq([oneDay.from, oneDay.to], ["2026-12-10", "2026-12-10"], "no PDF dates: the day on screen");
  ok(oneDay.bodyHtml.includes("Period: 2026-12-10<"), "a single day prints once, not as a range");
}

// --- 2. The figures ------------------------------------------------------------------------------
{
  const income = 1000 + 500 + 250;
  const expenses = 400 + 100;
  const net = income - expenses - 200; // the lab fee comes off the net
  ok(en.bodyHtml.includes(`+${income.toLocaleString()} EGP`), "the income total is not in the report");
  ok(en.bodyHtml.includes(`-${expenses.toLocaleString()} EGP`), "the expense total is not in the report");
  ok(en.bodyHtml.includes(`>${net.toLocaleString()} EGP<`), "the net (income - expenses - lab) is not in the report");
  ok(!en.bodyHtml.includes((9999).toLocaleString()), "a row outside the dates was counted");
  ok(en.bodyHtml.includes(`Paid to staff: -${(400).toLocaleString()} EGP`), "the staff payout is not shown against the commissions");
}

// --- 3. Header and language ----------------------------------------------------------------------
{
  ok(en.bodyHtml.includes("Generated: 09/12/2026 by Test Owner"), "the fixed generated date is not used");
  eq(en.title, "Financial Report", "English title");
  eq(ar.title, "التقرير المالي", "Arabic title");
  ok(ar.bodyHtml !== en.bodyHtml, "the Arabic report is the same as the English one");
  ok(ar.bodyHtml.includes("صافي الربح"), "the Arabic report has no Arabic labels");
}

console.log(`finance pdf report: ${checks} checks passed`);
