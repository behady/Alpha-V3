// Ortho money (part 1): the four ortho lines a payment's receipt prints (spec §3 "Receipt").
// Pure, no Firebase, so the receipt test can check it.
import { orthoPaymentOrder, orthoState } from "./schedule";
import type { OrthoCase, OrthoPayment } from "./types";
import type { ReceiptOrthoLines } from "@/lib/receiptRender";

/**
 * Where the case stood right after payment `paymentId`: the money up to and including it, and the
 * table as of its day. A receipt reprinted later still shows the moment it was taken. Null when the
 * payment is not one of the case's.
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
  const s = orthoState(c, upTo, refunds, self.date);
  return { totalPaid: s.totalPaid, remaining: s.remaining, nextDue: s.nextDue };
}
