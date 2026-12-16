/**
 * Whether the signed-in person is clocked in, read live from the clinic's attendance (their own
 * rows: any still open, and today's), plus the one action: clock in / out through the website's
 * route. Shared by the card on Me, the reminder bar on Today and the dot on the Me tab.
 */
import { readAttendanceChecks, type AttendanceChecks } from "@/lib/attendanceChecks";
import { collection, doc, onSnapshot, query, where } from "firebase/firestore";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { clockInToast, clockOutToast, meDot, myClock, punchFromDoc, punchRefusalText, remindOf, shiftToday, type MyClock, type Punch, type Remind, type Shift } from "~/logic/clock";
import { say } from "~/ui/Toast";

import { callApi } from "./api";
import { db } from "./firebase";
import { deviceId, whereAmI } from "./punch";
import { useSession } from "./SessionProvider";
import { useClock } from "./useClock";
import { useStaffRow } from "./useStaffRow";

type Value = {
  /** False until the first answer from the clinic: nothing is claimed before it. */
  ready: boolean;
  mine: MyClock;
  shift: Shift | null;
  checks: AttendanceChecks;
  remind: Remind | null;
  dot: boolean;
  /** The clinic's circle, known only from this session's own tap. */
  radiusM: number | null;
  busy: boolean;
  error: string;
  now: number;
  punch: () => void;
};

const EMPTY: MyClock = { open: null, lastOutMs: null, workedTodayMin: 0, punchedToday: false };
const Ctx = createContext<Value | null>(null);

export function useMyClock(): Value {
  const value = useContext(Ctx);
  if (!value) throw new Error("useMyClock outside MyClockProvider");
  return value;
}

export function MyClockProvider({ children }: { children: ReactNode }) {
  const { session, lang } = useSession();
  const { now, today } = useClock();
  const staff = useStaffRow();
  const uid = session.phase === "in" ? session.uid : "";
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const key = uid && clinicId ? `${clinicId}/${uid}/${today}` : "";

  const [active, setActive] = useState<{ key: string; rows: Punch[] } | null>(null);
  const [todays, setTodays] = useState<{ key: string; rows: Punch[] } | null>(null);
  const [info, setInfo] = useState<{ clinicId: string; checks: AttendanceChecks } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [radiusM, setRadiusM] = useState<number | null>(null);

  useEffect(() => {
    if (!key) return;
    const attendance = collection(db, "clinics", clinicId, "attendance");
    const read = (set: typeof setActive) => (snap: { docs: Array<{ id: string; data: () => Record<string, unknown> }> }) =>
      set({ key, rows: snap.docs.map((d) => punchFromDoc(d.id, d.data())) });
    const stops = [
      onSnapshot(query(attendance, where("userId", "==", uid), where("status", "==", "active")), read(setActive), () => setActive({ key, rows: [] })),
      onSnapshot(query(attendance, where("userId", "==", uid), where("date", "==", today)), read(setTodays), () => setTodays({ key, rows: [] })),
    ];
    return () => stops.forEach((stop) => stop());
  }, [key, clinicId, uid, today]);

  useEffect(() => {
    if (!clinicId) return;
    return onSnapshot(
      doc(db, "clinics", clinicId, "settings", "clinic_info"),
      (snap) => setInfo({ clinicId, checks: readAttendanceChecks(snap.data() ?? null) }),
      // Unreadable settings never loosen anything: both checks stay on.
      () => setInfo({ clinicId, checks: readAttendanceChecks(null) }),
    );
  }, [clinicId]);

  const checks = info && info.clinicId === clinicId ? info.checks : readAttendanceChecks(null);
  const ready = !!active && active.key === key && !!todays && todays.key === key;
  const mine = useMemo(
    () => (active && active.key === key && todays && todays.key === key ? myClock([...active.rows, ...todays.rows], today, now) : EMPTY),
    [active, todays, key, today, now],
  );
  const date = new Date(now);
  const shift = useMemo(() => shiftToday(staff.schedule, new Date(now).getDay()), [staff.schedule, now]);
  const at = { shift, minutesNow: date.getHours() * 60 + date.getMinutes(), clockedIn: !!mine.open, punchedToday: mine.punchedToday };
  const clockedIn = !!mine.open;
  const worked = mine.workedTodayMin;
  const first = !mine.punchedToday;

  const punch = useCallback(async () => {
    if (busy || !clinicId || !ready) return;
    setBusy(true);
    setError("");
    const type = clockedIn ? "out" : "in";
    const body: Record<string, unknown> = { clinicId, type, deviceId: await deviceId() };
    if (checks.location) {
      const where = await whereAmI();
      if (!where.ok) {
        setBusy(false);
        setError(punchRefusalText(where.reason, {}, lang));
        return;
      }
      Object.assign(body, { lat: where.lat, lng: where.lng, accuracy: where.accuracy });
    }
    const result = await callApi<{ distance?: number | null; radius?: number | null }>("/api/attendance/punch", body);
    setBusy(false);
    if (!result.ok) {
      setError(punchRefusalText(result.kind === "offline" ? "offline" : result.reason, result.data, lang));
      return;
    }
    setRadiusM(type === "in" && typeof result.data.radius === "number" ? Math.round(result.data.radius) : null);
    say(type === "in" ? clockInToast(Date.now(), shift, lang, first) : clockOutToast(Date.now(), worked, lang));
  }, [busy, clinicId, ready, clockedIn, checks.location, lang, shift, worked, first]);

  const value: Value = { ready, mine, shift, checks, remind: ready ? remindOf(at) : null, dot: ready && meDot(at), radiusM, busy, error, now, punch };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
