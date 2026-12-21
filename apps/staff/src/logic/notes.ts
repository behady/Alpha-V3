/**
 * "My notes · due" on Today — design/prototype/Main.dc.html (dueRows, noteView, the note sheet).
 * Whose note it is and the order they come in are the website's own rules; only the wording and the
 * colours live here.
 */
import { REASON_MAX, daysLate, dueOnCard, isMine, recipientLabel, sortForCard, type CallReminder, type NoteViewer } from "@/lib/callReminders";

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

// --- a new follow-up note — design/prototype/Main.dc.html (the "Follow-up note" sheet) ------------

export type NewNote = { kind: "call" | "reminder"; reason: string; date: string; time: string | null; /** "me", "role:<role>" or "uid:<uid>". */ to: string };
export type TeamRow = { uid: string; name: string; role: string };
type Who = { uid: string; name: string };

const ROLES: Array<[string, string, string, string, string]> = [
  ["Receptionist", "Reception", "الاستقبال", "Everyone at the desk", "كل اللي في الاستقبال"],
  ["Assistant", "Assistant", "المساعدين", "All assistants", "كل المساعدين"],
  ["Admin", "Admin", "الإدارة", "Clinic managers", "مديرين العيادة"],
];
const ROLE_WORD: Record<string, [string, string]> = {
  Receptionist: ["Reception", "استقبال"],
  Assistant: ["Assistant", "مساعد"],
  Admin: ["Admin", "إدارة"],
  Owner: ["Owner", "المالك"],
  Dentist: ["Dentist", "طبيب"],
};

function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const date = new Date(y, m - 1, d + n);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function daysBetween(from: string, to: string): number {
  const at = (ymd: string) => {
    const [y, m, d] = ymd.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((at(to) - at(from)) / 86400000);
}

/** A call for tomorrow, for me — the prototype's start. */
export function newNote(today: string, preset: Partial<NewNote> = {}): NewNote {
  return { kind: "call", reason: "", date: addDays(today, 1), time: null, to: "me", ...preset };
}

export type ForRow = { id: string; label: string; sub: string; tone: "me" | "role" | "person" };

/** Who a note can be for: me, a role (everyone in it sees it), or one person with a login. */
export function forGroups(team: TeamRow[], me: Who, lang: Lang): Array<{ title: string; rows: ForRow[] }> {
  const ar = lang === "ar";
  const people = team
    .filter((p) => p.uid && p.uid !== me.uid && p.name.trim())
    .map((p): ForRow => ({ id: `uid:${p.uid}`, label: p.name, sub: (ROLE_WORD[p.role] ?? [p.role, p.role])[ar ? 1 : 0], tone: "person" }));
  return [
    { title: ar ? "إنت" : "You", rows: [{ id: "me", label: ar ? "أنا" : "Me", sub: ar ? "إنت بس" : "Only you", tone: "me" as const }] },
    { title: ar ? "دور · كل اللي فيه بيشوفها" : "A role · everyone in it sees it", rows: ROLES.map((r): ForRow => ({ id: `role:${r[0]}`, label: ar ? r[2] : r[1], sub: ar ? r[4] : r[3], tone: "role" })) },
    { title: ar ? "شخص" : "A person", rows: people },
  ].filter((g) => g.rows.length);
}

export type NewNoteView = {
  placeholder: string;
  daySub: string;
  dayLabel: string;
  timeLabel: string;
  forLabel: string;
  forSub: string;
  forTone: ForRow["tone"];
  canSave: boolean;
  saveLabel: string;
  hint: string;
};

export function newNoteView(n: NewNote, team: TeamRow[], me: Who, today: string, lang: Lang): NewNoteView {
  const ar = lang === "ar";
  const call = n.kind === "call";
  const d = daysBetween(today, n.date);
  const rel = ar
    ? d === 0 ? "النهارده" : d === 1 ? "بكرة" : d === 7 ? "بعد أسبوع" : d === 14 ? "بعد أسبوعين" : `بعد ${d} يوم`
    : d === 0 ? "TODAY" : d === 1 ? "TOMORROW" : d === 7 ? "IN A WEEK" : d === 14 ? "IN 2 WEEKS" : `IN ${d} DAYS`;
  const dayWord = d === 0 ? (ar ? "النهارده" : "Today") : d === 1 ? (ar ? "بكرة" : "Tomorrow") : dayShort(n.date, lang);
  const picked = forGroups(team, me, lang).flatMap((g) => g.rows).find((r) => r.id === n.to) ?? { id: "me", label: ar ? "أنا" : "Me", sub: ar ? "إنت بس" : "Only you", tone: "me" as const };
  const canSave = !!n.reason.trim();
  const at = n.time ? time12(n.time, lang) : "";
  return {
    placeholder: call ? (ar ? "مثلاً: نطمن عليه بعد الخلع" : "e.g. Check on him after the extraction") : ar ? "مثلاً: ابعت الأشعة للأخصائي" : "e.g. Send the x-ray to the specialist",
    daySub: rel,
    dayLabel: dayShort(n.date, lang),
    timeLabel: at || (ar ? "اختار وقت" : "Pick a time"),
    forLabel: picked.label,
    forSub: picked.sub,
    forTone: picked.tone,
    canSave,
    saveLabel: canSave
      ? ar ? `سجّل ${call ? "المكالمة" : "التذكير"} · ${dayWord}` : `Set the ${call ? "call" : "reminder"} · ${dayWord}`
      : ar ? "اكتب دي عشان إيه" : "Write what it is for",
    hint:
      picked.id === "me"
        ? ar ? `هيجيلك تنبيه على الموبايل ${at ? `الساعة ${at}` : "الصبح"}. وبتظهر كمان في صفحة الملاحظات على الموقع.` : `You get a phone alert ${at ? `at ${at}` : "in the morning"}. It also shows on the web Notes page.`
        : ar ? `${picked.label} هتوصله على لوحته وموبايله.` : `${picked.label} gets it on their dashboard and phone.`,
  };
}

/** The request `/api/call-reminders` takes for a new note. */
export function noteCreateBody(n: NewNote, a: { clinicId: string; patientId: string; me: Who; team: TeamRow[]; source: "patient" | "treatment"; sourceNoteId: string }): Record<string, unknown> {
  const person = n.to.startsWith("uid:") ? a.team.find((p) => p.uid === n.to.slice(4)) : null;
  const recipient = n.to.startsWith("role:") ? { kind: "role", role: n.to.slice(5) } : person ? { kind: "person", uid: person.uid, name: person.name } : { kind: "person", uid: a.me.uid, name: a.me.name };
  return { clinicId: a.clinicId, action: "create", kind: n.kind, patientId: a.patientId, date: n.date, time: n.time, reason: n.reason.trim(), recipient, source: a.source, ...(a.sourceNoteId ? { sourceNoteId: a.sourceNoteId } : {}) };
}

/** Every half hour of a clinic day, for the time sheet. */
export function timeChoices(lang: Lang): Array<{ id: string; label: string }> {
  const out: Array<{ id: string; label: string }> = [];
  for (let h = 8; h <= 22; h++) for (const m of ["00", "30"]) out.push({ id: `${String(h).padStart(2, "0")}:${m}`, label: time12(`${String(h).padStart(2, "0")}:${m}`, lang) });
  return out;
}

const SURGERY_RX = /extraction|implant placement|surgery|surgical|graft|sinus lift|خلع|زرع|جراح|ترقيع|رفع الجيب/i;

/** After a finished extraction, implant, surgery or graft: offer a call for tomorrow (a note for the desk). */
export function surgeryAsk(service: string, patientName: string, gender: string, tooth: string, lang: Lang): { title: string; sub: string; reason: string } | null {
  if (!SURGERY_RX.test(service)) return null;
  const first = patientName.trim().split(/\s+/)[0] || patientName;
  const female = /^(f|female|أنثى|انثى)/i.test(gender.trim());
  const what = `${lang === "ar" ? service : service.toLowerCase()}${tooth ? ` (${tooth})` : ""}`;
  if (lang === "ar") {
    return { title: `نتصل بـ ${first} بكرة نطمن ${female ? "عليها" : "عليه"}؟`, sub: `بعد ${what}. الاستقبال ممكن يتصل، أو إنت.`, reason: `نطمن ${female ? "عليها" : "عليه"} بعد ${what}. ألم؟ نزيف؟ ورم؟` };
  }
  const him = female ? "her" : "him";
  return { title: `Call ${first} tomorrow to check on ${him}?`, sub: `After the ${what}. The desk can make the call, or you can.`, reason: `Check on ${him} after the ${what}. Pain? Bleeding? Swelling?` };
}

// --- Me → "My notes" — design/prototype/Me.dc.html (noteChips, noteRows) -------------------------

export type NoteGroup = "today" | "late" | "upcoming" | "done" | "asked";
export type MyNoteRow = DueRow & { id: string };

const GROUP_WORD: Record<NoteGroup, [string, string]> = {
  today: ["Today", "النهارده"],
  late: ["Late", "متأخرة"],
  upcoming: ["Upcoming", "جاية"],
  done: ["Done", "خلصت"],
  asked: ["I asked others", "طلبتها من غيري"],
};

/** When a note that is not due today reads: "Tomorrow", else its short day. */
function dayWord(r: CallReminder, todayYmd: string, lang: Lang): string {
  if (daysBetween(todayYmd, r.date) === 1) return lang === "ar" ? "بكرة" : "Tomorrow";
  return dayShort(r.date, lang);
}

/**
 * My notes, in the prototype's five groups. `open` is every open note of the clinic, `closed` the
 * ones handled lately; whose they are is the website's `isMine`. "I asked others" are open notes I
 * wrote for someone else.
 */
export function myNotes(open: CallReminder[], closed: CallReminder[], me: NoteViewer, todayYmd: string, group: NoteGroup, lang: Lang): { chips: Array<{ id: NoteGroup; label: string; on: boolean; late: boolean }>; rows: MyNoteRow[] } {
  const ar = lang === "ar";
  const mine = open.filter((r) => r.status === "open" && isMine(r, me));
  const lists: Record<NoteGroup, CallReminder[]> = {
    today: sortForCard(mine.filter((r) => r.date === todayYmd), 0),
    late: sortForCard(mine.filter((r) => r.date < todayYmd), 0),
    upcoming: mine.filter((r) => r.date > todayYmd).sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? "").localeCompare(b.time ?? "")),
    done: closed.filter((r) => r.status !== "open" && isMine(r, me)).sort((a, b) => (b.handledAtMs ?? 0) - (a.handledAtMs ?? 0)),
    asked: open.filter((r) => r.status === "open" && !isMine(r, me) && !!me.uid && r.createdBy.uid === me.uid).sort((a, b) => a.date.localeCompare(b.date)),
  };
  const ended: Record<string, [string, string]> = { done: ["Done", "تمت"], rescheduled: ["Moved", "اتنقلت"], booked: ["Booked", "اتحجز"] };
  const rows = lists[group].map((r): MyNoteRow => {
    const base = dueRowView(r, me, todayYmd, lang);
    if (r.status !== "open") {
      const word = ended[r.status] ?? ended.done;
      return { ...base, id: r.id, late: false, when: ar ? word[1] : word[0], whenInk: "#64748B", iconBg: "#F1F5F9", iconInk: "#64748B" };
    }
    if (r.date > todayYmd) return { ...base, id: r.id, when: dayWord(r, todayYmd, lang) };
    return { ...base, id: r.id };
  });
  const chips = (Object.keys(GROUP_WORD) as NoteGroup[])
    .filter((id) => id === "today" || lists[id].length > 0 || id === group)
    .map((id) => ({ id, label: `${GROUP_WORD[id][ar ? 1 : 0]} ${lists[id].length}`, on: id === group, late: id === "late" && lists[id].length > 0 }));
  return { chips, rows };
}

/** How a closed note ended, for its sheet; empty for an open one. */
export function closedText(r: CallReminder, lang: Lang): string {
  if (r.status === "open") return "";
  const ar = lang === "ar";
  const by = r.handledBy?.name ? (ar ? ` بواسطة ${r.handledBy.name}` : ` by ${r.handledBy.name}`) : "";
  const said = r.note?.trim() ? ` · “${r.note.trim()}”` : "";
  if (r.status === "rescheduled") return `${ar ? "اتنقلت ليوم تاني" : "Moved to another day"}${by}${said}`;
  if (r.status === "booked") return `${ar ? "اتحجز" : "Booked"}${by}${said}`;
  return `${ar ? "تمت" : "Done"}${by}${said}`;
}

/** "Call again later": the day button and the save button. */
export function againView(day: string | null, todayYmd: string, lang: Lang): { daySub: string; dayLabel: string; canSave: boolean; saveLabel: string } {
  const ar = lang === "ar";
  if (!day) return { daySub: ar ? "اليوم" : "DAY", dayLabel: ar ? "اختار يوم" : "Pick a day", canSave: false, saveLabel: ar ? "اختار يوم الأول" : "Pick a day first" };
  const d = daysBetween(todayYmd, day);
  const daySub = ar ? (d === 0 ? "النهارده" : d === 1 ? "بكرة" : `بعد ${d} يوم`) : d === 0 ? "TODAY" : d === 1 ? "TOMORROW" : `IN ${d} DAYS`;
  return { daySub, dayLabel: dayShort(day, lang), canSave: true, saveLabel: ar ? `انقلها ليوم ${dayShort(day, lang)}` : `Move to ${dayShort(day, lang)}` };
}

/** The website's "again": this note closes as moved, and a new one opens on the day picked. */
export function againBody(clinicId: string, r: CallReminder, date: string, said: string): Record<string, unknown> {
  return { clinicId, action: "reschedule", id: r.id, date, time: null, note: said.trim() };
}

/**
 * "Ask the desk to book": a dentist cannot book from the phone, so the desk gets a reminder for
 * today to book this patient, and this note is closed saying so.
 */
export function askDesk(clinicId: string, r: CallReminder, todayYmd: string, lang: Lang): { create: Record<string, unknown> & { reason: string }; done: Record<string, unknown> & { note: string }; toast: string } {
  const ar = lang === "ar";
  const reason = `${ar ? `احجز ميعاد لـ ${r.patientName}.` : `Book a visit for ${r.patientName}.`} ${r.reason}`.trim().slice(0, REASON_MAX);
  return {
    create: { clinicId, action: "create", kind: "reminder", patientId: r.patientId, date: todayYmd, time: null, reason, recipient: { kind: "role", role: "Receptionist" }, source: "patient" },
    done: { clinicId, action: "done", id: r.id, note: ar ? "اتطلب من الاستقبال يحجز." : "Asked the desk to book." },
    toast: ar ? `راحت للاستقبال · هيحجزوا لـ ${r.patientName}` : `Sent to the desk · they will book ${r.patientName}`,
  };
}
