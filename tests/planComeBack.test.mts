/**
 * A FINISHED new plan (planVersion 2, planStatus "finished") is done: it must not sit in the
 * "come back" lists — the marketing audience "unfinished treatment" and Reports → Plans
 * "Still in the plans" / the call list. Its legacy status stays "accepted" so the conversion
 * figures (accepted / shown) still count it.
 *
 * OLD plans (no planVersion) are counted EXACTLY as before: every figure is compared with a frozen
 * copy of main's planStats (tests/fixtures/plansStats.main.fixture.ts).
 *
 *   npm run test:plan-come-back
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isFinishedV2Plan } from "../src/lib/planFinished";
import { planStats } from "../src/lib/reports/plansStats";
import { planStats as planStatsMain } from "./fixtures/plansStats.main.fixture";

let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

const months = ["2026-10", "2026-11", "2026-12"] as never;
const ledger = [
  { type: "procedure", patientId: "p1", serviceId: "rct", cost: 1500, date: "2026-11-20" },
  { type: "procedure", patientId: "p1", serviceId: "crown", cost: 900, date: "2026-12-01" },
  { type: "procedure", patientId: "p2", serviceId: "fill", amount: 400, date: "2026-10-02" },
  { type: "payment", patientId: "p2", amount: 400, date: "2026-10-02" },
  { type: "procedure", patientId: "p3", serviceId: "scale", cost: 333.33, date: "2026-12-05" },
] as never[];
const old = [
  { id: "a", patientId: "p1", patientName: "Mona", title: "RCT + crown", status: "accepted", total: 4000, createdAt: "2026-11-10", doctorName: "Dr. Ali", steps: [{ serviceId: "rct" }, { serviceId: "crown" }] },
  { id: "b", patientId: "p2", status: "presented", total: 1200.5, createdAt: "2026-10-01", steps: [{ serviceId: "fill" }] },
  { id: "c", patientId: "p3", status: "accepted", total: 300, createdAt: "2026-12-01", steps: [{ serviceId: "scale" }], doctorName: "Sara" },
  { id: "d", patientId: "p4", status: "draft", total: 800, createdAt: "2026-12-02", steps: [] },
  { id: "e", patientId: "p5", status: "declined", total: 650, createdAt: "2026-11-11" },
  { id: "f", patientId: "p6", status: "weird", total: "abc", createdAt: null },
  // A doc that only LOOKS finished: no planVersion, so it is an old plan and counts as before.
  { id: "g", patientId: "p7", status: "accepted", planStatus: "finished", total: 999.99, createdAt: "2026-12-03", steps: [{ serviceId: "x" }] },
];
const v2 = (id: string, planStatus: string, status: string, total: number) => ({
  id,
  patientId: `pv_${id}`,
  planVersion: 2,
  planStatus,
  status,
  total,
  createdAt: "2026-12-04",
  steps: [{ serviceId: "impl" }],
});

check("the helper: only planVersion 2 + planStatus finished; every old doc is not", () => {
  assert.equal(isFinishedV2Plan(v2("x", "finished", "accepted", 1)), true);
  assert.equal(isFinishedV2Plan(v2("x", "active", "accepted", 1)), false);
  assert.equal(isFinishedV2Plan(v2("x", "draft", "draft", 1)), false);
  for (const d of old) assert.equal(isFinishedV2Plan(d), false, `old doc ${d.id}`);
  assert.equal(isFinishedV2Plan(null), false);
  assert.equal(isFinishedV2Plan({ planVersion: "2", planStatus: "finished" }), false);
});

check("old plans: every figure is exactly what main computed", () => {
  assert.deepEqual(planStats(old, ledger, months), planStatsMain(old, ledger, months));
  assert.deepEqual(planStats([], ledger, months), planStatsMain([], ledger, months));
  assert.deepEqual(planStats(old.slice(0, 3), [], months, "none"), planStatsMain(old.slice(0, 3), [], months, "none"));
});

check("a finished new plan: still accepted (conversion counts it), but nothing 'still in the plan'", () => {
  const withV2 = [...old, v2("v1", "finished", "accepted", 5000), v2("v2", "active", "accepted", 2000)];
  const now = planStats(withV2, ledger, months);
  const before = planStatsMain(withV2, ledger, months);
  // Conversion is unchanged: the finished plan still reads accepted.
  assert.deepEqual(now.byStatus, before.byStatus);
  assert.equal(now.acceptancePct, before.acceptancePct);
  assert.equal(now.acceptedValue, before.acceptedValue);
  assert.deepEqual(now.byDoctor, before.byDoctor);
  assert.deepEqual(now.byMonth, before.byMonth);
  // The come-back figures leave the finished one out — and only that one.
  const fin = now.lines.find((l) => l.id === "v1")!;
  assert.equal(fin.status, "accepted");
  assert.equal(fin.remaining, 0, "a finished plan has nothing left in it");
  assert.equal(now.remainingValue, before.remainingValue - 5000);
  assert.equal(now.lines.find((l) => l.id === "v2")!.remaining, 2000, "an Active new plan is still a come-back");
  for (const l of now.lines.filter((x) => x.id !== "v1")) {
    assert.deepEqual(l, before.lines.find((x) => x.id === l.id), `line ${l.id} unchanged`);
  }
});

check("marketing 'unfinished treatment': a finished new plan is skipped before anything else", () => {
  const route = readFileSync(new URL("../src/app/api/marketing/campaigns/route.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const i = route.indexOf("plansSnap.forEach((doc) => {\n      const d = doc.data() || {};\n      if (isFinishedV2Plan(d)) return;\n      const status = String(d.status || \"\");");
  assert.ok(i > 0, "the skip is the first line after reading the doc");
  assert.ok(route.includes('import { isFinishedV2Plan } from "@/lib/planFinished";'));
  // Old docs: the helper is false for all of them (above), so the route reads them exactly as before.
});

console.log(`plan come-back lists: ${passed} passed`);
