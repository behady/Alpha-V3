// Ortho money (part 1): the owner's view on the Finance page's Ortho tab.
// Spec: docs/superpowers/specs/2026-12-07-ortho-money-design.md (Task 10 of the plan).
//
// - dueThisMonth: every instalment (down payment and a final-amount closing row included) whose due
//   date falls in the month, its full amount, except rows a stop dropped.
// - collectedThisMonth: ortho payments dated in the month. Refunds are NOT taken off.
// - stillToCome: what patients still owe over their whole case. Stopped cases count what their
//   ending leaves owed (keep-owed / final amount; write-off and refund are 0).
// - late: one line per case with late money, largest first (same amount: by name).
// - lateThisMonth: the late money on instalments due inside the month, and how many patients.
// - Finished cases are left out of due, late and still to come (a finished case owes nothing);
//   their payments still count in collected: cash taken is cash taken.
// - skipped: case documents the engine could not read. Their payments still count in collected
//   (that money is real ledger cash); they are left out of everything else.
import { safeOrthoState } from "./workRows";
import type { OrthoCase, OrthoPayment } from "./types";

export type OrthoLateLine = { caseId: string; patientId: string; patientName: string; doctorName: string; amount: number; count: number };

export type OrthoFinanceSummary = {
  dueThisMonth: number; collectedThisMonth: number; stillToCome: number;
  late: OrthoLateLine[];
  lateThisMonth: { amount: number; patients: number };
  /** Cases that could not be read: left out of due / late / still to come (their cash still counts). */
  skipped: number;
};

const r2 = (x: number) => Math.round(x * 100) / 100;
const inRange = (d: string, m: { start: string; end: string }) => d >= m.start && d <= m.end;

export function orthoFinanceSummary(
  cases: readonly OrthoCase[],
  paymentsByCase: Record<string, OrthoPayment[]>,
  refundsByCase: Record<string, OrthoPayment[]>,
  month: { start: string; end: string },
  today: string,
): OrthoFinanceSummary {
  let due = 0;
  let collected = 0;
  let toCome = 0;
  let lateMonth = 0;
  const lateMonthPatients = new Set<string>();
  const late: OrthoLateLine[] = [];
  let skipped = 0;

  for (const c of cases) {
    const payments = paymentsByCase[c.id] || [];
    // Cash first: a payment is ledger money whatever state its case document is in.
    for (const p of payments) if (inRange(p.date, month)) collected += p.amount;
    // One bad case document must not take the whole Finance page down: it is skipped and counted.
    const s = safeOrthoState(c, payments, refundsByCase[c.id] || [], today);
    if (!s) {
      skipped++;
      continue;
    }
    if (c.status === "finished") continue;

    for (const i of s.instalments) {
      if (i.status === "dropped" || !inRange(i.due, month)) continue;
      due += i.amount;
      if (i.status === "late") {
        lateMonth += i.amount - i.paid;
        lateMonthPatients.add(c.patientId);
      }
    }
    toCome += s.remaining;
    if (s.lateAmount > 0) {
      late.push({ caseId: c.id, patientId: c.patientId, patientName: c.patientName, doctorName: c.doctorName, amount: s.lateAmount, count: s.lateCount });
    }
  }

  late.sort((a, b) => b.amount - a.amount || (a.patientName < b.patientName ? -1 : a.patientName > b.patientName ? 1 : 0));
  return {
    dueThisMonth: r2(due),
    collectedThisMonth: r2(collected),
    stillToCome: r2(toCome),
    late,
    lateThisMonth: { amount: r2(lateMonth), patients: lateMonthPatients.size },
    skipped,
  };
}
