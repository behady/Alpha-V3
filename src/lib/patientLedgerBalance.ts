import { insurerOutstanding, patientPortion } from "@/lib/ledgerInsurer";
import { isOrthoRow } from "@/lib/ortho/isOrthoRow";

/**
 * A patient's own account, worked out from their ledger rows. Pure (no Firestore, no Firebase
 * client) so the arithmetic can be tested directly; `patientNotifications` loads the rows.
 */

export function isDeletedLedger(d: Record<string, unknown>) {
  return d.status === "deleted" || d.status === "cancelled";
}

/** What one patient owes, from their ledger rows. Pure, so it can be tested without Firestore. */
export function patientBalanceFromRows(rows: readonly Record<string, unknown>[]): number {
  let billed = 0;
  let paid = 0;
  for (const d of rows) {
    if (isDeletedLedger(d)) continue;
    // Ortho money is the ortho case's, never a payment in advance on normal treatments.
    if (isOrthoRow(d)) continue;
    // The patient's part: an insurance approval's unpaid insurer part is not the patient's debt.
    if (d.type === "procedure") billed += patientPortion({ ...d, cost: Number(d.cost) || 0, amount: 0 });
    if (d.type === "payment") paid += Number(d.paid) || 0;
  }
  return billed - paid;
}

export type LedgerSummaryRow = {
  date: string;
  description: string;
  type: string;
  amount: number;
  method: string;
};

/**
 * The patient's statement for the WhatsApp "treatment" message: billed, paid, still owed, and the
 * eight most recent lines. Ortho rows are left out: they belong to the ortho case, not this account.
 */
export function patientLedgerSummary(rows: readonly Record<string, unknown>[]): {
  billed: number;
  paid: number;
  balance: number;
  recentRows: LedgerSummaryRow[];
} {
  let billed = 0;
  let paid = 0;
  const out: LedgerSummaryRow[] = [];

  for (const d of rows) {
    if (isDeletedLedger(d)) continue;
    if (isOrthoRow(d)) continue;

    const typ = String(d.type || "");
    const date = String(d.date || "");
    const description = String(d.description || d.category || "—");
    const method = String(d.method || "—");

    let amount = 0;
    if (typ === "payment") {
      amount = Number(d.paid) || 0;
      paid += amount;
    } else if (typ === "procedure") {
      amount = Number(d.cost) || 0;
      // The patient's part: an insurance approval's unpaid insurer part is not the patient's debt.
      billed += patientPortion({ ...d, cost: amount, amount: 0 });
    } else {
      amount = Number(d.paid || d.amount || d.cost) || 0;
    }

    out.push({ date, description, type: typ, amount, method });
  }

  out.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
  return {
    billed,
    paid,
    balance: billed - paid,
    recentRows: out.slice(0, 8),
  };
}

/**
 * The patient file header: billed, paid, treatments done, what insurers still owe, and the
 * balance (billed − paid − awaiting insurer). The page's own arithmetic, moved here so it can be
 * tested. Ortho rows are left out: they belong to the ortho case.
 */
export function patientHeaderTotals(rows: readonly Record<string, unknown>[]): {
  billed: number;
  paid: number;
  servicesDone: number;
  awaitingInsurer: number;
  balance: number;
} {
  let billed = 0;
  let paid = 0;
  let servicesDone = 0;
  let awaitingInsurer = 0;
  for (const d of rows) {
    if (isOrthoRow(d)) continue;
    if (d.type === "procedure") {
      billed += Number(d.cost) || 0;
      awaitingInsurer += insurerOutstanding(d);
      servicesDone++;
    }
    if (d.type === "payment") paid += Number(d.paid) || 0;
  }
  return { billed, paid, servicesDone, awaitingInsurer, balance: billed - paid - awaitingInsurer };
}

/**
 * Plain billed − paid over the patient's rows (procedure `cost`, payment `paid`), as the payment
 * pop-up and the WhatsApp chat side panel show it. Ortho rows are left out.
 */
export function patientCostPaid(rows: readonly Record<string, unknown>[]): { totalOwed: number; totalPaid: number; balance: number } {
  let totalOwed = 0;
  let totalPaid = 0;
  for (const d of rows) {
    if (isOrthoRow(d)) continue;
    if (d.type === "procedure") totalOwed += Number(d.cost) || 0;
    if (d.type === "payment") totalPaid += Number(d.paid) || 0;
  }
  return { totalOwed, totalPaid, balance: totalOwed - totalPaid };
}
