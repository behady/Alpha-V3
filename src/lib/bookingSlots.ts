/**
 * The booking popup's time grid: the times a clinic day offers, and which of them are taken.
 *
 * "Taken" is decided by `findDoctorConflicts`, the same check that warns on save, so the grid can
 * never call a time free and then have the Save button object to it. A taken time stays on the
 * grid (shown red) rather than disappearing: the desk can see the day's shape, and can still
 * double-book on purpose — the save-time warning asks first, exactly as before.
 */
import { findDoctorConflicts, findRoomConflicts, isReleasedAppointment, normalizeDoctorName, type ConflictCandidate } from "@/lib/appointmentConflicts";
import { minutesToTimeKey, parseApptTimeToMinutes } from "@/lib/appointmentTime";
import { clinicDayBoundsMinutes, type ClinicScheduleConfig } from "@/lib/clinicSchedule";

/** Every bookable start time of a clinic day, in the stored "hh:mm AM" form. */
export function buildDaySlots(sched: ClinicScheduleConfig): string[] {
  const step = sched.slotDuration > 0 ? sched.slotDuration : 30;
  const { start, end } = clinicDayBoundsMinutes(sched);
  const out: string[] = [];
  for (let m = start; m < end; m += step) out.push(minutesToTimeKey(m));
  return out;
}

function parseKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function toKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** `count` consecutive date keys starting at `startKey`. */
export function dateKeysFrom(startKey: string, count: number): string[] {
  const base = parseKey(startKey);
  return Array.from({ length: count }, (_, i) => toKey(new Date(base.getFullYear(), base.getMonth(), base.getDate() + i)));
}

/** The date key `days` days after `key` (before it, when `days` is negative). */
export function addDaysKey(key: string, days: number): string {
  const base = parseKey(key);
  return toKey(new Date(base.getFullYear(), base.getMonth(), base.getDate() + days));
}

/**
 * Has this start time already gone by? Only today's times can have. A late clinic's after-midnight
 * times belong to the end of the evening, so they count as later than the evening, not earlier.
 */
export function isPastSlot(time: string, dateKey: string, todayKey: string, nowMinutes: number, dayStartMinutes: number): boolean {
  if (!dateKey || dateKey !== todayKey) return false;
  const m = parseApptTimeToMinutes(time);
  const ordered = m < dayStartMinutes ? m + 24 * 60 : m;
  return ordered < nowMinutes;
}

/**
 * Is a day's free count worth printing under it? Only when the day is filling up — a third of its
 * times or fewer still free — or full. A row of fourteen identical "24 free" says nothing.
 */
export function freeCountWorthShowing(free: number, total: number): boolean {
  if (total <= 0) return false;
  return free <= Math.max(2, Math.floor(total / 3));
}

/**
 * The room this dentist is most often booked in, among `appointments`, limited to `roomIds` (the
 * chosen branch's rooms). Cancelled and no-show visits do not count. A tie goes to the room of the
 * latest visit. `null` when the dentist is unknown or has no visit in any of those rooms.
 */
export function usualRoomFor(
  appointments: (Pick<ConflictCandidate, "doctor" | "doctorId" | "roomId" | "status"> & { date?: string | null })[],
  dentist: { id?: string | null; name?: string | null },
  roomIds: readonly string[],
): string | null {
  const wantedId = String(dentist.id || "").trim();
  const wantedName = normalizeDoctorName(dentist.name);
  if (!wantedId && !wantedName) return null;
  const counts = new Map<string, { n: number; latest: string }>();
  for (const a of appointments) {
    const room = String(a.roomId || "");
    if (!room || !roomIds.includes(room) || isReleasedAppointment(a.status)) continue;
    const apptId = String(a.doctorId || "").trim();
    const mine = wantedId && apptId ? apptId === wantedId : !!wantedName && normalizeDoctorName(a.doctor) === wantedName;
    if (!mine) continue;
    const prev = counts.get(room) || { n: 0, latest: "" };
    const date = String(a.date || "");
    counts.set(room, { n: prev.n + 1, latest: date > prev.latest ? date : prev.latest });
  }
  let best: string | null = null;
  let bestScore = { n: 0, latest: "" };
  for (const [room, score] of counts) {
    if (score.n > bestScore.n || (score.n === bestScore.n && score.latest > bestScore.latest)) {
      best = room;
      bestScore = score;
    }
  }
  return best;
}

/** Is this date one of the clinic's weekly days off ("friday", …)? */
export function isClinicOffDay(dateKey: string, offDays: readonly string[]): boolean {
  if (!dateKey || !offDays.length) return false;
  const dayName = parseKey(dateKey).toLocaleDateString("en-US", { weekday: "long" }).toLowerCase();
  return offDays.includes(dayName);
}

/**
 * Where the date strip begins: today, unless the chosen date falls outside the strip — then the
 * strip starts on that date, so the day being booked or edited is always one of the buttons.
 */
export function stripStartFor(todayKey: string, selectedKey: string, count: number): string {
  if (!selectedKey) return todayKey;
  const last = dateKeysFrom(todayKey, count)[count - 1];
  return selectedKey >= todayKey && selectedKey <= last ? todayKey : selectedKey;
}

export type SlotCell = {
  time: string;
  /** Taken by the dentist or the room — either one makes the time red. */
  busy: boolean;
  busyDentist: boolean;
  busyRoom: boolean;
  current: boolean;
};

export type SlotQuery = {
  duration: number;
  doctorId?: string | null;
  doctorName?: string | null;
  /** The appointment being edited, which never blocks itself. */
  excludeAppointmentId?: string | null;
  /** The room being booked; its other appointments make a time taken too. */
  roomId?: string | null;
  /** The time already chosen; kept on the grid even when it is not one of the regular slots. */
  current?: string | null;
  /** Clinic opening time in minutes, so times after midnight sort after the evening. */
  dayStartMinutes?: number;
};

export function slotGrid(slots: readonly string[], dayAppointments: ConflictCandidate[], q: SlotQuery): SlotCell[] {
  const currentMin = q.current ? parseApptTimeToMinutes(q.current) : null;
  const times = [...slots];
  if (currentMin !== null && !times.some((t) => parseApptTimeToMinutes(t) === currentMin)) {
    times.push(minutesToTimeKey(currentMin));
  }
  const start = q.dayStartMinutes ?? (slots.length ? parseApptTimeToMinutes(slots[0]) : 0);
  const order = (t: string) => {
    const m = parseApptTimeToMinutes(t);
    return m < start ? m + 24 * 60 : m;
  };
  times.sort((a, b) => order(a) - order(b));
  return times.map((time) => {
    const busyDentist =
      findDoctorConflicts(dayAppointments, {
        time,
        duration: q.duration,
        doctorId: q.doctorId,
        doctorName: q.doctorName,
        excludeAppointmentId: q.excludeAppointmentId,
      }).length > 0;
    const busyRoom =
      !!q.roomId &&
      findRoomConflicts(dayAppointments, { time, duration: q.duration, roomId: q.roomId, excludeAppointmentId: q.excludeAppointmentId }).length > 0;
    return {
      time,
      current: currentMin !== null && parseApptTimeToMinutes(time) === currentMin,
      busy: busyDentist || busyRoom,
      busyDentist,
      busyRoom,
    };
  });
}
