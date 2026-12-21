/**
 * Starting a braces case: the clinic's dentists to choose the orthodontist from (the website's own
 * list: every active dentist on the team), and the save — the website's own route, which checks the
 * permission, the figures and "one active case per patient" again before it writes anything.
 */
import { isDentistStaff } from "@/lib/staffRoles";
import { collection, onSnapshot } from "firebase/firestore";
import { useEffect, useState } from "react";

import type { ApiResult } from "~/logic/api";
import type { OrthoDoctor } from "~/logic/orthoStart";

import { callApi } from "./api";
import { db } from "./firebase";
import { useSession } from "./SessionProvider";

/** `null` until the first answer. */
export function useOrthoDoctors(): OrthoDoctor[] | null {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const [state, setState] = useState<{ clinicId: string; doctors: OrthoDoctor[] } | null>(null);
  useEffect(() => {
    if (!clinicId) return;
    return onSnapshot(
      collection(db, "clinics", clinicId, "staff"),
      (snap) =>
        setState({
          clinicId,
          doctors: snap.docs
            .map((d) => ({ id: d.id, data: d.data() }))
            .filter((d) => String(d.data.status || "Active") === "Active" && isDentistStaff(d.data as Parameters<typeof isDentistStaff>[0]))
            .map((d) => ({ id: d.id, name: typeof d.data.name === "string" ? d.data.name.trim() : "", uid: typeof d.data.uid === "string" ? d.data.uid : "" }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        }),
      () => setState({ clinicId, doctors: [] }),
    );
  }, [clinicId]);
  return state && state.clinicId === clinicId ? state.doctors : null;
}

export function startOrthoCase(body: Record<string, unknown>): Promise<ApiResult<{ id?: string }>> {
  return callApi("/api/ortho", body);
}
