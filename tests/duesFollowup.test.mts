// Follow-up dues: what each unpaid treatment still owes, and the page's filters and sort.
// The items must always add up to the same balance the Outstanding Balances report shows.
//
// Run with tsx: npm run test:dues-followup
import assert from "node:assert/strict";
import { applyDuesView, buildDuesFollowup, lateOrthoItems, ORTHO_SERVICE, servicesOnList, unpaidTreatments, type DuesView } from "../src/lib/duesFollowup";
import { receivables } from "../src/lib/reports/receivables";
import type { OrthoCase } from "../src/lib/ortho/types";

let checks = 0;
function eq<T>(actual: T, expected: T, message: string) {
  assert.deepEqual(actual, expected, message);
  checks++;
}

const TODAY = "2026-12-18";
const proc = (id: string, pid: string, date: string, cost: number, description: string, extra: Record<string, unknown> = {}) => ({
  id, type: "procedure", patientId: pid, patientName: `Patient ${pid}`, date, cost, description, ...extra,
});
const pay = (id: string, pid: string, date: string, paid: number, procedureId?: string, extra: Record<string, unknown> = {}) => ({
  id, type: "payment", patientId: pid, date, paid, ...(procedureId ? { procedureId } : {}), ...extra,
});

// 1. Linked payments reduce their own treatment; money on account goes to the oldest first.
{
  const rows = [
    proc("t1", "p1", "2026-10-01", 1000, "Filling (T: 16) | 1000×1=1000"),
    proc("t2", "p1", "2026-11-01", 3000, "Crown (T: 21) | 3000×1=3000"),
    proc("t3", "p1", "2026-12-01", 500, "Scaling"),
    pay("y1", "p1", "2026-11-02", 1000, "t2"),
    pay("y2", "p1", "2026-12-02", 600), // on account
  ];
  const items = unpaidTreatments(rows);
  eq(items.map((i) => [i.id, i.left]), [["t1", 400], ["t2", 2000], ["t3", 500]], "linked + on-account oldest first");
  eq(items[0].service, "Filling", "service name from the description");
  eq(items[0].teeth, "16", "teeth kept apart");
  eq(unpaidTreatments([proc("c", "p1", "2026-10-01", 100, "EXAMINATION / ORAL EVALUATION | D8810001")])[0].service, "EXAMINATION / ORAL EVALUATION", "price-list code dropped");
}

// 2. A payment bigger than what was left: the overshoot still counts as paid, on the oldest.
{
  const rows = [
    proc("t1", "p1", "2026-10-01", 1000, "Filling"),
    proc("t2", "p1", "2026-11-01", 500, "Scaling"),
    pay("y1", "p1", "2026-11-02", 800, "t2"), // 300 too much on t2
  ];
  eq(unpaidTreatments(rows).map((i) => [i.id, i.left]), [["t1", 700]], "overshoot spent on the oldest");
}

// 3. A payment on a deleted treatment is money on account; deleted rows are ignored.
{
  const rows = [
    proc("t1", "p1", "2026-10-01", 1000, "Filling"),
    proc("tX", "p1", "2026-10-05", 9000, "Implant", { status: "deleted" }),
    pay("y1", "p1", "2026-10-06", 250, "gone"),
    pay("y2", "p1", "2026-10-07", 999, undefined, { status: "deleted" }),
  ];
  eq(unpaidTreatments(rows).map((i) => [i.id, i.left]), [["t1", 750]], "orphan payment on account, deleted rows out");
}

// 4. Insurance work is left out: approval treatments and company treatments, with their payments.
{
  const rows = [
    proc("t0", "p1", "2026-09-01", 800, "Filling"),
    proc("t1", "p1", "2026-10-01", 2000, "Root canal", { insurerCovered: 1500, claimId: "c1" }),
    proc("t2", "p1", "2026-10-02", 900, "Crown", { payerId: "gasco", payerName: "GASCO" }),
    pay("y1", "p1", "2026-10-03", 700, "t1"), // more than the patient's 500 share: must not spill onto t0
    pay("y2", "p1", "2026-10-04", 900, "t2"),
  ];
  eq(unpaidTreatments(rows).map((i) => [i.id, i.left]), [["t0", 800]], "insurance rows and their payments left out");
}

// 5. Ortho payments never settle normal treatments.
{
  const rows = [proc("t1", "p1", "2026-10-01", 1000, "Filling"), pay("o1", "p1", "2026-10-02", 6000, undefined, { orthoCaseId: "case1" })];
  eq(unpaidTreatments(rows).map((i) => i.left), [1000], "ortho payment ignored");
}

// 6. Per patient, the items add up to the Outstanding Balances report's balance.
{
  const ledger = [
    proc("a1", "pa", "2026-09-01", 1200, "Crown"),
    pay("a2", "pa", "2026-09-02", 200, "a1"),
    pay("a3", "pa", "2026-09-03", 300),
    proc("b1", "pb", "2026-08-01", 400, "Scaling"),
    pay("b2", "pb", "2026-08-01", 400, "b1"),
    proc("c1", "pc", "2026-07-01", 700, "Filling"),
    proc("c2", "pc", "2026-07-15", 900, "Root canal", { insurerCovered: 600, claimId: "k" }),
  ];
  const patients = [{ id: "pa", name: "أحمد علي", phone: "+201001234567" }, { id: "pb", name: "Paid Up" }, { id: "pc", name: "Mona", phone: "01112223334" }];
  const list = buildDuesFollowup({ ledger, patients, today: TODAY });
  // The balance check below is for private work only, so it is run without the insurance row.
  const report = receivables(ledger.filter((r) => !("claimId" in r)), patients, TODAY);
  eq(list.map((p) => p.patientId).sort(), ["pa", "pc"], "only people who owe");
  for (const line of report.lines) {
    const mine = list.find((p) => p.patientId === line.patientId)!;
    eq(Math.round(mine.items.reduce((s, i) => s + i.left, 0) * 100) / 100, line.balance, `same balance as the report for ${line.patientId}`);
  }

  // Filters and sort.
  const view = (v: Partial<DuesView>): DuesView => ({ search: "", from: "", to: "", hidden: new Set(), sort: "oldest", ...v });
  eq(applyDuesView(list, view({})).map((p) => p.patientId), ["pc", "pa"], "oldest debt first");
  eq(applyDuesView(list, view({ sort: "newest" })).map((p) => p.patientId), ["pa", "pc"], "newest first");
  eq(applyDuesView(list, view({ search: "احمد" })).map((p) => p.patientId), ["pa"], "Arabic name search, hamza folded");
  eq(applyDuesView(list, view({ search: "0100123" })).map((p) => p.patientId), ["pa"], "local number finds +20 number");
  eq(applyDuesView(list, view({ search: "0111" })).map((p) => p.patientId), ["pc"], "phone search");
  eq(applyDuesView(list, view({ from: "2026-06-25", to: "2026-07-05" })).map((p) => [p.patientId, p.items.map((i) => i.id)]), [["pc", ["c1"]]], "date range by treatment date");
  eq(applyDuesView(list, view({ hidden: new Set(["Filling"]) })).map((p) => p.patientId), ["pa"], "hidden services drop rows and patients");
  eq(servicesOnList(list).sort(), ["Crown", "Filling"], "services picker (insurance root canal left out)");
}

// 7. Ortho cases: one line with the late instalments only.
{
  const c: OrthoCase = {
    id: "case1", patientId: "po", patientName: "Ortho Kid", doctorId: "d", doctorName: "Dr", doctorHistory: [],
    total: 6000, downPayment: 1000, months: 10, dueDay: 1, startDate: "2026-09-01", openingPaid: 0, labBills: [], status: "active",
  };
  const none = lateOrthoItems([c], [], TODAY);
  eq(none.length, 1, "unpaid case is late");
  eq(none[0].service, ORTHO_SERVICE, "ortho line service");
  assert.ok(none[0].left > 0 && none[0].left < 6000, "late part only, not the whole case");
  checks++;
  const paidAll = lateOrthoItems([c], [pay("o1", "po", "2026-09-01", 6000, undefined, { orthoCaseId: "case1", category: "Ortho Payment" })], TODAY);
  eq(paidAll, [], "paid case owes nothing late");

  const list = buildDuesFollowup({ ledger: [], patients: [{ id: "po", name: "Ortho Kid" }], orthoCases: [c], today: TODAY });
  eq(list.map((p) => p.items.map((i) => i.kind)), [["ortho"]], "ortho-only patient listed");
  const hidden = applyDuesView(list, { search: "", from: "", to: "", hidden: new Set([ORTHO_SERVICE]), sort: "name" });
  eq(hidden, [], "ortho can be left out");
}

console.log(`duesFollowup: ${checks} checks passed`);
