/** Maps Firestore `settings/clinic_info.schedule` to booking/calendar numbers. */

export type ClinicScheduleConfig = {
  startHour: number;
  startMinute: number;
  endHour: number;
  endMinute: number;
  slotDuration: number;
  offDays: string[];
  /**
   * Whether these values came from the clinic or from the fallbacks below.
   *
   * Nothing seeds settings/clinic_info at onboarding, so a clinic that never opened the Schedule
   * tab still parses as "open 09:00-21:00, seven days a week" — and until this flag existed there
   * was no way to tell that apart from a clinic that genuinely runs those hours. Anything that
   * reasons about availability has to be able to say "not configured" instead of quietly
   * suggesting a Friday evening slot to a clinic that closes at five.
   */
  isConfigured: boolean;
  /**
   * Hours that differ by day, or two shifts in a day: day key ("sunday"…) → its shifts in minutes
   * from midnight, [] for a closed day. Absent when the clinic keeps one range for every day,
   * which is every clinic that never switched it on. When present, start/end/offDays above are
   * still written as the envelope (earliest open, latest close, days with no shift), so a reader
   * that knows nothing about shifts still draws the right calendar; readers that OFFER times
   * use openRangesOn instead.
   */
  days?: Partial<Record<WeekDayKey, Shift[]>>;
  /**
   * A branch that keeps its own hours: branch id -> its week, in the shape of `days`. Stored at
   * `schedule.branchDays[branchId]` (null = follows the clinic). Absent for every clinic that
   * never set one, so nothing changes for them. Read through scheduleForBranch, never directly.
   */
  branchDays?: Record<string, Partial<Record<WeekDayKey, Shift[]>>>;
};

export const WEEK_DAY_KEYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
export type WeekDayKey = (typeof WEEK_DAY_KEYS)[number];
export type Shift = { start: number; end: number };

/** "15:30" → 930, or null. */
export function hmToMinutes(s: unknown): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s ?? "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h >= 0 && h < 24 && min >= 0 && min < 60 ? h * 60 + min : null;
}

/** 930 → "15:30". */
export function minutesToHm(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

/**
 * The stored `schedule.days` map, read safely: each day's shifts as minutes, in order, only the
 * ones with an end after their start, at most three. Undefined when the clinic does not use
 * per-day hours (no map, null, or not an object).
 */
export function parseDayShifts(raw: unknown): Partial<Record<WeekDayKey, Shift[]>> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Partial<Record<WeekDayKey, Shift[]>> = {};
  for (const day of WEEK_DAY_KEYS) {
    const list = (raw as Record<string, unknown>)[day];
    const shifts: Shift[] = [];
    if (Array.isArray(list)) {
      for (const item of list) {
        const start = hmToMinutes((item as Record<string, unknown>)?.start);
        const end = hmToMinutes((item as Record<string, unknown>)?.end);
        if (start !== null && end !== null && end > start) shifts.push({ start, end });
      }
    }
    out[day] = shifts.sort((a, b) => a.start - b.start).slice(0, 3);
  }
  return out;
}

/** The day key of a YYYY-MM-DD date. */
export function weekDayOf(dateKey: string): WeekDayKey | null {
  const d = new Date(`${dateKey}T12:00:00`);
  return Number.isNaN(d.getTime()) ? null : WEEK_DAY_KEYS[d.getDay()];
}

/**
 * When the clinic takes patients on this day of the week: its shifts, [] when closed. A clinic
 * without per-day hours gets its one range, or [] on a day off.
 */
export function openRangesOn(c: ClinicScheduleConfig, day: WeekDayKey | null): Shift[] {
  if (!day) return [];
  if (c.days) return c.days[day] ?? [];
  if (c.offDays.includes(day)) return [];
  return [clinicDayBoundsMinutes(c)];
}

/**
 * What a per-day map adds up to for the readers that only know one range: earliest opening,
 * latest closing, and the days with no shift. Written alongside `days` on every save.
 */
export function scheduleEnvelope(days: Partial<Record<WeekDayKey, Shift[]>>): { start: string; end: string; offDays: string[] } | null {
  const all = WEEK_DAY_KEYS.flatMap((d) => days[d] ?? []);
  if (all.length === 0) return null;
  return {
    start: minutesToHm(Math.min(...all.map((x) => x.start))),
    end: minutesToHm(Math.max(...all.map((x) => x.end))),
    // Capitalised, as the Schedule screen has always stored day names.
    offDays: WEEK_DAY_KEYS.filter((d) => !(days[d] ?? []).length).map((d) => d.charAt(0).toUpperCase() + d.slice(1)),
  };
}

function parseHM(s: unknown, fallbackH: number, fallbackM: number): { h: number; m: number } {
  if (typeof s !== "string" || !s.trim()) return { h: fallbackH, m: fallbackM };
  const parts = s.trim().split(":");
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1] ?? "0", 10);
  return {
    h: Number.isFinite(h) ? Math.min(23, Math.max(0, h)) : fallbackH,
    m: Number.isFinite(m) ? Math.min(59, Math.max(0, m)) : fallbackM,
  };
}

export function parseClinicSchedule(data: Record<string, unknown> | undefined | null): ClinicScheduleConfig {
  const sched = (data?.schedule as Record<string, unknown>) || {};
  // Saving the Schedule tab stamps configuredAt. Start/end being present is accepted too, so a
  // clinic that configured its hours before this flag existed is not told to do it again.
  const isConfigured =
    Boolean(sched.configuredAt) ||
    (typeof sched.start === "string" && sched.start.trim() !== "" &&
     typeof sched.end === "string" && sched.end.trim() !== "");
  const start = parseHM(sched.start, 9, 0);
  const end = parseHM(sched.end, 21, 0);
  let slotDuration = parseInt(String(sched.slotDuration ?? "30"), 10);
  if (!Number.isFinite(slotDuration) || slotDuration <= 0) slotDuration = 30;
  const offDays = Array.isArray(sched.offDays)
    ? sched.offDays.map((d: unknown) => String(d).toLowerCase().trim()).filter(Boolean)
    : [];
  return {
    startHour: start.h,
    startMinute: start.m,
    endHour: end.h,
    endMinute: end.m,
    slotDuration,
    offDays,
    isConfigured,
    ...(parseDayShifts(sched.days) ? { days: parseDayShifts(sched.days) } : {}),
    ...(parseBranchDays(sched.branchDays) ? { branchDays: parseBranchDays(sched.branchDays) } : {}),
  };
}

/** The stored `schedule.branchDays` map, read safely; undefined when no branch has its own hours. */
export function parseBranchDays(raw: unknown): ClinicScheduleConfig["branchDays"] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: NonNullable<ClinicScheduleConfig["branchDays"]> = {};
  for (const [branchId, value] of Object.entries(raw as Record<string, unknown>)) {
    const days = parseDayShifts(value);
    if (branchId && days) out[branchId] = days;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Whether this branch keeps hours of its own. */
export function branchHasOwnHours(c: ClinicScheduleConfig, branchId?: string | null): boolean {
  return Boolean(branchId && c.branchDays?.[branchId]);
}

/**
 * The hours to use at this branch: its own week when it has one, otherwise the clinic's, exactly
 * as given (the same object, so a clinic with no branch hours is untouched). No branch id (a
 * clinic without branches, "all branches", the WhatsApp bot of a clinic with several) reads the
 * clinic's hours.
 */
export function scheduleForBranch(c: ClinicScheduleConfig, branchId?: string | null): ClinicScheduleConfig {
  const days = branchId ? c.branchDays?.[branchId] : undefined;
  if (!days) return c;
  const env = scheduleEnvelope(days);
  // Closed all week: keep the clinic's drawn range, mark every day off.
  if (!env) return { ...c, days, offDays: [...WEEK_DAY_KEYS], isConfigured: true };
  const start = hmToMinutes(env.start) ?? 0;
  const end = hmToMinutes(env.end) ?? 0;
  return {
    ...c,
    days,
    startHour: Math.floor(start / 60),
    startMinute: start % 60,
    endHour: Math.floor(end / 60),
    endMinute: end % 60,
    offDays: env.offDays.map((d) => d.toLowerCase()),
    isConfigured: true,
  };
}

/** Total minutes from midnight for slot iteration */
export function clinicDayBoundsMinutes(c: ClinicScheduleConfig): { start: number; end: number } {
  const start = c.startHour * 60 + c.startMinute;
  let end = c.endHour * 60 + c.endMinute;
  if (end <= start) end += 24 * 60;
  return { start, end };
}

export type DayBounds = {
  /** Where the drawn day starts and ends, in minutes from midnight (end may pass 1440). */
  start: number;
  end: number;
  /** The clinic's own hours, so the grid can shade what lies outside them. */
  clinicStart: number;
  clinicEnd: number;
};

/**
 * A visit's start on the drawn day. A clinic that runs past midnight has an `end` beyond 1440,
 * and a visit stored as "00:30" belongs at the end of that day, not before its start.
 */
export function visitStartInDay(startMin: number, bounds: { start: number; end: number }): number {
  if (bounds.end > 24 * 60 && startMin < bounds.start && startMin + 24 * 60 < bounds.end) {
    return startMin + 24 * 60;
  }
  return startMin;
}

/**
 * The day's bounds, widened so every visit actually booked on it is on screen.
 *
 * The schedule used to draw exactly the clinic's hours and drop whatever fell outside them: a
 * visit at 09:00 on a clinic set to open at 10:00 was filtered out of the day view and simply did
 * not exist there, while the calendar page pinned it to the top edge. Both are wrong in the same
 * way — the booking is real, and a screen that hides it is a screen the desk cannot trust. The
 * common case is a clinic that changes its hours in Settings after visits were already booked.
 *
 * The widening is in whole slots, measured from the clinic's own opening time, so the slot rows
 * stay aligned with the hours the clinic actually keeps.
 */
export function dayBoundsCovering(
  c: ClinicScheduleConfig,
  visits: ReadonlyArray<{ startMin: number; endMin: number }>,
): DayBounds {
  const clinic = clinicDayBoundsMinutes(c);
  const slot = Number.isFinite(c.slotDuration) && c.slotDuration > 0 ? c.slotDuration : 30;
  let { start, end } = clinic;
  for (const v of visits) {
    if (!Number.isFinite(v.startMin) || !Number.isFinite(v.endMin)) continue;
    const s = visitStartInDay(v.startMin, clinic);
    const e = s + Math.max(1, v.endMin - v.startMin);
    if (s < start) start -= Math.ceil((start - s) / slot) * slot;
    if (e > end) end += Math.ceil((e - end) / slot) * slot;
  }
  return { start: Math.max(0, start), end, clinicStart: clinic.start, clinicEnd: clinic.end };
}
