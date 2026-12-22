/**
 * What the desk patient file's Insurance and Notes tabs read, live and read-only: the patient's
 * approvals (`insurance_claims` by patientId), the clinic's insurers, and the patient's own record
 * (tooth-chart notes, allergies, medical history). Each listener runs only while its tab is open.
 */
import { CLAIMS_COLLECTION } from "@/lib/insurance/claims";
import { parsePayers, type Payer } from "@/lib/payers";
import { collection, doc, onSnapshot, query, where } from "firebase/firestore";
import { useEffect, useState } from "react";

import { db } from "./firebase";
import { useSession } from "./SessionProvider";

type Docs = Array<{ id: string; data: unknown }>;

function useClinic(): string {
  const { session } = useSession();
  return session.phase === "in" ? session.clinicId : "";
}

export function usePatientClaims(patientId: string, on: boolean): { claims: Docs | null; payers: Payer[] } {
  const clinicId = useClinic();
  const key = on && clinicId && patientId ? `${clinicId}:${patientId}` : "";
  const [got, setGot] = useState<{ key: string; claims?: Docs; payers?: Payer[] } | null>(null);
  useEffect(() => {
    if (!key) return;
    const put = (more: object) => setGot((old) => ({ ...(old && old.key === key ? old : { key }), ...more }));
    const offs = [
      onSnapshot(
        query(collection(db, "clinics", clinicId, CLAIMS_COLLECTION), where("patientId", "==", patientId)),
        (snap) => put({ claims: snap.docs.map((d) => ({ id: d.id, data: d.data() })) }),
        () => put({ claims: [] }),
      ),
      onSnapshot(
        doc(db, "clinics", clinicId, "settings", "payers"),
        (snap) => put({ payers: parsePayers(snap.exists() ? snap.data() : null) }),
        () => put({ payers: parsePayers(null) }),
      ),
    ];
    return () => offs.forEach((off) => off());
  }, [key, clinicId, patientId]);
  const mine = got && got.key === key ? got : null;
  return { claims: mine?.claims ?? null, payers: mine?.payers ?? [] };
}

export function usePatientRecord(patientId: string, on: boolean): Record<string, unknown> | null {
  const clinicId = useClinic();
  const key = on && clinicId && patientId ? `${clinicId}:${patientId}` : "";
  const [got, setGot] = useState<{ key: string; data: Record<string, unknown> } | null>(null);
  useEffect(() => {
    if (!key) return;
    return onSnapshot(
      doc(db, "clinics", clinicId, "patients", patientId),
      (snap) => setGot({ key, data: snap.data() ?? {} }),
      () => setGot({ key, data: {} }),
    );
  }, [key, clinicId, patientId]);
  return got && got.key === key ? got.data : null;
}
