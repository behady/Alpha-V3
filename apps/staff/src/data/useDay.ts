/**
 * One day of the clinic's bookings, live — the same query the website's dentist home runs. Whose
 * bookings they are is decided later, in `dayView`.
 *
 * `from` says what the list is: "live" from the server, "saved" from the phone's last copy (no
 * signal), "none" when there is neither.
 */
import { useNetInfo } from "@react-native-community/netinfo";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { useEffect, useState } from "react";

import type { Row } from "~/logic/access";
import { dayCacheKey, dayStatus } from "~/logic/today";

import { loadDay, saveDay } from "./dayCache";
import { db } from "./firebase";
import { useSession } from "./SessionProvider";

export type Day = { rows: Row[]; from: "live" | "saved" | "none"; loading: boolean };

export function useDay(ymd: string): Day {
  const { session } = useSession();
  const uid = session.phase === "in" ? session.uid : "";
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const net = useNetInfo();
  // Each answer carries the key it belongs to, so a list never shows under another day, clinic or login.
  const key = uid && clinicId ? dayCacheKey(uid, clinicId, ymd) : "";
  const [live, setLive] = useState<{ key: string; rows: Row[] } | null>(null);
  const [saved, setSaved] = useState<{ key: string; rows: Row[] | null } | null>(null);
  const [failedKey, setFailedKey] = useState("");

  useEffect(() => {
    if (!key) return;
    let alive = true;
    let hadServer = false;
    loadDay(key).then((rows) => alive && setSaved({ key, rows }));
    const stop = onSnapshot(
      query(collection(db, "clinics", clinicId, "appointments"), where("date", "==", ymd)),
      { includeMetadataChanges: true },
      (snap) => {
        const fromServer = !snap.metadata.fromCache;
        // With no signal and nothing fetched yet, Firestore answers "no bookings" from an empty
        // cache. That is not the day's list.
        if (!fromServer && !hadServer) return;
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Row);
        setLive({ key, rows });
        if (fromServer) {
          hadServer = true;
          saveDay(key, rows);
        }
      },
      () => {
        // Refused or broken: the saved copy (if any) keeps showing; with none, the screen stops
        // waiting and says so. The session decides who may stay.
        if (alive) setFailedKey(key);
      }
    );
    return () => {
      alive = false;
      stop();
    };
  }, [key, clinicId, ymd]);

  return dayStatus({
    live: live && live.key === key ? live.rows : null,
    saved: saved && saved.key === key ? saved.rows : undefined,
    connected: net.isConnected,
    failed: failedKey === key,
  });
}
