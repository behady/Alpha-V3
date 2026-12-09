// Ortho money: one patient's ortho case(s) as plain figures, for every screen and answer that
// shows ortho beside the normal account (Money tab, statement, receipts, WhatsApp bot, Sara, the
// AI assistant). Pure, no Firebase.
//
// Owner's ruling 2026-12-09: ortho IS shown in those places, as its own clearly separate block.
// It is still never added into the normal account's charged / paid / owes figures, and the
// clinic-wide "owes us" lists stay ortho-free (ortho has its own late list).
import { groupOrthoPayments, safeOrthoState } from "./workRows";
import type { OrthoCase, OrthoPayment } from "./types";

export type PatientOrthoSummary = {
  caseId: string;
  status: OrthoCase["status"];
  doctorName: string;
  startDate: string;
  /** The agreed case total. */
  total: number;
  /** Money in so far (the "already paid before" figure + every ortho payment). */
  totalPaid: number;
  /** What is still to pay over the whole case. 0 once settled, written off or refunded. */
  remaining: number;
  /** Instalments past their due date and not fully paid. This is the only part that is owed NOW. */
  lateAmount: number;
  lateCount: number;
  nextDue: { date: string; amount: number } | null;
  /** This case's payments, newest first. */
  payments: OrthoPayment[];
  /** Money refunded on this case (0 when none). */
  refunded: number;
};

/**
 * The patient's ortho cases as summaries: the active case first, then the rest newest first.
 * `ledgerRows` may be the patient's whole ledger; rows that are not ortho rows are ignored.
 * A case the engine cannot read is left out (see `safeOrthoState`).
 */
export function patientOrthoSummaries(
  cases: readonly OrthoCase[],
  ledgerRows: readonly Record<string, unknown>[],
  today: string,
): PatientOrthoSummary[] {
  const { paymentsByCase, refundsByCase } = groupOrthoPayments(ledgerRows);
  const out: PatientOrthoSummary[] = [];
  for (const c of cases) {
    const payments = paymentsByCase[c.id] || [];
    const refunds = refundsByCase[c.id] || [];
    const s = safeOrthoState(c, payments, refunds, today);
    if (!s) continue;
    out.push({
      caseId: c.id,
      status: c.status,
      doctorName: c.doctorName,
      startDate: c.startDate,
      total: c.total,
      totalPaid: s.totalPaid,
      remaining: s.remaining,
      lateAmount: s.lateAmount,
      lateCount: s.lateCount,
      nextDue: s.nextDue,
      payments: [...payments].sort((a, b) => (a.date === b.date ? b.createdAtMs - a.createdAtMs : a.date < b.date ? 1 : -1)),
      refunded: refunds.reduce((sum, r) => sum + r.amount, 0),
    });
  }
  return out.sort((a, b) => {
    const rank = (x: PatientOrthoSummary) => (x.status === "active" ? 0 : 1);
    return rank(a) - rank(b) || (a.startDate < b.startDate ? 1 : a.startDate > b.startDate ? -1 : 0);
  });
}

/** The case worth showing first: the active one, else the newest with money still to pay, else none. */
export function mainOrthoSummary(list: readonly PatientOrthoSummary[]): PatientOrthoSummary | null {
  return list.find((s) => s.status === "active") || list.find((s) => s.remaining > 0.005) || null;
}

/**
 * One case as an ANSWER shows it (WhatsApp bot, Sara, the AI assistant, the dentist app): the
 * figures a person asks about, no internal ids, and absent fields left out rather than set to
 * undefined. `remaining` is the rest of a monthly plan, never a debt; only `late` is owed now.
 */
export type OrthoAnswer = {
  status: PatientOrthoSummary["status"];
  /** Empty when the case has no orthodontist name; callers that hide dentists' names drop it. */
  doctorName?: string;
  startDate: string;
  total: number;
  paid: number;
  remaining: number;
  nextDue?: { date: string; amount: number };
  /** Only when an instalment is past its due date and not fully paid. */
  late?: { amount: number; count: number };
  lastPayment?: { date: string; amount: number };
};

const money2 = (n: number) => Math.round(n * 100) / 100;

export function orthoAnswer(s: PatientOrthoSummary): OrthoAnswer {
  const last = s.payments.find((p) => p.amount > 0);
  return {
    status: s.status,
    ...(s.doctorName ? { doctorName: s.doctorName } : {}),
    startDate: s.startDate,
    total: money2(s.total),
    paid: money2(s.totalPaid),
    remaining: money2(s.remaining),
    ...(s.nextDue ? { nextDue: { date: s.nextDue.date, amount: money2(s.nextDue.amount) } } : {}),
    ...(s.lateAmount > 0.005 ? { late: { amount: money2(s.lateAmount), count: s.lateCount } } : {}),
    ...(last ? { lastPayment: { date: last.date, amount: money2(last.amount) } } : {}),
  };
}

/** Where a patient's ortho cases come from, injected so the "switch off reads nothing" rule is testable. */
export type OrthoCaseSource = {
  /** The clinic's `orthoPlans` add-on switch. */
  featureOn: () => boolean | Promise<boolean>;
  /** This patient's `ortho_plans` documents. Called ONLY when the switch is on. */
  readCases: () => Promise<OrthoCase[]>;
};

/**
 * The patient's ortho cases, or none: with the add-on off the cases are never read, so an answer
 * in a clinic without ortho costs no extra read and stays exactly as it was. A failed read is
 * treated as "no case" (the answer then shows the normal account alone, as before).
 */
export async function orthoCasesWhenOn(source: OrthoCaseSource): Promise<OrthoCase[]> {
  let on = false;
  try {
    on = (await source.featureOn()) === true;
  } catch {
    on = false;
  }
  if (!on) return [];
  try {
    return await source.readCases();
  } catch {
    return [];
  }
}

/**
 * The ortho block an AI answer gets (Sara's patient file, the assistant's patient finance check):
 * the cases plus the one rule the model must keep, so it never calls the plan a debt.
 */
export function orthoAnswerBlock(cases: OrthoAnswer[]) {
  return {
    currency: "EGP",
    cases,
    note:
      "Ortho (braces) is a monthly instalment plan kept apart from the normal account: it is NOT in the account's charged, paid, owes or balance figures. " +
      "remaining is the rest of the plan, not a debt; only late is overdue now. Answer it as its own short separate bubble: " +
      "orthodontist, case total, paid so far, remaining, next instalment (date and amount), late only when present, last ortho payment.",
  };
}
