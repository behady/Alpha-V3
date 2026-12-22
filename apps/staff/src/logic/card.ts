/**
 * What a booking's card says beside the name: reception's tags, the visit note folded to its newest
 * line, and the colours of a row. Words and colours are the approved prototype's
 * (design/prototype/Main.dc.html: tagList, note, DOT, the time tile).
 */
import { linesOf, SYSTEM_ROLE, type NoteLine } from "@/lib/noteLines";
import { normalizePatientKind, normalizeWorkKind, patientKindLabel, workKindLabel } from "@/lib/visitKind";

import { localYmd, time12, type Lang } from "./format";
import { movedFrom, type Row, type Stage } from "./today";

const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];

/** `money` tags (a balance) are tinted yellow in the prototype. */
export type Tag = { label: string; kind: "plain" | "money" };

/** Reception's two answers, then "Moved from …" — the order the prototype lists them in. */
export function tagsOf(row: Row, lang: Lang): Tag[] {
  const out: Tag[] = [];
  const patient = normalizePatientKind(row.patientKind);
  if (patient) out.push({ label: patientKindLabel(patient, lang), kind: "plain" });
  const work = normalizeWorkKind(row.workKind);
  if (work) out.push({ label: workKindLabel(work, lang), kind: "plain" });
  const moved = movedFrom(row, lang);
  if (moved) out.push({ label: moved, kind: "plain" });
  return out;
}

/**
 * The booking's tags with the patient's own around them, in the prototype's order: who pays for the
 * patient's treatments first, what the patient still owes last. `balance` is the website's figure
 * (`/api/patients/money`); null when it is not known or this dentist may not see it.
 */
export function withPatientTags(tags: Tag[], insurers: string[], balance: number | null, lang: Lang): Tag[] {
  const out: Tag[] = Array.from(new Set(insurers.filter(Boolean))).map((label) => ({ label, kind: "plain" }));
  out.push(...tags);
  if (balance !== null && balance > 0) {
    // Grouped by hand: `Intl` is not on every phone.
    const figure = String(Math.round(balance)).replace(/\B(?=(\d{3})+$)/g, ",");
    out.push({ label: `${lang === "ar" ? "المتبقي" : "Balance"} ${figure}`, kind: "money" });
  }
  return out;
}

/** "today 9:10 AM" for today, "2 Dec" for this year, "15 Oct 2025" before it; "" when unknown. */
export function noteAt(ms: number, now: number, lang: Lang): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const d = new Date(ms);
  const n = new Date(now);
  if (localYmd(d) === localYmd(n)) {
    const hhmm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    return `${lang === "ar" ? "اليوم" : "today"} ${time12(hhmm, lang)}`;
  }
  const day = `${d.getDate()} ${(lang === "ar" ? MONTHS_AR : MONTHS_EN)[d.getMonth()]}`;
  return d.getFullYear() === n.getFullYear() ? day : `${day} ${d.getFullYear()}`;
}

function signedBy(line: NoteLine, lang: Lang): string {
  if (line.kind === "system" || line.role === SYSTEM_ROLE) return lang === "ar" ? "النظام" : "System";
  const name = line.name.trim();
  if (!name) return "";
  return line.role === "Receptionist" ? `${name} ${lang === "ar" ? "(الاستقبال)" : "(desk)"}` : name;
}

export type NoteView = {
  empty: boolean;
  /** More than one line, or one long enough to be cut at two rows. */
  canExpand: boolean;
  /** Folded: each line is cut at two rows. */
  clamp: boolean;
  moreLabel: string;
  /** `mine`: the signed-in person wrote it, so they may change or delete it. */
  shown: Array<{ id: string; text: string; sub: string; mine: boolean }>;
};

/** A note longer than this is cut when folded (prototype: 70 characters). */
const LONG_NOTE = 70;

export function noteView(row: Row, open: boolean, now: number, lang: Lang, uid?: string | null): NoteView {
  const all = linesOf(row).slice().reverse(); // newest first
  // Folded: the newest line a person wrote; a line the system wrote leads only when it is all there is.
  const headline = all.find((l) => l.kind !== "system" && l.role !== SYSTEM_ROLE) ?? all[0];
  const canExpand = all.length > 1 || (all.length === 1 && all[0].text.length > LONG_NOTE);
  const more = all.length > 1 ? (lang === "ar" ? `${all.length - 1} أخرى` : `+${all.length - 1} more`) : lang === "ar" ? "المزيد" : "More";
  return {
    empty: all.length === 0,
    canExpand,
    clamp: !open,
    moreLabel: open ? (lang === "ar" ? "أقل" : "Less") : more,
    shown: (open ? all : (headline ? [headline] : [])).map((line) => {
      const parts = [signedBy(line, lang), noteAt(line.at, now, lang)].filter(Boolean);
      // The server's own rule (lib/noteLines canChangeLine): a signed line, by this person.
      return { id: line.id, text: line.text, sub: parts.length ? `— ${parts.join(" · ")}` : "", mine: !!uid && !line.kind && line.uid === uid };
    }),
  };
}

const DOT: Record<Stage, string> = {
  booked: "#94A3B8",
  waiting: "#F59E0B",
  late: "#EA580C",
  chair: "#2563EB",
  leaving: "#16A34A",
  done: "#16A34A",
  noShow: "#94A3B8",
};

/** The status dot alone (the big card's chip uses it too). */
export function dotOf(stage: Stage): string {
  return DOT[stage];
}

/** A list row: the first one still open has the yellow time tile, the rest pale yellow, finished ones grey. */
export function itemLook(stage: Stage, firstOpen: boolean): { timeBg: string; timeInk: string; dot: string; opacity: number } {
  if (isFinished(stage)) return { timeBg: "#F1F5F9", timeInk: "#64748B", dot: DOT[stage], opacity: 0.6 };
  return { timeBg: firstOpen ? "#FACC15" : "#FEF3C7", timeInk: "#1A1206", dot: DOT[stage], opacity: 1 };
}

export function isFinished(stage: Stage): boolean {
  return stage === "done" || stage === "leaving" || stage === "noShow";
}

/** "Dr Ali Samir" → "AS". The title is not part of the name. */
export function initialsOf(name: string): string {
  return name
    .trim()
    .replace(/^(dr\.?|د\.?)\s+/i, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join("");
}
