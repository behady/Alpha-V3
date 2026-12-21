/**
 * The Patients tab — design/prototype/Patients.dc.html: what a row says, who a search finds, and
 * whose patients are "mine" (today, tomorrow, lately). The matching is the website's own
 * (`patientMatchesSearch`): Arabic letter forms fold together and "0155" finds "+20155…".
 */
import { isMine, type DentistIdentity } from "@/lib/dentistHome";
import { patientMatchesSearch } from "@/lib/flexibleSearch";
import { pickPatientPhone } from "@/lib/patientPhone";

import { dayMonth, time12, type Lang } from "./format";
import { stageOf, type Row } from "./today";

/** What the app keeps of a patient for a list: enough to find, name and warn. */
export type PatientLite = { id: string; name: string; phone: string; alerts: string[] };

const HEALTHY = "None (Healthy)";

/**
 * The red lines: the allergy box, then each condition the desk ticked. The website's own rule for
 * "has alerts" (allergies, or a medical history that is not "None (Healthy)").
 */
export function alertsOf(data: Row | null | undefined, lang: Lang): string[] {
  if (!data) return [];
  const out: string[] = [];
  const allergies = typeof data.allergies === "string" ? data.allergies.trim() : "";
  if (allergies) out.push(lang === "ar" ? `حساسية: ${allergies}` : `Allergy: ${allergies}`);
  const history = typeof data.medicalHistory === "string" ? data.medicalHistory.trim() : "";
  if (history && history !== HEALTHY) for (const part of history.split(", ")) if (part.trim()) out.push(part.trim());
  return out;
}

/** The two boxes the website's "Edit patient" has: allergies, and the medical history as one line. */
export type MedicalForm = { allergies: string; history: string };
const MEDICAL_MAX = 500;
const tidy = (v: unknown): string => (typeof v === "string" ? v.trim().slice(0, MEDICAL_MAX) : "");

export function medicalForm(data: Row | null | undefined): MedicalForm {
  const history = tidy(data?.medicalHistory);
  return { allergies: tidy(data?.allergies), history: history === HEALTHY ? "" : history };
}

/**
 * What a save writes, as the website writes it: both boxes and who wrote them. `null` when nothing
 * changed — a save that changes nothing must not put this person's name on somebody else's words.
 */
export function medicalPatch(before: Row | null | undefined, form: MedicalForm, by: string, nowIso: string): { allergies: string; medicalHistory: string; medicalNotesBy: string; medicalNotesAt: string } | null {
  const was = medicalForm(before);
  const next = { allergies: tidy(form.allergies), history: tidy(form.history) };
  if (was.allergies === next.allergies && was.history === next.history) return null;
  return { allergies: next.allergies, medicalHistory: next.history, medicalNotesBy: by, medicalNotesAt: nowIso };
}

export function patientFromDoc(id: string, data: Row | null | undefined, lang: Lang): PatientLite {
  const name = data && typeof data.name === "string" ? data.name.trim() : "";
  return { id, name, phone: pickPatientPhone(data), alerts: alertsOf(data, lang) };
}

/**
 * An Egyptian mobile as people say it ("0100 245 7781"); any other number as it was saved. In an
 * Arabic line it is wrapped so its digits keep their order.
 */
export function phoneShown(phone: string, lang: Lang): string {
  const raw = String(phone || "").trim();
  if (!raw) return "";
  const digits = raw.replace(/\D/g, "");
  const local = /^(\+|00)?20\d{10}$/.test(raw.replace(/[\s-]/g, "")) ? `0${digits.slice(-10)}` : /^0\d{10}$/.test(digits) && !raw.startsWith("+") ? digits : "";
  const shown = local ? `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}` : raw;
  return lang === "ar" ? `\u2066${shown}\u2069` : shown;
}

const AVATARS: Array<[string, string]> = [["#FEF3C7", "#7A5C00"], ["#E0E7FF", "#3730A3"], ["#DCFCE7", "#166534"], ["#FCE7F3", "#9D174D"], ["#E0F2FE", "#075985"]];

/** Prototype: the first letters of the first two words, and a colour picked by the name's length. */
export function avatarOf(name: string): { initials: string; bg: string; ink: string } {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  const [bg, ink] = AVATARS[String(name || "").length % AVATARS.length];
  return { initials: words.length ? words.slice(0, 2).map((w) => [...w][0]).join("").toUpperCase() : "?", bg, ink };
}

/** Everyone the search finds, in the book's own order (by name). Nothing typed finds everyone. */
export function searchBook(book: PatientLite[], query: string): PatientLite[] {
  if (!query.trim()) return book;
  return book.filter((p) => patientMatchesSearch(query, p.name, p.phone));
}

/** A phone draws a long list slowly: the first 60, and how many more there are. */
export const HITS_SHOWN = 60;
export function shownHits(hits: PatientLite[]): { rows: PatientLite[]; more: number } {
  return { rows: hits.slice(0, HITS_SHOWN), more: Math.max(0, hits.length - HITS_SHOWN) };
}

export function foundTitle(count: number, lang: Lang): string {
  if (lang === "ar") return count === 1 ? "مريض واحد" : count === 2 ? "مريضان" : `${count} مرضى`;
  return `${count} ${count === 1 ? "patient" : "patients"} found`;
}

export type MyPatient = { patientId: string; name: string; next?: string; last?: string };

const OFF = new Set(["Cancelled", "Rescheduled", "No Show"]);
const timeRank = (row: Row) => {
  const m = String(row.time || "").match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!m) return Number.POSITIVE_INFINITY;
  let h = Number(m[1]) % 12;
  if (m[3] ? m[3].toUpperCase() === "PM" : Number(m[1]) >= 12) h += 12;
  if (!m[3]) h = Number(m[1]);
  return h * 60 + Number(m[2]);
};

/**
 * Whose files this dentist is likely to want: today's bookings in time order, tomorrow's, then the
 * patients they had in the chair lately (newest first). Each patient once, in the first group that
 * has them. A booking with no patient file opens nothing, so it is left out.
 */
export function myGroups(rows: { today: Row[]; tomorrow: Row[]; recent: Row[] }, me: DentistIdentity, lang: Lang): { today: MyPatient[]; tomorrow: MyPatient[]; recent: MyPatient[] } {
  const seen = new Set<string>();
  const upcoming = (list: Row[], word: string): MyPatient[] => {
    const out: MyPatient[] = [];
    const mine = list.filter((r) => isMine(r, me) && !OFF.has(String(r.status || "")) && String(r.patientId || "")).sort((a, b) => timeRank(a) - timeRank(b));
    for (const r of mine) {
      const id = String(r.patientId);
      if (seen.has(id)) continue;
      seen.add(id);
      const time = time12(r.time, lang);
      out.push({ patientId: id, name: String(r.patientName || ""), next: time ? `${word} ${time}` : word });
    }
    return out;
  };
  const today = upcoming(rows.today, lang === "ar" ? "اليوم" : "Today");
  const tomorrow = upcoming(rows.tomorrow, lang === "ar" ? "غدًا" : "Tomorrow");
  const recent: MyPatient[] = [];
  const had = rows.recent
    .filter((r) => isMine(r, me) && String(r.patientId || "") && ["done", "leaving", "chair"].includes(stageOf(r, 0).stage))
    .sort((a, b) => (String(a.date) === String(b.date) ? timeRank(b) - timeRank(a) : String(a.date) < String(b.date) ? 1 : -1));
  for (const r of had) {
    const id = String(r.patientId);
    if (seen.has(id)) continue;
    seen.add(id);
    recent.push({ patientId: id, name: String(r.patientName || ""), last: dayMonth(String(r.date || ""), lang) });
  }
  return { today, tomorrow, recent };
}

export type PatientRow = { id: string; name: string; initials: string; avBg: string; avInk: string; sub: string; alert: string; aria: string };

/**
 * One row. `visit`: what is known of this patient's visits with me. `phoneFirst`: digits are being
 * typed, so the number leads the line (prototype). With nothing known of visits, the phone alone.
 */
export function patientRowView(p: PatientLite, visit: { next?: string; last?: string }, phoneFirst: boolean, lang: Lang): PatientRow {
  const av = avatarOf(p.name);
  const phone = phoneShown(p.phone, lang);
  const when = visit.next ? `${lang === "ar" ? "القادم" : "Next"} · ${visit.next}` : visit.last ? `${lang === "ar" ? "آخر زيارة" : "Last visit"} · ${visit.last}` : "";
  const sub = when ? (phoneFirst && phone ? `${phone} · ${when}` : when) : phone;
  const name = p.name || (lang === "ar" ? "بدون اسم" : "No name");
  return {
    id: p.id,
    name,
    initials: av.initials,
    avBg: av.bg,
    avInk: av.ink,
    sub,
    alert: p.alerts.length ? (p.alerts.length > 1 ? `${p.alerts[0]} · +${p.alerts.length - 1}` : p.alerts[0]) : "",
    aria: lang === "ar" ? `افتح ${name}` : `Open ${name}`,
  };
}
