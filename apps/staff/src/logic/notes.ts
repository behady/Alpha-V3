/**
 * "My notes · due" on Today — design/prototype/Main.dc.html (dueRows, noteView, the note sheet).
 * Whose note it is and the order they come in are the website's own rules; only the wording and the
 * colours live here.
 */
import { daysLate, dueOnCard, isMine, recipientLabel, type CallReminder, type NoteViewer } from "@/lib/callReminders";

import { dayShort, time12, type Lang } from "./format";

/** Open notes that are this person's, dated today or earlier; the most overdue first. */
export function dueNotes(rows: CallReminder[], me: NoteViewer, todayYmd: string): CallReminder[] {
  return dueOnCard(rows.filter((r) => isMine(r, me)), 0, todayYmd);
}

export function dueHeader(due: CallReminder[], todayYmd: string, open: boolean, lang: Lang): { count: string; late: string | null; aria: string } {
  const ar = lang === "ar";
  const lateCount = due.filter((r) => r.date < todayYmd).length;
  const count = ar ? `${due.length} مستحقة` : `${due.length} due`;
  const late = lateCount > 0 ? (ar ? `${lateCount} متأخرة` : `${lateCount} late`) : null;
  const aria = ar
    ? `ملاحظاتي، ${count}${late ? `، ${late}` : ""}. ${open ? "اضغط للإغلاق" : "اضغط للفتح"}`
    : `My notes, ${count}${late ? `, ${late}` : ""}. ${open ? "Tap to close" : "Tap to open"}`;
  return { count, late, aria };
}

/** "Yesterday" for one day back, else the short date. */
function pastDay(r: CallReminder, todayYmd: string, lang: Lang): string {
  if (daysLate(r, todayYmd) === 1) return lang === "ar" ? "أمس" : "Yesterday";
  return dayShort(r.date, lang);
}

/** Late: the day it was for. Today: its time, or "Today". */
function whenOf(r: CallReminder, todayYmd: string, lang: Lang): { when: string; late: boolean } {
  const ar = lang === "ar";
  if (r.date < todayYmd) return { when: `${ar ? "متأخرة" : "Late"} · ${pastDay(r, todayYmd, lang)}`, late: true };
  return { when: r.time ? time12(r.time, lang) : ar ? "اليوم" : "Today", late: false };
}

const forWhom = (r: CallReminder, me: NoteViewer, lang: Lang): string | null =>
  r.recipient.kind === "person" && r.recipient.uid === me.uid ? null : recipientLabel(r.recipient, lang === "ar");

export type DueRow = {
  patient: string;
  reason: string;
  isCall: boolean;
  late: boolean;
  when: string;
  whenInk: string;
  iconBg: string;
  iconInk: string;
  /** Who it is for, when it is not addressed to me by name (a note for my role). */
  forLabel: string | null;
  aria: string;
};

export function dueRowView(r: CallReminder, me: NoteViewer, todayYmd: string, lang: Lang): DueRow {
  const ar = lang === "ar";
  const isCall = r.kind === "call";
  const { when, late } = whenOf(r, todayYmd, lang);
  return {
    patient: r.patientName,
    reason: r.reason,
    isCall,
    late,
    when,
    whenInk: late ? "#B91C1C" : "#0F172A",
    iconBg: late ? "#FEE2E2" : isCall ? "#FEF3C7" : "#E0F2FE",
    iconInk: late ? "#B91C1C" : isCall ? "#7A5C00" : "#0369A1",
    forLabel: forWhom(r, me, lang),
    aria: ar ? `${isCall ? "اتصل بـ" : "تذكير عن"} ${r.patientName}` : `${isCall ? "Call" : "Reminder about"} ${r.patientName}`,
  };
}

export type DueSheet = {
  kind: string;
  kindBg: string;
  kindInk: string;
  title: string;
  meta: string;
  metaInk: string;
  reason: string;
  /** What was said on the call before this one. */
  previous: string | null;
  phone: string;
  /** The words on the Call button; the number keeps its own direction inside an Arabic line. */
  callLabel: string;
  canCall: boolean;
};

export function dueSheetView(r: CallReminder, me: NoteViewer, todayYmd: string, lang: Lang): DueSheet {
  const ar = lang === "ar";
  const isCall = r.kind === "call";
  const { when, late } = whenOf(r, todayYmd, lang);
  const named = forWhom(r, me, lang);
  const whom = named ?? "Me";
  const timedToday = !late && !!r.time;
  const meta = ar
    ? `${when}${timedToday ? " اليوم" : ""} · ${named ? `لـ ${named}` : "لي"} · من ${r.createdBy.name}`
    : `${when}${timedToday ? " today" : ""} · for ${whom} · set by ${r.createdBy.name}`;
  return {
    kind: isCall ? (ar ? "مكالمة" : "Call") : ar ? "تذكير" : "Reminder",
    kindBg: isCall ? "#FEF3C7" : "#E0F2FE",
    kindInk: isCall ? "#7A5C00" : "#0369A1",
    title: isCall ? (ar ? `اتصل بـ ${r.patientName}` : `Call ${r.patientName}`) : r.patientName,
    meta,
    metaInk: late ? "#B91C1C" : "#64748B",
    reason: r.reason,
    previous: r.previousNote?.trim() || null,
    phone: r.patientPhone,
    callLabel: ar ? `اتصل \u2066${r.patientPhone}\u2069` : `Call ${r.patientPhone}`,
    canCall: isCall && !!r.patientPhone.trim(),
  };
}
