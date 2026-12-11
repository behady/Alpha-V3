/**
 * Ortho days — which days an ortho visit can be booked, and when the next visit falls.
 *
 * A dentist may see braces patients only on some weekdays (`orthoDays`, 0 = Sunday … 6 = Saturday;
 * an empty list means every day). The clinic's own weekly days off (`offDays` in the clinic
 * schedule, weekday names such as "friday") always win: nothing is booked on them, not even an
 * emergency. An emergency may otherwise go on any working day.
 *
 * Dates are "YYYY-MM-DD" calendar days, read in UTC from their parts so no time zone moves a day.
 * Pure: no database, no browser.
 */

import { isClinicOffDay } from "@/lib/bookingSlots";

const DEFAULT_GAP_DAYS = 28;
const SEARCH_DAYS = 60;

/** Unique whole weekdays 0..6, sorted; anything that is not a list gives []. */
export function normalizeOrthoDays(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const set = new Set<number>();
  for (const v of raw) if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 6) set.add(v);
  return [...set].sort((a, b) => a - b);
}

function parseYmd(ymd: string): number | null {
  if (typeof ymd !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const [y, m, d] = ymd.split("-").map(Number);
  const t = Date.UTC(y, m - 1, d);
  const back = new Date(t);
  return back.getUTCFullYear() === y && back.getUTCMonth() === m - 1 && back.getUTCDate() === d ? t : null;
}

function ymdOf(t: number): string {
  return new Date(t).toISOString().slice(0, 10);
}

function addDays(ymd: string, days: number): string {
  const t = parseYmd(ymd);
  return t === null ? ymd : ymdOf(t + days * 86_400_000);
}

/** 0 = Sunday … 6 = Saturday, from the date's own Y-M-D (UTC). NaN for a date that is not real. */
export function weekdayOf(ymd: string): number {
  const t = parseYmd(ymd);
  return t === null ? NaN : new Date(t).getUTCDay();
}

/**
 * May an ortho visit be offered on this date? Never on a clinic day off. An emergency: any other
 * day. Otherwise the weekday must also be one of the ortho days; an empty list means every day.
 */
export function isOrthoBookable(args: { date: string; orthoDays: readonly number[]; clinicOffDays: readonly string[]; emergency: boolean }): boolean {
  const wd = weekdayOf(args.date);
  if (Number.isNaN(wd)) return false;
  if (isClinicOffDay(args.date, args.clinicOffDays)) return false;
  if (args.emergency) return true;
  return args.orthoDays.length === 0 || args.orthoDays.includes(wd);
}

/**
 * The first bookable (non-emergency) date on or after `from` + `gapDays` (default 28). Looks at
 * most 60 days past that; if nothing is bookable it gives `from` + `gapDays` as it is. A `from`
 * that is not a real date comes back unchanged.
 */
export function nextOrthoVisitDate(args: { from: string; orthoDays: readonly number[]; clinicOffDays: readonly string[]; gapDays?: number }): string {
  const gap = typeof args.gapDays === "number" && Number.isFinite(args.gapDays) && args.gapDays >= 0 ? Math.round(args.gapDays) : DEFAULT_GAP_DAYS;
  if (parseYmd(args.from) === null) return args.from;
  const start = addDays(args.from, gap);
  for (let i = 0; i <= SEARCH_DAYS; i++) {
    const day = addDays(start, i);
    if (isOrthoBookable({ date: day, orthoDays: args.orthoDays, clinicOffDays: args.clinicOffDays, emergency: false })) return day;
  }
  return start;
}
