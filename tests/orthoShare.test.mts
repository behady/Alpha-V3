// The orthodontist's share of each ortho payment: a percent of the money after lab bills, or a
// fixed sum for the down payment plus a fixed sum per instalment (paid pro rata).
//
// The failures that matter: a lab bill deducted twice, a share on money that went to lab, a fixed
// share counted on the wrong row, and a garbage staff setting turned into a real rate.
//
// Run with tsx: npm run test:ortho-share
import assert from "node:assert/strict";
import { orthoShare, readOrthoPay } from "../src/lib/ortho/share";
import { orthoPayFormFrom, orthoPayLine, toOrthoPay } from "../src/lib/ortho/orthoPayForm";
import type { OrthoCase, OrthoPayment } from "../src/lib/ortho/types";
import { commissionPctForPayment, paymentCommissionSplit, recalcCommissionFromPayment } from "../src/lib/ledgerCommission";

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
    { doctorCommissionAmount: 1000, doctorCommissionPercentage: null, labFee: 0, clinicProfit: 5000 },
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
    { doctorCommissionAmount: 1000, doctorCommissionPercentage: null, labFee: 3000, clinicProfit: 2000 },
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

// --- 5. The Team page form: what it saves is exactly what readOrthoPay reads back ---------------
{
  const form = (mode: "percent" | "fixed", pct: string, fromDown = "", perInstalment = "") =>
    ({ mode, pct, fromDown, perInstalment });
  const roundTrip = (f: ReturnType<typeof form>) => {
    const saved = toOrthoPay(f);
    eq(saved !== null, true, `the form accepts ${JSON.stringify(f)}`);
    eq(readOrthoPay({ orthoPay: saved }), saved, `readOrthoPay reads back ${JSON.stringify(saved)}`);
    return saved;
  };

  eq(roundTrip(form("percent", "40")), { mode: "percent", pct: 40 }, "percent saves a number");
  eq(roundTrip(form("percent", " 33.5 ")), { mode: "percent", pct: 33.5 }, "spaces and decimals");
  eq(roundTrip(form("percent", "0")), { mode: "percent", pct: 0 }, "zero percent is allowed");
  eq(roundTrip(form("percent", "100")), { mode: "percent", pct: 100 }, "100 percent is allowed");
  eq(
    roundTrip(form("fixed", "", "1000", "300")),
    { mode: "fixed", fromDown: 1000, perInstalment: 300 },
    "fixed saves both amounts, and ignores the percent box",
  );
  eq(roundTrip(form("fixed", "50", "0", "250")), { mode: "fixed", fromDown: 0, perInstalment: 250 }, "nothing from the down payment");
  eq(
    Object.keys(toOrthoPay(form("percent", "40", "1000", "300")) ?? {}).sort(),
    ["mode", "pct"],
    "percent does not carry the fixed amounts along",
  );

  // Refused: the form shows an error instead of saving.
  eq(toOrthoPay(form("percent", "")), null, "empty percent");
  eq(toOrthoPay(form("percent", "   ")), null, "blank percent");
  eq(toOrthoPay(form("percent", "-5")), null, "negative percent");
  eq(toOrthoPay(form("percent", "140")), null, "over 100%");
  eq(toOrthoPay(form("percent", "abc")), null, "not a number");
  eq(toOrthoPay(form("percent", "Infinity")), null, "infinity");
  eq(toOrthoPay(form("fixed", "", "", "300")), null, "fixed: empty down-payment amount");
  eq(toOrthoPay(form("fixed", "", "1000", "")), null, "fixed: empty instalment amount");
  eq(toOrthoPay(form("fixed", "", "-1", "300")), null, "fixed: negative amount");
  eq(toOrthoPay(form("fixed", "", "1000", "x")), null, "fixed: not a number");
  eq(toOrthoPay({ mode: "bonus" as "percent", pct: "40", fromDown: "", perInstalment: "" }), null, "unknown mode");

  // Opening the form shows what is saved; saving it untouched saves the same thing.
  for (const saved of [
    { mode: "percent" as const, pct: 40 },
    { mode: "fixed" as const, fromDown: 1000, perInstalment: 300 },
  ]) {
    eq(toOrthoPay(orthoPayFormFrom(saved)), saved, `the form opens on ${JSON.stringify(saved)} and saves it back`);
  }
  eq(orthoPayFormFrom(null), { mode: "percent", pct: "", fromDown: "", perInstalment: "" }, "nothing saved: an empty percent form");

  // The one line shown when not editing.
  eq(orthoPayLine(null, false), "Not set", "EN: not set");
  eq(orthoPayLine(null, true), "مش متحدد", "AR: not set");
  eq(orthoPayLine({ mode: "percent", pct: 40 }, false), "40% of each payment", "EN: percent");
  eq(orthoPayLine({ mode: "percent", pct: 40 }, true), "40% من كل دفعة", "AR: percent");
  eq(
    orthoPayLine({ mode: "fixed", fromDown: 1000, perInstalment: 300 }, false),
    "1,000 from the down payment · 300 from each instalment",
    "EN: fixed",
  );
  eq(
    orthoPayLine({ mode: "fixed", fromDown: 1000, perInstalment: 300 }, true),
    "1,000 من المقدم · 300 من كل قسط",
    "AR: fixed",
  );
}

// --- 5. A fixed share read back by the payroll screens ------------------------------------------
// Fixed mode has no percent: the row saves null, and the attendance commission table must show the
// stored amount, not 0 % of the payment (and not a percent recomputed from lab-eaten money).
{
  const fixedRow = { id: "o1", orthoCaseId: "case1", paid: 6000, labFee: 3000, doctorCommissionAmount: 1000, clinicProfit: 2000, doctorCommissionPercentage: null };
  const s = paymentCommissionSplit(fixedRow, 6000, 3000);
  eq(s.doctorCommissionAmount, 1000, "fixed ortho row: the stored share is the share");
  eq(s.clinicProfit, 2000, "fixed ortho row: the stored clinic profit stands");
  eq(s.netAmount, 3000, "fixed ortho row: net is still paid minus lab");
  eq(Math.round(s.pct * 100) / 100, 33.33, "fixed ortho row: the rate shown is what the share works out to");
  const allLab = paymentCommissionSplit({ ...fixedRow, labFee: 6000, clinicProfit: -1000 }, 6000, 6000);
  eq(allLab.doctorCommissionAmount, 1000, "fixed ortho row whose money all went to lab still pays the fixed share");
  eq(allLab.pct, 0, "and shows no rate rather than dividing by zero");
  const pctRow = { id: "o2", orthoCaseId: "case1", paid: 6000, labFee: 3000, doctorCommissionAmount: 1200, clinicProfit: 1800, doctorCommissionPercentage: 40 };
  eq(paymentCommissionSplit(pctRow, 6000, 3000), { pct: 40, netAmount: 3000, doctorCommissionAmount: 1200, clinicProfit: 1800 }, "percent ortho row: worked from its rate as before");
  // Rows without orthoCaseId read exactly as before, null percent included.
  for (const row of [
    { id: "n1", paid: 1000, labFee: 0, doctorCommissionAmount: 250, doctorCommissionPercentage: null },
    { id: "n2", paid: 1000, labFee: 1000, doctorCommissionAmount: 250, doctorCommissionPercentage: null },
    { id: "n3", paid: 1000, labFee: 200, doctorCommissionAmount: 999, doctorCommissionPercentage: 30 },
  ]) {
    const pct = commissionPctForPayment(row, 1000, row.labFee);
    eq(paymentCommissionSplit(row, 1000, row.labFee), { pct, ...recalcCommissionFromPayment(1000, row.labFee, pct) }, `non-ortho row ${row.id} unchanged`);
  }
}

console.log(`orthoShare: ${checks} checks passed`);
