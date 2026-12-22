/**
 * The desk's To-do page — design/desk-prototype/Main.dc.html (renderVals: bookRow, rows, seats,
 * waitCards, earlier). Every booking of the day, whoever the dentist; the follow-up notes that are
 * the desk's, slotted in at their time. Words and colours are the prototype's.
 *
 * Pure: the screen hands in the live rows and the clock; nothing here reads Firebase.
 */
import type { CallReminder } from "@/lib/callReminders";
import { parseApptTimeToMinutes } from "@/lib/appointmentTime";

import { tagsOf } from "../card";
import { timeParts, type Lang } from "../format";
import { msOf } from "../plain";
import { dentistOf, LATE_AFTER_MIN, stageOf, type Row, type Stage } from "../today";

import type { MainAct } from "./actions";

export type Look = { text: string; bg: string; ink: string };

export type BookingItem = {
  kind: "booking";
  id: string;
  /** Minutes from midnight; Infinity when the time cannot be read. */
  at: number;
  time: { t: string; ap: string } | null;
  name: string;
  dentist: string;
  dentistColor: string;
  what: string;
  chip: Look;
  tag: Look | null;
  stage: Stage;
  /** The buttons under a booking not here yet (prototype bookRow): Arrived within the hour, else Mark confirmed. */
  act: { main: MainAct | null; call: boolean };
  row: Row;
};

export type TaskItem = {
  kind: "task";
  id: string;
  at: number;
  /** The time column: the note's time, else "Today" or "Late". */
  time: { t: string; ap: string };
  name: string;
  sub: string;
  call: boolean;
  note: CallReminder;
};

export type Seat = { id: string; name: string; minutes: number; restless: boolean; scene: Scene; row: Row };
export type NowCard = {
  id: string;
  title: string;
  sub: string;
  row: Row;
  /** For "Remind the dentist": the visit's dentist (staff id + name), the patient and the wait. */
  dentistId: string;
  dentist: string;
  patient: string;
  minutes: number;
};

export type TodoView = {
  done: number;
  total: number;
  /** Seated, waiting or finished and at the desk: "IN THE CLINIC NOW". */
  inClinic: BookingItem[];
  /** After the "Now" line: bookings not here yet and the desk's notes, in time order. */
  upcoming: Array<BookingItem | TaskItem>;
  /** Finished visits and no-shows, folded under "Earlier today". */
  earlier: BookingItem[];
  seats: Seat[];
  waitingCount: number;
  longestWait: number;
  /** Waiting 15 minutes or more: a card in the "Now" strip each. */
  nowCards: NowCard[];
  /** The last booking's time, for "End of today · 6:30 PM is the last booking". */
  lastTime: { t: string; ap: string } | null;
};

/** The prototype's dentist colours first (Dr Sara blue, Dr Ehab orange, Dr Ali teal), then more. */
const DENTIST_COLORS = ["#2563EB", "#EA580C", "#0D9488", "#7C3AED", "#DB2777", "#CA8A04", "#0891B2"];

/** A dentist keeps one colour every day: it comes from the name, not from the day's order. */
export function dentistColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return DENTIST_COLORS[h % DENTIST_COLORS.length];
}

/** The six calm scenes and the three restless ones of the waiting room. */
export const CALM_SCENES = ["coffee", "phone", "read", "music", "doze", "talk"] as const;
export const RESTLESS_SCENES = ["shake", "watch", "cross"] as const;
export type Scene = (typeof CALM_SCENES)[number] | (typeof RESTLESS_SCENES)[number];

/**
 * Which scene a waiting patient plays. `mix` moves on every few seconds, so each person changes
 * scene now and then, and not all at the same moment (the prototype's own sum).
 */
export function sceneFor(id: string, restless: boolean, mix: number): Scene {
  const h = id.split("").reduce((a, ch) => a + ch.charCodeAt(0) * 7, 0);
  const list = restless ? RESTLESS_SCENES : CALM_SCENES;
  return list[(h + Math.floor((mix + h) / 2)) % list.length];
}

const HIDDEN = new Set(["Cancelled", "Rescheduled"]);

const ar = (lang: Lang) => lang === "ar";

/** "12 min", "1 h 5 min", "2 h": a waiting time a person reads at a glance. */
export function minutesWord(min: number, lang: Lang): string {
  const m = Math.max(0, Math.round(min));
  const unitM = ar(lang) ? "د" : "min";
  const unitH = ar(lang) ? "س" : "h";
  if (m < 60) return `${m} ${unitM}`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} ${unitH} ${rest} ${unitM}` : `${h} ${unitH}`;
}

function minutesSince(ms: number | null, nowMs: number): number {
  return ms === null ? 0 : Math.max(0, Math.round((nowMs - ms) / 60000));
}

/** The chip beside the name: where this patient is right now. */
export function deskChip(row: Row, stage: Stage, at: number, nowMs: number, nowMin: number, lang: Lang): Look {
  const a = ar(lang);
  switch (stage) {
    case "done":
      return { text: a ? "انتهى" : "Finished", bg: "#DCFCE7", ink: "#166534" };
    case "leaving":
      return { text: a ? "انتهى · عند الاستقبال" : "Finished · at the desk", bg: "#DCFCE7", ink: "#166534" };
    case "noShow":
      return { text: a ? "لم يحضر" : "No show", bg: "#FEE2E2", ink: "#991B1B" };
    case "chair": {
      const m = stageOf(row, nowMs).minutes ?? 0;
      return { text: `${a ? "على الكرسي" : "In chair"} · ${minutesWord(m, lang)}`, bg: "#DBEAFE", ink: "#1E40AF" };
    }
    case "waiting":
    case "late": {
      const m = minutesSince(msOf(row.checkInTime), nowMs);
      const long = m >= LATE_AFTER_MIN;
      return { text: `${a ? "منتظر" : "Waiting"} · ${minutesWord(m, lang)}`, bg: long ? "#FEF3C7" : "#F1F5F9", ink: long ? "#92400E" : "#334155" };
    }
    case "booked": {
      const late = Number.isFinite(at) ? nowMin - at : 0;
      if (late > 0) return { text: `${a ? "متأخر" : "Late"} ${minutesWord(late, lang)}`, bg: "#FFEDD5", ink: "#9A3412" };
      if (String(row.status || "") === "Confirmed") return { text: a ? "مؤكد" : "Confirmed", bg: "#F0FDF4", ink: "#166534" };
      return { text: a ? "غير مؤكد" : "Not confirmed", bg: "#FFF7ED", ink: "#9A3412" };
    }
  }
}

function bookingItem(row: Row, nowMs: number, nowMin: number, lang: Lang): BookingItem {
  const time = timeParts(row.time, lang);
  const at = time ? parseApptTimeToMinutes(String(row.time)) : Number.POSITIVE_INFINITY;
  const stage = stageOf(row, nowMs).stage;
  const dentist = dentistOf(row);
  const firstTag = tagsOf(row, lang)[0];
  return {
    kind: "booking",
    id: String(row.id ?? ""),
    at,
    time,
    name: String(row.patientName || "").trim() || (ar(lang) ? "مريض" : "Patient"),
    dentist,
    dentistColor: dentistColor(dentist),
    what: String(row.treatment || row.reason || row.service || "").trim(),
    chip: deskChip(row, stage, at, nowMs, nowMin, lang),
    tag: firstTag ? { text: firstTag.label, bg: "#F1F5F9", ink: "#334155" } : null,
    stage,
    act: actFor(row, stage, at, nowMin),
    row,
  };
}

/** Arrived shows from an hour before the booking; earlier, an unconfirmed booking offers Mark confirmed first, a confirmed one Arrived. */
export const ARRIVE_FROM_MIN = 60;

function actFor(row: Row, stage: Stage, at: number, nowMin: number): BookingItem["act"] {
  if (stage === "waiting" || stage === "late") return { main: "send", call: false };
  if (stage === "chair") return { main: "done", call: false };
  if (stage === "leaving") return { main: "left", call: false };
  if (stage !== "booked") return { main: null, call: false };
  if (!Number.isFinite(at) || nowMin - at > -ARRIVE_FROM_MIN) return { main: "arrive", call: true };
  if (String(row.status || "") !== "Confirmed") return { main: "confirm", call: true };
  // Confirmed and still early: the next step is Arrived, so it is always one tap away.
  return { main: "arrive", call: true };
}

function taskItem(r: CallReminder, today: string, lang: Lang): TaskItem {
  const call = r.kind === "call";
  const timed = r.date === today && r.time ? timeParts(r.time, lang) : null;
  const at = timed ? parseApptTimeToMinutes(String(r.time)) : -1;
  const word = r.date < today ? (ar(lang) ? "متأخر" : "Late") : ar(lang) ? "اليوم" : "Today";
  const who = r.patientName.trim();
  const name = call ? (who ? (ar(lang) ? `اتصل بـ ${who}` : `Call ${who}`) : ar(lang) ? "مكالمة" : "Call") : who || (ar(lang) ? "تذكير" : "Reminder");
  const by = r.createdBy?.name ? (ar(lang) ? ` · من ${r.createdBy.name}` : ` · asked by ${r.createdBy.name}`) : "";
  return { kind: "task", id: r.id, at, time: timed ?? { t: word, ap: "" }, name, sub: `${r.reason}${by}`, call, note: r };
}

const byTime = <T extends { at: number }>(list: T[]): T[] =>
  list
    .map((x, i) => ({ x, i }))
    .sort((p, q) => (p.x.at === q.x.at ? p.i - q.i : p.x.at < q.x.at ? -1 : 1))
    .map((p) => p.x);

/**
 * The whole page. `notes` are the desk's own open notes dated today or earlier (`dueNotes`); `mix`
 * picks the waiting-room scenes (0 when the drawings stand still).
 */
export function todoView(appointments: Row[], notes: CallReminder[], now: Date, today: string, lang: Lang, mix = 0): TodoView {
  const nowMs = now.getTime();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const items = byTime(appointments.filter((r) => !HIDDEN.has(String(r.status || ""))).map((r) => bookingItem(r, nowMs, nowMin, lang)));

  const inClinic = items.filter((b) => b.stage === "chair" || b.stage === "waiting" || b.stage === "late" || b.stage === "leaving");
  const earlier = items.filter((b) => b.stage === "done" || b.stage === "noShow");
  const booked = items.filter((b) => b.stage === "booked");
  const upcoming = byTime<BookingItem | TaskItem>([...booked, ...notes.map((n) => taskItem(n, today, lang))]);

  const waiting = inClinic
    .filter((b) => b.stage === "waiting" || b.stage === "late")
    .map((b) => ({ b, m: minutesSince(msOf(b.row.checkInTime), nowMs) }))
    .sort((x, y) => y.m - x.m);
  const seats: Seat[] = waiting.slice(0, 4).map(({ b, m }) => {
    const restless = m >= LATE_AFTER_MIN;
    return { id: b.id, name: b.name.split(/\s+/)[0] || b.name, minutes: m, restless, scene: sceneFor(b.id, restless, mix), row: b.row };
  });
  const nowCards: NowCard[] = waiting
    .filter(({ m }) => m >= LATE_AFTER_MIN)
    .map(({ b, m }) => ({
      id: `w${b.id}`,
      title: `${b.name} · ${ar(lang) ? "منتظر" : "waiting"} ${minutesWord(m, lang)}`,
      sub: [b.dentist, b.what].filter(Boolean).join(" · "),
      row: b.row,
      dentistId: typeof b.row.doctorId === "string" ? b.row.doctorId.trim() : "",
      dentist: b.dentist,
      patient: b.name,
      minutes: m,
    }));

  const counted = items.filter((b) => b.stage !== "noShow");
  const timed = items.filter((b) => Number.isFinite(b.at));
  return {
    done: counted.filter((b) => b.stage === "done" || b.stage === "leaving").length,
    total: counted.length,
    inClinic,
    upcoming,
    earlier,
    seats,
    waitingCount: waiting.length,
    longestWait: waiting.length ? waiting[0].m : 0,
    nowCards,
    lastTime: timed.length ? timed[timed.length - 1].time : null,
  };
}

/** "Thursday 18 Dec" / "الخميس 18 ديسمبر" — the header's date (Western digits). */
export function todoDate(now: Date, lang: Lang): string {
  const days = ar(lang) ? ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"] : ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const months = ar(lang)
    ? ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"]
    : ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${days[now.getDay()]} ${now.getDate()} ${months[now.getMonth()]}`;
}
