/**
 * The bare `ledger_audit` write, with nothing hung off it.
 *
 * `ledgerAudit.ts` is what routes call: it writes this entry and then lets a paid-daily dentist's
 * day's share catch up (`dailyPaySync.ts`). The daily-pay sync writes its own audit entries through
 * this file instead, so the two modules never import each other.
 */

import { FieldValue } from "firebase-admin/firestore";
import { adminClinicCollection } from "@/lib/adminClinicDb";
import { writeHistory } from "@/lib/server/history";
import { ledgerMoney } from "@/lib/history";

export const LEDGER_AUDIT_COLLECTION = "ledger_audit";

export type LedgerAuditAction = "create" | "update" | "delete";

export type LedgerAuditEntry = {
  clinicId: string;
  action: LedgerAuditAction;
  collection: "ledger" | "clinical_notes" | "appointments" | "ortho_plans";
  documentId: string;
  /** The document as it stood before. Required for update and delete — that is the whole point. */
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  actor: { uid?: string | null; name?: string | null; role?: string | null };
  /** Which route and action did this, e.g. "finance/ledger:create-payment". */
  via: string;
  /**
   * False when the route writes its own clinic-history row for the same action (the recycle bin:
   * one row for a patient and everything that went with them). Never stored on the audit row.
   */
  history?: false;
};

/** Firestore rejects `undefined`; strip it rather than letting a whole audit write fail. */
function clean(value: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!value) return null;
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined));
}

/** The clinic history's word for what a money/treatment/appointment row is. */
function historyArea(entry: LedgerAuditEntry, doc: Record<string, unknown>): string {
  if (entry.collection === "clinical_notes") return "note";
  if (entry.collection === "appointments") return "appointment";
  switch (doc.type) {
    case "payment":
    case "income":
      return "payment";
    case "procedure":
      return "treatment";
    case "expense":
      return "expense";
    case "refund":
      return "refund";
    case "discount":
      return "discount";
    default:
      return "money";
  }
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * The same change, in the clinic's history (record everything): one row with only the fields
 * that changed — not a second copy of the before/after documents, which stay here, in
 * ledger_audit, exactly as before. Every money writer already comes through this function, so
 * money is covered in one place. Never throws.
 */
async function recordInHistory(entry: LedgerAuditEntry): Promise<void> {
  // Described as it was before an edit or delete, as it is after a create.
  const doc = ((entry.action === "create" ? entry.after : entry.before) || entry.after || entry.before || {}) as Record<string, unknown>;
  const area = historyArea(entry, doc);
  await writeHistory({
    clinicId: entry.clinicId,
    kind: "change",
    action: entry.action,
    area,
    collection: entry.collection,
    docId: entry.documentId,
    patientId: text(doc.patientId),
    patientName: text(doc.patientName),
    // A payment's own words ("Payment", "دفعة") say nothing the sentence does not; the amount and
    // the patient do. A treatment keeps its name, an expense its category.
    label:
      area === "payment" || area === "refund" || area === "discount"
        ? null
        : text(doc.procedureName) || text(doc.procedure) || text(doc.treatment) || text(doc.serviceName) || text(doc.category) || text(doc.description),
    amount: area === "appointment" || area === "note" ? null : ledgerMoney(doc),
    by: entry.actor,
    via: entry.via,
    source: "server",
    before: entry.before ?? null,
    after: entry.after ?? null,
  });
}

/** Never throws: a failure to record must not roll back what the user asked for. */
export async function writeLedgerAudit(entry: LedgerAuditEntry): Promise<void> {
  if (entry.history !== false) await recordInHistory(entry);
  try {
    await adminClinicCollection(entry.clinicId, LEDGER_AUDIT_COLLECTION).add({
      action: entry.action,
      collection: entry.collection,
      documentId: entry.documentId,
      before: clean(entry.before),
      after: clean(entry.after),
      byUid: entry.actor.uid || null,
      byName: entry.actor.name || "Unknown",
      byRole: entry.actor.role || null,
      via: entry.via,
      at: FieldValue.serverTimestamp(),
      date: new Date().toISOString().split("T")[0],
    });
  } catch (error) {
    console.error("recordLedgerAudit: failed to write audit entry", {
      clinicId: entry.clinicId,
      collection: entry.collection,
      documentId: entry.documentId,
    }, error);
  }
}
