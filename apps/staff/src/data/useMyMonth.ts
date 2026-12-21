/**
 * This month's own clock-ins and, for a dentist the clinic lets see it, this month's own payments —
 * for "My month" on Me. Only the signed-in person's rows are asked for: their id and the days of the
 * month (in two halves, a query takes thirty values). Should the clinic's database refuse that
 * shape, the person's rows are read whole and the month is picked out here.
 */
import type { Row } from "@/lib/dentistHome";
import { collection, doc, onSnapshot, query, where, type Query } from "firebase/firestore";
import { useEffect, useState } from "react";

import { punchFromDoc, type Punch } from "~/logic/clock";
import { monthDays } from "~/logic/month";

import { db } from "./firebase";
import { useSession } from "./SessionProvider";
import { useClock } from "./useClock";

type Doc = { id: string; data: Row };

/** Rows of one clinic collection where `field == value`, on this month's days. */
function useMine(name: string, field: string, value: string, extra: [string, string] | null, on: boolean): Doc[] | null {
  const { session } = useSession();
  const { today } = useClock();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const month = today.slice(0, 7);
  const key = on && clinicId && value ? `${clinicId}/${name}/${value}/${today}` : "";
  const [state, setState] = useState<{ key: string; parts: Record<string, Doc[]> } | null>(null);
  useEffect(() => {
    if (!key) return;
    const base = collection(db, "clinics", clinicId, name);
    const mine = (more: ReturnType<typeof where>[]): Query => query(base, where(field, "==", value), ...(extra ? [where(extra[0], "==", extra[1])] : []), ...more);
    const days = monthDays(today);
    const halves = [days.slice(0, 16), days.slice(16)].filter((h) => h.length > 0);
    const put = (part: string, docs: Doc[]) => setState((old) => ({ key, parts: { ...(old && old.key === key ? old.parts : {}), [part]: docs } }));
    const read = (snap: { docs: Array<{ id: string; data: () => Row }> }) => snap.docs.map((d) => ({ id: d.id, data: d.data() }));
    let whole: (() => void) | null = null;
    const fallBack = () => {
      if (whole) return;
      // Everything of this person's, the month picked out here.
      whole = onSnapshot(
        mine([]),
        (snap) => setState({ key, parts: { all: read(snap).filter((d) => String(d.data.date || "").startsWith(month)) } }),
        () => setState({ key, parts: { all: [] } }),
      );
    };
    const stops = halves.map((half, i) => onSnapshot(mine([where("date", "in", half)]), (snap) => put(`h${i}`, read(snap)), fallBack));
    return () => {
      stops.forEach((stop) => stop());
      if (whole) whole();
    };
  }, [key, clinicId, name, field, value, extra?.[0], extra?.[1], today, month]);
  if (!state || state.key !== key) return null;
  if (state.parts.all) return state.parts.all;
  const wanted = monthDays(today).length > 16 ? ["h0", "h1"] : ["h0"];
  return wanted.every((p) => state.parts[p]) ? wanted.flatMap((p) => state.parts[p]) : null;
}

const PAYMENTS: [string, string] = ["type", "payment"];

/** `punches` null = not read yet. `payments` null = not read yet, or not shown to this person. */
export function useMyMonth(): { punches: Punch[] | null; payments: Row[] | null; showShare: boolean } {
  const { session } = useSession();
  const uid = session.phase === "in" ? session.uid : "";
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const staffId = session.phase === "in" ? session.me.staffId : "";
  // The clinic's own switch (Settings → Dentists → "show my share"); on unless the owner turned it off.
  const [share, setShare] = useState<{ clinicId: string; on: boolean } | null>(null);
  useEffect(() => {
    if (!clinicId) return;
    return onSnapshot(
      doc(db, "clinics", clinicId, "settings", "clinic_info"),
      (snap) => setShare({ clinicId, on: (snap.data()?.dentistHome as { showShare?: unknown } | undefined)?.showShare !== false }),
      // Unreadable settings never show money.
      () => setShare({ clinicId, on: false }),
    );
  }, [clinicId]);
  const showShare = !!share && share.clinicId === clinicId && share.on;
  const punches = useMine("attendance", "userId", uid, null, true);
  const name = session.phase === "in" ? session.me.name : "";
  const payments = useMine("ledger", "doctorId", staffId, PAYMENTS, showShare);
  // Older payments carry the dentist's name and no id; the website counts those too (`isMine`).
  const byName = useMine("ledger", "doctorName", name, PAYMENTS, showShare);
  const seen = new Set<string>();
  const all = payments && (byName || !name) ? [...payments, ...(byName ?? [])].filter((d) => !seen.has(d.id) && !!seen.add(d.id)) : null;
  return {
    punches: punches ? punches.map((d) => punchFromDoc(d.id, d.data)) : null,
    payments: all ? all.map((d) => ({ ...d.data, id: d.id })) : null,
    showShare,
  };
}
