import { normalizeTimeKey, parseApptTimeToMinutes } from "@/lib/appointmentTime";
import type { PdfSection } from "./reportDigest";

/**
 * "Who is coming, who did not, and who is next" for a day or a period.
 *
 * The calendar's own records, counted on the server. The model is handed the counts and the first
 * lines; the PDF gets every line. Nothing here decides availability: free times come from the
 * scheduler (`suggest_appointment_slots`), which knows opening hours and days off.
 */

export type ScheduleFilter = "all" | "next" | "unconfirmed" | "no_show" | "cancelled";
export const SCHEDULE_FILTERS: ScheduleFilter[] = ["all", "next", "unconfirmed", "no_show", "cancelled"];

type Row = Record<string, unknown>;

export type ScheduleLine = {
  id: string;
  date: string;
  /** As the calendar shows it: "02:30 PM". */
  time: string;
  /** Minutes from midnight. Times are stored as text, and "02:00 PM" sorts before "09:00 AM" as text. */
  minutes: number;
  patientId: string;
  patient: string;
  dentist: string;
  service: string;
  status: string;
  room: string;
};

export type ScheduleCounts = { booked: number; confirmed: number; notConfirmed: number; inClinic: number; completed: number; cancelled: number; noShow: number };

export type Schedule = {
  startDate: string;
  endDate: string;
  filter: ScheduleFilter;
  dentist: string;
  /** Every appointment in the period (and for the dentist, when one was named), whatever the filter. */
  counts: ScheduleCounts;
  byDay: { date: string; count: number }[];
  byDentist: { name: string; count: number }[];
  /** The appointments that answer this question. */
  lines: ScheduleLine[];
  note: string;
};

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const lower = (v: unknown) => text(v).toLowerCase();

/** Not yet confirmed and not yet arrived: the patient has said nothing about coming. */
export const isUnconfirmed = (status: unknown) => ["", "scheduled", "delayed"].includes(lower(status));
const isCancelled = (status: unknown) => lower(status) === "cancelled";
const isNoShow = (status: unknown) => lower(status) === "no show";
const isCompleted = (status: unknown) => lower(status) === "completed";
const isInClinic = (status: unknown) => ["checked in", "in chair", "checking out"].includes(lower(status));
/** Still to be seen today: booked, confirmed, running late, or waiting in the clinic. */
const isStillToCome = (status: unknown) => isUnconfirmed(status) || ["confirmed", "checked in"].includes(lower(status));

/** "Dr. Omar Sherif" and "omar" are the same person to whoever is asking. */
export function sameDentist(stored: unknown, asked: string): boolean {
  const clean = (s: string) => s.toLowerCase().replace(/^(dr\.?|د\.?|دكتور|دكتورة)\s*/u, "").trim();
  const a = clean(text(stored));
  const b = clean(asked);
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a);
}

function toLine(row: Row): ScheduleLine {
  const services = Array.isArray(row.services) ? (row.services as Row[]).map((s) => text(s?.serviceName)).filter(Boolean) : [];
  return {
    id: text(row.id),
    date: text(row.date).slice(0, 10),
    time: normalizeTimeKey(text(row.time)),
    minutes: parseApptTimeToMinutes(text(row.time)),
    patientId: text(row.patientId),
    patient: text(row.patientName) || "No name",
    dentist: text(row.doctor),
    service: services.length > 0 ? services.join(", ") : text(row.serviceName) || text(row.treatment),
    status: text(row.status) || "Scheduled",
    room: text(row.roomName),
  };
}

export function buildSchedule(args: {
  appointments: readonly Row[];
  startDate: string;
  endDate: string;
  filter: ScheduleFilter;
  /** Only this dentist's appointments. */
  dentist?: string;
  /** For `next`: the clinic's date and time now (YYYY-MM-DD; HH:mm or hh:mm AM/PM). */
  today?: string;
  nowTime?: string;
}): Schedule {
  const { startDate, endDate, filter } = args;
  const dentist = text(args.dentist);

  const inPeriod = args.appointments
    .filter((r) => lower(r.status) !== "deleted")
    .map(toLine)
    .filter((l) => l.date >= startDate && l.date <= endDate)
    .filter((l) => !dentist || sameDentist(l.dentist, dentist))
    .sort((a, b) => a.date.localeCompare(b.date) || a.minutes - b.minutes);

  const counts: ScheduleCounts = { booked: 0, confirmed: 0, notConfirmed: 0, inClinic: 0, completed: 0, cancelled: 0, noShow: 0 };
  const days = new Map<string, number>();
  const dentists = new Map<string, number>();
  for (const l of inPeriod) {
    if (isCancelled(l.status)) {
      counts.cancelled += 1;
      continue;
    }
    counts.booked += 1;
    if (isNoShow(l.status)) counts.noShow += 1;
    else if (isCompleted(l.status)) counts.completed += 1;
    else if (isInClinic(l.status)) counts.inClinic += 1;
    else if (isUnconfirmed(l.status)) counts.notConfirmed += 1;
    else counts.confirmed += 1;
    days.set(l.date, (days.get(l.date) || 0) + 1);
    const name = l.dentist || "No dentist";
    dentists.set(name, (dentists.get(name) || 0) + 1);
  }

  let lines: ScheduleLine[];
  let note = "Booked = every appointment that was not cancelled. Not confirmed = the patient has not confirmed and has not arrived.";
  switch (filter) {
    case "next": {
      const today = text(args.today);
      const now = text(args.nowTime) ? parseApptTimeToMinutes(text(args.nowTime)) : 0;
      const upcoming = inPeriod.filter((l) => l.date === today && isStillToCome(l.status) && l.minutes >= now);
      // Someone already waiting is next, even when their time has passed.
      const waiting = inPeriod.filter((l) => l.date === today && lower(l.status) === "checked in" && l.minutes < now);
      lines = [...waiting, ...upcoming].slice(0, 3);
      note = lines.length === 0 ? "Nobody else is booked for the rest of today." : "The first line is the next patient; the others follow.";
      break;
    }
    case "unconfirmed":
      lines = inPeriod.filter((l) => isUnconfirmed(l.status));
      break;
    case "no_show":
      lines = inPeriod.filter((l) => isNoShow(l.status));
      break;
    case "cancelled":
      lines = inPeriod.filter((l) => isCancelled(l.status));
      break;
    case "all":
    default:
      lines = inPeriod.filter((l) => !isCancelled(l.status));
      break;
  }

  return {
    startDate,
    endDate,
    filter,
    dentist,
    counts,
    byDay: [...days.entries()].map(([date, count]) => ({ date, count })).sort((a, b) => a.date.localeCompare(b.date)),
    byDentist: [...dentists.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    lines,
    note,
  };
}

/** What the model sees: the counts, and the first lines. */
export function scheduleDigest(s: Schedule, maxLines = 15) {
  const oneDay = s.startDate === s.endDate;
  return {
    period: oneDay ? s.startDate : `${s.startDate} to ${s.endDate}`,
    filter: s.filter,
    ...(s.dentist ? { dentist: s.dentist } : {}),
    counts: s.counts,
    ...(oneDay ? {} : { byDay: s.byDay }),
    ...(s.dentist ? {} : { byDentist: s.byDentist }),
    matching: s.lines.length,
    shown: Math.min(maxLines, s.lines.length),
    lines: s.lines.slice(0, maxLines).map((l) => ({
      ...(oneDay ? {} : { date: l.date }),
      time: l.time,
      patient: l.patient,
      dentist: l.dentist,
      service: l.service,
      status: l.status,
      ...(l.room ? { room: l.room } : {}),
      appointmentId: l.id,
      patientId: l.patientId,
    })),
    moreInPdf: s.lines.length > maxLines,
    notes: [
      s.note,
      "Times are clinic time.",
      // Without this the model re-counts an empty or small result with two more tools.
      "These counts and this list are complete for the period asked. Do not look them up again with another tool; an empty list means there are none.",
    ],
  };
}

const HEADINGS: Record<ScheduleFilter, [string, string]> = {
  all: ["Appointments", "المواعيد"],
  next: ["Next patients", "المرضى اللي جايين"],
  unconfirmed: ["Not confirmed", "لم يؤكدوا"],
  no_show: ["Did not show up", "لم يحضروا"],
  cancelled: ["Cancelled", "الملغية"],
};

export function schedulePdfSections(s: Schedule, isAr: boolean, maxRows = 400): PdfSection[] {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const sections: PdfSection[] = [
    {
      heading: t("Summary", "الملخص"),
      columns: ["", ""],
      rows: [
        [t("Booked", "المحجوز"), String(s.counts.booked)],
        [t("Confirmed", "مؤكد"), String(s.counts.confirmed)],
        [t("Not confirmed", "لم يؤكد"), String(s.counts.notConfirmed)],
        [t("In the clinic now", "في العيادة الآن"), String(s.counts.inClinic)],
        [t("Completed", "تم"), String(s.counts.completed)],
        [t("Did not show up", "لم يحضر"), String(s.counts.noShow)],
        [t("Cancelled", "ملغي"), String(s.counts.cancelled)],
      ],
    },
  ];
  if (s.lines.length > 0) {
    const cut = s.lines.length > maxRows ? t(`${s.lines.length - maxRows} more rows not printed.`, `${s.lines.length - maxRows} سطر لم يُطبع.`) : "";
    const [en, ar] = HEADINGS[s.filter];
    sections.push({
      heading: t(en, ar),
      columns: [t("Date", "التاريخ"), t("Time", "الوقت"), t("Patient", "المريض"), t("Dentist", "الطبيب"), t("For", "البيان"), t("Status", "الحالة")],
      rows: s.lines.slice(0, maxRows).map((l) => [l.date, l.time, l.patient, l.dentist, l.service, l.status]),
      ...(cut ? { note: cut } : {}),
    });
  }
  return sections;
}
