/**
 * The desk's Calendar and the booking pop-up's Appointment tab — design/desk-prototype/
 * Calendar.dc.html and Booking.dc.html (the `tApp` half). One dentist's day as an hour grid on a
 * phone, every dentist side by side on a tablet; free half-hours to tap and book; a booking held and
 * dragged to move it. Words and colours are the prototype's.
 *
 * Pure: the screen hands in the live rows, the team, the clinic's hours and the clock.
 */
import { planItemKey, toPlanItems, type PlanItem } from "@/lib/planBooking";
import { parseClaimLinks, type ClaimLink } from "@/lib/insurance/appointments";
import { parseApptTimeToMinutes } from "@/lib/appointmentTime";
import {
  clinicDayBoundsMinutes,
  type ClinicScheduleConfig,
} from "@/lib/clinicSchedule";

import type { Lang } from "../format";
import { dentistOf, stageOf, type Row } from "../today";
import { dentistColor } from "./todo";

/**
 * Pixels per hour. The prototype's 64 left a half-hour booking 30 px tall — too short for a name and
 * its time in Cairo (owner, 2026-12-18: "the name is not fully shown"). 112 gives a half hour 54 px.
 */
export const PX = 112;
/** A booking shorter than this shows its name and time on one line. */
export const COMPACT_H = 46;
/** A held booking moves in quarter hours. */
export const SNAP_MIN = 15;
export const LENGTHS = [15, 30, 45, 60, 90] as const;

const ar = (lang: Lang) => lang === "ar";

export type TeamMember = {
  id: string;
  name: string;
  role: string;
  isDentist?: boolean;
  active: boolean;
};

/** Who books under a column: a dentist's staff id, or "" for General (no dentist). */
export type Column = { id: string; name: string; color: string };

const GENERAL = "";

/** Dentists as the website's public booking counts them: a Dentist, or an Owner/Admin who also treats. */
export function isDentistMember(m: TeamMember): boolean {
  return (
    m.active &&
    (m.role === "Dentist" ||
      ((m.role === "Owner" || m.role === "Admin") && m.isDentist === true))
  );
}

/** The column a booking sits in: its dentist's id, the team member by name, else General. */
export function columnOf(row: Row, team: TeamMember[]): string {
  const id = typeof row.doctorId === "string" ? row.doctorId.trim() : "";
  if (id) return id;
  const name = dentistOf(row).toLowerCase();
  if (!name) return GENERAL;
  const hit = team.find((m) => m.name.trim().toLowerCase() === name);
  return hit ? hit.id : `name:${name}`;
}

const SHOWN_OFF = new Set(["Cancelled", "Rescheduled"]);
export const onCalendar = (row: Row) =>
  !SHOWN_OFF.has(String(row.status || ""));

/**
 * The columns, in a steady order: the clinic's dentists by name, then anyone else booked today
 * (a dentist who left, a name typed by hand), then General when a booking has no dentist.
 */
export function columnsFor(
  team: TeamMember[],
  rows: Row[],
  lang: Lang,
): Column[] {
  const out: Column[] = team
    .filter(isDentistMember)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((m) => ({ id: m.id, name: m.name, color: dentistColor(m.name) }));
  const known = new Set(out.map((c) => c.id));
  let general = false;
  for (const r of rows.filter(onCalendar)) {
    const id = columnOf(r, team);
    if (id === GENERAL) general = true;
    else if (!known.has(id)) {
      const name = dentistOf(r) || (ar(lang) ? "طبيب" : "Dentist");
      out.push({ id, name, color: dentistColor(name) });
      known.add(id);
    }
  }
  if (general || out.length === 0)
    out.push({
      id: GENERAL,
      name: ar(lang) ? "عام" : "General",
      color: "#94A3B8",
    });
  return out;
}

/** The drawn day: the clinic's hours rounded out to whole hours, stretched to any booking outside them. */
export function dayBounds(
  schedule: ClinicScheduleConfig,
  rows: Row[],
): { start: number; end: number } {
  const c = clinicDayBoundsMinutes(schedule);
  let start = Math.floor(c.start / 60) * 60;
  let end = Math.min(24 * 60, Math.ceil(c.end / 60) * 60);
  for (const r of rows.filter(onCalendar)) {
    const t = minutesOf(r);
    if (t === null) continue;
    start = Math.min(start, Math.floor(t / 60) * 60);
    end = Math.max(
      end,
      Math.min(24 * 60, Math.ceil((t + lengthOf(r)) / 60) * 60),
    );
  }
  return { start, end: Math.max(end, start + 60) };
}

export function minutesOf(row: Row): number | null {
  const t = parseApptTimeToMinutes(String(row.time ?? ""));
  return Number.isFinite(t) && t >= 0 ? t : null;
}

export function lengthOf(row: Row): number {
  const n = Number(row.duration);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 480) : 30;
}

/** "9:30 AM" / "9:30 ص". */
export function clock(min: number, lang: Lang): string {
  const m = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  const ap = h >= 12 ? (ar(lang) ? "م" : "PM") : ar(lang) ? "ص" : "AM";
  return `${((h + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")} ${ap}`;
}

/** The hour labels down the side: "9 AM". */
export function hourLabels(
  b: { start: number; end: number },
  lang: Lang,
): Array<{ y: number; t: string }> {
  const out: Array<{ y: number; t: string }> = [];
  for (let t = b.start; t <= b.end; t += 60)
    out.push({
      y: ((t - b.start) / 60) * PX,
      t: clock(t, lang).replace(":00", ""),
    });
  return out;
}

export type BlockKind = "done" | "chair" | "waiting" | "ok" | "no" | "noShow";
export type Look = {
  text: string;
  ink: string;
  bg: string;
  border: string;
  dashed: boolean;
};

const LOOKS: Record<
  BlockKind,
  {
    en: string;
    ar: string;
    ink: string;
    bg: string;
    border: string;
    dashed?: boolean;
  }
> = {
  done: {
    en: "Finished",
    ar: "انتهى",
    ink: "#166534",
    bg: "#F1F5F9",
    border: "#E2E8F0",
  },
  chair: {
    en: "In chair",
    ar: "على الكرسي",
    ink: "#1E40AF",
    bg: "#DBEAFE",
    border: "#BFDBFE",
  },
  waiting: {
    en: "Waiting",
    ar: "منتظر",
    ink: "#92400E",
    bg: "#FEF3C7",
    border: "#FDE68A",
  },
  ok: {
    en: "Confirmed",
    ar: "مؤكد",
    ink: "#166534",
    bg: "#FFFFFF",
    border: "#E2E8F0",
  },
  no: {
    en: "Not confirmed",
    ar: "غير مؤكد",
    ink: "#9A3412",
    bg: "#FFFFFF",
    border: "#FDBA74",
    dashed: true,
  },
  noShow: {
    en: "No show",
    ar: "لم يحضر",
    ink: "#991B1B",
    bg: "#FEF2F2",
    border: "#FECACA",
  },
};

export function blockKind(row: Row, nowMs: number): BlockKind {
  const { stage } = stageOf(row, nowMs);
  if (stage === "done" || stage === "leaving") return "done";
  if (stage === "chair") return "chair";
  if (stage === "waiting" || stage === "late") return "waiting";
  if (stage === "noShow") return "noShow";
  return String(row.status || "") === "Confirmed" ? "ok" : "no";
}

export function lookOf(kind: BlockKind, lang: Lang): Look {
  const l = LOOKS[kind];
  return {
    text: ar(lang) ? l.ar : l.en,
    ink: l.ink,
    bg: l.bg,
    border: l.border,
    dashed: !!l.dashed,
  };
}

/** In the chair, finished or a no-show: not moved from the calendar (the server says the same). */
export const movable = (kind: BlockKind) =>
  kind === "ok" || kind === "no" || kind === "waiting";

export type Block = {
  id: string;
  name: string;
  /** "10:30 AM · Check-up" */
  sub: string;
  what: string;
  at: number;
  len: number;
  y: number;
  h: number;
  kind: BlockKind;
  look: Look;
  movable: boolean;
  row: Row;
  /** The one-column "all dentists" view: whose booking it is, and its place among bookings at the same time. */
  dentist?: string;
  color?: string;
  lane?: number;
  lanes?: number;
};

export function blocksFor(
  rows: Row[],
  column: string,
  team: TeamMember[],
  b: { start: number },
  nowMs: number,
  lang: Lang,
): Block[] {
  return rows
    .filter((r) => onCalendar(r) && columnOf(r, team) === column)
    .map((r) => ({ r, at: minutesOf(r) }))
    .filter((x): x is { r: Row; at: number } => x.at !== null)
    .sort((p, q) => p.at - q.at)
    .map(({ r, at }) => {
      const len = lengthOf(r);
      const kind = blockKind(r, nowMs);
      const what = String(r.treatment || r.reason || "").trim();
      return {
        id: String(r.id ?? ""),
        name:
          String(r.patientName || "").trim() || (ar(lang) ? "مريض" : "Patient"),
        sub: [clock(at, lang), what].filter(Boolean).join(" · "),
        what,
        at,
        len,
        y: ((at - b.start) / 60) * PX + 1,
        h: Math.max(26, (len / 60) * PX - 2),
        kind,
        look: lookOf(kind, lang),
        movable: movable(kind),
        row: r,
      };
    });
}

/** The id of the one column that holds every dentist's bookings (the default view). */
export const ALL_COLUMN = "*all*";

/**
 * Every dentist's bookings in one column, in time order. Bookings at the same time sit side by
 * side (lanes); each carries its dentist's name and colour.
 */
export function mergedBlocks(
  rows: Row[],
  columns: Column[],
  team: TeamMember[],
  b: { start: number },
  nowMs: number,
  lang: Lang,
): Block[] {
  const all = columns
    .flatMap((c) =>
      blocksFor(rows, c.id, team, b, nowMs, lang).map((x) => ({
        ...x,
        dentist: c.id === GENERAL ? "" : c.name,
        color: c.color,
        sub: [clock(x.at, lang), c.id === GENERAL ? "" : c.name, x.what].filter(Boolean).join(" · "),
      })),
    )
    .sort((p, q) => p.at - q.at || p.name.localeCompare(q.name));
  // Groups of bookings that overlap each other; inside a group, each takes the first free lane.
  const out: Block[] = [];
  let group: Block[] = [];
  let groupEnd = -1;
  let laneEnds: number[] = [];
  const close = () => {
    for (const x of group) out.push({ ...x, lanes: laneEnds.length });
    group = [];
    laneEnds = [];
  };
  for (const x of all) {
    if (group.length && x.at >= groupEnd) close();
    let lane = laneEnds.findIndex((end) => end <= x.at);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(0);
    }
    laneEnds[lane] = x.at + x.len;
    group.push({ ...x, lane });
    groupEnd = group.length === 1 ? x.at + x.len : Math.max(groupEnd, x.at + x.len);
  }
  close();
  return out;
}

/**
 * The free half-hours of the one-column view: a half hour is free when at least one dentist is
 * free then, and a tap books it with the first such dentist.
 */
export function mergedFree(
  rows: Row[],
  columns: Column[],
  team: TeamMember[],
  b: { start: number; end: number },
  isToday: boolean,
  nowMin: number,
  nowMs: number,
  lang: Lang,
): Array<{ t: number; y: number; past: boolean; column: string }> {
  // The clinic's own dentists (not General, not a name typed by hand on an old booking).
  const dentists = columns.filter((c) => c.id !== GENERAL && !c.id.startsWith("name:"));
  const pool = dentists.length ? dentists : columns;
  const per = pool.map((c) => ({ id: c.id, slots: new Set(freeSlots(blocksFor(rows, c.id, team, b, nowMs, lang), b, isToday, nowMin).map((x) => x.t)) }));
  const out: Array<{ t: number; y: number; past: boolean; column: string }> = [];
  for (let t = b.start; t < b.end; t += 30) {
    const hit = per.find((c) => c.slots.has(t));
    if (!hit) continue;
    out.push({ t, y: ((t - b.start) / 60) * PX, past: isToday && t + 30 <= nowMin, column: hit.id });
  }
  return out;
}

/** The free half-hours of one column; on today the ones gone by are shown striped and cannot be tapped. */
export function freeSlots(
  blocks: Block[],
  b: { start: number; end: number },
  isToday: boolean,
  nowMin: number,
): Array<{ t: number; y: number; past: boolean }> {
  const out: Array<{ t: number; y: number; past: boolean }> = [];
  for (let t = b.start; t < b.end; t += 30) {
    if (blocks.some((a) => t < a.at + a.len && t + 30 > a.at)) continue;
    out.push({
      t,
      y: ((t - b.start) / 60) * PX,
      past: isToday && t + 30 <= nowMin,
    });
  }
  return out;
}

/** Where a held booking lands after `dy` pixels: in quarter hours, inside the drawn day. */
export function snapMove(
  at: number,
  len: number,
  dy: number,
  b: { start: number; end: number },
): number {
  const moved = at + Math.round(((dy / PX) * 60) / SNAP_MIN) * SNAP_MIN;
  return Math.max(b.start, Math.min(b.end - len, moved));
}

export function nowY(
  nowMin: number,
  b: { start: number; end: number },
): number | null {
  return nowMin >= b.start && nowMin <= b.end
    ? ((nowMin - b.start) / 60) * PX
    : null;
}

// ── Days ─────────────────────────────────────────────────────────────────────

const WD_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WD_AR = [
  "الأحد",
  "الاثنين",
  "الثلاثاء",
  "الأربعاء",
  "الخميس",
  "الجمعة",
  "السبت",
];
const WD_LONG_EN = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const MON_EN = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const MON_AR = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
];

const parts = (ymd: string) =>
  ymd.split("-").map(Number) as [number, number, number];
const utc = (ymd: string) => {
  const [y, m, d] = parts(ymd);
  return new Date(Date.UTC(y, m - 1, d));
};
export const weekdayOf = (ymd: string) => utc(ymd).getUTCDay();

export function addDays(ymd: string, n: number): string {
  const d = utc(ymd);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The Saturday that starts the clinic week holding `ymd` (the prototype's week runs Sat to Fri). */
export function weekStart(ymd: string): string {
  return addDays(ymd, -((weekdayOf(ymd) + 1) % 7));
}

export function weekDays(ymd: string): string[] {
  const s = weekStart(ymd);
  return Array.from({ length: 7 }, (_, i) => addDays(s, i));
}

export function shortWeekday(ymd: string, lang: Lang): string {
  return (ar(lang) ? WD_AR : WD_EN)[weekdayOf(ymd)];
}

export function dayNumber(ymd: string): number {
  return parts(ymd)[2];
}

const isOff = (ymd: string, schedule: ClinicScheduleConfig) =>
  schedule.offDays.includes(WD_LONG_EN[weekdayOf(ymd)].toLowerCase());
export const isOffDay = isOff;

/** "Wednesday 17 Dec · today · 6 bookings with Dr Sara". */
export function dayLabel(
  ymd: string,
  today: string,
  count: number,
  columnName: string | null,
  lang: Lang,
): string {
  const [, m, d] = parts(ymd);
  const day = ar(lang)
    ? `${WD_AR[weekdayOf(ymd)]} ${d} ${MON_AR[m - 1]}`
    : `${WD_LONG_EN[weekdayOf(ymd)]} ${d} ${MON_EN[m - 1]}`;
  const when = ymd === today ? (ar(lang) ? " · النهارده" : " · today") : "";
  const n = ar(lang)
    ? count === 0
      ? "مفيش حجوزات"
      : count === 1
        ? "حجز واحد"
        : count === 2
          ? "حجزين"
          : `${count} حجوزات`
    : `${count} ${count === 1 ? "booking" : "bookings"}`;
  const who = columnName
    ? ar(lang)
      ? ` مع ${columnName}`
      : ` with ${columnName}`
    : "";
  return `${day}${when} · ${n}${who}`;
}

/** The Day chips of the booking pop-up: today and the open days after it, and the booking's own day. */
export function bookingDays(
  today: string,
  schedule: ClinicScheduleConfig,
  keep: string | null,
  count = 14,
): string[] {
  const out: string[] = [];
  for (let i = 0; out.length < count && i < 60; i++) {
    const d = addDays(today, i);
    if (i === 0 || !isOff(d, schedule)) out.push(d);
  }
  if (keep && !out.includes(keep)) out.unshift(keep);
  return out;
}

export function dayChipWord(ymd: string, today: string, lang: Lang): string {
  if (ymd === today) return ar(lang) ? "النهارده" : "Today";
  if (ymd === addDays(today, 1)) return ar(lang) ? "بكرة" : "Tmrw";
  return shortWeekday(ymd, lang);
}

// ── The Appointment tab ──────────────────────────────────────────────────────

export type SlotCell = {
  t: number;
  label: string;
  taken: boolean;
  picked: boolean;
};
export type SlotGroup = {
  key: "morning" | "afternoon" | "evening";
  label: string;
  slots: SlotCell[];
};

/**
 * Every half hour the clinic is open, grouped Morning / Afternoon / Evening. Taken = it would
 * overlap another booking of that dentist that day (the one being edited does not count); on today
 * the times gone by are taken too.
 */
export function slotGroups(args: {
  schedule: ClinicScheduleConfig;
  rows: Row[];
  column: string;
  team: TeamMember[];
  len: number;
  exceptId: string | null;
  isToday: boolean;
  nowMin: number;
  picked: number | null;
  lang: Lang;
}): SlotGroup[] {
  const { start, end } = clinicDayBoundsMinutes(args.schedule);
  const others = args.rows
    .filter(
      (r) =>
        onCalendar(r) &&
        String(r.status || "") !== "No Show" &&
        String(r.id ?? "") !== args.exceptId &&
        columnOf(r, args.team) === args.column,
    )
    .map((r) => ({ at: minutesOf(r), len: lengthOf(r) }))
    .filter((x): x is { at: number; len: number } => x.at !== null);
  const cells: SlotCell[] = [];
  for (
    let t = Math.ceil(start / 30) * 30;
    t + Math.min(args.len, 30) <= Math.min(end, 24 * 60);
    t += 30
  ) {
    const busy =
      (args.column !== GENERAL &&
        others.some((o) => t < o.at + o.len && t + args.len > o.at)) ||
      (args.isToday && t < args.nowMin);
    cells.push({
      t,
      label: clock(t, args.lang).replace(/ (AM|PM|ص|م)$/, ""),
      taken: busy,
      picked: args.picked === t,
    });
  }
  // A booking already at an odd time keeps its time on the grid.
  if (args.picked !== null && !cells.some((c) => c.t === args.picked)) {
    cells.push({
      t: args.picked,
      label: clock(args.picked, args.lang).replace(/ (AM|PM|ص|م)$/, ""),
      taken: false,
      picked: true,
    });
    cells.sort((a, b) => a.t - b.t);
  }
  const a = ar(args.lang);
  const groups: SlotGroup[] = [
    {
      key: "morning",
      label: a ? "الصبح" : "MORNING",
      slots: cells.filter((c) => c.t < 720),
    },
    {
      key: "afternoon",
      label: a ? "الضهر" : "AFTERNOON",
      slots: cells.filter((c) => c.t >= 720 && c.t < 1020),
    },
    {
      key: "evening",
      label: a ? "بالليل" : "EVENING",
      slots: cells.filter((c) => c.t >= 1020),
    },
  ];
  return groups.filter((g) => g.slots.length);
}

export const REASONS: Array<{ en: string; ar: string }> = [
  { en: "Check-up", ar: "كشف" },
  { en: "Pain", ar: "ألم" },
  { en: "Filling", ar: "حشو" },
  { en: "Root canal", ar: "حشو عصب" },
  { en: "Crown", ar: "تركيبة" },
  { en: "Cleaning", ar: "تنظيف" },
  { en: "Follow-up", ar: "متابعة" },
  { en: "Implant", ar: "زرعة" },
  { en: "Extraction", ar: "خلع" },
  { en: "Braces", ar: "تقويم" },
  { en: "Whitening", ar: "تبييض" },
  { en: "Kids", ar: "أطفال" },
];

export type DeskStatus =
  "Booked" | "Confirmed" | "Arrived" | "In Chair" | "Done" | "Left" | "No Show" | "Cancelled";

/** What the Status chips show for a booking. null = a stage the desk does not handle (rescheduled). */
export function deskStatusOf(row: Row): DeskStatus | null {
  const s = String(row.status || "Scheduled");
  if (s === "Confirmed") return "Confirmed";
  if (s === "In Chair" || s === "Seated") return "In Chair";
  if (s === "Checking Out") return "Done";
  if (s === "Completed") return "Left";
  if (s === "Checked In" || s === "Arrived" || s === "Waiting")
    return "Arrived";
  if (s === "No Show") return "No Show";
  if (s === "Cancelled") return "Cancelled";
  if (
    s === "Scheduled" ||
    s === "Pending" ||
    s === "Delayed" ||
    s === "Late" ||
    s === ""
  )
    return "Booked";
  return null;
}

export function deskStatusWord(s: DeskStatus, lang: Lang): string {
  const w: Record<DeskStatus, [string, string]> = {
    Booked: ["Booked", "محجوز"],
    Confirmed: ["Confirmed", "مؤكد"],
    Arrived: ["Arrived", "وصل"],
    "In Chair": ["In the chair", "على الكرسي"],
    Done: ["Done", "خلص"],
    Left: ["Left", "مشي"],
    "No Show": ["No-show", "مجاش"],
    Cancelled: ["Cancelled", "اتلغى"],
  };
  return w[s][ar(lang) ? 1 : 0];
}

/**
 * The Status chips a booking offers, by where it stands now: a visit only moves forward, and once
 * the patient is in the chair only the chair's stages are left. [] = nothing to change (it ended).
 * A new booking may start Booked, Confirmed or Arrived (a walk-in).
 */
export function deskStatusChoices(was: DeskStatus | null): DeskStatus[] {
  switch (was) {
    case null:
      return [];
    case "Booked":
      return ["Booked", "Confirmed", "Arrived", "In Chair", "No Show", "Cancelled"];
    case "Confirmed":
      return ["Confirmed", "Arrived", "In Chair", "No Show", "Cancelled"];
    case "Arrived":
      return ["Arrived", "In Chair", "Cancelled"];
    case "In Chair":
      return ["In Chair", "Done", "Left"];
    case "Done":
      return ["Done", "Left"];
    default:
      return [];
  }
}
export const NEW_BOOKING_STATUSES: DeskStatus[] = ["Booked", "Confirmed", "Arrived"];

/** The stages after which only the stage may change (the booking itself is fixed). */
export const inTheChair = (s: DeskStatus | null) => s === "In Chair" || s === "Done";

/** What the status route is asked for each chip (Booked, No-show and Cancelled go by the booking route). */
const STATUS_ROUTE: Partial<Record<DeskStatus, "Confirmed" | "Checked In" | "In Chair" | "Checking Out" | "Completed">> = {
  Confirmed: "Confirmed",
  Arrived: "Checked In",
  "In Chair": "In Chair",
  Done: "Checking Out",
  Left: "Completed",
};

export type BookForm = {
  patientId: string | null;
  newPatient: { name: string; phone: string } | null;
  column: string;
  date: string;
  time: number | null;
  len: number;
  reason: string;
  patientKind: "new" | "old";
  workKind: "new" | "followup";
  status: DeskStatus;
  note: string;
  /** The agreed plan jobs ticked for this booking (desk part 11); undefined = the box was never shown. */
  planItems?: PlanItem[];
  /** The insurance approval services ticked for this visit; undefined = never touched. */
  claimLinks?: ClaimLink[];
  /** settings/locations: null = none (a clinic with no branches never shows the pickers). */
  branchId?: string | null;
  roomId?: string | null;
};

const samePlanItems = (a: readonly PlanItem[], b: readonly PlanItem[]) => a.map(planItemKey).sort().join(",") === b.map(planItemKey).sort().join(",");

export type SaveCalls = {
  /** POST /api/appointments/book */
  book: Record<string, unknown> | null;
  /** POST /api/appointments/status, after the book call. */
  status: { status: "Confirmed" | "Checked In" | "In Chair" | "Checking Out" | "Completed" } | null;
};

/** A booking saved without them reads as an old patient and new work (the pop-up's own defaults). */
export const kindOf = (row: Row): "new" | "old" =>
  row.patientKind === "new" ? "new" : "old";
export const workOf = (row: Row): "new" | "followup" =>
  row.workKind === "followup" ? "followup" : "new";

const hhmm = (t: number) =>
  `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;

/** What "Book" / "Save changes" sends. `before` is the booking being edited (null = new). */
export function saveCalls(
  form: BookForm,
  before: Row | null,
  team: TeamMember[],
  requestKey: string,
): SaveCalls | { missing: "patient" | "time" | "name" } {
  if (!before) {
    if (!form.patientId && !form.newPatient) return { missing: "patient" };
    if (form.newPatient && !form.newPatient.name.trim())
      return { missing: "name" };
    if (form.time === null) return { missing: "time" };
    return {
      book: {
        action: "create",
        ...(form.patientId
          ? { patientId: form.patientId }
          : {
              newPatient: {
                name: form.newPatient!.name.trim(),
                phone: form.newPatient!.phone.trim(),
              },
            }),
        doctorId:
          form.column && !form.column.startsWith("name:") ? form.column : null,
        date: form.date,
        time: hhmm(form.time),
        duration: form.len,
        treatment: form.reason,
        patientKind: form.patientKind,
        workKind: form.workKind,
        note: form.note.trim(),
        requestKey,
        ...(form.planItems?.length ? { planItems: form.planItems } : {}),
        ...(form.patientId && form.claimLinks?.length ? { claimLinks: form.claimLinks } : {}),
        ...(form.branchId ? { branchId: form.branchId } : {}),
        ...(form.roomId ? { roomId: form.roomId } : {}),
      },
      status: form.status === "Confirmed" || form.status === "Arrived" ? { status: STATUS_ROUTE[form.status]! } : null,
    };
  }
  const was = deskStatusOf(before);
  // In the chair or done: the booking itself is fixed (the server refuses to move it); only the stage moves.
  if (inTheChair(was)) {
    const to = form.status !== was ? STATUS_ROUTE[form.status] : undefined;
    return { book: null, status: to ? { status: to } : null };
  }
  if (form.time === null) return { missing: "time" };
  const edit: Record<string, unknown> = {};
  const prevCol = columnOf(before, team);
  if (form.date !== String(before.date || "")) edit.date = form.date;
  if (form.time !== minutesOf(before)) edit.time = hhmm(form.time);
  if (form.column !== prevCol && !form.column.startsWith("name:"))
    edit.doctorId = form.column || null;
  if (form.len !== lengthOf(before)) edit.duration = form.len;
  if (form.reason !== String(before.treatment || "").trim())
    edit.treatment = form.reason;
  if (form.patientKind !== kindOf(before)) edit.patientKind = form.patientKind;
  if (form.workKind !== workOf(before)) edit.workKind = form.workKind;
  if (form.planItems !== undefined && !samePlanItems(form.planItems, toPlanItems(before.planItems))) edit.planItems = form.planItems;
  if (form.claimLinks !== undefined) {
    const k = (ls: readonly ClaimLink[]) => ls.map((l) => `${l.claimId}|${l.claimLine}`).sort().join(",");
    if (k(form.claimLinks) !== k(parseClaimLinks(before))) edit.claimLinks = form.claimLinks;
  }
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  if (form.branchId !== undefined && form.branchId !== str(before.branchId)) edit.branchId = form.branchId;
  if (form.roomId !== undefined && form.roomId !== str(before.roomId)) edit.roomId = form.roomId;
  if (
    form.status !== was &&
    (form.status === "Cancelled" || form.status === "No Show")
  )
    edit.status = form.status;
  const route = form.status !== was ? STATUS_ROUTE[form.status] : undefined;
  const status = route ? { status: route } : null;
  return {
    book: Object.keys(edit).length
      ? { action: "edit", appointmentId: String(before.id ?? ""), ...edit }
      : null,
    status,
  };
}

/** The toast after a save. */
export function savedToast(
  kind: "new" | "edit",
  firstName: string,
  time: number | null,
  whatsapp: string,
  form: BookForm,
  lang: Lang,
): string {
  const a = ar(lang);
  if (kind === "new") {
    const sent =
      whatsapp === "sent"
        ? a
          ? " · اتبعت على واتساب"
          : " · WhatsApp sent"
        : "";
    return `${a ? `اتحجز لـ ${firstName}` : `${firstName} booked`} · ${time === null ? "" : clock(time, lang)}${sent}`;
  }
  if (form.status === "Cancelled")
    return a ? "الحجز اتلغى" : "Booking cancelled";
  if (form.status === "No Show")
    return a ? "اتسجل إنه مجاش" : "Marked as no-show";
  return a ? "اتحفظ" : "Saved";
}

export function moveToast(time: number, tell: boolean, lang: Lang): string {
  const a = ar(lang);
  return `${a ? "اتنقل لـ" : "Moved to"} ${clock(time, lang)}${tell ? (a ? " · هيتبعت له واتساب" : " · WhatsApp on its way") : ""}`;
}

export const firstName = (name: string) =>
  String(name || "")
    .trim()
    .split(/\s+/)[0] || name;

/** The week view (owner, 2026-12-18): each day's bookings, by time, for every dentist or one. */
export type WeekDay = { ymd: string; items: Array<{ id: string; at: number; time: string; name: string; dentist: string; color: string; what: string; look: Look; row: Row }> };

export function weekAgenda(rows: readonly Row[], days: readonly string[], team: TeamMember[], column: string | null, now: number, lang: Lang): WeekDay[] {
  return days.map((ymd) => {
    const mine = rows.filter((r) => String(r.date || "") === ymd && onCalendar(r) && (column === null || columnOf(r, team) === column));
    const items = mine
      .map((r) => {
        const at = minutesOf(r) ?? 0;
        const col = columnOf(r, team);
        const dentist = dentistOf(r) || team.find((m) => m.id === col)?.name || "";
        return {
          id: String(r.id ?? ""),
          at,
          time: clock(at, lang),
          name: String(r.patientName || "").trim() || (lang === "ar" ? "مريض" : "Patient"),
          dentist,
          color: col === GENERAL ? "#94A3B8" : dentistColor(dentist || col),
          what: String(r.treatment || r.reason || "").trim(),
          look: lookOf(blockKind(r, now), lang),
          row: r,
        };
      })
      .sort((x, y) => x.at - y.at);
    return { ymd, items };
  });
}

/** The week view's line under the title: "12 – 18 Dec · 23 bookings". */
export function weekLabel(first: string, last: string, count: number, lang: Lang): string {
  const l = ar(lang);
  const range = `${dayNumber(first)} – ${dayNumber(last)} ${(l ? MON_AR : MON_EN)[parts(last)[1] - 1]}`;
  return l ? `${range} · ${count} حجز` : `${range} · ${count} booking${count === 1 ? "" : "s"}`;
}
