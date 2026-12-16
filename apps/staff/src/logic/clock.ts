/**
 * Clock in / out on the phone: the card on Me (design/prototype/Me.dc.html), the reminder bar on
 * Today and the orange dot on the Me tab (Main.dc.html). Only wording and timing live here. Whether
 * a tap counts — the place, the phone, the double tap — is decided by the website's own route
 * (/api/attendance/punch), the same one its clock-in page uses.
 */
import { time12, type Lang } from "./format";
import { t, type StringKey } from "./strings";

/** Minutes from midnight. `end` is null when the Team page gives none, or one that is not after the start (a night shift). */
export type Shift = { start: number; end: number | null };

function minutesOf(hhmm: unknown): number | null {
  const m = typeof hhmm === "string" ? /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim()) : null;
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h <= 23 && min <= 59 ? h * 60 + min : null;
}

/** Today's hours from the staff row's `attendanceSchedule[weekday]` (0 = Sunday); null on a day off. */
export function shiftToday(schedule: unknown, weekday: number): Shift | null {
  if (!schedule || typeof schedule !== "object" || Array.isArray(schedule)) return null;
  const day = (schedule as Record<string, unknown>)[String(weekday)];
  if (!day || typeof day !== "object") return null;
  const { active, start, end } = day as { active?: unknown; start?: unknown; end?: unknown };
  if (active !== true) return null;
  const from = minutesOf(start);
  if (from === null) return null;
  const to = minutesOf(end);
  return { start: from, end: to !== null && to > from ? to : null };
}

/** With no known end, the clock-in reminder stays this long after the start. */
const OPEN_ENDED_MIN = 480;
/** The clock-out reminder starts this long before the end (the server's own reminder does the same). */
const ENDING_SOON_MIN = 10;

type ClockNow = { shift: Shift | null; minutesNow: number; clockedIn: boolean; punchedToday: boolean };
export type Remind = { kind: "in" | "out" | "over"; minutes: number; at: number };

/** The bar on Today: not clocked in during the shift; about to end; ended and still clocked in. */
export function remindOf({ shift, minutesNow, clockedIn, punchedToday }: ClockNow): Remind | null {
  if (!shift) return null;
  if (!clockedIn) {
    const until = shift.end ?? shift.start + OPEN_ENDED_MIN;
    if (!punchedToday && minutesNow >= shift.start && minutesNow < until) return { kind: "in", minutes: minutesNow - shift.start, at: shift.start };
    return null;
  }
  if (shift.end === null) return null;
  if (minutesNow >= shift.end) return { kind: "over", minutes: minutesNow - shift.end, at: shift.end };
  if (minutesNow >= shift.end - ENDING_SOON_MIN) return { kind: "out", minutes: shift.end - minutesNow, at: shift.end };
  return null;
}

/** The orange dot on the Me tab: a shift today that has not ended, and no punch yet. */
export function meDot({ shift, minutesNow, clockedIn, punchedToday }: ClockNow): boolean {
  if (!shift || clockedIn || punchedToday) return false;
  return minutesNow < (shift.end ?? shift.start + OPEN_ENDED_MIN);
}

const clockOf = (minutes: number, lang: Lang) => time12(`${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`, lang);
const clockOfMs = (ms: number, lang: Lang) => {
  const d = new Date(ms);
  return clockOf(d.getHours() * 60 + d.getMinutes(), lang);
};
const arMinutes = (n: number) => (n >= 3 && n <= 10 ? "دقائق" : "دقيقة");

export function remindView(r: Remind, lang: Lang): { text: string; cta: string; bg: string; ink: string; ctaBg: string; ctaInk: string } {
  const time = clockOf(r.at, lang);
  if (r.kind === "in") {
    return { text: t("clock.remindIn", lang, { time }), cta: t("clock.in", lang), bg: "#FEF3C7", ink: "#7A5C00", ctaBg: "#111318", ctaInk: "#FFFFFF" };
  }
  const text =
    r.kind === "over"
      ? t("clock.remindOver", lang, { time })
      : lang === "ar"
        ? `دوامك ينتهي بعد ${r.minutes} ${arMinutes(r.minutes)} · ${time}`
        : `Your shift ends in ${r.minutes} ${r.minutes === 1 ? "minute" : "minutes"} · ${time}`;
  return { text, cta: t("clock.out", lang), bg: "#111318", ink: "#F5F6F8", ctaBg: "#FACC15", ctaInk: "#1A1206" };
}

/** One row of the clinic's attendance, with its times as milliseconds. */
export type Punch = { id: string; status: string; date: string; checkInMs: number | null; checkOutMs: number | null; durationMinutes: number; distanceM: number | null };

function msOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (value instanceof Date) return value.getTime();
  const stamp = value as { toMillis?: () => number } | null;
  return stamp && typeof stamp.toMillis === "function" ? stamp.toMillis() : null;
}

export function punchFromDoc(id: string, d: Record<string, unknown>): Punch {
  return {
    id,
    status: String(d.status || ""),
    date: String(d.date || ""),
    checkInMs: msOf(d.checkIn),
    checkOutMs: msOf(d.checkOut),
    durationMinutes: Number(d.durationMinutes) || 0,
    distanceM: typeof d.checkInDistanceM === "number" && Number.isFinite(d.checkInDistanceM) ? Math.round(d.checkInDistanceM) : null,
  };
}

export type MyClock = { open: { checkInMs: number; distanceM: number | null } | null; lastOutMs: number | null; workedTodayMin: number; punchedToday: boolean };

/** Where the person stands, from their own rows (today's, and any still open). A row seen twice counts once. */
export function myClock(rows: Punch[], todayYmd: string, now: number): MyClock {
  const seen = new Map<string, Punch>();
  for (const r of rows) seen.set(r.id, r);
  const all = [...seen.values()];
  const active = all.filter((r) => r.status === "active" && r.checkInMs !== null).sort((a, b) => (b.checkInMs ?? 0) - (a.checkInMs ?? 0))[0];
  const today = all.filter((r) => r.date === todayYmd);
  const closed = today.filter((r) => r.status !== "active");
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const openMin = active ? Math.max(0, Math.floor((now - Math.max(active.checkInMs ?? now, midnight)) / 60000)) : 0;
  const lastOut = closed.map((r) => r.checkOutMs ?? 0).reduce((a, b) => Math.max(a, b), 0);
  return {
    open: active ? { checkInMs: active.checkInMs ?? now, distanceM: active.distanceM } : null,
    lastOutMs: lastOut > 0 ? lastOut : null,
    workedTodayMin: closed.reduce((sum, r) => sum + r.durationMinutes, 0) + openMin,
    punchedToday: today.length > 0,
  };
}

/** "4 h 12 m" / "12 m" (prototype: hm). */
export function hm(minutes: number, lang: Lang): string {
  const m = Math.max(0, Math.round(minutes));
  const [h, mm] = lang === "ar" ? ["س", "د"] : ["h", "m"];
  return m >= 60 ? `${Math.floor(m / 60)} ${h} ${m % 60} ${mm}` : `${m} ${mm}`;
}

export type ClockCard = {
  state: "in" | "out" | "none";
  title: string;
  sub: string;
  /** Time worked so far today, shown large while clocked in. */
  worked: string;
  button: string;
  dot: string;
  /** The pale-yellow border of someone who has not clocked in yet today. */
  warn: boolean;
  where: string;
};

export function clockCard(
  input: MyClock & { shift: Shift | null; busy: boolean; now: number; radiusM: number | null; locationChecked: boolean },
  lang: Lang,
): ClockCard {
  const state = input.open ? "in" : input.lastOutMs ? "out" : "none";
  const worked = hm(input.workedTodayMin, lang);
  const shiftText = !input.shift
    ? t("clock.noShift", lang)
    : input.shift.end === null
      ? t("clock.shiftFrom", lang, { start: clockOf(input.shift.start, lang) })
      : t("clock.shift", lang, { start: clockOf(input.shift.start, lang), end: clockOf(input.shift.end, lang) });
  const title = input.busy
    ? t("clock.busyTitle", lang)
    : input.open
      ? t("clock.inSince", lang, { time: clockOfMs(input.open.checkInMs, lang) })
      : input.lastOutMs
        ? t("clock.outAt", lang, { time: clockOfMs(input.lastOutMs, lang) })
        : t("clock.notIn", lang);
  let where = "";
  if (input.open && input.open.distanceM !== null) {
    where =
      input.radiusM !== null
        ? t("clock.whereInside", lang, { distance: input.open.distanceM, radius: input.radiusM })
        : t("clock.whereNear", lang, { distance: input.open.distanceM });
  } else if (input.locationChecked) where = t("clock.whereChecked", lang);
  return {
    state,
    title,
    sub: state === "out" ? t("clock.workedToday", lang, { worked }) : shiftText,
    worked: state === "in" ? worked : "",
    button: t(state === "in" ? "clock.out" : state === "out" ? "clock.inAgain" : "clock.in", lang),
    dot: state === "in" ? "#16A34A" : state === "out" ? "#94A3B8" : "#F59E0B",
    warn: state === "none",
    where,
  };
}

/** `first`: the day's first clock-in. Coming back from a break is never "late". */
export function clockInToast(nowMs: number, shift: Shift | null, lang: Lang, first = true): string {
  const d = new Date(nowMs);
  const late = shift && first ? d.getHours() * 60 + d.getMinutes() - shift.start : 0;
  const head = t("clock.toastIn", lang, { time: clockOfMs(nowMs, lang) });
  if (late <= 0) return head;
  if (late >= 60) return lang === "ar" ? `${head} · متأخر ${hm(late, lang)}` : `${head} · ${hm(late, lang)} late`;
  return lang === "ar" ? `${head} · متأخر ${late} ${arMinutes(late)}` : `${head} · ${late} ${late === 1 ? "minute" : "minutes"} late`;
}

export function clockOutToast(nowMs: number, workedTodayMin: number, lang: Lang): string {
  return t("clock.toastOut", lang, { time: clockOfMs(nowMs, lang), worked: hm(workedTodayMin, lang) });
}

const REFUSAL: Record<string, StringKey> = {
  noProfile: "clock.no.noProfile",
  noDevice: "clock.no.noDevice",
  alreadyIn: "clock.no.alreadyIn",
  notIn: "clock.no.notIn",
  wrongDevice: "clock.no.wrongDevice",
  noLocationSet: "clock.no.noLocationSet",
  noLocation: "clock.no.noLocation",
  inaccurate: "clock.no.inaccurate",
  outside: "clock.no.outside",
  denied: "clock.no.denied",
  timeout: "clock.no.timeout",
  offline: "clock.no.offline",
};

/** Why a tap did not count: the server's reason, or the phone's own (location denied, timed out, no signal). */
export function punchRefusalText(reason: string, data: Record<string, unknown>, lang: Lang): string {
  const key = REFUSAL[reason];
  if (!key) return t("clock.no.other", lang);
  return t(key, lang, { distance: Math.round(Number(data.distance) || 0), radius: Math.round(Number(data.radius) || 0) });
}
