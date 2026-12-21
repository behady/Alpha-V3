/**
 * The WhatsApp report's week: Saturday 00:00 to Friday 23:59, Cairo time. The week id is the
 * Saturday's date. Egypt changes its clock in summer, so the offset is read per day, never fixed.
 *
 * Pure. No React, no database.
 */

/**
 * One report's span. Weeks have the Saturday's date as id; months (`kind: "month"`) use
 * `month-YYYY-MM` and run from the 1st 00:00 Cairo to the next 1st.
 */
export type ReportWeek = { weekId: string; startMs: number; endMs: number; kind?: "week" | "month" };

const ZONE = "Africa/Cairo";
const DAY_MS = 24 * 60 * 60_000;

const fmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function parts(ms: number) {
  const p: Record<string, number> = {};
  for (const x of fmt.formatToParts(new Date(ms))) if (x.type !== "literal") p[x.type] = Number(x.value);
  return p as { year: number; month: number; day: number; hour: number; minute: number; second: number };
}

/** Cairo's offset from UTC at this instant, in ms. */
function offsetAt(ms: number): number {
  const p = parts(ms);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** The instant of 00:00 Cairo on this calendar day. */
function cairoMidnight(year: number, month: number, day: number): number {
  const guess = Date.UTC(year, month - 1, day);
  // Two passes settle the offset even on the night the clock changes.
  let ms = guess - offsetAt(guess);
  ms = guess - offsetAt(ms);
  return ms;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The Cairo calendar day of an instant, as YYYY-MM-DD. */
export function cairoDay(ms: number): string {
  const p = parts(ms);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** The Cairo week (Saturday to Friday) that holds this instant. */
export function weekOf(ms: number): ReportWeek {
  const p = parts(ms);
  // Day of week of the Cairo calendar date: 0 Sunday … 6 Saturday.
  const dow = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  const back = (dow + 1) % 7; // days since Saturday
  const sat = new Date(Date.UTC(p.year, p.month - 1, p.day) - back * DAY_MS);
  const next = new Date(sat.getTime() + 7 * DAY_MS);
  const startMs = cairoMidnight(sat.getUTCFullYear(), sat.getUTCMonth() + 1, sat.getUTCDate());
  const endMs = cairoMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
  return { weekId: `${sat.getUTCFullYear()}-${pad(sat.getUTCMonth() + 1)}-${pad(sat.getUTCDate())}`, startMs, endMs };
}

/** The most recent week that has fully ended. */
export function lastFinishedWeek(nowMs: number): ReportWeek {
  return weekOf(weekOf(nowMs).startMs - 1);
}

/** The Cairo calendar month that holds this instant. */
export function monthOf(ms: number): ReportWeek {
  const p = parts(ms);
  const nextY = p.month === 12 ? p.year + 1 : p.year;
  const nextM = p.month === 12 ? 1 : p.month + 1;
  return { weekId: `month-${p.year}-${pad(p.month)}`, startMs: cairoMidnight(p.year, p.month, 1), endMs: cairoMidnight(nextY, nextM, 1), kind: "month" };
}

/** The most recent month that has fully ended. */
export function lastFinishedMonth(nowMs: number): ReportWeek {
  return monthOf(monthOf(nowMs).startMs - 1);
}

/** The week or month just before this one, for the "vs last time" arrows. */
export function previousPeriod(p: ReportWeek): ReportWeek {
  return p.kind === "month" ? monthOf(p.startMs - 1) : weekOf(p.startMs - 1);
}

/** A stored time as ms: a number, a Firestore Timestamp, `{seconds}`, or an ISO string. 0 if none. */
export function toMs(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (v && typeof v === "object") {
    const o = v as { toMillis?: () => number; seconds?: unknown; _seconds?: unknown };
    if (typeof o.toMillis === "function") return o.toMillis();
    if (typeof o.seconds === "number") return o.seconds * 1000;
    if (typeof o._seconds === "number") return o._seconds * 1000;
  }
  if (typeof v === "string") {
    const n = Date.parse(v);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}
