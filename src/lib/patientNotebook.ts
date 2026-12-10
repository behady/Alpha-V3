/**
 * The patient notebook (W10): one shared notebook per patient of short signed entries — who wrote
 * it, as what, and when. Read live by the Notes tab (and the dentist app later); written only by
 * /api/patients/notebook, which signs each entry with the caller's name and role from the server.
 * Entries are never edited. "Hide" keeps the entry for the record and takes it off every list.
 *
 * Pure and browser-safe: the server route and the Notes tab share these rules.
 */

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
