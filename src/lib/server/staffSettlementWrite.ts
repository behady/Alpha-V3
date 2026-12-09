/**
 * Writes a new staff settlement (a payout or a deduction) inside a transaction: the one shape every
 * writer uses, so the Team page and `lib/staffSettlement.ts` read them all the same way.
 *
 * Used by /api/staff/settlements (create) and /api/ortho (stop-case: a refund's share taken back).
 * After the transaction the caller restamps the staff member's rows (`staffSettlementSync.ts`).
 */

import { FieldValue } from "firebase-admin/firestore";
import type { SettlementKind } from "@/lib/staffSettlement";

export type NewSettlement = {
  staffId: string;
  staffName: string;
  kind: SettlementKind;
  amount: number;
  date: string;
  note: string;
  /** How a payout was handed over; null for a deduction. */
  method: string | null;
  /** The expense row a payout wrote; null for a deduction. */
  ledgerId: string | null;
  branchId: string | null;
  /** Close the day: the closed day this payout was asked for, when it was moved off it. */
  movedFromClosedDay?: string;
  actor: { uid: string; name: string };
};

export function setNewSettlement(tx: FirebaseFirestore.Transaction, ref: FirebaseFirestore.DocumentReference, s: NewSettlement): void {
  tx.set(ref, {
    staffId: s.staffId,
    staffName: s.staffName,
    kind: s.kind,
    amount: s.amount,
    date: s.date,
    note: s.note,
    method: s.method,
    ledgerId: s.ledgerId,
    ...(s.branchId ? { branchId: s.branchId } : {}),
    ...(s.movedFromClosedDay ? { movedFromClosedDay: s.movedFromClosedDay } : {}),
    createdAt: FieldValue.serverTimestamp(),
    createdByUid: s.actor.uid,
    createdByName: s.actor.name,
  });
}
