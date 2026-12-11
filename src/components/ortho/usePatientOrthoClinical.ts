"use client";

import { useEffect, useMemo, useState } from "react";
import { getDoc, onSnapshot, query, Timestamp, where } from "firebase/firestore";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { useClinic } from "@/context/ClinicContext";
import { orthoFileFromDoc, orthoVisitFromDoc, sortOrthoVisits, type OrthoFile, type OrthoVisit } from "@/lib/ortho/clinical";

/** The old Ortho page's record (`ortho_cases/{patientId}`), shown read-only beside the new sheet. */
export type OldOrthoRecord = {
  diagnosis: string;
  ceph: Record<string, unknown>;
  visits: { visitNo?: number; date?: string; workDone?: string; nextStep?: string }[];
  status: string;
  startDate: string;
};

type State = {
  /** `${clinicId}|${patientId}` the data belongs to, so another patient's record never shows for a moment. */
  key: string;
  file: OrthoFile | null;
  visits: OrthoVisit[] | null;
  oldRecord: OldOrthoRecord | null;
  oldDone: boolean;
};

const NO_VISITS: OrthoVisit[] = [];

/** Server timestamps arrive as `Timestamp`; the readers want ISO strings (createdAt sorts ties). */
function withIsoTimes(data: Record<string, unknown>): Record<string, unknown> {
  const out = { ...data };
  for (const k of ["createdAt", "updatedAt"]) {
    const v = out[k];
    if (v instanceof Timestamp) out[k] = v.toDate().toISOString();
  }
  return out;
}

const text = (v: unknown): string => (typeof v === "string" ? v : "");

function oldRecordFrom(data: Record<string, unknown>): OldOrthoRecord {
  const ceph = data.cephData && typeof data.cephData === "object" && !Array.isArray(data.cephData) ? (data.cephData as Record<string, unknown>) : {};
  const visits = Array.isArray(data.visits)
    ? (data.visits as unknown[])
        .filter((v): v is Record<string, unknown> => !!v && typeof v === "object")
        .map((v) => {
          const row: OldOrthoRecord["visits"][number] = {};
          if (typeof v.visitNo === "number") row.visitNo = v.visitNo;
          if (typeof v.date === "string") row.date = v.date;
          if (typeof v.workDone === "string") row.workDone = v.workDone;
          if (typeof v.nextStep === "string") row.nextStep = v.nextStep;
          return row;
        })
    : [];
  return { diagnosis: text(data.diagnosis), ceph, visits, status: text(data.status), startDate: text(data.startDate) };
}

/**
 * The patient's ortho clinical record, live: the diagnosis sheet (`ortho_files/{patientId}`), the
 * visits (`ortho_visits` where patientId ==, sorted here, removed ones left out) and, read once,
 * the old Ortho page's record (`ortho_cases/{patientId}`; null when there is none or it could not
 * be read). Nothing is read while `enabled` is false: an empty sheet, no visits, not loading.
 * Writes go through lib/orthoClinicalApi, never from here.
 */
export function usePatientOrthoClinical(
  patientId: string,
  enabled: boolean,
): { file: OrthoFile; visits: OrthoVisit[]; oldRecord: OldOrthoRecord | null; loading: boolean } {
  const { clinicId } = useClinic();
  const key = `${clinicId ?? ""}|${patientId}`;
  const active = enabled && !!patientId && !!clinicId;
  const [state, setState] = useState<State>({ key: "", file: null, visits: null, oldRecord: null, oldDone: false });

  useEffect(() => {
    if (!active) return;
    let live = true;
    const fresh: State = { key, file: null, visits: null, oldRecord: null, oldDone: false };
    const patch = (change: Partial<State>) => {
      if (!live) return;
      setState((s) => ({ ...(s.key === key ? s : fresh), ...change, key }));
    };

    const stopFile = onSnapshot(
      getClinicDoc("ortho_files", patientId),
      (snap) => patch({ file: orthoFileFromDoc(patientId, snap.exists() ? withIsoTimes(snap.data()) : undefined) }),
      (error) => {
        console.error("Ortho diagnosis sheet could not be read", error);
        patch({ file: orthoFileFromDoc(patientId, undefined) });
      },
    );
    const stopVisits = onSnapshot(
      query(getClinicCollection("ortho_visits"), where("patientId", "==", patientId)),
      (snap) => patch({ visits: sortOrthoVisits(snap.docs.map((d) => orthoVisitFromDoc(d.id, withIsoTimes(d.data())))) }),
      (error) => {
        console.error("Ortho visits could not be read", error);
        patch({ visits: NO_VISITS });
      },
    );
    // The old record: one read, never a listener, never a write.
    getDoc(getClinicDoc("ortho_cases", patientId))
      .then((snap) => patch({ oldRecord: snap.exists() ? oldRecordFrom(snap.data()) : null, oldDone: true }))
      .catch((error) => {
        console.error("Old ortho record could not be read", error);
        patch({ oldRecord: null, oldDone: true });
      });

    return () => {
      live = false;
      stopFile();
      stopVisits();
    };
  }, [active, key, patientId]);

  const empty = useMemo(() => orthoFileFromDoc(patientId, undefined), [patientId]);
  if (!active) return { file: empty, visits: NO_VISITS, oldRecord: null, loading: false };
  const mine = state.key === key ? state : null;
  return {
    file: mine?.file ?? empty,
    visits: mine?.visits ?? NO_VISITS,
    oldRecord: mine?.oldRecord ?? null,
    loading: !mine || mine.file === null || mine.visits === null || !mine.oldDone,
  };
}
