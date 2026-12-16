/**
 * The clinic's open follow-up notes, live — the website's own query (its Notes page). Whose they
 * are is decided in `dueNotes`. Closing one goes through the website's route, never from here.
 */
import { CALL_REMINDERS_COLLECTION, reminderFromDoc, type CallReminder } from "@/lib/callReminders";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { useEffect, useState } from "react";

import { db } from "./firebase";
import { useSession } from "./SessionProvider";

export function useOpenNotes(): CallReminder[] {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const [state, setState] = useState<{ clinicId: string; rows: CallReminder[] } | null>(null);
  useEffect(() => {
    if (!clinicId) return;
    return onSnapshot(
      query(collection(db, "clinics", clinicId, CALL_REMINDERS_COLLECTION), where("status", "==", "open")),
      (snap) => setState({ clinicId, rows: snap.docs.map((d) => reminderFromDoc(d.id, d.data())) }),
      // A clinic whose notes this login may not read simply shows no notes card.
      () => setState({ clinicId, rows: [] }),
    );
  }, [clinicId]);
  return state && state.clinicId === clinicId ? state.rows : [];
}
