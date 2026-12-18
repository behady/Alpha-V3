/**
 * What the desk's Calendar reads besides the day's bookings (useDay): the team, the clinic's hours,
 * and which days of the shown week have bookings (the dots under the week strip).
 */
import {
  parseClinicSchedule,
  type ClinicScheduleConfig,
} from "@/lib/clinicSchedule";
import { collection, doc, onSnapshot, query, where } from "firebase/firestore";
import { useEffect, useState } from "react";

import type { Row } from "~/logic/access";
import type { TeamMember } from "~/logic/desk/calendar";

import { db } from "./firebase";
import { useSession } from "./SessionProvider";

function useClinicId(): string {
  const { session } = useSession();
  return session.phase === "in" ? session.clinicId : "";
}

const NO_TEAM: TeamMember[] = [];

/** The clinic's staff rows, with their ids (a booking's doctorId is the staff row's id). */
export function useDeskTeam(): TeamMember[] {
  const clinicId = useClinicId();
  const [state, setState] = useState<{
    key: string;
    team: TeamMember[];
  } | null>(null);
  useEffect(() => {
    if (!clinicId) return;
    return onSnapshot(
      collection(db, "clinics", clinicId, "staff"),
      (snap) =>
        setState({
          key: clinicId,
          team: snap.docs.map((d) => {
            const x = d.data();
            return {
              id: d.id,
              name: typeof x.name === "string" ? x.name.trim() : "",
              role: typeof x.role === "string" ? x.role : "",
              isDentist: x.isDentist === true,
              active: String(x.status || "Active") === "Active",
            };
          }),
        }),
      () => setState({ key: clinicId, team: [] }),
    );
  }, [clinicId]);
  return state && state.key === clinicId ? state.team : NO_TEAM;
}

const DEFAULT_SCHEDULE = parseClinicSchedule(null);

/** settings/clinic_info.schedule; 9 AM to 9 PM every day until the clinic has set its hours. */
export function useClinicSchedule(): ClinicScheduleConfig {
  const clinicId = useClinicId();
  const [state, setState] = useState<{
    key: string;
    s: ClinicScheduleConfig;
  } | null>(null);
  useEffect(() => {
    if (!clinicId) return;
    return onSnapshot(
      doc(db, "clinics", clinicId, "settings", "clinic_info"),
      (snap) =>
        setState({
          key: clinicId,
          s: parseClinicSchedule(snap.exists() ? snap.data() : null),
        }),
      () => setState({ key: clinicId, s: DEFAULT_SCHEDULE }),
    );
  }, [clinicId]);
  return state && state.key === clinicId ? state.s : DEFAULT_SCHEDULE;
}

const NO_DAYS = new Set<string>();

/** The days from `first` to `last` that have a booking still on the calendar. */
export function useBookedDays(first: string, last: string): Set<string> {
  const clinicId = useClinicId();
  const key = clinicId ? `${clinicId}|${first}|${last}` : "";
  const [state, setState] = useState<{ key: string; days: Set<string> } | null>(
    null,
  );
  useEffect(() => {
    if (!key) return;
    return onSnapshot(
      query(
        collection(db, "clinics", clinicId, "appointments"),
        where("date", ">=", first),
        where("date", "<=", last),
      ),
      (snap) => {
        const days = new Set<string>();
        for (const d of snap.docs) {
          const x = d.data();
          if (
            x.status !== "Cancelled" &&
            x.status !== "Rescheduled" &&
            typeof x.date === "string"
          )
            days.add(x.date);
        }
        setState({ key, days });
      },
      () => setState({ key, days: NO_DAYS }),
    );
  }, [key, clinicId, first, last]);
  return state && state.key === key ? state.days : NO_DAYS;
}

const NO_ROWS: Row[] = [];

/** Every booking from `first` to `last`, live — for the week view; off (no listener) when `on` is false. */
export function useWeekRows(first: string, last: string, on: boolean): Row[] {
  const clinicId = useClinicId();
  const key = on && clinicId ? `${clinicId}|${first}|${last}` : "";
  const [state, setState] = useState<{ key: string; rows: Row[] } | null>(null);
  useEffect(() => {
    if (!key) return;
    return onSnapshot(
      query(collection(db, "clinics", clinicId, "appointments"), where("date", ">=", first), where("date", "<=", last)),
      (snap) => setState({ key, rows: snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Row) }),
      () => setState({ key, rows: NO_ROWS }),
    );
  }, [key, clinicId, first, last]);
  return state && state.key === key ? state.rows : NO_ROWS;
}
