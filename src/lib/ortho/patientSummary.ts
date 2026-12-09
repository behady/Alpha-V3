// Ortho money: one patient's ortho case(s) as plain figures, for every screen and answer that
// shows ortho beside the normal account (Money tab, statement, receipts, WhatsApp bot, Sara, the
// AI assistant). Pure, no Firebase.
//
// Owner's ruling 2026-12-09: ortho IS shown in those places, as its own clearly separate block.
// It is still never added into the normal account's charged / paid / owes figures, and the
// clinic-wide "owes us" lists stay ortho-free (ortho has its own late list).
import { groupOrthoPayments, safeOrthoState } from "./workRows";
import type { OrthoCase, OrthoPayment } from "./types";

export type PatientOrthoSummary = {
  caseId: string;
  status: OrthoCase["status"];
  doctorName: string;
  startDate: string;
  /** The agreed case total. */
  total: number;
  /** Money in so far (the "already paid before" figure + every ortho payment). */
  totalPaid: number;
  /** What is still to pay over the whole case. 0 once settled, written off or refunded. */
  remaining: number;
  /** Instalments past their due date and not fully paid. This is the only part that is owed NOW. */
  lateAmount: number;
  lateCount: number;
  nextDue: { date: string; amount: number } | null;
  /** This case's payments, newest first. */
  payments: OrthoPayment[];
  /** Money refunded on this case (0 when none). */
  refunded: number;
};

/**
 * The patient's ortho cases as summaries: the active case first, then the rest newest first.
 * `ledgerRows` may be the patient's whole ledger; rows that are not ortho rows are ignored.
 * A case the engine cannot read is left out (see `safeOrthoState`).
 */
export function patientOrthoSummaries(
  cases: readonly OrthoCase[],
  ledgerRows: readonly Record<string, unknown>[],
  today: string,
): PatientOrthoSummary[] {
  const { paymentsByCase, refundsByCase } = groupOrthoPayments(ledgerRows);
  const out: PatientOrthoSummary[] = [];
  for (const c of cases) {
    const payments = paymentsByCase[c.id] || [];
    const refunds = refundsByCase[c.id] || [];
    const s = safeOrthoState(c, payments, refunds, today);
    if (!s) continue;
    out.push({
      caseId: c.id,
      status: c.status,
      doctorName: c.doctorName,
      startDate: c.startDate,
      total: c.total,
      totalPaid: s.totalPaid,
      remaining: s.remaining,
      lateAmount: s.lateAmount,
      lateCount: s.lateCount,
      nextDue: s.nextDue,
      payments: [...payments].sort((a, b) => (a.date === b.date ? b.createdAtMs - a.createdAtMs : a.date < b.date ? 1 : -1)),
      refunded: refunds.reduce((sum, r) => sum + r.amount, 0),
    });
  }
  return out.sort((a, b) => {
    const rank = (x: PatientOrthoSummary) => (x.status === "active" ? 0 : 1);
    return rank(a) - rank(b) || (a.startDate < b.startDate ? 1 : a.startDate > b.startDate ? -1 : 0);
  });
}

/** The case worth showing first: the active one, else the newest with money still to pay, else none. */
export function mainOrthoSummary(list: readonly PatientOrthoSummary[]): PatientOrthoSummary | null {
  return list.find((s) => s.status === "active") || list.find((s) => s.remaining > 0.005) || null;
}
