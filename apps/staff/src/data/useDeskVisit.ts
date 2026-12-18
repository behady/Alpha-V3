/**
 * What the booking pop-up's Service, Payment and History tabs read for one patient: their ledger
 * rows and their bookings, live. Reads only (firestore.rules let every clinic member read both);
 * every write goes through the website.
 */
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { useEffect, useState } from "react";

import type { LedgerRow } from "~/logic/desk/visit";

import { db } from "./firebase";
import { useSession } from "./SessionProvider";

type Rows = Array<LedgerRow>;
export type Visit = { ready: boolean; failed: boolean; ledger: Rows; bookings: Rows };

const EMPTY: Visit = { ready: false, failed: false, ledger: [], bookings: [] };

export function useDeskVisit(patientId: string): Visit {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const key = clinicId && patientId ? `${clinicId}:${patientId}` : "";
  const [ledger, setLedger] = useState<{ key: string; rows: Rows; failed: boolean } | null>(null);
  const [bookings, setBookings] = useState<{ key: string; rows: Rows } | null>(null);

  useEffect(() => {
    if (!key) return;
    const offLedger = onSnapshot(
      query(collection(db, "clinics", clinicId, "ledger"), where("patientId", "==", patientId)),
      (snap) => setLedger({ key, rows: snap.docs.map((d) => ({ ...d.data(), id: d.id })), failed: false }),
      () => setLedger({ key, rows: [], failed: true }),
    );
    const offBookings = onSnapshot(
      query(collection(db, "clinics", clinicId, "appointments"), where("patientId", "==", patientId)),
      (snap) => setBookings({ key, rows: snap.docs.map((d) => ({ ...d.data(), id: d.id })) }),
      () => setBookings({ key, rows: [] }),
    );
    return () => {
      offLedger();
      offBookings();
    };
  }, [key, clinicId, patientId]);

  if (!key) return EMPTY;
  const l = ledger && ledger.key === key ? ledger : null;
  const b = bookings && bookings.key === key ? bookings : null;
  return { ready: !!l, failed: !!l?.failed, ledger: l?.rows ?? [], bookings: b?.rows ?? [] };
}
