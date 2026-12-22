import { localYmd } from "./clinicDate";

/**
 * Today and the 1st of this month, on the device's own calendar, YYYY-MM-DD.
 *
 * Both used to go through `toISOString()`, which reads the date in UTC. In Cairo (UTC+2/+3) local
 * midnight on the 1st is the previous evening in UTC, so "this month" started on the 30th/31st —
 * the default range matched no preset and every default total included a day of last month. And
 * before 02:00/03:00 "today" was still yesterday. Built from local date parts instead.
 */
export const getToday = () => localYmd();
export const getFirstDay = () => `${localYmd().slice(0, 8)}01`;

/**
 * Cash actually collected (or spent) on a ledger row.
 *
 * Which field holds the money depends on the write path that created the row, and several paths
 * store a placeholder `0` in the fields they don't use instead of omitting them — the inline
 * appointment payment writes `amount: 0, paid: <real amount>`, for example. That makes a `??`
 * chain the wrong tool here: `??` only falls through on null/undefined, so the placeholder `0`
 * wins and the row reads as free. Take the first candidate that is actually non-zero instead.
 *
 * Priority is per row type: payments and manual income carry the money in `paid`, expenses in
 * `cost`, and a procedure row only counts as cash once something has been `paid` against it
 * (its `cost`/`amount` are the treatment plan total, not money in the drawer).
 */
export function ledgerCashValue(row: Record<string, unknown>): number {
  const type = String(row.type || "");
  const candidates =
    type === "expense" ? [row.cost, row.amount] :
    type === "procedure" ? [row.paid] :
    [row.paid, row.amount];

  for (const candidate of candidates) {
    const n = Number(candidate ?? 0) || 0;
    if (n !== 0) return n;
  }
  return 0;
}

export function cleanName(value: unknown, fallback = "Unknown"): string {
  const v = String(value ?? "").trim();
  if (!v || v === "undefined" || v === "null") return fallback;
  return v;
}

/* --- the periods a clinic actually asks for ---------------------------------------------------- */

/**
 * The ranges an owner wants, named.
 *
 * "How did last month go" was two calendar pickers and half a dozen clicks, and every accepted
 * keystroke in either box refired the whole query — so stepping a month with the arrow keys cost a
 * full read per step. A preset sets both ends in ONE change, which makes it both quicker to ask and
 * cheaper to answer.
 *
 * The week starts on SATURDAY. The rest of the app already knows this (`weekStart` in
 * dentistReport.ts) and a report whose "this week" disagreed with the dentist's own screen about
 * which days it covered would be worse than having no preset at all.
 */
export type RangePreset = "today" | "week" | "month" | "lastMonth" | "quarter" | "year" | "custom";

export type DateRange = { start: string; end: string };

export function rangeFor(preset: Exclude<RangePreset, "custom">, todayYmd = getToday()): DateRange {
  const [y, m, d] = todayYmd.split("-").map(Number);
  const today = new Date(Date.UTC(y, m - 1, d));
  const at = (dt: Date) => dt.toISOString().slice(0, 10);

  switch (preset) {
    case "today":
      return { start: todayYmd, end: todayYmd };
    case "week": {
      // getUTCDay(): 0 = Sunday, 6 = Saturday. Saturday is day 0 of the Egyptian working week.
      const back = (today.getUTCDay() + 1) % 7;
      const start = new Date(today);
      start.setUTCDate(start.getUTCDate() - back);
      return { start: at(start), end: todayYmd };
    }
    case "month":
      return { start: at(new Date(Date.UTC(y, m - 1, 1))), end: todayYmd };
    case "lastMonth": {
      const first = new Date(Date.UTC(y, m - 2, 1));
      // Day 0 of this month is the last day of the previous one, whatever its length.
      const last = new Date(Date.UTC(y, m - 1, 0));
      return { start: at(first), end: at(last) };
    }
    case "quarter": {
      const qStart = Math.floor((m - 1) / 3) * 3;
      return { start: at(new Date(Date.UTC(y, qStart, 1))), end: todayYmd };
    }
    case "year":
      return { start: at(new Date(Date.UTC(y, 0, 1))), end: todayYmd };
  }
}

const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];

/**
 * A range said the way a person says it.
 *
 * The screen printed `2026-08-31 → 2026-09-21`, twice, two lines apart. ISO is not how anybody
 * reads a date, and in Arabic the arrow points the wrong way down the page — it says "to" while
 * the eye is travelling right to left. So: a word between the dates, and a single day when both
 * ends are the same day.
 */
export function rangeText(range: DateRange, isAr: boolean): string {
  const day = (s: string) => dayText(s, isAr);
  if (range.start === range.end) return day(range.start);
  return isAr ? `${day(range.start)} إلى ${day(range.end)}` : `${day(range.start)} to ${day(range.end)}`;
}

/** One date the way a person says it — "14 Sep", with the year only when it is not this year. */
export function dayText(ymd: string, isAr: boolean): string {
  const months = isAr ? MONTHS_AR : MONTHS_EN;
  const [yy, mm, dd] = ymd.split("-").map(Number);
  if (!yy || !mm || !dd) return ymd;
  return `${dd} ${months[mm - 1]}${yy === new Date().getFullYear() ? "" : ` ${yy}`}`;
}

/** One calendar month as a range. The month we are in stops at today, like the "month" preset. */
export function monthRange(monthKey: string, todayYmd = getToday()): DateRange {
  const [y, m] = monthKey.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { start: `${monthKey}-01`, end: monthKey === todayYmd.slice(0, 7) ? todayYmd : last };
}

/**
 * The period a range stands for: a preset, a whole month ("2026-09"), or "custom". A page that
 * keeps the current month up to its last day (Finance) still reads as "month".
 */
export function periodKeyOf(range: DateRange, todayYmd = getToday()): string {
  const preset = presetOf(range, todayYmd);
  if (preset !== "custom") return preset;
  const key = range.start.slice(0, 7);
  const last = new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)), 0)).toISOString().slice(0, 10);
  if (range.start !== `${key}-01` || range.end !== last) return "custom";
  return key === todayYmd.slice(0, 7) ? "month" : key;
}

export const PRESET_WORDS: Record<Exclude<RangePreset, "custom">, { en: string; ar: string }> = {
  today: { en: "Today", ar: "النهارده" },
  week: { en: "This week", ar: "الأسبوع ده" },
  month: { en: "This month", ar: "الشهر ده" },
  lastMonth: { en: "Last month", ar: "الشهر اللي فات" },
  quarter: { en: "This quarter", ar: "الربع ده" },
  year: { en: "This year", ar: "السنة دي" },
};

/** The same period in two or three words, short enough for a button beside a page title. */
export function periodName(range: DateRange, isAr: boolean, todayYmd = getToday()): string {
  const key = periodKeyOf(range, todayYmd);
  if (key in PRESET_WORDS) return PRESET_WORDS[key as keyof typeof PRESET_WORDS][isAr ? "ar" : "en"];
  const months = isAr ? MONTHS_AR : MONTHS_EN;
  if (key !== "custom") return `${months[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
  if (range.start === range.end) return dayText(range.start, isAr);
  const [, m1, d1] = range.start.split("-").map(Number);
  const [, m2, d2] = range.end.split("-").map(Number);
  if (range.start.slice(0, 7) === range.end.slice(0, 7)) return `${d1} – ${dayText(range.end, isAr)}`;
  return `${d1}/${m1} – ${d2}/${m2}`;
}

/** Which preset a range corresponds to, or "custom" when it matches none. */
export function presetOf(range: DateRange, todayYmd = getToday()): RangePreset {
  const all: Exclude<RangePreset, "custom">[] = ["today", "week", "month", "lastMonth", "quarter", "year"];
  for (const p of all) {
    const r = rangeFor(p, todayYmd);
    if (r.start === range.start && r.end === range.end) return p;
  }
  return "custom";
}
