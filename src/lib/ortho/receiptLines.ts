// Ortho money (part 1): the ortho lines a payment's receipt prints (spec §3 "Receipt").
// Pure, no Firebase, so the receipt test can check it.
import { orthoPaymentOrder, orthoState } from "./schedule";
import type { OrthoCase, OrthoPayment } from "./types";
import type { ReceiptOrthoLines, ReceiptOrthoStatement } from "@/lib/receiptRender";
import type { PatientOrthoSummary } from "./patientSummary";

/**
 * Where the case stood right after payment `paymentId`: the money up to and including it, the
 * refunds up to its day, and the table as of its date. Null when the payment is not one of the case's.
 *
 * A stop is applied only when the payment is dated on or after the stop (R25: money still owed on
 * a stopped case); a payment from before the stop is shown against the case as it was then, still
 * active. A plan change is NOT undone: the case keeps no history of its earlier totals or months,
 * so a reprint after a change shows the payment against the current plan.
 */
export function orthoReceiptLines(
  c: OrthoCase,
  payments: readonly OrthoPayment[],
  refunds: readonly OrthoPayment[],
  paymentId: string,
): ReceiptOrthoLines | null {
  const self = payments.find((p) => p.id === paymentId);
  if (!self) return null;
  const upTo = payments.filter((p) => p.id === paymentId || orthoPaymentOrder(p, self) < 0);
  const refundsUpTo = refunds.filter((r) => r.date <= self.date);
  let asThen: OrthoCase = c;
  if (c.status !== "active" && !(c.status === "stopped" && c.stop && self.date >= c.stop.date)) {
    // Finished or stopped later: the case as it stood on the payment's day.
    const { stop: _stop, ...rest } = c;
    void _stop;
    asThen = { ...rest, status: "active" };
  }
  const s = orthoState(asThen, upTo, refundsUpTo, self.date);
  return { totalPaid: s.totalPaid, remaining: s.remaining, nextDue: s.nextDue, ...lateOf(s) };
}

/** The late money as the receipt prints it: only when some is late, so an on-time case prints as before. */
function lateOf(s: { lateAmount: number; lateCount: number }): Pick<ReceiptOrthoLines, "lateAmount" | "lateCount"> {
  return s.lateAmount > 0.005 ? { lateAmount: s.lateAmount, lateCount: s.lateCount } : {};
}

/** The statement's ortho block for the patient's main case (see `mainOrthoSummary`). */
export function orthoStatementBlock(s: PatientOrthoSummary): ReceiptOrthoStatement {
  return {
    ...(s.doctorName.trim() ? { doctorName: s.doctorName.trim() } : {}),
    total: s.total,
    totalPaid: s.totalPaid,
    remaining: s.remaining,
    nextDue: s.nextDue,
    lateAmount: s.lateAmount,
    lateCount: s.lateCount,
    payments: s.payments.map((p) => ({ date: p.date, amount: p.amount })),
  };
}

/**
 * The one ortho line a NORMAL payment's receipt carries: the case as it stands now. Null when the
 * case has nothing left to pay, so the receipt prints exactly as before.
 */
export function orthoAsideLines(s: PatientOrthoSummary | null): ReceiptOrthoLines | null {
  if (!s || s.remaining <= 0.005) return null;
  return { totalPaid: s.totalPaid, remaining: s.remaining, nextDue: s.nextDue, ...lateOf(s) };
}
