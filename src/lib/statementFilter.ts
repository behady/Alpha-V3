/**
 * The patient finance filter: pick some services, or a date range, and see the money for just those.
 *
 * The three boxes on the Finance tab (total, paid, remaining), the history list and the printed /
 * WhatsApp statement all read from what this returns, so they always agree.
 *
 * The rules, as agreed with the owner (2026-12-03):
 *   - Dates keep the services done between From and To (either end may be left open).
 *   - Ticks narrow that further to the services picked by hand.
 *   - A payment made FOR a kept service counts, whatever day it was paid.
 *   - A general payment (made for no service) counts only when dates are set and no services were
 *     picked by hand, and it was paid between the dates. Otherwise it is left out, and the amount
 *     left out is returned so the screen can say so instead of hiding it.
 *
 * Pure: no React, no Firestore. Tested by `npm run test:statement-filter`.
 */

import { insurerOutstanding } from "./ledgerInsurer";

export type StatementRow = {
  id: string;
  type: "procedure" | "payment" | string;
  date?: string;
  cost?: number | string | null;
  paid?: number | string | null;
  procedureId?: string | null;
  status?: string | null;
  insurerCovered?: unknown;
  insurerPaidAt?: unknown;
  claimId?: unknown;
  payerId?: unknown;
};

export type StatementFilter = {
  /** "YYYY-MM-DD" or "" for open. */
  from: string;
  to: string;
  /** Services picked by hand; null = every service (in the date range). */
  picked: string[] | null;
};

export const NO_FILTER: StatementFilter = { from: "", to: "", picked: null };

export type StatementTotals = {
  cost: number;
  paid: number;
  awaitingInsurer: number;
  /** cost − paid − awaitingInsurer: what the patient still owes (negative = credit). */
  balance: number;
};

const num = (v: unknown) => Number(v) || 0;
const day = (d: unknown) => String(d || "").slice(0, 10);
const isLive = (r: StatementRow) => r.status !== "deleted" && r.status !== "cancelled";

export function isFilterActive(f: StatementFilter): boolean {
  return !!(f.from || f.to || f.picked);
}

export function inRange(date: unknown, from: string, to: string): boolean {
  const d = day(date);
  if (from && (!d || d < from)) return false;
  if (to && (!d || d > to)) return false;
  return true;
}

/** The services the date range keeps (before any hand-picking): what the tick list offers. */
export function servicesInRange<T extends StatementRow>(rows: T[], from: string, to: string): T[] {
  return rows.filter((r) => r.type === "procedure" && isLive(r) && inRange(r.date, from, to));
}

export function applyStatementFilter<T extends StatementRow>(
  rows: T[],
  f: StatementFilter,
): { rows: T[]; totals: StatementTotals; generalLeftOut: number } {
  const live = rows.filter(isLive);
  const liveProcIds = new Set(live.filter((r) => r.type === "procedure").map((r) => r.id));
  const picked = f.picked ? new Set(f.picked) : null;

  const procs = servicesInRange(live, f.from, f.to).filter((r) => !picked || picked.has(r.id));
  const keptProcIds = new Set(procs.map((r) => r.id));

  const payments: T[] = [];
  let generalLeftOut = 0;
  for (const r of live) {
    if (r.type !== "payment") continue;
    const linked = !!r.procedureId && liveProcIds.has(r.procedureId);
    if (linked) {
      if (keptProcIds.has(r.procedureId as string)) payments.push(r);
      continue;
    }
    // A general payment.
    if (!picked && inRange(r.date, f.from, f.to)) payments.push(r);
    else generalLeftOut += num(r.paid);
  }

  const cost = procs.reduce((s, r) => s + num(r.cost), 0);
  const paid = payments.reduce((s, r) => s + num(r.paid), 0);
  const awaitingInsurer = procs.reduce((s, r) => s + insurerOutstanding(r), 0);

  // Keep the original order of the rows.
  const keep = new Set<string>([...keptProcIds, ...payments.map((p) => p.id)]);
  return {
    rows: rows.filter((r) => keep.has(r.id)),
    totals: { cost, paid, awaitingInsurer, balance: cost - paid - awaitingInsurer },
    generalLeftOut,
  };
}

/**
 * Tick or untick one service. Ticking every service the dates offer goes back to "all" (null), so
 * general payments in the range count again, just as before anything was unticked.
 */
export function togglePicked(
  f: StatementFilter,
  offered: string[],
  id: string,
): string[] | null {
  const current = new Set(f.picked ?? offered);
  if (current.has(id)) current.delete(id);
  else current.add(id);
  const next = offered.filter((x) => current.has(x));
  return next.length === offered.length ? null : next;
}
