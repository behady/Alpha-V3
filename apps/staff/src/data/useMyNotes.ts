/**
 * The clinic's open follow-up notes, live — the website's own query (its Notes page). Whose they
 * are is decided in `dueNotes`. Closing one goes through the website's route, never from here.
 */
import { CALL_REMINDERS_COLLECTION, reminderFromDoc, type CallReminder } from "@/lib/callReminders";
import { Timestamp, collection, onSnapshot, query, where } from "firebase/firestore";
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

/** How far back "Done" on Me looks. */
const CLOSED_DAYS = 7;

/** Notes closed in the last week (done, moved, booked) — the website's Notes page asks the same way. */
export function useClosedNotes(on: boolean): CallReminder[] {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const [state, setState] = useState<{ clinicId: string; rows: CallReminder[] } | null>(null);
  useEffect(() => {
    if (!clinicId || !on) return;
    const since = Timestamp.fromMillis(Date.now() - CLOSED_DAYS * 24 * 60 * 60 * 1000);
    return onSnapshot(
      query(collection(db, "clinics", clinicId, CALL_REMINDERS_COLLECTION), where("handledAt", ">=", since)),
      (snap) => setState({ clinicId, rows: snap.docs.map((d) => reminderFromDoc(d.id, d.data())) }),
      () => setState({ clinicId, rows: [] }),
    );
  }, [clinicId, on]);
  return on && state && state.clinicId === clinicId ? state.rows : [];
}
