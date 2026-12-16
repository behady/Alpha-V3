/**
 * The clinic's bookings of the last two weeks, read once — for "Recently seen". A plain range on
 * the date (no extra index); whose they are is decided in `myGroups`.
 */
import { collection, getDocs, query, where } from "firebase/firestore";
import { useEffect, useState } from "react";

import type { Row } from "~/logic/access";
import { localYmd } from "~/logic/format";

import { db } from "./firebase";
import { useSession } from "./SessionProvider";

export const RECENT_DAYS = 14;

export function useRecent(today: string, on: boolean): Row[] {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const key = clinicId && on ? `${clinicId}:${today}` : "";
  const [state, setState] = useState<{ key: string; rows: Row[] } | null>(null);
  useEffect(() => {
    if (!key) return;
    let alive = true;
    const [y, m, d] = today.split("-").map(Number);
    const from = localYmd(new Date(y, m - 1, d - RECENT_DAYS, 12));
    getDocs(query(collection(db, "clinics", clinicId, "appointments"), where("date", ">=", from), where("date", "<", today)))
      .then((snap) => alive && setState({ key, rows: snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as Row) }))
      // No signal: the tab simply has no "Recently seen" this time.
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [key, clinicId, today]);
  return state && state.key === key ? state.rows : [];
}
