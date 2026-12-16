/** One patient's own record, live (name, the teeth drawn at the exam). `null` until it arrives. */
import { doc, onSnapshot } from "firebase/firestore";
import { useEffect, useState } from "react";

import type { Row } from "~/logic/access";

import { db } from "./firebase";
import { useSession } from "./SessionProvider";

export function usePatientDoc(patientId: string): Row | null {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const key = clinicId && patientId ? `${clinicId}:${patientId}` : "";
  const [state, setState] = useState<{ key: string; data: Row } | null>(null);
  useEffect(() => {
    if (!key) return;
    return onSnapshot(
      doc(db, "clinics", clinicId, "patients", patientId),
      (snap) => {
        if (snap.exists()) setState({ key, data: snap.data() as Row });
      },
      () => undefined,
    );
  }, [key, clinicId, patientId]);
  return state && state.key === key ? state.data : null;
}
