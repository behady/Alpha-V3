/**
 * The patient notebook (W10): one shared notebook per patient of short signed entries — who wrote
 * it, as what, and when. Read live by the Notes tab (and the dentist app later); written only by
 * /api/patients/notebook, which signs each entry with the caller's name and role from the server.
 * Entries are never edited. "Hide" keeps the entry for the record and takes it off every list.
 *
 * Pure and browser-safe: the server route and the Notes tab share these rules.
 */

import { isFullAccessRole } from "@/lib/permissions";

export const PATIENT_NOTEBOOK_COLLECTION = "patient_notebook";

/** Longest entry, in characters, after trimming. */
export const NOTEBOOK_MAX_CHARS = 2000;

export type NotebookTextVerdict = { ok: true; text: string } | { ok: false; reason: "empty" | "tooLong" };

/** Trimmed text of 1..2000 characters, or why not. Anything that is not a string is empty. */
export function cleanNotebookText(raw: unknown): NotebookTextVerdict {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return { ok: false, reason: "empty" };
  if (text.length > NOTEBOOK_MAX_CHARS) return { ok: false, reason: "tooLong" };
  return { ok: true, text };
}

/* --- the Notes tab section ------------------------------------------------------------------- */

type Words = { en: string; ar: string };

export const NOTEBOOK_WORDS = {
  title: { en: "Notebook", ar: "الدفتر" },
  placeholder: { en: "Write a note for the team…", ar: "اكتب ملاحظة للفريق…" },
  add: { en: "Add", ar: "إضافة" },
  hide: { en: "Hide", ar: "إخفاء" },
  confirmHide: { en: "Hide this note? It stays in the records.", ar: "نخفي الملاحظة؟ هتفضل محفوظة في السجل." },
  empty: { en: "No notes yet.", ar: "لسه مفيش ملاحظات." },
  tooLong: { en: "A note is at most 2000 characters.", ar: "الملاحظة 2000 حرف بحد أقصى." },
  failed: { en: "Could not save. Try again.", ar: "ماتحفظتش. جرّب تاني." },
} satisfies Record<string, Words>;

/** One entry as the screen reads it. Missing fields read as empty, never as undefined text. */
export interface NotebookEntry {
  id: string;
  patientId: string;
  text: string;
  uid: string;
  name: string;
  role: string;
  /** Milliseconds of the server time it was written; null until the server has stamped it. */
  atMs: number | null;
  hidden: boolean;
}

function toMs(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return v.getTime();
  if (typeof v === "object" && typeof (v as { toMillis?: unknown }).toMillis === "function") {
    return (v as { toMillis: () => number }).toMillis();
  }
  return null;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

export function notebookEntryFrom(id: string, data: Record<string, unknown>): NotebookEntry {
  return {
    id,
    patientId: str(data.patientId),
    text: str(data.text),
    uid: str(data.uid),
    name: str(data.name),
    role: str(data.role),
    atMs: toMs(data.at),
    hidden: data.hiddenAt != null && data.hiddenAt !== false,
  };
}

/** What the list shows: hidden entries left out, newest first (one still without a time on top). */
export function visibleNewestFirst(entries: readonly NotebookEntry[]): NotebookEntry[] {
  const key = (e: NotebookEntry) => (e.atMs === null ? Number.POSITIVE_INFINITY : e.atMs);
  return entries.filter((e) => !e.hidden).sort((a, b) => key(b) - key(a));
}

/** "Hide" is offered to the writer, the Owner and an Admin — the same rule the route enforces. */
export function mayHideEntry(entry: NotebookEntry, viewer: { uid: string | null | undefined; role: string | null | undefined }): boolean {
  if (isFullAccessRole(viewer.role)) return true;
  return !!viewer.uid && !!entry.uid && entry.uid === viewer.uid;
}

const ROLE_AR: Record<string, string> = {
  Owner: "المالك",
  Admin: "مدير",
  Dentist: "طبيب",
  Receptionist: "استقبال",
  Assistant: "مساعد",
  Nurse: "تمريض",
  Hygienist: "أخصائي تنظيف",
  Accountant: "حسابات",
  Manager: "مدير عام",
  Staff: "موظف",
};

/** "Dr. Rania · Dentist · Dec 10, 2026, 11:05 AM" — who wrote it, as what, and when. */
export function notebookByline(entry: NotebookEntry, isAr: boolean): string {
  const name = entry.name || (isAr ? "غير معروف" : "Unknown");
  const role = entry.role ? (isAr ? ROLE_AR[entry.role] ?? entry.role : entry.role) : "";
  const when =
    entry.atMs === null
      ? ""
      : new Date(entry.atMs).toLocaleString(isAr ? "ar-EG" : "en-US", {
          day: "numeric",
          month: "short",
          year: "numeric",
          hour: "numeric",
          minute: "2-digit",
        });
  return [name, role, when].filter(Boolean).join(" · ");
}
