/**
 * A patient's three money totals, exactly as the Money tab shows them (`PatientFinance.tsx`) and as
 * the dentist phone app reads them (`GET /api/patients/money`). One function, so the two never
 * disagree:
 *   cost            = every treatment's `cost`
 *   paid            = every payment's `paid`
 *   awaitingInsurer = what insurers still owe on approval/company rows (`insurerOutstanding`):
 *                     the clinic's receivable from them, not this patient's debt
 *   balance         = cost − paid − awaitingInsurer (negative: credit the clinic is holding)
 *
 * Pure: rows in, figures out.
 */

import { insurerOutstanding, type InsurerRowLite } from "@/lib/ledgerInsurer";
import { withoutOrthoRows } from "@/lib/ortho/isOrthoRow";

export type LedgerRowLike = InsurerRowLite;

export type PatientMoneyTotals = { cost: number; paid: number; awaitingInsurer: number; balance: number };

export function patientMoneyTotals(allRows: readonly LedgerRowLike[]): PatientMoneyTotals {
  // Ortho case rows are not this account's money (lib/ortho/isOrthoRow): an ortho payment read here
  // would look like credit and cancel the patient's real debts. Skipped here as well as by callers.
  const rows = withoutOrthoRows(allRows);
  const cost = rows.reduce((sum, item) => sum + (item.type === "procedure" ? (Number(item.cost) || 0) : 0), 0);
  const paid = rows.reduce((sum, item) => sum + (item.type === "payment" ? (Number(item.paid) || 0) : 0), 0);
  const awaitingInsurer = rows.reduce((sum, item) => sum + insurerOutstanding(item), 0);
  return { cost, paid, awaitingInsurer, balance: cost - paid - awaitingInsurer };
}
