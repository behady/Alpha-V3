/**
 * The treatment drop-down under a patient an ad brought: one line per treatment, with what was paid
 * against it and what is left (src/lib/marketing/patientTreatments.ts).
 *
 *   npx tsx tests/marketingTreatments.test.mts
 */
import assert from "node:assert/strict";
import { patientTreatmentRows } from "../src/lib/marketing/patientTreatments";

let checks = 0;
const eq = (a: unknown, b: unknown, msg: string) => { assert.deepEqual(a, b, msg); checks += 1; };
const ok = (v: unknown, msg: string) => { assert.ok(v, msg); checks += 1; };

type Row = Record<string, unknown> & { id: string };

const crown: Row = {
  id: "L1",
  type: "procedure",
  date: "2026-11-10",
  description: "Crown (T: 16) | 3000×1=3000",
  cost: 3000,
  amount: 3000,
  doctorName: "Dr. Sara",
  serviceName: "Zirconia crown",
};
const filling: Row = {
  id: "L2",
  type: "procedure",
  date: "2026-11-20",
  description: "Composite filling (T: 14,15) | 800×2=1600",
  cost: 1600,
  amount: 1600,
  doctorName: "Dr. Ehab",
  serviceName: null,
};
const deleted: Row = { id: "L3", type: "procedure", date: "2026-11-25", description: "Scaling (T: Gen)", cost: 500, status: "deleted" };
const cancelled: Row = { id: "L4", type: "procedure", date: "2026-11-26", description: "Whitening (T: Gen)", cost: 900, status: "cancelled" };
const rows: Row[] = [
  crown,
  filling,
  deleted,
  cancelled,
  { id: "P1", type: "payment", date: "2026-11-10", paid: 1000, amount: 1000, procedureId: "L1" },
  // An older row: the money in `amount`, `paid` a placeholder zero.
  { id: "P2", type: "payment", date: "2026-11-12", paid: 0, amount: 500, procedureId: "L1" },
  // Overpaid: more paid against the filling than it costs.
  { id: "P3", type: "payment", date: "2026-11-20", paid: 2000, amount: 2000, procedureId: "L2" },
  // Deleted payments and payments against nothing count for no treatment.
  { id: "P4", type: "payment", date: "2026-11-21", paid: 700, procedureId: "L1", status: "deleted" },
  { id: "P5", type: "payment", date: "2026-11-21", paid: 300, procedureId: null },
  // A payment against a deleted treatment does not bring it back.
  { id: "P6", type: "payment", date: "2026-11-25", paid: 500, procedureId: "L3" },
  // Not money for any treatment.
  { id: "E1", type: "expense", date: "2026-11-21", cost: 250, procedureId: "L1" },
];

const out = patientTreatmentRows(rows);

console.log("one line per treatment, newest first");
eq(out.map((r) => r.date), ["2026-11-20", "2026-11-10"], "the filling, then the crown");
ok(!out.some((r) => r.date === "2026-11-25" || r.date === "2026-11-26"), "deleted and cancelled treatments are absent");

console.log("the crown: two payments against it");
const c = out[1];
eq(c.price, 3000, "its price is its cost");
eq(c.paid, 1500, "1000 + 500 (the second payment's money is in `amount`)");
eq(c.remaining, 1500, "3000 − 1500");
eq(c.tooth, "16", "the tooth from the description");
eq(c.treatment, "Zirconia crown", "the price-list service name wins");
eq(c.dentist, "Dr. Sara", "the dentist on the row");

console.log("the filling: overpaid, two teeth, no service name");
const f = out[0];
eq(f.paid, 2000, "everything paid against it");
eq(f.remaining, 0, "overpaid leaves nothing, never a negative");
eq(f.tooth, "14, 15", "teeth joined with a comma and a space");
eq(f.treatment, "Composite filling", "without a service name, the procedure line of the description");

console.log("odd rows");
{
  const [r] = patientTreatmentRows([{ id: "X", type: "procedure", date: "2026-11-01", amount: 450 }]);
  eq(r.price, 450, "no cost: the amount");
  eq(r.tooth, "", "no description: no tooth");
  eq(r.treatment, "—", "no description and no service: a dash");
  eq(r.dentist, "", "no dentist: empty");
  eq(r.remaining, 450, "nothing paid: all of it remains");
}
{
  // A placeholder `cost: 0` beside the real `amount` (chargeAmount: the first real figure wins).
  const [r] = patientTreatmentRows([
    { id: "W", type: "procedure", date: "2026-11-01", cost: 0, amount: 500 },
    { id: "w1", type: "payment", procedureId: "W", paid: 200 },
  ]);
  eq(r.price, 500, "cost 0, amount 500: the price is 500, not 0");
  eq(r.paid, 200, "the payment against it");
  eq(r.remaining, 300, "500 − 200");
}
{
  const [r] = patientTreatmentRows([{ id: "Y", type: "procedure", date: "2026-11-01", cost: "abc" }]);
  eq(r.price, 0, "an unreadable price is 0");
}
{
  const decimals = patientTreatmentRows([
    { id: "Z", type: "procedure", date: "2026-11-01", cost: 1 },
    { id: "a", type: "payment", procedureId: "Z", paid: 0.1 },
    { id: "b", type: "payment", procedureId: "Z", paid: 0.2 },
  ]);
  eq(decimals[0].paid, 0.3, "money adds without float drift");
  eq(decimals[0].remaining, 0.7, "and what remains too");
}
eq(patientTreatmentRows([]), [], "a patient with no ledger rows has no treatments");

console.log(`marketingTreatments: ${checks} checks passed`);
