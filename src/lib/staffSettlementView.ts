/**
 * One person's settlement, as the Team page shows it: everything they ever earned, every payout
 * and deduction poured over it oldest-first, and the one number still owed.
 *
 * The Team page and the assistant (Sara's "how much do we still owe Dr X") both call this, so the
 * two can never disagree. The inputs are exactly what the Team page loads for the open person:
 * ledger rows stamped with their id, the treated/sent insurance approvals, and their settlements.
 * Branch scope is applied here, the way the page applies it — `""` means every branch.
 *
 * Pure: rows in, figures out. The arithmetic itself lives in `staffSettlement.ts`.
 */

import { rowInScope } from "@/lib/branchAccess";
import type { InsuranceClaim } from "@/lib/insurance/claims";
import { commissionByStaff, NO_COMMISSION } from "@/lib/staffCommission";
import { insuranceWorkByStaff, NO_INSURANCE_WORK } from "@/lib/staffInsurance";
import {
  owedBefore,
  settledInPeriod,
  settleEarnings,
  unpaidBefore,
  type Earning,
  type EarningSettled,
  type StaffSettlement,
} from "@/lib/staffSettlement";

/** One unpaid line: a private payment's commission or an insurance share. */
export type EarlierWork = {
  key: string;
  date: string;
  patientName: string;
  service: string;
  /** The approval number for insurance work; null for a private payment. */
  approvalNumber: string | null;
  remaining: number;
};

export type SettlementView = {
  byKey: Map<string, EarningSettled>;
  /** Still owed over everything ever earned and settled. Negative: paid ahead of the work. */
  owed: number;
  /** Unpaid on work dated before the period: the debt the period inherits. */
  owedBefore: number;
  /** The work behind `owedBefore`, oldest first, so the carried figure is never a bare number. */
  earlier: EarlierWork[];
  paidInPeriod: number;
  deductedInPeriod: number;
  /** Every payout and deduction, newest first. */
  items: StaffSettlement[];
};

/** The whole-history totals behind `owed`, and every line with something still unpaid. */
export type SettlementTotals = {
  earned: number;
  paid: number;
  deducted: number;
  /** Settled beyond what was earned: a payout made before the work it covers. */
  ahead: number;
  /** The date of the first earning, "" when nothing was ever earned. */
  firstEarned: string;
  /** Every line still (partly) unpaid, oldest first. */
  unpaid: EarlierWork[];
};

export type SettlementInputs = {
  staff: { id: string; name: string };
  /** Ledger rows stamped with this person's id (`where doctorId ==`), any branch. */
  ledger: readonly Record<string, unknown>[];
  /** Approvals with status treated or sent, any branch. */
  claims: readonly InsuranceClaim[];
  /** This person's settlements, any branch. */
  settlements: readonly StaffSettlement[];
  /** The clinic's wording for insurance service codes (names only; no figure depends on it). */
  wording: Record<string, string>;
  /** The branch on screen; "" for every branch. */
  scopeBranchId: string;
  /** The period on screen. */
  period: { start: string; end: string };
};

/**
 * "Still owed" for one person and period: the figure the Team page profile shows and the phone
 * app's My month returns (one function, so the two never disagree).
 *
 * A dentist is owed this period's base pay plus their whole history's unpaid earnings
 * (`settlement.owed`; negative when paid ahead). While the settlements are still loading, this
 * period's earnings stand in. Anyone else is owed this period's base pay less what was paid and
 * deducted in it, never below zero — with no salary set the payouts are simply recorded, not held
 * against a figure nobody typed.
 */
export function staffOwedFigure(args: {
  dentist: boolean;
  /** This period's base pay (the attendance engine's estimated pay). */
  basePay: number;
  settlement: Pick<SettlementView, "owed" | "paidInPeriod" | "deductedInPeriod"> | null;
  /** This period's earnings, used for a dentist only while `settlement` is null. */
  earnedFallback: number;
}): number {
  const { dentist, basePay, settlement, earnedFallback } = args;
  return dentist
    ? basePay + (settlement ? settlement.owed : earnedFallback)
    : Math.max(0, basePay - (settlement?.paidInPeriod ?? 0) - (settlement?.deductedInPeriod ?? 0));
}

export function buildSettlement(input: SettlementInputs): { view: SettlementView; totals: SettlementTotals } {
  const { staff, wording, scopeBranchId, period } = input;
  const insuranceRowIds = new Set(input.claims.flatMap((c) => Object.values(c.ledgerIds).map((l) => l.ledgerId)));
  const historyLedger = input.ledger.filter((r) => rowInScope(r, scopeBranchId));
  const historySettlements = input.settlements.filter((s) => rowInScope(s, scopeBranchId));
  const privateWork = commissionByStaff(historyLedger, [staff], insuranceRowIds).get(staff.id) ?? NO_COMMISSION;
  const insuranceWorkAll = insuranceWorkByStaff(input.claims.filter((c) => rowInScope(c, scopeBranchId)), wording).get(staff.id) ?? NO_INSURANCE_WORK;
  const earnings: Earning[] = [
    ...privateWork.entries.map((e) => ({ key: e.id, date: e.date, amount: e.amount })),
    ...insuranceWorkAll.entries.map((e) => ({ key: `${e.claimId}#${e.lineIndex}`, date: e.date, amount: e.share })),
  ];
  const result = settleEarnings(earnings, historySettlements);
  const inPeriod = settledInPeriod(historySettlements, period);
  const describe = new Map<string, Omit<EarlierWork, "key" | "date" | "remaining">>([
    ...privateWork.entries.map((e) => [e.id, { patientName: e.patientName, service: e.serviceName, approvalNumber: null }] as const),
    ...insuranceWorkAll.entries.map((e) => [`${e.claimId}#${e.lineIndex}`, { patientName: e.patientName, service: e.service, approvalNumber: e.approvalNumber }] as const),
  ]);
  const described = (u: { key: string; date: string; remaining: number }): EarlierWork => ({
    ...u,
    ...(describe.get(u.key) ?? { patientName: "", service: "", approvalNumber: null }),
  });
  const view: SettlementView = {
    byKey: result.byKey,
    owed: result.owed,
    owedBefore: owedBefore(result, earnings, period.start),
    earlier: unpaidBefore(result, earnings, period.start).map(described),
    paidInPeriod: inPeriod.paid,
    deductedInPeriod: inPeriod.deducted,
    // A paid-daily dentist has one automatic line per working day: only the period's are listed.
    items: historySettlements
      .filter((s) => s.auto !== "daily" || (s.date >= period.start && s.date <= period.end))
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)),
  };
  const positive = earnings.filter((e) => e.amount > 0);
  const totals: SettlementTotals = {
    earned: result.earned,
    paid: result.paid,
    deducted: result.deducted,
    ahead: result.ahead,
    firstEarned: positive.reduce((min, e) => (min === "" || e.date < min ? e.date : min), ""),
    // "Before the day after every date" is the whole history.
    unpaid: unpaidBefore(result, earnings, "9999-12-31").map(described),
  };
  return { view, totals };
}
