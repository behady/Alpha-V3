/**
 * One patient's clinical notes, live, for the treatment box on a booking's card, plus the way the
 * clinic numbers teeth. `null` until the first answer, so the box never flashes "Nothing planned".
 */
import { readToothNumbering, type ToothNumbering } from "@/lib/toothNumbering";
import { collection, doc, onSnapshot, query, where } from "firebase/firestore";
import { useEffect, useState } from "react";

import { noteFromDoc, type FileNote } from "~/logic/file";

import { db } from "./firebase";
import { useSession } from "./SessionProvider";

export function useToothNumbering(): ToothNumbering {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const [state, setState] = useState<{ clinicId: string; value: ToothNumbering } | null>(null);
  useEffect(() => {
    if (!clinicId) return;
    return onSnapshot(
      doc(db, "clinics", clinicId, "settings", "clinic_info"),
      (snap) => setState({ clinicId, value: readToothNumbering(snap.data()?.toothNumbering) }),
      () => undefined,
    );
  }, [clinicId]);
  return state && state.clinicId === clinicId ? state.value : "fdi";
}

export type RawNote = { id: string; data: Record<string, unknown> };

/** The notes as stored: the procedure note needs the fields a card never shows (price, discount, dentist). */
export function usePatientNotesRaw(patientId: string, on: boolean): RawNote[] | null {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const key = on && clinicId && patientId ? `${clinicId}:${patientId}` : "";
  const [state, setState] = useState<{ key: string; notes: RawNote[] } | null>(null);
  useEffect(() => {
    if (!key) return;
    return onSnapshot(
      query(collection(db, "clinics", clinicId, "clinical_notes"), where("patientId", "==", patientId)),
      (snap) => setState({ key, notes: snap.docs.map((d) => ({ id: d.id, data: d.data() })) }),
      // Notes this login may not read: no box, rather than a wrong "Nothing planned".
      () => undefined,
    );
  }, [key, clinicId, patientId]);
  return state && state.key === key ? state.notes : null;
}

export function usePatientNotes(patientId: string, on: boolean): FileNote[] | null {
  const raw = usePatientNotesRaw(patientId, on);
  return raw ? raw.map((n) => noteFromDoc(n.id, n.data)) : null;
}
