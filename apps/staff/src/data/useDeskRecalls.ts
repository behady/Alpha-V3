/**
 * The desk's Recalls list (desk part 8): GET `/api/recalls`, the website's own work-list, read again
 * on demand (after an answer, an undo, a booking) and when the page comes back into view.
 */
import { useCallback, useEffect, useState } from "react";

import { readRecalls, type RecallCard, type RecallGroup } from "~/logic/desk/recalls";

import { callApi } from "./api";
import { useSession } from "./SessionProvider";

export type Recalls = {
  ready: boolean;
  failed: boolean;
  groups: Partial<Record<RecallGroup, RecallCard[]>>;
  months: number;
  includesMoney: boolean;
  reload: () => void;
};

export function useRecalls(): Recalls {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const [state, setState] = useState<{ key: string; failed: boolean; data: ReturnType<typeof readRecalls> } | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!clinicId) return;
    let alive = true;
    callApi("/api/recalls", { clinicId }, "GET").then((res) => {
      if (!alive) return;
      setState({ key: clinicId, failed: !res.ok, data: res.ok ? readRecalls(res.data) : readRecalls(null) });
    });
    return () => {
      alive = false;
    };
  }, [clinicId, turn]);
  const reload = useCallback(() => setTurn((t) => t + 1), []);
  const mine = state && state.key === clinicId ? state : null;
  return { ready: !!mine, failed: mine?.failed ?? false, groups: mine?.data.groups ?? {}, months: mine?.data.months ?? 6, includesMoney: mine?.data.includesMoney ?? false, reload };
}
