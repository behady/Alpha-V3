// The words and date windows the report pages share.
//
// Kept apart from reportSuite.test.mts, which stops at a known failure on the receivables case.
//
// Run with tsx: npx tsx tests/reportWording.test.mts
import assert from "node:assert/strict";
import { countText, hourLabel, ltr, pctText, personName } from "../src/lib/reports/wording";
import { monthLabel, monthTitle, previousRange } from "../src/lib/reports/periods";
import { dentistTrend, incomeByDentist } from "../src/lib/reports/ledgerStats";

let checks = 0;
const eq = <T,>(actual: T, expected: T, message: string) => {
  assert.deepStrictEqual(actual, expected, message);
  checks += 1;
};

// --- counts say what they count -------------------------------------------------------------------
eq([0, 1, 2, 3, 10, 11, 100, 103, 210].map((n) => countText(n, "payment", true)),
  ["0 دفعة", "دفعة واحدة", "دفعتين", "3 دفعات", "10 دفعات", "11 دفعة", "100 دفعة", "103 دفعات", "210 دفعات"],
  "Arabic nouns at one, two, three-to-ten and beyond");
eq([1, 2, 1500].map((n) => countText(n, "patient", false)), ["1 patient", "2 patients", "1,500 patients"], "English singular and plural");
eq(pctText(12.34, 1), ltr("12.3%"), "a percentage inside a sentence keeps its sign beside it");
eq([hourLabel(0, true), hourLabel(12, true), hourLabel(15, false)], ["12 ص", "12 م", "3 PM"], "hours");
eq([personName("sara.k@example.com"), personName("Sara Kamal")], ["sara.k", "Sara Kamal"], "an email reads as its first part, a name as itself");

// --- a month in progress is compared with the same days of the last one ---------------------------
eq(previousRange({ start: "2026-12-01", end: "2026-12-22" }), { start: "2026-11-01", end: "2026-11-22" }, "1–22 December against 1–22 November");
eq(previousRange({ start: "2026-03-01", end: "2026-03-30" }), { start: "2026-02-01", end: "2026-02-28" }, "a shorter month stops at its own last day");
eq(previousRange({ start: "2026-01-01", end: "2026-01-10" }), { start: "2025-12-01", end: "2025-12-10" }, "January looks back into last year");
eq(previousRange({ start: "2026-12-01", end: "2026-12-01" }), { start: "2026-11-30", end: "2026-11-30" }, "a single day is against the day before, even the first of a month");
eq(previousRange({ start: "2026-09-10", end: "2026-09-16" }), { start: "2026-09-03", end: "2026-09-09" }, "a custom week still steps back seven days");
eq(previousRange({ start: "2026-09-01", end: "2026-09-30" }), { start: "2026-08-01", end: "2026-08-31" }, "a whole month still steps back a month");

// --- month names ----------------------------------------------------------------------------------
eq(monthTitle("2026-12", true, true), "ديسمبر 2026", "the year in full on the web");
eq(monthLabel("2026-12", true, true).includes("2026"), false, "the phone app's shorter label is unchanged");

// --- the comparison's dentists --------------------------------------------------------------------
const rows = [
  { type: "payment", date: "2026-11-20", doctorName: "Dr. Omar", paid: 500, amount: 500 },
  { type: "payment", date: "2026-12-02", doctorName: "Omar", paid: 300, amount: 300 },
  { type: "payment", date: "2026-12-03", paid: 100, amount: 100 },
] as unknown as Parameters<typeof dentistTrend>[0];
eq(dentistTrend(rows, ["x"]).length, 0, "a month that is not a month matches nothing, which is why the list was always empty");
eq([...incomeByDentist(rows, "none")], [["Omar", 800], ["none", 100]], "every dentist, whichever months the rows fall in");

console.log(`reportWording: ${checks} checks passed`);
