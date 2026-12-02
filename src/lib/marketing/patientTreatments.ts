/**
 * The drop-down under a patient an ad brought: every treatment, with what was paid against it and
 * what is left. Pure: the patient route loads the patient's ledger rows and hands them here.
 *
 *   - A treatment is a `procedure` row that is not deleted or cancelled. Its price is `chargeAmount`:
 *     the first of `cost` and `amount` that is a real figure (a placeholder 0 is skipped), never cash.
 *   - Paid = the live `payment` rows whose `procedureId` is that treatment (their money in `paid`,
 *     else `amount`). A `paid` on the procedure row itself is not added: it would count the same
 *     money as its payment row a second time.
 */
import { parseLedgerProcedureDescription } from "../ledgerProcedureParse";
import { chargeAmount } from "../paymentAllocation";

/** `date` is YYYY-MM-DD; `tooth` is "16" or "14, 15", "" when none is written. */
export type TreatmentRow = {
  date: string;
  treatment: string;
  tooth: string;
  dentist: string;
  price: number;
  paid: number;
  remaining: number;
};

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const round2 = (n: number): number => Math.round(n * 100) / 100;
const isLive = (row: Record<string, unknown>): boolean => row.status !== "deleted" && row.status !== "cancelled";

/** One patient's ledger rows (each with its document id) → their treatments, newest first. */
export function patientTreatmentRows(rows: Array<Record<string, unknown> & { id: string }>): TreatmentRow[] {
  const paidFor = new Map<string, number>();
  for (const row of rows) {
    const procedureId = text(row.procedureId);
    if (row.type !== "payment" || !isLive(row) || !procedureId) continue;
    paidFor.set(procedureId, (paidFor.get(procedureId) ?? 0) + (Number(row.paid || row.amount) || 0));
  }

  return rows
    .filter((row) => row.type === "procedure" && isLive(row))
    .map((row) => {
      const { procedureLine, teeth } = parseLedgerProcedureDescription(text(row.description));
      const price = chargeAmount({ cost: row.cost, amount: row.amount });
      const paid = round2(paidFor.get(row.id) ?? 0);
      return {
        date: text(row.date),
        treatment: text(row.serviceName) || procedureLine,
        tooth: (teeth ?? "").split(",").map((t) => t.trim()).filter(Boolean).join(", "),
        dentist: text(row.doctorName),
        price,
        paid,
        remaining: round2(Math.max(price - paid, 0)),
      };
    })
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}
