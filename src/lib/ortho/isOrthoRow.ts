/**
 * Is this ledger row part of an ortho case?
 *
 * Ortho money is recorded only as payment rows marked `orthoCaseId` (there is never a charge row),
 * plus never-stored `orthoWork` rows that feed the work totals. Readers that work out what a
 * patient OWES must skip both: otherwise an ortho payment reads as money paid in advance and
 * cancels the patient's real debts on normal treatments. Cash readers keep counting ortho payments.
 *
 * A row with no `orthoCaseId` (and not `orthoWork`) is every row written before ortho existed.
 */
export function isOrthoRow(row: { orthoCaseId?: unknown; type?: unknown }): boolean {
  if (row.type === "orthoWork") return true;
  return typeof row.orthoCaseId === "string" && row.orthoCaseId.trim() !== "";
}

/** The rows that are not ortho: what a patient's normal account is made of. */
export function withoutOrthoRows<T extends { orthoCaseId?: unknown; type?: unknown }>(rows: readonly T[]): T[] {
  return rows.filter((r) => !isOrthoRow(r));
}
