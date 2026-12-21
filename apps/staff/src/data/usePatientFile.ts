/**
 * One patient's file, live: the patient, their bookings, clinical notes, pictures and notebook —
 * the website's own queries (each a single `patientId ==`, so no extra index). The one thing
 * written from here is the medical alert, as the website's "Edit patient" writes it.
 */
import { PATIENT_NOTEBOOK_COLLECTION, notebookEntryFrom, type NotebookEntry } from "@/lib/patientNotebook";
import type { ToothNumbering } from "@/lib/toothNumbering";
import { collection, doc, onSnapshot, query, updateDoc, where } from "firebase/firestore";
import { useEffect, useState } from "react";

import type { Row } from "~/logic/access";

import { db } from "./firebase";
import { useSession } from "./SessionProvider";
import { useToothNumbering } from "./usePatientNotes";

type Lists = { appts: Row[]; notes: Row[]; media: Row[]; notebook: NotebookEntry[] };
const EMPTY: Lists = { appts: [], notes: [], media: [], notebook: [] };

export type PatientFileData = Lists & {
  /** `loading` until the server (or the phone's own copy) answers; `missing` when there is no such file. */
  phase: "loading" | "ready" | "missing" | "failed";
  patient: Row | null;
  numbering: ToothNumbering;
};

/**
 * Saves the patient's allergies and medical history. `queued`: no signal — the phone keeps it and
 * sends it by itself when the signal is back. A refusal (no permission to edit patients) throws.
 */
export function savePatientMedical(clinicId: string, patientId: string, patch: Record<string, unknown>): Promise<"saved" | "queued"> {
  const write = updateDoc(doc(db, "clinics", clinicId, "patients", patientId), patch);
  return Promise.race([write.then(() => "saved" as const), new Promise<"queued">((done) => setTimeout(() => done("queued"), 8000))]);
}

export function usePatientFile(patientId: string): PatientFileData {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const key = clinicId && patientId ? `${clinicId}:${patientId}` : "";
  const [patient, setPatient] = useState<{ key: string; phase: PatientFileData["phase"]; data: Row | null } | null>(null);
  const [lists, setLists] = useState<{ key: string } & Partial<Lists>>({ key: "" });
  const numbering = useToothNumbering();

  useEffect(() => {
    if (!key) return;
    const base = ["clinics", clinicId] as const;
    const put = (part: Partial<Lists>) => setLists((old) => ({ ...(old.key === key ? old : { key }), ...part }));
    const rows = (name: string, field: keyof Lists, map: (id: string, data: Row) => unknown = (id, data) => ({ id, ...data })) =>
      onSnapshot(
        query(collection(db, ...base, name), where("patientId", "==", patientId)),
        (snap) => put({ [field]: snap.docs.map((d) => map(d.id, d.data() as Row)) } as Partial<Lists>),
        // A list this login may not read stays empty; the rest of the file still shows.
        () => put({ [field]: [] } as Partial<Lists>),
      );
    const stops = [
      onSnapshot(
        doc(db, ...base, "patients", patientId),
        { includeMetadataChanges: true },
        (snap) => {
          // No signal and nothing fetched yet: "no such file" from an empty cache is not an answer.
          if (!snap.exists() && snap.metadata.fromCache) return;
          setPatient({ key, phase: snap.exists() ? "ready" : "missing", data: snap.exists() ? ({ id: snap.id, ...snap.data() } as Row) : null });
        },
        () => setPatient({ key, phase: "failed", data: null }),
      ),
      rows("appointments", "appts"),
      rows("clinical_notes", "notes"),
      rows("patient_media", "media"),
      rows(PATIENT_NOTEBOOK_COLLECTION, "notebook", (id, data) => notebookEntryFrom(id, data)),
    ];
    return () => stops.forEach((stop) => stop());
  }, [key, clinicId, patientId]);

  const mine = patient && patient.key === key ? patient : null;
  const own = lists.key === key ? lists : { key };
  return {
    phase: mine ? mine.phase : "loading",
    patient: mine ? mine.data : null,
    appts: own.appts ?? EMPTY.appts,
    notes: own.notes ?? EMPTY.notes,
    media: own.media ?? EMPTY.media,
    notebook: own.notebook ?? EMPTY.notebook,
    numbering,
  };
}
