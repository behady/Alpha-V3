/**
 * Writing the clinic's history from the server. The row itself is built by lib/history (pure).
 *
 * Two writers, and the rule both keep: a history row must NEVER fail or slow the action it
 * describes.
 *
 *   addHistoryToBatch(batch | tx, input)  where the route already commits a batch or a
 *                                         transaction: the row commits with the change, or not
 *                                         at all. Building the row cannot throw past here.
 *   writeHistory(input)                   everywhere else, after the change is saved. Catches,
 *                                         reports to Sentry, and returns.
 *
 * Path: `clinic_history/{clinicId}/rows/{rowId}`, a root collection no rule matches, so the
 * browser can neither read nor write it. Reads go through /api/history (owner and admins only).
 */

import { FieldValue, type Transaction, type WriteBatch } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";
import { reportServerError } from "@/lib/server/reportError";
import { isKnownSuperAdmin } from "@/lib/server/superAdmins";
import { buildHistoryRow, HISTORY_ROOT, HISTORY_ROWS, type HistoryActor, type HistoryInput } from "@/lib/history";

export { buildHistoryRow, type HistoryInput } from "@/lib/history";

export function historyRows(clinicId: string) {
  return adminDb().collection(HISTORY_ROOT).doc(clinicId).collection(HISTORY_ROWS);
}

function stamped(input: HistoryInput) {
  // A superadmin is "superadmin" on every row, whatever role the route put on the actor.
  const by = isKnownSuperAdmin(input.by?.uid) ? { ...input.by, role: "superadmin" } : input.by;
  return { ...buildHistoryRow({ ...input, by }), at: FieldValue.serverTimestamp() };
}

/** The actor shape every staff route already has from requireStaffUser / requireAdminUser. */
export function actorOf(staff: { uid: string; name?: string | null; role?: string | null; isSuperAdmin?: boolean }): HistoryActor {
  return { uid: staff.uid, name: staff.name ?? null, role: staff.isSuperAdmin ? "superadmin" : staff.role ?? null };
}

/** Adds the row to a batch or transaction the route is about to commit. Never throws. */
export function addHistoryToBatch(writer: WriteBatch | Transaction, input: HistoryInput, rowId?: string): void {
  try {
    if (!input.clinicId) return;
    const rows = historyRows(input.clinicId);
    const ref = rowId ? rows.doc(rowId) : rows.doc();
    (writer as WriteBatch).set(ref, stamped(input));
  } catch (error) {
    reportServerError("history: could not add a row to the batch", error, { clinicId: input.clinicId, area: input.area });
  }
}

/** Writes one row after the change is saved. Never throws. */
export async function writeHistory(input: HistoryInput): Promise<void> {
  try {
    if (!input.clinicId) return;
    await historyRows(input.clinicId).add(stamped(input));
  } catch (error) {
    reportServerError("history: could not write a row", error, { clinicId: input.clinicId, area: input.area, action: input.action });
  }
}

/** Several rows after one action. Never throws. */
export async function writeHistoryMany(inputs: HistoryInput[]): Promise<void> {
  if (inputs.length === 0) return;
  try {
    const db = adminDb();
    for (let i = 0; i < inputs.length; i += 400) {
      const batch = db.batch();
      for (const input of inputs.slice(i, i + 400)) {
        if (input.clinicId) batch.set(historyRows(input.clinicId).doc(), stamped(input));
      }
      await batch.commit();
    }
  } catch (error) {
    reportServerError("history: could not write rows", error, { count: inputs.length });
  }
}
