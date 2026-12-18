/**
 * "Call the desk" (desk part 10): the website's `staff_summons`, read and written as the website's
 * own summon panel does (src/lib/staffSummon.ts) — the clinic's rules let any member write them —
 * and the phone alert sent through the website's `/api/push/summon`.
 *   - the desk: `useMySummon` — the newest call waiting for me; `answerSummon` — "I'm coming";
 *   - the dentist: `useDeskPeople`, `callDesk`, `useSummonStatus`.
 */
import { addDoc, collection, doc, getDocs, onSnapshot, query, serverTimestamp, updateDoc, where } from "firebase/firestore";
import { useEffect, useState } from "react";

import { deskPeople, type DeskPerson } from "~/logic/desk/alerts";

import { callApi } from "./api";
import { db } from "./firebase";
import { useSession } from "./SessionProvider";

export type Summon = { id: string; fromName: string; createdMs: number };

const msOf = (v: unknown) => (v && typeof (v as { toMillis?: () => number }).toMillis === "function" ? (v as { toMillis: () => number }).toMillis() : 0);

export function useMySummon(): Summon | null {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const uid = session.phase === "in" ? session.uid : "";
  const [state, setState] = useState<{ key: string; summon: Summon | null } | null>(null);
  useEffect(() => {
    if (!clinicId || !uid) return;
    const key = `${clinicId}:${uid}`;
    return onSnapshot(
      query(collection(db, "clinics", clinicId, "staff_summons"), where("targetUid", "==", uid), where("status", "==", "pending")),
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, fromName: String(d.data().requestedByName || ""), createdMs: msOf(d.data().createdAt) })).sort((a, b) => b.createdMs - a.createdMs);
        setState({ key, summon: rows[0] ?? null });
      },
      () => setState({ key, summon: null }),
    );
  }, [clinicId, uid]);
  return state && state.key === `${clinicId}:${uid}` ? state.summon : null;
}

export async function answerSummon(clinicId: string, id: string): Promise<boolean> {
  try {
    await updateDoc(doc(db, "clinics", clinicId, "staff_summons", id), { status: "seen", seenAt: serverTimestamp() });
    return true;
  } catch {
    return false;
  }
}

/** The receptionists and assistants a dentist can call, read once when asked. */
export function useDeskPeople(open: boolean): DeskPerson[] | null {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const [people, setPeople] = useState<DeskPerson[] | null>(null);
  useEffect(() => {
    if (!open || !clinicId) return;
    let alive = true;
    Promise.all([getDocs(collection(db, "clinics", clinicId, "staff")), getDocs(collection(db, "clinics", clinicId, "users")).catch(() => null)])
      .then(([staff, users]) => {
        const byStaff = new Map<string, string>();
        users?.docs.forEach((u) => {
          const s = u.data().staffId;
          if (typeof s === "string" && s) byStaff.set(s, u.id);
        });
        if (alive) setPeople(deskPeople(staff.docs.map((d) => ({ id: d.id, data: d.data() })), byStaff));
      })
      .catch(() => alive && setPeople([]));
    return () => {
      alive = false;
    };
  }, [open, clinicId]);
  return people;
}

/** Writes the call, then asks the website to ring their phone. The id, or "" when it could not be written. */
export async function callDesk(clinicId: string, to: DeskPerson, me: { uid: string; staffId: string; name: string }): Promise<string> {
  try {
    const ref = await addDoc(collection(db, "clinics", clinicId, "staff_summons"), {
      targetStaffId: to.staffId,
      targetUid: to.uid,
      targetName: to.name,
      requestedByStaffId: me.staffId,
      requestedByUid: me.uid,
      requestedByName: me.name,
      status: "pending",
      createdAt: serverTimestamp(),
    });
    void callApi("/api/push/summon", { summonId: ref.id, clinicId });
    return ref.id;
  } catch {
    return "";
  }
}

/** "pending" until they answer, then "seen". */
export function useSummonStatus(clinicId: string, id: string): "pending" | "seen" | "" {
  const [status, setStatus] = useState<{ id: string; s: "pending" | "seen" | "" } | null>(null);
  useEffect(() => {
    if (!clinicId || !id) return;
    return onSnapshot(doc(db, "clinics", clinicId, "staff_summons", id), (snap) => setStatus({ id, s: snap.data()?.status === "seen" ? "seen" : "pending" }), () => setStatus({ id, s: "" }));
  }, [clinicId, id]);
  return status && status.id === id ? status.s : "";
}
