/**
 * The next receipt number for one payment, minted inside the payment's own transaction.
 *
 * Shared by every route that takes a single payment (`finance/ledger` create-payment, `ortho`
 * take-payment), so a payment is numbered the same way whichever door it came through. The counter
 * and the payment land in the same transaction, so a number can never be skipped or handed out
 * twice, and a retry replays both. A payment at a branch counts on that branch's own counter and
 * prefix (HEL-0001), so two branches never share a sequence.
 *
 * Two steps, because a Firestore transaction must take every read before its first write: call
 * `mintReceiptNumber` with the other reads, then `claim()` with the other writes.
 */

import { adminClinicDoc } from "@/lib/adminClinicDb";
import type { ClinicBranch } from "@/lib/clinicLocations";
import {
  RECEIPT_SETTINGS_DOC,
  formatReceiptNumber,
  normalizeReceiptSettings,
  receiptCounterBase,
  receiptCounterDocId,
  receiptPrefixOrClinic,
} from "@/lib/receiptSettings";

export async function mintReceiptNumber(
  txn: FirebaseFirestore.Transaction,
  args: { clinicId: string; branchId: string | null; branch: ClinicBranch | null; branches: ClinicBranch[]; date: string },
): Promise<{ receiptNumber: string; receiptSeq: number; claim: () => void }> {
  const counterRef = adminClinicDoc(args.clinicId, "settings", receiptCounterDocId(args.branchId));
  const [receiptSettingsSnap, counterSnap] = await Promise.all([
    txn.get(adminClinicDoc(args.clinicId, "settings", RECEIPT_SETTINGS_DOC)),
    txn.get(counterRef),
  ]);
  const receiptSettings = normalizeReceiptSettings(receiptSettingsSnap.exists ? receiptSettingsSnap.data() : null);
  const receiptSeq = receiptCounterBase(counterSnap.exists ? counterSnap.data()?.last : 0, receiptSettings) + 1;
  const receiptNumber = formatReceiptNumber(receiptSettings, receiptSeq, args.date, receiptPrefixOrClinic(args.branch, args.branches));
  return {
    receiptNumber,
    receiptSeq,
    claim: () =>
      txn.set(
        counterRef,
        { last: receiptSeq, lastReceiptNumber: receiptNumber, updatedAt: new Date().toISOString() },
        { merge: true },
      ),
  };
}
