import { Note, RelatedAppointment } from "./types";
import { buildSchedule, lineVisitIndexes, shownOption, type Lang } from "@/lib/plansV2";
import { NOT_BOOKED_WORDS, bookedWords, planVisitWords, type PlanDoc, type UpcomingVisit } from "@/lib/planBooking";
import { teethLabel, type ToothNumbering } from "@/lib/toothNumbering";

/**
 * How the services in a patient's clinical note are arranged.
 *
 * These are display preferences, held per user (see UIContext), with one exception: manual order
 * is stored on the notes themselves, because a hand-arranged treatment sequence is something the
 * whole clinic needs to see the same way. See `Note.sortIndex`.
 */
export type ClinicalNoteSort = "newest" | "oldest" | "manual";
export type ClinicalNoteGrouping = "flat" | "visit";
export type ClinicalNoteDensity = "detailed" | "compact";

export const CLINICAL_NOTE_SORTS: ClinicalNoteSort[] = ["newest", "oldest", "manual"];
export const CLINICAL_NOTE_GROUPINGS: ClinicalNoteGrouping[] = ["flat", "visit"];
export const CLINICAL_NOTE_DENSITIES: ClinicalNoteDensity[] = ["detailed", "compact"];

export function isClinicalNoteSort(v: unknown): v is ClinicalNoteSort {
  return typeof v === "string" && (CLINICAL_NOTE_SORTS as string[]).includes(v);
}
export function isClinicalNoteGrouping(v: unknown): v is ClinicalNoteGrouping {
  return typeof v === "string" && (CLINICAL_NOTE_GROUPINGS as string[]).includes(v);
}
export function isClinicalNoteDensity(v: unknown): v is ClinicalNoteDensity {
  return typeof v === "string" && (CLINICAL_NOTE_DENSITIES as string[]).includes(v);
}

/**
 * The moment a note sits at on the timeline.
 *
 * The treatment date the user chose always wins over when it was typed in — a procedure backdated
 * to correct a late entry belongs at its real place in the history, not at today. createdAt is the
 * fallback for a note with no date at all.
 */
export function noteDateKey(note: Note): number {
  const chosen = note.date ? new Date(`${note.date}T00:00:00`).getTime() : NaN;
  if (!Number.isNaN(chosen)) return chosen;
  return note.createdAt?.toMillis?.() ?? 0;
}

function createdKey(note: Note): number {
  return note.createdAt?.toMillis?.() ?? 0;
}

/**
 * A note's manual position.
 *
 * Notes saved before manual order was ever used have no sortIndex. Rather than dumping them all at
 * position 0 — where they would pile up in arbitrary order above everything deliberately arranged —
 * they fall to the end, still in date order among themselves.
 */
function manualKey(note: Note): number {
  return typeof note.sortIndex === "number" && Number.isFinite(note.sortIndex)
    ? note.sortIndex
    : Number.MAX_SAFE_INTEGER;
}

/** Order a flat list of services. Never mutates the input. */
export function sortNotes(notes: Note[], mode: ClinicalNoteSort): Note[] {
  const list = [...notes];

  if (mode === "manual") {
    return list.sort((a, b) => {
      const keyA = manualKey(a);
      const keyB = manualKey(b);
      if (keyA !== keyB) return keyA - keyB;
      // Two un-arranged notes: newest first, matching the default view they came from.
      const dateDiff = noteDateKey(b) - noteDateKey(a);
      return dateDiff !== 0 ? dateDiff : createdKey(b) - createdKey(a);
    });
  }

  const direction = mode === "oldest" ? 1 : -1;
  return list.sort((a, b) => {
    const dateDiff = (noteDateKey(a) - noteDateKey(b)) * direction;
    if (dateDiff !== 0) return dateDiff;
    // Same day: fall back to entry order, in the same direction.
    return (createdKey(a) - createdKey(b)) * direction;
  });
}

export interface NoteGroup {
  /** Stable React key. The literal "__general__" for services attached to no appointment. */
  key: string;
  appointment: RelatedAppointment | null;
  notes: Note[];
  /** Timeline position of the group as a whole, used to order groups against each other. */
  dateKey: number;
}

export const GENERAL_GROUP_KEY = "__general__";

/**
 * Cluster services under the visit they were performed at.
 *
 * A service whose appointmentId points at an appointment that no longer exists (deleted, or moved
 * to another patient) still has to appear somewhere — losing a billed procedure from the screen
 * because its appointment was tidied up would be the worst possible failure here. Those fall into
 * the general group alongside services that were never tied to a visit.
 */
export function groupNotesByVisit(
  notes: Note[],
  appointments: RelatedAppointment[],
  mode: ClinicalNoteSort
): NoteGroup[] {
  const appointmentById = new Map(appointments.map((a) => [a.id, a]));
  const groups = new Map<string, NoteGroup>();

  for (const note of sortNotes(notes, mode)) {
    const apptId = note.appointmentId || "";
    const appointment = apptId ? appointmentById.get(apptId) ?? null : null;
    const key = appointment ? appointment.id : GENERAL_GROUP_KEY;

    const existing = groups.get(key);
    if (existing) {
      existing.notes.push(note);
      continue;
    }

    const apptDate = appointment?.date ? new Date(`${appointment.date}T00:00:00`).getTime() : NaN;
    groups.set(key, {
      key,
      appointment,
      notes: [note],
      dateKey: Number.isNaN(apptDate) ? noteDateKey(note) : apptDate,
    });
  }

  const ordered = Array.from(groups.values());

  if (mode === "manual") {
    // Groups follow the manual order of their first service, so dragging a service to the top
    // carries its visit with it rather than leaving the group behind.
    return ordered;
  }

  const direction = mode === "oldest" ? 1 : -1;
  return ordered.sort((a, b) => {
    // The loose "general" bucket has no date of its own and always sits last, whichever way the
    // timeline runs — it is a holding area, not a point in the patient's history.
    if (a.key === GENERAL_GROUP_KEY) return 1;
    if (b.key === GENERAL_GROUP_KEY) return -1;
    return (a.dateKey - b.dateKey) * direction;
  });
}

/**
 * The sortIndex values to persist after a drag.
 *
 * Returns only the notes whose index actually changes, so a drag writes two or three documents
 * instead of rewriting the patient's entire history on every nudge.
 */
export function reorderedIndexes(ordered: Note[]): { id: string; sortIndex: number }[] {
  const changes: { id: string; sortIndex: number }[] = [];
  ordered.forEach((note, index) => {
    if (note.sortIndex !== index) changes.push({ id: note.id, sortIndex: index });
  });
  return changes;
}

/** Move an item within a list. Returns a new array; out-of-range indexes are a no-op. */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = [...list];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/* ------------------------------------------------------------------------------------------------
 * Search and filter chips (dentist web part 9, W6). View-only: nothing here is saved. With no filter
 * the list handed in is handed back unchanged, so sort, groups and manual order are exactly today's.
 * ---------------------------------------------------------------------------------------------- */

export type NoteFilter = {
  /** Words to find in the service, tooth, dentist, note text or insurer. */
  q: string;
  /** Planned / Ongoing / Completed; empty = all. A note with no status counts as Planned. */
  statuses: string[];
  /** Payer ids; empty = all. */
  insurers: string[];
};

export const NO_NOTE_FILTER: NoteFilter = { q: "", statuses: [], insurers: [] };

export const NOTE_STATUS_CHIPS = ["Planned", "Ongoing", "Completed"] as const;

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

/**
 * Text folded for searching: lower case, Arabic letter forms joined (أ إ آ ٱ → ا, ة → ه, ى → ي,
 * ؤ → و, ئ → ي), diacritics and tatweel dropped, Arabic digits as Western, spaces collapsed.
 */
export function foldSearch(text: unknown): string {
  let s = String(text ?? "").toLowerCase();
  s = s.replace(/[\u064B-\u065F\u0670\u0640]/g, "");
  s = s.replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/ؤ/g, "و").replace(/ئ/g, "ي");
  // A Persian keyboard types its own ye and kaf; they read the same.
  s = s.replace(/ی/g, "ي").replace(/ک/g, "ك");
  s = s.replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d))).replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)));
  return s.replace(/\s+/g, " ").trim();
}

export function isFiltering(f: NoteFilter): boolean {
  return !!foldSearch(f.q) || f.statuses.length > 0 || f.insurers.length > 0;
}

function noteHaystack(note: Note, extra = ""): string {
  const procs = Array.isArray(note.procedures) ? note.procedures.join(" ") : "";
  return foldSearch(
    [note.procedure, procs, note.serviceName, note.tooth, note.doctor, note.note, note.title, note.payerName, extra].filter(Boolean).join(" "),
  );
}

/**
 * The notes that pass the filter, in the order given. No filter → the same array (not a copy).
 * `extraText` adds what the screen shows but the note does not store (a Palmer tooth label).
 */
export function filterNotes(notes: Note[], f: NoteFilter, extraText?: (note: Note) => string): Note[] {
  if (!isFiltering(f)) return notes;
  const words = foldSearch(f.q).split(" ").filter(Boolean);
  const statuses = new Set(f.statuses);
  const insurers = new Set(f.insurers);
  return notes.filter((note) => {
    if (statuses.size && !statuses.has(note.status || "Planned")) return false;
    if (insurers.size && !insurers.has(String(note.payerId || ""))) return false;
    if (!words.length) return true;
    const hay = noteHaystack(note, extraText ? extraText(note) : "");
    return words.every((w) => hay.includes(w));
  });
}

/**
 * The tooth label a Palmer clinic sees (16 → "UR6"), for `filterNotes`' extra text. International
 * adds nothing (undefined), so its search is exactly what it was.
 */
export function palmerToothText(numbering: ToothNumbering): ((note: Note) => string) | undefined {
  if (numbering !== "palmer") return undefined;
  return (note) => teethLabel(String(note.tooth ?? ""), numbering);
}

/** One chip per insurer the notes are charged to (the patient's own payments left out), most used first. */
export function insurerChips(notes: readonly Note[]): Array<{ id: string; name: string; count: number }> {
  const by = new Map<string, { id: string; name: string; count: number }>();
  for (const note of notes) {
    const id = String(note.payerId || "");
    if (!id || id === "private") continue;
    const had = by.get(id);
    if (had) had.count += 1;
    else by.set(id, { id, name: String(note.payerName || id), count: 1 });
  }
  return [...by.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/**
 * The chip on a card that came from a plan job: 'Plan "Upper" · Visit 3' — the PLAN visit the job's
 * visit falls on. A plan deleted since, or a line removed, still reads (its own visit number).
 * Notes with no plan fields (every old note) get none.
 */
export function notePlanChip(note: Note, plans: readonly PlanDoc[], lang: Lang): string | null {
  return planChipMaker(plans, lang)(note);
}

/**
 * The chip for many notes: each plan's visit schedule is built once (per option) and reused, not
 * once per card.
 */
export function planChipMaker(plans: readonly PlanDoc[], lang: Lang): (note: Note) => string | null {
  const byId = new Map(plans.map((p) => [p.id, p] as const));
  const visitsOf = new Map<string, Map<string, number[]> | null>();
  return (note) => {
    const planId = typeof note.planId === "string" ? note.planId : "";
    if (!planId) return null;
    const own = Number(note.planVisit);
    const visit = Number.isInteger(own) && own >= 1 ? own : 1;
    const doc = byId.get(planId);
    if (!doc) return planVisitWords("", visit, lang);
    const option = doc.plan.options.find((o) => o.id === note.planOptionId) || shownOption(doc.plan);
    const key = `${planId}|${option?.id ?? ""}`;
    if (!visitsOf.has(key)) visitsOf.set(key, option ? lineVisitIndexes(buildSchedule(option, doc.plan.dentistId)) : null);
    const at = visitsOf.get(key)?.get(String(note.planLineId || ""))?.[visit - 1];
    return planVisitWords(doc.plan.title, at === undefined ? visit : at + 1, lang);
  };
}

/** One "Coming up" row: 'Plan "Upper" · Visit 2 · not booked yet' / '… · Booked · Mon 14 Dec'. */
export function comingUpWords(v: UpcomingVisit, lang: Lang): string {
  const tail = v.booked ? bookedWords(v.booked.date, lang) : NOT_BOOKED_WORDS[lang];
  return `${planVisitWords(v.title, v.visit, lang)} · ${tail}`;
}
