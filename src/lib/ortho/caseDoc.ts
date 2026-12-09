// Ortho money (part 1): reading a stored `ortho_plans` document, and the rule that reopens a
// finished case. Shared by /api/ortho and the ledger route's delete. Pure, no Firebase.
import { orthoState } from "./schedule";
import type { OrthoCase, OrthoPayment } from "./types";

/** The stored plan as the instalment engine reads it. */
export function orthoCaseFromDoc(id: string, d: Record<string, unknown>): OrthoCase {
  const status = d.status === "finished" || d.status === "stopped" ? d.status : "active";
  return {
    id,
    patientId: String(d.patientId || ""),
    patientName: String(d.patientName || ""),
    doctorId: String(d.doctorId || ""),
    doctorName: String(d.doctorName || ""),
    doctorHistory: Array.isArray(d.doctorHistory) ? (d.doctorHistory as OrthoCase["doctorHistory"]) : [],
    total: Number(d.total) || 0,
    downPayment: Number(d.downPayment) || 0,
    months: Number(d.months) || 0,
    dueDay: Number(d.dueDay) || 1,
    startDate: String(d.startDate || ""),
    openingPaid: Number(d.openingPaid) || 0,
    labBills: Array.isArray(d.labBills) ? (d.labBills as OrthoCase["labBills"]) : [],
    status,
    ...(d.stop && typeof d.stop === "object" ? { stop: d.stop as OrthoCase["stop"] } : {}),
    ...(typeof d.branchId === "string" && d.branchId ? { branchId: d.branchId } : {}),
  };
}

/**
 * Ruling R17: a "finished" case whose payments no longer cover it (a payment edited down or
 * deleted) is active again, so it shows as owed and can take the missing money.
 */
export function finishedCaseNowOwes(c: OrthoCase, payments: readonly OrthoPayment[], refunds: readonly OrthoPayment[], today: string): boolean {
  return c.status === "finished" && orthoState(c, payments, refunds, today).remaining > 0.005;
}
