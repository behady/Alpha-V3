/**
 * The per-day hours editor's model (components/settings/DayHoursEditor), in the shape the
 * clinic document stores: `schedule.days` = { saturday: [{ start: "10:00", end: "14:00" },
 * { start: "17:00", end: "21:00" }], friday: [], … }.
 *
 * Whenever `days` is set, start/end/offDays are rewritten from it (lib/clinicSchedule
 * scheduleEnvelope), so every screen that only knows one range — the calendar grid, the phone
 * app — keeps drawing a sensible day. Switching per-day off stores `days: null` (never
 * undefined: Firestore refuses a write that carries undefined).
 */
import { WEEK_DAY_KEYS, hmToMinutes, parseDayShifts, scheduleEnvelope, type WeekDayKey } from "@/lib/clinicSchedule";

export type ShiftText = { start: string; end: string };
export type DaysText = Record<WeekDayKey, ShiftText[]>;
export type ScheduleText = { start: string; end: string; slotDuration: string; offDays: string[]; days?: DaysText | null };

/** Saturday first: the Egyptian working week. */
export const EDITOR_DAY_ORDER: WeekDayKey[] = ["saturday", "sunday", "monday", "tuesday", "wednesday", "thursday", "friday"];

export const MAX_SHIFTS = 2;

/** The one range every day, as a per-day map: where the editor starts when switched on. */
export function daysFromSingleRange(s: Pick<ScheduleText, "start" | "end" | "offDays">): DaysText {
  const off = new Set(s.offDays.map((d) => d.toLowerCase()));
  const out = {} as DaysText;
  for (const day of WEEK_DAY_KEYS) out[day] = off.has(day) ? [] : [{ start: s.start, end: s.end }];
  return out;
}

/** The stored map, read back into the editor (missing days closed); null when not in use. */
export function daysTextFrom(raw: unknown): DaysText | null {
  const parsed = parseDayShifts(raw);
  if (!parsed) return null;
  const out = {} as DaysText;
  const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  for (const day of WEEK_DAY_KEYS) out[day] = (parsed[day] ?? []).map((s) => ({ start: hm(s.start), end: hm(s.end) }));
  return out;
}

/** The schedule with this per-day map, its start/end/offDays rewritten to match. */
export function withDays<T extends ScheduleText>(schedule: T, days: DaysText): T {
  const env = scheduleEnvelope(parseDayShifts(days) ?? {});
  return env
    ? { ...schedule, days, start: env.start, end: env.end, offDays: env.offDays }
    : { ...schedule, days, offDays: WEEK_DAY_KEYS.map((d) => d.charAt(0).toUpperCase() + d.slice(1)) };
}

/** Why the map cannot be saved, or null. A shift must end after it starts; shifts must not overlap. */
export function daysProblem(days: DaysText): { day: WeekDayKey; code: "order" | "overlap" } | null {
  for (const day of WEEK_DAY_KEYS) {
    const list = (days[day] ?? [])
      .map((s) => ({ start: hmToMinutes(s.start), end: hmToMinutes(s.end) }))
      .sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
    for (let i = 0; i < list.length; i++) {
      const { start, end } = list[i];
      if (start === null || end === null || end <= start) return { day, code: "order" };
      const prevEnd = i > 0 ? list[i - 1].end : null;
      if (prevEnd !== null && start < prevEnd) return { day, code: "overlap" };
    }
  }
  return null;
}
