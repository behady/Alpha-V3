"use client";

import { useEffect, useState } from "react";
import { onSnapshot, query, where } from "firebase/firestore";
import { getClinicCollection } from "@/lib/db-utils";
import { orthoCaseFromDoc } from "@/lib/ortho/caseDoc";
import type { OrthoCase } from "@/lib/ortho/types";

const NONE: OrthoCase[] = [];

/**
 * The patient's ortho cases, live, for screens that show ortho beside the normal account (the
 * Money tab). Nothing is read while `enabled` is false (the clinic's ortho add-on is off, or the
 * person may not see patient money): an empty list, and no listener. A failed read is "no case"
 * here; the Ortho tab is where a failure is shown.
 */
export function usePatientOrthoCases(patientId: string, enabled: boolean): OrthoCase[] {
  return usePatientOrthoCasesRead(patientId, enabled).cases;
}

/**
 * The same, plus whether the first answer for this patient has arrived (`loaded`; a failed read
 * counts as arrived, with no case). The booking pop-up waits for it before choosing the patient's
 * orthodontist, so it never picks someone else for a moment and then switches.
 */
export function usePatientOrthoCasesRead(patientId: string, enabled: boolean): { cases: OrthoCase[]; loaded: boolean } {
  // Kept with the patient they belong to, so another patient's cases never show for a moment.
  const [state, setState] = useState<{ patientId: string; cases: OrthoCase[] }>({ patientId: "", cases: NONE });
  useEffect(() => {
    if (!enabled || !patientId) return;
    return onSnapshot(
      query(getClinicCollection("ortho_plans"), where("patientId", "==", patientId)),
      (snap) => setState({ patientId, cases: snap.docs.map((d) => orthoCaseFromDoc(d.id, d.data() as Record<string, unknown>)) }),
      (error) => {
        console.error("Ortho cases for the Money tab could not be read", error);
        setState({ patientId, cases: NONE });
      },
    );
  }, [patientId, enabled]);
  const loaded = enabled && state.patientId === patientId;
  return { cases: loaded ? state.cases : NONE, loaded };
}
