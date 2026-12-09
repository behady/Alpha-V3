/**
 * Client-side calls to `/api/ortho`, the only writer of ortho cases and ortho payments.
 *
 * Sent through moneyApi's `postMoney`, so the clinic and the branch on screen ride along and a
 * refusal comes back as a `MoneyApiError` carrying the server's sentence and its `reason`
 * (MODULE_OFF, ACTIVE_EXISTS, OVERPAY, BELOW_PAID, CASE_FINISHED, CASE_CLOSED, NOT_PAID_UP, REFUND_TOO_BIG,
 * DAY_CLOSED). A payment or refund that Close the day moved to another day answers `date` and
 * `movedFromClosedDay` (PlacedOn), as the ledger route does.
 * Reads stay on Firestore (`ortho_plans` and the ledger), so the screens stay live.
 */

import { postMoney, type PlacedOn } from "@/lib/moneyApi";
import type { OrthoStopEnding } from "@/lib/ortho/types";

export type OrthoAction = "start-case" | "change-plan" | "move-doctor" | "add-lab-bill" | "take-payment" | "edit-payment" | "finish-case" | "stop-case";

export type StartOrthoCaseArgs = {
  patientId: string;
  doctorId: string;
  total: number;
  downPayment: number;
  months: number;
  dueDay: number;
  startDate: string;
  /** Paid before the case was entered here: no ledger row, no work done, no share. */
  openingPaid?: number;
};

/** Any action, by name. `clinicId` null/undefined = the clinic on screen. */
export function orthoAction<T = Record<string, unknown>>(clinicId: string | null | undefined, action: OrthoAction, body: Record<string, unknown>): Promise<T> {
  return postMoney<T>("/api/ortho", { ...body, action, ...(clinicId ? { clinicId } : {}) });
}

export const startOrthoCase = (args: StartOrthoCaseArgs, clinicId?: string | null) =>
  orthoAction<{ id: string }>(clinicId, "start-case", args);

export const changeOrthoPlan = (caseId: string, change: { total?: number; months?: number; dueDay?: number }, clinicId?: string | null) =>
  orthoAction<{ id: string }>(clinicId, "change-plan", { caseId, ...change });

export const moveOrthoDoctor = (caseId: string, doctorId: string, date?: string, clinicId?: string | null) =>
  orthoAction<{ id: string }>(clinicId, "move-doctor", { caseId, doctorId, ...(date ? { date } : {}) });

export const addOrthoLabBill = (caseId: string, bill: { amount: number; date?: string; note?: string }, clinicId?: string | null) =>
  orthoAction<{ id: string; billId: string }>(clinicId, "add-lab-bill", { caseId, ...bill });

export const takeOrthoPayment = (caseId: string, payment: { amount: number; date?: string; method?: string; description?: string }, clinicId?: string | null) =>
  orthoAction<{ id: string; receiptNumber: string } & PlacedOn>(clinicId, "take-payment", { caseId, ...payment });

export const editOrthoPayment = (id: string, change: { amount?: number; date?: string; method?: string }, clinicId?: string | null) =>
  orthoAction<{ id: string }>(clinicId, "edit-payment", { id, ...change });

export const finishOrthoCase = (caseId: string, clinicId?: string | null) =>
  orthoAction<{ id: string }>(clinicId, "finish-case", { caseId });

export type StopOrthoCaseArgs = {
  ending: OrthoStopEnding;
  /** "finalAmount" only: what the whole case comes to in the end. */
  finalAmount?: number;
  /** "refund" only: the money handed back, how, and whether the orthodontist's share of it is taken back. */
  refundAmount?: number;
  refundMethod?: string;
  takeBackShare?: boolean;
  note: string;
};

export const stopOrthoCase = (caseId: string, args: StopOrthoCaseArgs, clinicId?: string | null) =>
  orthoAction<{ id: string; refundId: string | null } & PlacedOn>(clinicId, "stop-case", { caseId, ...args });
