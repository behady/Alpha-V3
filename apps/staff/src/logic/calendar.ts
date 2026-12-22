/**
 * The "Pick a day" calendar — design/prototype/Main.dc.html (calWeeks, calQuick). Days are plain
 * YYYY-MM-DD strings on the phone's own clock, like every day in the app. Weeks start on Saturday,
 * as the prototype's do.
 */
import type { Lang } from "./format";

const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const WEEK_EN = ["Sat", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri"];
const WEEK_AR = ["سبت", "أحد", "اثنين", "ثلاثاء", "أربعاء", "خميس", "جمعة"];

const pad = (n: number) => String(n).padStart(2, "0");
const ymdOf = (y: number, m0: number, d: number) => `${y}-${pad(m0 + 1)}-${pad(d)}`;

/** A day n days away; anything that is not a day comes back unchanged. */
export function addDaysYmd(ymd: string, n: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n));
  return ymdOf(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

export function weekdayLabels(lang: Lang): string[] {
  return lang === "ar" ? WEEK_AR : WEEK_EN;
}

export function monthTitle(year: number, month0: number, lang: Lang): string {
  return `${(lang === "ar" ? MONTHS_AR : MONTHS_EN)[month0]} ${year}`;
}

export function monthOf(ymd: string): { year: number; month0: number } {
  return { year: Number(ymd.slice(0, 4)), month0: Number(ymd.slice(5, 7)) - 1 };
}

export type DayRange = { min: string; max: string };

/** How far Today lets a dentist look: two months back, four ahead. */
export function dayRange(todayYmd: string): DayRange {
  return { min: addDaysYmd(todayYmd, -60), max: addDaysYmd(todayYmd, 120) };
}

export type DayCell = { ymd: string; label: string; off: boolean; today: boolean; picked: boolean };

/** The month as rows of seven, Saturday first; `null` is an empty square before the 1st or after the last day. */
export function monthGrid(year: number, month0: number, todayYmd: string, pickedYmd: string | null, range: DayRange): Array<Array<DayCell | null>> {
  const first = new Date(Date.UTC(year, month0, 1)).getUTCDay(); // 0 = Sunday
  const lead = (first + 1) % 7; // Saturday-first
  const length = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
  const cells: Array<DayCell | null> = [];
  for (let i = 0; i < lead; i++) cells.push(null);
  for (let d = 1; d <= length; d++) {
    const ymd = ymdOf(year, month0, d);
    cells.push({ ymd, label: String(d), off: ymd < range.min || ymd > range.max, today: ymd === todayYmd, picked: ymd === pickedYmd });
  }
  while (cells.length % 7) cells.push(null);
  const weeks: Array<Array<DayCell | null>> = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

export function stepMonth(year: number, month0: number, by: 1 | -1): { year: number; month0: number } {
  const d = new Date(Date.UTC(year, month0 + by, 1));
  return { year: d.getUTCFullYear(), month0: d.getUTCMonth() };
}

/** Whether the month before / after still holds a day that can be picked. */
export function canStepMonth(year: number, month0: number, by: 1 | -1, range: DayRange): boolean {
  const next = stepMonth(year, month0, by);
  const firstDay = ymdOf(next.year, next.month0, 1);
  const lastDay = ymdOf(next.year, next.month0, new Date(Date.UTC(next.year, next.month0 + 1, 0)).getUTCDate());
  return lastDay >= range.min && firstDay <= range.max;
}

/** The four quick chips above the month. */
export function quickDays(todayYmd: string): Array<{ key: "today" | "tomorrow" | "week" | "twoWeeks"; ymd: string }> {
  return [
    { key: "today", ymd: todayYmd },
    { key: "tomorrow", ymd: addDaysYmd(todayYmd, 1) },
    { key: "week", ymd: addDaysYmd(todayYmd, 7) },
    { key: "twoWeeks", ymd: addDaysYmd(todayYmd, 14) },
  ];
}
