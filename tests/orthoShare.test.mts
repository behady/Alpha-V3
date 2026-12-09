// The orthodontist's share of each ortho payment: a percent of the money after lab bills, or a
// fixed sum for the down payment plus a fixed sum per instalment (paid pro rata).
//
// The failures that matter: a lab bill deducted twice, a share on money that went to lab, a fixed
// share counted on the wrong row, and a garbage staff setting turned into a real rate.
//
// Run with tsx: npm run test:ortho-share
import assert from "node:assert/strict";
import { orthoShare, readOrthoPay } from "../src/lib/ortho/share";
import type { OrthoCase, OrthoPayment } from "../src/lib/ortho/types";

let checks = 0;
function eq<T>(actual: T, expected: T, message: string) {
  assert.deepEqual(actual, expected, message);
  checks++;
}

const base: OrthoCase = {
  id: "case1", patientId: "p1", patientName: "Mona", doctorId: "d1", doctorName: "Dr Ali",
  doctorHistory: [{ doctorId: "d1", doctorName: "Dr Ali", from: "2026-01-05" }],
  total: 30000, downPayment: 6000, months: 12, dueDay: 5, startDate: "2026-01-05",
  openingPaid: 0, labBills: [], status: "active",
};
let seq = 0;
const pay = (amount: number, date: string): OrthoPayment => ({ id: `pay${++seq}`, date, amount, createdAtMs: seq });

// --- 1. Percent ----------------------------------------------------------------------------------
{
  const c: OrthoCase = { ...base, labBills: [{ id: "l1", amount: 3000, date: "2026-01-05", note: "" }] };
  const p = { mode: "percent" as const, pct: 40 };
  eq(
    orthoShare({ c, prior: [], priorLabTaken: 0, amount: 6000, date: "2026-01-05", pay: p }),
    { doctorCommissionAmount: 1200, doctorCommissionPercentage: 40, labFee: 3000, clinicProfit: 1800 },
    "first payment: the lab bill comes off first, 40% of the rest",
  );
  eq(
    orthoShare({ c, prior: [pay(6000, "2026-01-05")], priorLabTaken: 3000, amount: 2000, date: "2026-02-05", pay: p }),
    { doctorCommissionAmount: 800, doctorCommissionPercentage: 40, labFee: 0, clinicProfit: 1200 },
    "second payment: the lab bill is already taken, 40% of all of it",
  );
  eq(
    orthoShare({ c, prior: [], priorLabTaken: 0, amount: 1000, date: "2026-01-05", pay: p }),
    { doctorCommissionAmount: 0, doctorCommissionPercentage: 40, labFee: 1000, clinicProfit: 0 },
    "a payment smaller than the lab bill all goes to lab",
  );
  eq(
    orthoShare({ c, prior: [pay(1000, "2026-01-05")], priorLabTaken: 1000, amount: 5000, date: "2026-01-06", pay: p }).labFee,
    2000,
    "the rest of the lab bill comes off the next payment",
  );
  eq(
    orthoShare({ c: base, prior: [], priorLabTaken: 0, amount: 333, date: "2026-01-05", pay: { mode: "percent", pct: 33.3 } }).doctorCommissionAmount,
    110.89,
    "shares are rounded to 2 decimals",
  );
}

// --- 2. Fixed ------------------------------------------------------------------------------------
{
  const p = { mode: "fixed" as const, fromDown: 1000, perInstalment: 300 };
  eq(
    orthoShare({ c: base, prior: [], priorLabTaken: 0, amount: 6000, date: "2026-01-05", pay: p }),
    { doctorCommissionAmount: 1000, doctorCommissionPercentage: 0, labFee: 0, clinicProfit: 5000 },
    "the whole down payment earns the down-payment share",
  );
  eq(
    orthoShare({ c: base, prior: [pay(6000, "2026-01-05")], priorLabTaken: 0, amount: 1000, date: "2026-02-05", pay: p }).doctorCommissionAmount,
    150,
    "half an instalment earns half the per-instalment share",
  );
  eq(
    orthoShare({ c: base, prior: [pay(6000, "2026-01-05"), pay(2000, "2026-02-05")], priorLabTaken: 0, amount: 6000, date: "2026-03-05", pay: p }).doctorCommissionAmount,
    900,
    "month 3: 2000 due + 4000 ahead = three instalments' worth",
  );
  eq(
    orthoShare({ c: base, prior: [], priorLabTaken: 0, amount: 8000, date: "2026-02-05", pay: p }).doctorCommissionAmount,
    1300,
    "down payment and an instalment in one go",
  );
  const lab: OrthoCase = { ...base, labBills: [{ id: "l1", amount: 3000, date: "2026-01-05", note: "" }] };
  eq(
    orthoShare({ c: lab, prior: [], priorLabTaken: 0, amount: 6000, date: "2026-01-05", pay: p }),
    { doctorCommissionAmount: 1000, doctorCommissionPercentage: 0, labFee: 3000, clinicProfit: 2000 },
    "fixed: the lab bill is still taken for the clinic's books, the share does not change",
  );
  eq(
    orthoShare({ c: { ...base, downPayment: 0 }, prior: [], priorLabTaken: 0, amount: 2500, date: "2026-02-05", pay: p }).doctorCommissionAmount,
    300,
    "no down payment: nothing from the down share, no division by zero",
  );
}

// --- 3. No setting -------------------------------------------------------------------------------
{
  eq(
    orthoShare({ c: base, prior: [], priorLabTaken: 0, amount: 6000, date: "2026-01-05", pay: null }),
    { doctorCommissionAmount: 0, doctorCommissionPercentage: 0, labFee: 0, clinicProfit: 6000 },
    "no ortho pay set: the doctor gets nothing",
  );
}

// --- 4. Reading the staff setting ----------------------------------------------------------------
{
  eq(readOrthoPay({ orthoPay: { mode: "percent", pct: "40" } }), { mode: "percent", pct: 40 }, "a percent typed as text");
  eq(readOrthoPay({ orthoPay: { mode: "percent", pct: 0 } }), { mode: "percent", pct: 0 }, "zero percent is a real setting");
  eq(
    readOrthoPay({ orthoPay: { mode: "fixed", fromDown: "1000", perInstalment: 300 } }),
    { mode: "fixed", fromDown: 1000, perInstalment: 300 },
    "a fixed setting",
  );
  eq(readOrthoPay(null), null, "no staff doc");
  eq(readOrthoPay(undefined), null, "undefined staff doc");
  eq(readOrthoPay({}), null, "no orthoPay");
  eq(readOrthoPay({ orthoPay: "40" }), null, "not an object");
  eq(readOrthoPay({ orthoPay: { mode: "bonus", pct: 40 } }), null, "unknown mode");
  eq(readOrthoPay({ orthoPay: { mode: "percent", pct: "abc" } }), null, "not a number");
  eq(readOrthoPay({ orthoPay: { mode: "percent", pct: "" } }), null, "empty text");
  eq(readOrthoPay({ orthoPay: { mode: "percent", pct: 140 } }), null, "over 100%");
  eq(readOrthoPay({ orthoPay: { mode: "percent", pct: -5 } }), null, "negative percent");
  eq(readOrthoPay({ orthoPay: { mode: "fixed", fromDown: 1000 } }), null, "fixed missing perInstalment");
  eq(readOrthoPay({ orthoPay: { mode: "fixed", fromDown: -1, perInstalment: 300 } }), null, "negative fixed");
}

console.log(`orthoShare: ${checks} checks passed`);
