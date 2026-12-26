"use client";

import { useEffect, useState } from "react";
import { onSnapshot, query, where } from "firebase/firestore";
import { getClinicCollection } from "@/lib/db-utils";
import { NOT_LOADED, readConfirmed, takeSnapshot, type ConfirmedRows } from "@/lib/ortho/confirmedRows";

type Row = Record<string, unknown>;

/**
 * The patient's ortho payments and refunds, live. `rows` is null until the server has confirmed
 * them: a case drawn without its payments reads "paid 0" and offers the wrong amount to collect.
 */
export function usePatientOrthoRows(patientId: string, enabled = true): { rows: Row[] | null; failed: boolean } {
  const [state, setState] = useState<ConfirmedRows<Row>>(NOT_LOADED);
  useEffect(() => {
    if (!enabled || !patientId) return;
    // The patient's whole ledger, filtered here: one equality query needs no extra index.
    return onSnapshot(
      query(getClinicCollection("ledger"), where("patientId", "==", patientId)),
      // Asked for so the server's confirmation is reported even when no row changed.
      { includeMetadataChanges: true },
      (snap) => {
        const rows = snap.docs.map((d): Row => ({ id: d.id, ...d.data() })).filter((r) => typeof r.orthoCaseId === "string");
        setState((prev) => takeSnapshot(prev, patientId, rows, snap.metadata.fromCache));
      },
      (error) => {
        console.error("Ortho payments snapshot failed", error);
        setState({ key: patientId, rows: null, failed: true });
      },
    );
  }, [patientId, enabled]);
  return readConfirmed(state, patientId);
}
