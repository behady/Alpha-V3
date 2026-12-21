/**
 * "Remind the dentist": `dentist_nudges`, written by the desk (any member may write the clinic's
 * own rows, as `staff_summons`), rung by `/api/push/nudge`, answered by the dentist.
 */
import { addDoc, collection, doc, getDoc, getDocs, onSnapshot, query, serverTimestamp, updateDoc, where } from "firebase/firestore";
import { useEffect, useState } from "react";

import { dentistUid, type NudgeReply } from "~/logic/desk/nudge";

import { callApi } from "./api";
import { db } from "./firebase";
import { useSession } from "./SessionProvider";

export type Nudge = { id: string; patientName: string; waitedMin: number; fromName: string; createdMs: number };

const msOf = (v: unknown) => (v && typeof (v as { toMillis?: () => number }).toMillis === "function" ? (v as { toMillis: () => number }).toMillis() : 0);

/** Writes the reminder and rings the dentist. The id, or "" when it could not be sent (no account, offline). */
export async function remindDentist(
  clinicId: string,
  b: { appointmentId: string; dentistId: string; dentistName: string; patientName: string; waitedMin: number },
  me: { uid: string; name: string },
): Promise<string> {
  try {
    const [staff, users] = await Promise.all([
      getDoc(doc(db, "clinics", clinicId, "staff", b.dentistId)),
      getDocs(query(collection(db, "clinics", clinicId, "users"), where("staffId", "==", b.dentistId))).catch(() => null),
    ]);
    const byStaff = new Map<string, string>();
    users?.docs.forEach((u) => byStaff.set(b.dentistId, u.id));
    const uid = dentistUid(staff.data(), byStaff, b.dentistId);
    if (!uid) return "";
    const ref = await addDoc(collection(db, "clinics", clinicId, "dentist_nudges"), {
      targetStaffId: b.dentistId,
      targetUid: uid,
      targetName: b.dentistName,
      appointmentId: b.appointmentId,
      patientName: b.patientName,
      waitedMin: b.waitedMin,
      fromUid: me.uid,
      fromName: me.name,
      status: "pending",
      createdAt: serverTimestamp(),
    });
    void callApi("/api/push/nudge", { nudgeId: ref.id, clinicId });
    return ref.id;
  } catch {
    return "";
  }
}

/** The desk's view of one reminder: pending until the dentist answers. */
export function useNudgeStatus(clinicId: string, id: string): { state: "" | "pending" | "seen"; reply: string } {
  const [s, setS] = useState<{ id: string; state: "" | "pending" | "seen"; reply: string } | null>(null);
  useEffect(() => {
    if (!clinicId || !id) return;
    return onSnapshot(
      doc(db, "clinics", clinicId, "dentist_nudges", id),
      (snap) => setS({ id, state: snap.data()?.status === "seen" ? "seen" : "pending", reply: String(snap.data()?.reply || "") }),
      () => setS({ id, state: "", reply: "" }),
    );
  }, [clinicId, id]);
  return s && s.id === id ? s : { state: "", reply: "" };
}

/** The dentist's newest reminder still waiting for an answer. */
export function useMyNudge(): Nudge | null {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const uid = session.phase === "in" ? session.uid : "";
  const [state, setState] = useState<{ key: string; nudge: Nudge | null } | null>(null);
  useEffect(() => {
    if (!clinicId || !uid) return;
    const key = `${clinicId}:${uid}`;
    return onSnapshot(
      query(collection(db, "clinics", clinicId, "dentist_nudges"), where("targetUid", "==", uid), where("status", "==", "pending")),
      (snap) => {
        const rows = snap.docs
          .map((d) => ({ id: d.id, patientName: String(d.data().patientName || ""), waitedMin: Number(d.data().waitedMin) || 0, fromName: String(d.data().fromName || ""), createdMs: msOf(d.data().createdAt) }))
          .sort((a, b) => b.createdMs - a.createdMs);
        setState({ key, nudge: rows[0] ?? null });
      },
      () => setState({ key, nudge: null }),
    );
  }, [clinicId, uid]);
  return state && state.key === `${clinicId}:${uid}` ? state.nudge : null;
}

export async function answerNudge(clinicId: string, id: string, reply: NudgeReply): Promise<boolean> {
  try {
    await updateDoc(doc(db, "clinics", clinicId, "dentist_nudges", id), { status: "seen", reply, seenAt: serverTimestamp() });
    return true;
  } catch {
    return false;
  }
}
