// Ortho money (part 1): the orthodontist's share of each payment, worked out once when the payment
// is taken and saved on its ledger row (doctorCommissionAmount / Percentage, labFee, clinicProfit).
// Spec: docs/superpowers/specs/2026-12-07-ortho-money-design.md.
//
// Two ways to pay the orthodontist (set per person on the Team page as staff.orthoPay):
// - percent: a percent of the payment after the case's lab bills come off;
// - fixed: a fixed sum for the whole down payment plus a fixed sum per instalment, each earned
//   pro rata to the part of it this payment covers.
import { allocateNext, orthoTable } from "./schedule";
import type { OrthoCase, OrthoPayment } from "./types";

export type OrthoPay =
  | { mode: "percent"; pct: number }
  | { mode: "fixed"; fromDown: number; perInstalment: number };

const r2 = (x: number) => Math.round(x * 100) / 100;

/** A finite number >= 0 from a number or numeric text; otherwise null. */
function num(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  return null;
}

/**
 * Does this dentist have an ortho share set? The share itself is pay and sits in the pay record
 * (lib/staffPay.ts), which the desk cannot read, so the Team row carries this yes/no beside it.
 * A row not moved yet still holds the setting, hence the second check.
 */
export function hasOrthoPaySet(staffDoc: Record<string, unknown> | null | undefined): boolean {
  return staffDoc?.hasOrthoPay === true || readOrthoPay(staffDoc) !== null;
}

/** Reads `orthoPay` from a Team row with its pay laid over it. Missing or malformed is null (no ortho share). */
export function readOrthoPay(staffDoc: Record<string, unknown> | null | undefined): OrthoPay | null {
  const raw = staffDoc?.orthoPay;
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (o.mode === "percent") {
    const pct = num(o.pct);
    return pct !== null && pct <= 100 ? { mode: "percent", pct } : null;
  }
  if (o.mode === "fixed") {
    const fromDown = num(o.fromDown);
    const perInstalment = num(o.perInstalment);
    return fromDown !== null && perInstalment !== null ? { mode: "fixed", fromDown, perInstalment } : null;
  }
  return null;
}

/** The split of one new payment of `amount` on `date`, after the `prior` payments on the case. */
export function orthoShare(args: {
  c: OrthoCase; prior: readonly OrthoPayment[]; priorLabTaken: number;
  amount: number; date: string; pay: OrthoPay | null;
}): { doctorCommissionAmount: number; doctorCommissionPercentage: number | null; labFee: number; clinicProfit: number } {
  const { c, prior, priorLabTaken, amount, date, pay } = args;
  // Lab bills come off the first money in, until they are all covered (for the clinic's books either way).
  const labTotal = c.labBills.reduce((a, b) => a + b.amount, 0);
  const labFee = r2(Math.max(0, Math.min(amount, labTotal - priorLabTaken)));

  let share = 0;
  // Fixed mode is not a percent of anything: null, so no screen shows "0 %" beside a real share
  // (the payroll screens read the stored amount for these rows; see paymentCommissionSplit).
  let pct: number | null = 0;
  if (pay?.mode === "percent") {
    pct = pay.pct;
    share = r2(((amount - labFee) * pay.pct) / 100);
  } else if (pay?.mode === "fixed") {
    pct = null;
    const a = allocateNext(c, prior, amount, date);
    const instalment = orthoTable(c)[1]?.amount ?? 0;   // the regular instalment
    const fromDown = c.downPayment > 0 ? (pay.fromDown * a.toDown) / c.downPayment : 0;
    const fromInst = instalment > 0 ? (pay.perInstalment * a.toInstalments) / instalment : 0;
    share = r2(fromDown + fromInst);
  }

  return {
    doctorCommissionAmount: share,
    doctorCommissionPercentage: pct,
    labFee,
    clinicProfit: r2(amount - labFee - share),
  };
}
