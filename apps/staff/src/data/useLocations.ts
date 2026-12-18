/**
 * The clinic's branches and their rooms (`settings/locations`), for the booking pop-up's Branch
 * and Room pickers — only the branches this person works in when their staff row names some.
 * A clinic with no branches set up gets [] and the pop-up shows no pickers, as on the website.
 */
import { LOCATIONS_DOC, parseClinicBranches, type ClinicBranch } from "@/lib/clinicLocations";
import { doc, onSnapshot } from "firebase/firestore";
import { useEffect, useMemo, useState } from "react";

import { db } from "./firebase";
import { useSession } from "./SessionProvider";
import { useStaffRow } from "./useStaffRow";

export function useLocations(): ClinicBranch[] {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const mine = useStaffRow().branchIds;
  const [got, setGot] = useState<{ key: string; branches: ClinicBranch[] } | null>(null);
  useEffect(() => {
    if (!clinicId) return;
    return onSnapshot(
      doc(db, "clinics", clinicId, "settings", LOCATIONS_DOC),
      (snap) => setGot({ key: clinicId, branches: parseClinicBranches(snap.data()) }),
      () => setGot({ key: clinicId, branches: [] }),
    );
  }, [clinicId]);
  const all = got && got.key === clinicId ? got.branches : [];
  const mineKey = mine.join(",");
  return useMemo(() => {
    const ids = mineKey ? mineKey.split(",") : [];
    const own = ids.length ? all.filter((b) => ids.includes(b.id)) : all;
    return own.length ? own : all;
  }, [all, mineKey]);
}
