/**
 * The patient finance filter: services picked by hand, or a date range.
 *
 *   npx tsx tests/statementFilter.test.mts
 *
 * Pins the rules the owner agreed (2026-12-03): no filter = the whole account as before; dates keep
 * the services done between them plus general payments paid between them; hand-picked services
 * count only their own payments, and the general money left out is reported, never hidden.
 */

import assert from "node:assert/strict";
import {
  NO_FILTER,
  applyStatementFilter,
  isFilterActive,
  servicesInRange,
  togglePicked,
  type StatementRow,
} from "../src/lib/statementFilter";

let passed = 0;
function eq(a: unknown, b: unknown, msg: string) {
  assert.deepEqual(a, b, msg);
  passed++;
}

const rows: StatementRow[] = [
  { id: "p1", type: "procedure", date: "2026-11-02", cost: 1000 },
  { id: "p2", type: "procedure", date: "2026-11-20", cost: 3000 },
  { id: "p3", type: "procedure", date: "2026-12-01", cost: 500 },
  { id: "gone", type: "procedure", date: "2026-11-21", cost: 9999, status: "deleted" },
  { id: "pay1", type: "payment", date: "2026-11-02", paid: 1000, procedureId: "p1" },
  { id: "pay2", type: "payment", date: "2026-12-02", paid: 1000, procedureId: "p2" }, // paid after the range
  { id: "gen1", type: "payment", date: "2026-11-25", paid: 400 },
  { id: "gen2", type: "payment", date: "2026-12-03", paid: 100 },
  { id: "orphan", type: "payment", date: "2026-11-22", paid: 50, procedureId: "gone" }, // counts as general
  { id: "void", type: "payment", date: "2026-11-22", paid: 777, status: "cancelled" },
];

// No filter: the whole account.
{
  const r = applyStatementFilter(rows, NO_FILTER);
  eq(isFilterActive(NO_FILTER), false, "no filter is not active");
  eq(r.totals.cost, 4500, "all live services");
  eq(r.totals.paid, 2550, "all live payments, general ones included");
  eq(r.totals.balance, 1950, "balance");
  eq(r.generalLeftOut, 0, "nothing left out");
}

// Date range: November.
{
  const f = { from: "2026-11-01", to: "2026-11-30", picked: null };
  const r = applyStatementFilter(rows, f);
  eq(isFilterActive(f), true, "dates make it active");
  eq(r.totals.cost, 4000, "p1 + p2");
  eq(r.totals.paid, 1000 + 1000 + 400 + 50, "their payments (pay2 even though paid in Dec) + Nov general payments");
  eq(r.totals.balance, 4000 - 2450, "balance for November");
  eq(r.generalLeftOut, 100, "the December general payment is reported as left out");
  eq(r.rows.map((x) => x.id), ["p1", "p2", "pay1", "pay2", "gen1", "orphan"], "rows kept in their order");
}

// Open-ended: only a From date.
{
  const r = applyStatementFilter(rows, { from: "2026-11-15", to: "", picked: null });
  eq(r.totals.cost, 3500, "p2 + p3");
  eq(servicesInRange(rows, "2026-11-15", "").map((x) => x.id), ["p2", "p3"], "offered services skip the deleted one");
}

// Hand-picked: only p2.
{
  const r = applyStatementFilter(rows, { from: "", to: "", picked: ["p2"] });
  eq(r.totals.cost, 3000, "just p2");
  eq(r.totals.paid, 1000, "just p2's payment");
  eq(r.totals.balance, 2000, "what is left on p2");
  eq(r.generalLeftOut, 550, "all general money is left out and reported");
}

// Insurance: the insurer's unpaid part is not the patient's debt.
{
  const ins: StatementRow[] = [
    { id: "a", type: "procedure", date: "2026-11-02", cost: 2000, claimId: "c1", insurerCovered: 1500 },
    { id: "b", type: "payment", date: "2026-11-02", paid: 500, procedureId: "a" },
  ];
  const r = applyStatementFilter(ins, { from: "", to: "", picked: ["a"] });
  eq(r.totals.awaitingInsurer, 1500, "insurer part");
  eq(r.totals.balance, 0, "patient owes nothing on it");
}

// Ticking.
{
  const offered = ["p1", "p2", "p3"];
  eq(togglePicked(NO_FILTER, offered, "p2"), ["p1", "p3"], "untick one from all");
  eq(togglePicked({ ...NO_FILTER, picked: ["p1", "p3"] }, offered, "p2"), null, "ticking all again = all");
  eq(togglePicked({ ...NO_FILTER, picked: ["p1"] }, offered, "p1"), [], "untick the last one = none");
}

console.log(`statementFilter: ${passed} checks passed`);
