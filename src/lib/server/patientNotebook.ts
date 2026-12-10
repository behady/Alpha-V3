import { FieldValue } from "firebase-admin/firestore";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { adminDb } from "@/lib/firebaseAdmin";
import { isFullAccessRole } from "@/lib/permissions";
import { PATIENT_NOTEBOOK_COLLECTION, cleanNotebookText } from "@/lib/patientNotebook";

/**
 * Every write to `patient_notebook` (W10). The browser reads the collection live but never writes
 * it (firestore.rules holds it out of the member write grant), so the checks here are the only
 * path: the patient is this clinic's, the text is 1..2000 characters, the entry is signed with
 * the caller's own name and role, and only the writer or the Owner / an Admin may hide it.
 *
 * Nothing older is touched: this is a new collection, and the Notes tab keeps showing every note
 * it showed before.
 */

export interface NotebookActor {
  uid: string;
  name: string;
  role: string;
}

export type NotebookOutcome<T extends object = object> =
  | ({ ok: true } & T)
  | { ok: false; status: number; reason: string; error: string };

const fail = (status: number, reason: string, error: string) => ({ ok: false as const, status, reason, error });

/** A Firestore id we are willing to put in a path: present, short, no slash. */
export function cleanId(raw: unknown): string {
  const id = typeof raw === "string" ? raw.trim() : "";
  if (!id || id.length > 200 || id.includes("/") || id === "." || id === "..") return "";
  return id;
}

export async function addNotebookEntry(
  clinicId: string,
  actor: NotebookActor,
  input: { patientId: unknown; text: unknown; branchId?: unknown },
): Promise<NotebookOutcome<{ id: string }>> {
  const patientId = cleanId(input.patientId);
  if (!patientId) return fail(400, "badRequest", "patientId is required");
  const text = cleanNotebookText(input.text);
  if (!text.ok) {
    return fail(400, text.reason, text.reason === "empty" ? "Write something first." : "A note is at most 2000 characters.");
  }

  const patient = await adminClinicDoc(clinicId, "patients", patientId).get();
  if (!patient.exists) return fail(404, "notFound", "Patient not found in this clinic.");

  const branchId = cleanId(input.branchId);
  const ref = adminClinicCollection(clinicId, PATIENT_NOTEBOOK_COLLECTION).doc();
  await ref.set({
    patientId,
    text: text.text,
    uid: actor.uid,
    name: actor.name || "Staff",
    role: actor.role,
    at: FieldValue.serverTimestamp(),
    ...(branchId ? { branchId } : {}),
  });
  return { ok: true, id: ref.id };
}

export async function hideNotebookEntry(
  clinicId: string,
  actor: NotebookActor,
  rawEntryId: unknown,
): Promise<NotebookOutcome<{ alreadyHidden?: true }>> {
  const entryId = cleanId(rawEntryId);
  if (!entryId) return fail(400, "badRequest", "entryId is required");
  const ref = adminClinicDoc(clinicId, PATIENT_NOTEBOOK_COLLECTION, entryId);

  return adminDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.data();
    if (!snap.exists || !data) return fail(404, "notFound", "Note not found.");
    if (data.uid !== actor.uid && !isFullAccessRole(actor.role)) {
      return fail(403, "notYours", "Only the person who wrote this note, the Owner or an Admin can hide it.");
    }
    // Hidden once is hidden: the first who/when stays on the record.
    if (data.hiddenAt) return { ok: true as const, alreadyHidden: true as const };
    tx.update(ref, { hiddenAt: FieldValue.serverTimestamp(), hiddenBy: actor.uid, hiddenByName: actor.name || "Staff" });
    return { ok: true as const };
  });
}
