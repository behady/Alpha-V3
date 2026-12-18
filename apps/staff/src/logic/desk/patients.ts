/**
 * The desk app's Patients page (desk part 5), pure: the list and its five chips, the tags on each
 * row, the patient card's lines, and the New patient form's checks.
 *
 * Prototype: apps/staff/design/desk-prototype/Patients.dc.html.
 */
import { patientMatchesSearch } from "@/lib/flexibleSearch";
import { normalizeAppointmentStatus } from "@/lib/appointmentStages";
import { buildE164FromCountryCode, DEFAULT_COUNTRY_CODE } from "@/lib/phoneNumber";

import type { Row } from "../access";

type Lang = "en" | "ar";

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export type ChipId = "all" | "today" | "owes" | "ins" | "new";
export const CHIPS: Array<{ id: ChipId; en: string; ar: string }> = [
  { id: "all", en: "All", ar: "الكل" },
  { id: "today", en: "Today", ar: "النهارده" },
  { id: "owes", en: "Owes money", ar: "عليه فلوس" },
  { id: "ins", en: "Insurance", ar: "تأمين" },
  { id: "new", en: "New this week", ar: "جديد الأسبوع ده" },
];

/** What the list knows about one patient. `owes` is null when the desk may not see money. */
export type ListPatient = {
  id: string;
  name: string;
  phone: string;
  alerts: string[];
  fileId: string;
  createdMs: number;
  insured: boolean;
};

export type Facts = {
  /** patientId → the time of today's first booking ("10:30 AM"), only bookings still on. */
  today: Map<string, string>;
  /** patientId → what they owe; an empty map when it could not be read. */
  owes: Map<string, number>;
  nowMs: number;
};

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function inChip(p: ListPatient, chip: ChipId, f: Facts): boolean {
  switch (chip) {
    case "today":
      return f.today.has(p.id);
    case "owes":
      return (f.owes.get(p.id) ?? 0) > 0;
    case "ins":
      return p.insured;
    case "new":
      return p.createdMs > 0 && f.nowMs - p.createdMs < WEEK_MS;
    default:
      return true;
  }
}

/** Name or phone as the website's search reads them, or the file number ("1043", "PT-1043"). */
export function matches(p: ListPatient, q: string): boolean {
  const query = q.trim();
  if (!query) return true;
  if (patientMatchesSearch(query, p.name, p.phone)) return true;
  const file = p.fileId.toLowerCase();
  const want = query.toLowerCase().replace(/\s+/g, "");
  return !!file && (file === want || file.replace(/^pt-?/, "") === want.replace(/^pt-?/, ""));
}

export type Tag = { text: string; bg: string; ink: string };

export function tagsOf(p: ListPatient, f: Facts, lang: Lang, fmt: (n: number) => string): Tag[] {
  const a = lang === "ar";
  const tags: Tag[] = [];
  if (p.alerts.length) tags.push({ text: `! ${p.alerts[0]}`, bg: "#FEE2E2", ink: "#B91C1C" });
  const owes = f.owes.get(p.id) ?? 0;
  if (owes > 0) tags.push({ text: a ? `عليه ${fmt(owes)}` : `Owes ${fmt(owes)}`, bg: "#FEF3C7", ink: "#92400E" });
  const at = f.today.get(p.id);
  if (at) tags.push({ text: a ? `النهارده ${at}` : `Today ${at}`, bg: "#DCFCE7", ink: "#166534" });
  if (p.insured) tags.push({ text: a ? "تأمين" : "Insurance", bg: "#F1F5F9", ink: "#334155" });
  if (p.createdMs > 0 && f.nowMs - p.createdMs < WEEK_MS) tags.push({ text: a ? "جديد" : "New this week", bg: "#F1F5F9", ink: "#334155" });
  return tags;
}

/** The rows shown: chip, then search. Today's patients by their time; the rest as the book orders them. */
export function shownPatients(all: readonly ListPatient[], chip: ChipId, q: string, f: Facts, timeOf: (s: string) => number): ListPatient[] {
  const rows = all.filter((p) => inChip(p, chip, f) && matches(p, q));
  if (chip === "today") rows.sort((x, y) => timeOf(f.today.get(x.id) || "") - timeOf(f.today.get(y.id) || ""));
  if (chip === "owes") rows.sort((x, y) => (f.owes.get(y.id) ?? 0) - (f.owes.get(x.id) ?? 0));
  return rows;
}

export function chipCount(all: readonly ListPatient[], chip: ChipId, f: Facts): number {
  let n = 0;
  for (const p of all) if (inChip(p, chip, f)) n += 1;
  return n;
}

/** "120 patients · 9 booked today". */
export function headLine(total: number, bookedToday: number, lang: Lang): string {
  if (lang === "ar") return `${total} مريض · ${bookedToday} حاجز النهارده`;
  return `${total} ${total === 1 ? "patient" : "patients"} · ${bookedToday} booked today`;
}

/** Bookings still on today, by patient: the first one's time. Cancelled and no-shows are not "today". */
export function todayMap(rows: readonly Row[], timeOf: (s: string) => number): Map<string, string> {
  const out = new Map<string, { t: number; s: string }>();
  for (const r of rows) {
    const id = str(r.patientId);
    if (!id) continue;
    const st = normalizeAppointmentStatus(str(r.status));
    if (st === "Cancelled" || st === "No Show" || st === "Rescheduled") continue;
    const s = str(r.time);
    const t = timeOf(s);
    const was = out.get(id);
    if (!was || t < was.t) out.set(id, { t, s });
  }
  return new Map([...out].map(([k, v]) => [k, v.s]));
}

/** The dues list (GET /api/finance/dues-followup) as patientId → what is left in all. */
export function owesMap(patients: unknown): Map<string, number> {
  const out = new Map<string, number>();
  if (!Array.isArray(patients)) return out;
  for (const p of patients) {
    if (!p || typeof p !== "object") continue;
    const row = p as { patientId?: unknown; items?: unknown };
    const id = str(row.patientId);
    if (!id || !Array.isArray(row.items)) continue;
    let left = 0;
    for (const it of row.items) left += Number((it as { left?: unknown })?.left) || 0;
    if (left > 0) out.set(id, Math.round(left * 100) / 100);
  }
  return out;
}

/** The card's "Next visit": the nearest booking from today on that is still on. */
export function nextVisit(bookings: readonly Row[], today: string, timeOf: (s: string) => number): Row | null {
  const ahead = bookings
    .filter((b) => {
      const st = normalizeAppointmentStatus(str(b.status));
      return str(b.date) >= today && st !== "Cancelled" && st !== "No Show" && st !== "Rescheduled" && st !== "Completed";
    })
    .sort((x, y) => str(x.date).localeCompare(str(y.date)) || timeOf(str(x.time)) - timeOf(str(y.time)));
  return ahead[0] ?? null;
}

/** wa.me wants digits only: "+20 100 …" → "20100…". A number the clinic saved without its code gets +20. */
export function waDigits(phone: string): string {
  const e164 = buildE164FromCountryCode(DEFAULT_COUNTRY_CODE, phone);
  return (e164 || phone).replace(/\D/g, "");
}

// --- New patient -------------------------------------------------------------------------------

export type NewForm = {
  name: string;
  phone: string;
  gender: "Male" | "Female" | "";
  birthYear: string;
  referral: string;
  payerId: string;
  memberNumber: string;
};

export const EMPTY_FORM: NewForm = { name: "", phone: "", gender: "", birthYear: "", referral: "", payerId: "", memberNumber: "" };

/** Someone already on this mobile, by its digits with the country code. */
export function sameNumber(book: readonly { id: string; name: string; phone: string }[], phone: string): { id: string; name: string } | null {
  const want = buildE164FromCountryCode(DEFAULT_COUNTRY_CODE, phone);
  if (!want || want.replace(/\D/g, "").length < 10) return null;
  for (const p of book) {
    if (!p.phone) continue;
    const have = buildE164FromCountryCode(DEFAULT_COUNTRY_CODE, p.phone);
    if (have && have === want) return { id: p.id, name: p.name };
  }
  return null;
}

/** The first thing missing, in words; "" when the form can be saved. */
export function formProblem(f: NewForm, thisYear: number, lang: Lang): string {
  const a = lang === "ar";
  if (!f.name.trim()) return a ? "اكتب اسم المريض." : "Type the patient's name.";
  if (!buildE164FromCountryCode(DEFAULT_COUNTRY_CODE, f.phone) || f.phone.replace(/\D/g, "").length < 8) return a ? "اكتب رقم الموبايل." : "Type the mobile number.";
  if (f.birthYear.trim()) {
    const y = Number(f.birthYear.trim());
    if (!Number.isInteger(y) || y < thisYear - 120 || y > thisYear) return a ? "سنة الميلاد مش مظبوطة." : "That birth year does not look right.";
  }
  return "";
}

/** The body for POST /api/patients/create. Gender: none picked is "Male", the website form's start. */
export function createBody(clinicId: string, f: NewForm, requestKey: string, allowDuplicate: boolean): Record<string, unknown> {
  return {
    clinicId,
    name: f.name.trim(),
    phone: f.phone.trim(),
    gender: f.gender === "Female" ? "Female" : "Male",
    ...(f.birthYear.trim() ? { birthYear: Number(f.birthYear.trim()) } : {}),
    referral: f.referral,
    ...(f.payerId ? { payerId: f.payerId, memberNumber: f.memberNumber.trim() } : {}),
    allowDuplicate,
    requestKey,
  };
}

/** The file number the form shows before saving: the counter's next, as the server will give it. */
export function nextFileId(counter: unknown): string {
  const last = Number(counter);
  return `PT-${Number.isFinite(last) && last > 0 ? last + 1 : 1000}`;
}
