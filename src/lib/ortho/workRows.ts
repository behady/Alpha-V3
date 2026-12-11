// Ortho money (part 1): the work done on each case, as rows the work totals can add up.
// Spec: docs/superpowers/specs/2026-12-07-ortho-money-design.md §4 ("Work" / "Charged").
//
// An ortho case has no charge row: a 30,000 case is not 30,000 of work on the day it starts. The
// work done is worked out per day by the instalment engine (`orthoState().workByDay`). These rows
// carry it into the daily sheet and the report totals. They are computed each time and NEVER
// stored. A stop adjustment can make a row negative; readers just add it.
import { orthoState } from "./schedule";
import type { OrthoCase, OrthoPayment, OrthoState } from "./types";

export type OrthoWorkRow = { id: string; type: "orthoWork"; orthoCaseId: string; patientId: string; patientName: string; doctorId: string; date: string; amount: number; branchId?: string };

export const ORTHO_PAYMENT_CATEGORY = "Ortho Payment";
export const ORTHO_REFUND_CATEGORY = "Ortho Refund";

/**
 * The orthodontist (id and name) on the case on `date`: the latest move on or before it, else the
 * current one. Work and the Finance Ortho tab's payment lists attribute money by this.
 */
export function orthoDoctorOn(c: OrthoCase, date: string): { doctorId: string; doctorName: string } {
  let id = "";
  let name = "";
  let from = "";
  for (const h of c.doctorHistory || []) {
    if (h.from <= date && h.from >= from) {
      id = h.doctorId;
      name = h.doctorName;
      from = h.from;
    }
  }
  return id ? { doctorId: id, doctorName: name || (id === c.doctorId ? c.doctorName : "") } : { doctorId: c.doctorId, doctorName: c.doctorName };
}

/** The orthodontist's id on the case on `date` (see `orthoDoctorOn`). */
function doctorOn(c: OrthoCase, date: string): string {
  return orthoDoctorOn(c, date).doctorId;
}

/** Cases already reported as unreadable, so a live screen does not log them on every redraw. */
const loggedBad = new Set<string>();

/**
 * `orthoState`, or null for a case document the engine cannot read (logged once per case), so one
 * bad document cannot take a whole screen down.
 */
export function safeOrthoState(c: OrthoCase, payments: readonly OrthoPayment[], refunds: readonly OrthoPayment[], today: string): OrthoState | null {
  try {
    const s = orthoState(c, payments, refunds, today);
    if (!Number.isFinite(s.remaining) || !Number.isFinite(s.lateAmount)) throw new Error("figures are not numbers");
    return s;
  } catch (err) {
    if (!loggedBad.has(c.id)) {
      loggedBad.add(c.id);
      console.error(`Ortho case ${c.id} could not be read; left out`, err);
    }
    return null;
  }
}

/** One row per case per day of work done, for the days inside `range` (and never after `today`). */
export function orthoWorkRows(
  cases: readonly OrthoCase[],
  paymentsByCase: Record<string, OrthoPayment[]>,
  refundsByCase: Record<string, OrthoPayment[]>,
  range: { start: string; end: string },
  today: string,
): OrthoWorkRow[] {
  const out: OrthoWorkRow[] = [];
  for (const c of cases) {
    const s = safeOrthoState(c, paymentsByCase[c.id] || [], refundsByCase[c.id] || [], today);
    if (!s) continue;
    const { workByDay } = s;
    for (const [date, amount] of Object.entries(workByDay)) {
      if (date < range.start || date > range.end || !amount) continue;
      const row: OrthoWorkRow = {
        id: `orthoWork:${c.id}:${date}`, type: "orthoWork", orthoCaseId: c.id,
        patientId: c.patientId, patientName: c.patientName, doctorId: doctorOn(c, date), date, amount,
      };
      if (c.branchId) row.branchId = c.branchId;
      out.push(row);
    }
  }
  return out.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.orthoCaseId < b.orthoCaseId ? -1 : a.orthoCaseId > b.orthoCaseId ? 1 : 0));
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

function createdAtMs(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (v && typeof v === "object") {
    if ("toMillis" in v && typeof (v as { toMillis: unknown }).toMillis === "function") return (v as { toMillis: () => number }).toMillis();
    if ("seconds" in v) return num((v as { seconds: unknown }).seconds) * 1000;
  }
  return 0;
}

/** A ledger row as an ortho payment (category "Ortho Payment") or refund ("Ortho Refund"); null for anything else. */
export function orthoPaymentFromLedger(row: Record<string, unknown>): OrthoPayment | null {
  const category = row.category;
  if (category !== ORTHO_PAYMENT_CATEGORY && category !== ORTHO_REFUND_CATEGORY) return null;
  if (["deleted", "cancelled"].includes(String(row.status || "").toLowerCase())) return null;
  const date = typeof row.date === "string" ? row.date.slice(0, 10) : "";
  if (!date) return null;
  return { id: String(row.id || ""), date, amount: num(row.paid) || num(row.amount), createdAtMs: createdAtMs(row.createdAt) };
}

/** The ortho payment and refund rows of the ledger, by case. Rows with no case are dropped. */
export function groupOrthoPayments(rows: readonly Record<string, unknown>[]): {
  paymentsByCase: Record<string, OrthoPayment[]>;
  refundsByCase: Record<string, OrthoPayment[]>;
} {
  const paymentsByCase: Record<string, OrthoPayment[]> = {};
  const refundsByCase: Record<string, OrthoPayment[]> = {};
  for (const row of rows) {
    const caseId = typeof row.orthoCaseId === "string" ? row.orthoCaseId.trim() : "";
    const p = caseId ? orthoPaymentFromLedger(row) : null;
    if (!p) continue;
    const into = row.category === ORTHO_REFUND_CATEGORY ? refundsByCase : paymentsByCase;
    (into[caseId] ||= []).push(p);
  }
  return { paymentsByCase, refundsByCase };
}
