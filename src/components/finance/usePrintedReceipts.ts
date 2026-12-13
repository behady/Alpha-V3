"use client";

import { useEffect, useState } from "react";
import { onSnapshot, query, where } from "firebase/firestore";
import { getClinicCollection } from "@/lib/db-utils";
import { printedReceiptFromDoc, type PrintedReceipt } from "@/lib/printedReceipts";

const NONE: PrintedReceipt[] = [];

/**
 * The patient's saved receipts (printed_receipts), live: the Receipts tab lists them, and the
 * Finance tab and the booking pop-up mark the payments and services already printed. A failed read
 * is "nothing printed yet" (the marks are a help, never a gate). Nothing is read while `enabled`
 * is false.
 */
export function usePrintedReceipts(patientId: string, enabled = true): { receipts: PrintedReceipt[]; loaded: boolean; failed: boolean } {
  // Kept with the patient they belong to, so another patient's receipts never show for a moment.
  const [state, setState] = useState<{ patientId: string; receipts: PrintedReceipt[]; failed: boolean }>({ patientId: "", receipts: NONE, failed: false });
  useEffect(() => {
    if (!enabled || !patientId) return;
    return onSnapshot(
      query(getClinicCollection("printed_receipts"), where("patientId", "==", patientId)),
      (snap) => setState({ patientId, receipts: snap.docs.map((d) => printedReceiptFromDoc(d.id, d.data() as Record<string, unknown>)), failed: false }),
      (error) => {
        console.error("Printed receipts could not be read", error);
        setState({ patientId, receipts: NONE, failed: true });
      },
    );
  }, [patientId, enabled]);
  const mine = enabled && state.patientId === patientId;
  return { receipts: mine ? state.receipts : NONE, loaded: mine, failed: mine && state.failed };
}
