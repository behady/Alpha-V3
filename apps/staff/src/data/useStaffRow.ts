/**
 * The signed-in person's own row on the clinic's Team list, for the two things Today and Me need
 * from it beyond the session: the branches they work in (whose notes are theirs) and their weekly
 * hours (the clock-in reminder).
 */
import { doc, onSnapshot } from "firebase/firestore";
import { useEffect, useState } from "react";

import { db } from "./firebase";
import { useSession } from "./SessionProvider";

export type StaffRow = { branchIds: string[]; schedule: unknown; /** The dentist's share, as the Team page holds it; 0 when none. */ commissionPct: number };
const NONE: StaffRow = { branchIds: [], schedule: null, commissionPct: 0 };

export function useStaffRow(): StaffRow {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const staffId = session.phase === "in" ? session.me.staffId : "";
  const key = clinicId && staffId ? `${clinicId}/${staffId}` : "";
  const [row, setRow] = useState<{ key: string; value: StaffRow } | null>(null);
  useEffect(() => {
    if (!key) return;
    return onSnapshot(
      doc(db, "clinics", clinicId, "staff", staffId),
      (snap) => {
        const d = snap.data() ?? {};
        const branchIds = Array.isArray(d.branchIds) ? d.branchIds.filter((b): b is string => typeof b === "string" && !!b) : [];
        setRow({ key, value: { branchIds, schedule: d.attendanceSchedule ?? null, commissionPct: Number(d.commissionPercentage) || 0 } });
      },
      () => setRow({ key, value: NONE }),
    );
  }, [key, clinicId, staffId]);
  return row && row.key === key ? row.value : NONE;
}
