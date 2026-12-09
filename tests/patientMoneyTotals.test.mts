/**
 * The patient Money tab's three totals, one pure function for the website and the phone app.
 * Run: npm run test:patient-money
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { patientMoneyTotals } from "../src/lib/patientMoneyTotals";

let checks = 0;
const eq = (a: unknown, b: unknown, m: string) => { assert.deepEqual(a, b, m); checks += 1; };

// (a) Two treatments and one payment.
eq(
  patientMoneyTotals([
    { type: "procedure", cost: 1000 },
    { type: "procedure", cost: "500" },
    { type: "payment", paid: 600 },
  ]),
  { cost: 1500, paid: 600, awaitingInsurer: 0, balance: 900 },
  "1000 + 500 treated, 600 paid: 900 due",
);

// (b) An approval row: the insurer's unpaid 300 is not the patient's debt.
eq(
  patientMoneyTotals([
    { type: "procedure", cost: 1000 },
    { type: "procedure", cost: 500, claimId: "c1", insurerCovered: 300 },
    { type: "payment", paid: 600 },
  ]),
  { cost: 1500, paid: 600, awaitingInsurer: 300, balance: 600 },
  "awaiting the insurer lowers the balance",
);
eq(
  patientMoneyTotals([
    { type: "procedure", cost: 500, claimId: "c1", insurerCovered: 300, insurerPaidAt: "2026-11-01" },
  ]).awaitingInsurer,
  0,
  "once the insurer paid, nothing is awaited",
);

// (c) Nothing.
eq(patientMoneyTotals([]), { cost: 0, paid: 0, awaitingInsurer: 0, balance: 0 }, "an empty account is all zeros");

// Junk numbers count as nothing; payments never add cost; treatments never add paid.
eq(
  patientMoneyTotals([{ type: "procedure", cost: "abc", paid: 50 }, { type: "payment", paid: null, cost: 70 }]),
  { cost: 0, paid: 0, awaitingInsurer: 0, balance: 0 },
  "junk and cross fields ignored",
);

// One source of truth: the Money tab calls this function instead of adding up itself.
{
  const pf = readFileSync(new URL("../src/components/PatientFinance.tsx", import.meta.url), "utf8");
  eq(/import \{ patientMoneyTotals \} from "@\/lib\/patientMoneyTotals"/.test(pf), true, "PatientFinance imports patientMoneyTotals");
  eq(pf.includes("patientMoneyTotals(data)"), true, "PatientFinance totals come from patientMoneyTotals");
}

console.log(`patient money totals: ${checks} checks passed`);
