/**
 * Where each job of a v2 plan stands — read from the patient's clinical notes (dentist web part 8).
 *
 * A job's progress is never copied onto the plan: the notes made from it carry `planId`,
 * `planOptionId`, `planLineId` and `planVisit` (1-based), and everything here is worked out from
 * them. The only thing the plan itself stores is `cancelled` on a line.
 *
 *   Planned   no note yet
 *   Charged   the first visit's note exists, still Planned (Charge pressed)
 *   Started   a visit is Ongoing, or a visit is Completed with more to go
 *   Done      the last visit's note is Completed
 *   Cancelled `cancelled: true` on the plan line
 *
 * Owner, 2026-12-09: a job is charged ONCE (the first visit's note carries the charge; later visits
 * are Continue notes at no cost). Pure: no React, no Firestore.
 */

import { isActiveLine, isLiveLine, planDiscountShare as shareOf, shownOption, type Lang, type PlanLine, type PlanV2 } from "@/lib/plansV2";
import { isCompanyRow } from "@/lib/ledgerInsurer";
import { isOrthoRow } from "@/lib/ortho/isOrthoRow";

export { shareOf as planDiscountShare };

export type ClinicalNoteLite = {
  id: string;
  planId?: unknown;
  planOptionId?: unknown;
  planLineId?: unknown;
  planVisit?: unknown;
  status?: unknown;
  ledgerId?: unknown;
  serviceId?: unknown;
  serviceIds?: unknown;
  tooth?: unknown;
  cost?: unknown;
  /** A visit carried on from another note (cost 0): never a job's charge. */
  isContinued?: unknown;
  continuedFromNoteId?: unknown;
  /** When it was written, if known: the latest note of a visit wins. */
  createdMs?: number;
};

export type LedgerLite = {
  id: string;
  type?: unknown;
  cost?: unknown;
  paid?: unknown;
  amount?: unknown;
  procedureId?: unknown;
  clinicalNoteId?: unknown;
  /** Who pays: a company (not "private") with no approval is a company row — the patient owes none of it. */
  payerId?: unknown;
  claimId?: unknown;
  /** Ortho money (a payment tied to an ortho case, or an ortho work row): never a plan job's. */
  orthoCaseId?: unknown;
};

export type LineState = "planned" | "charged" | "started" | "done" | "cancelled";

export type LineProgress = {
  state: LineState;
  /** The latest note of each visit (1-based). */
  notesByVisit: Map<number, ClinicalNoteLite>;
  /** The first visit's note: the one that carries the charge. */
  firstNoteId: string | null;
  /** The highest visit that has a note (0 when none). */
  currentVisit: number;
  /** Every note of this job, any visit. */
  noteIds: string[];
  /** Every charge row of the job (the patient's and a company's). */
  chargeRowIds: string[];
  /** The charge rows the PATIENT pays (company rows left out, as the Money tab does). */
  patientChargeRowIds: string[];
  /** Charged, and every charge is the company's: "Insurer pays", no Bill. */
  insurerPays: boolean;
  /** Any payment at all against the job's charges (the patient's or the company's). */
  anyPayment: boolean;
  /** The patient's side only. */
  charged: number;
  paid: number;
  balance: number;
};

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const visitOf = (n: ClinicalNoteLite) => {
  const v = Number(n.planVisit);
  return Number.isInteger(v) && v >= 1 ? v : 1;
};

/** The notes of one plan, grouped by plan line. */
function notesOfPlan(planId: string, notes: readonly ClinicalNoteLite[]): Map<string, ClinicalNoteLite[]> {
  const out = new Map<string, ClinicalNoteLite[]>();
  for (const n of notes) {
    if (n.planId !== planId || typeof n.planLineId !== "string" || !n.planLineId) continue;
    const list = out.get(n.planLineId) || [];
    list.push(n);
    out.set(n.planLineId, list);
  }
  return out;
}

function progressOf(line: PlanLine | null, list: readonly ClinicalNoteLite[], allRows: readonly LedgerLite[]): LineProgress {
  // Ortho rows belong to the ortho case: never a plan job's charge or payment (lib/ortho/isOrthoRow).
  const ledger = allRows.filter((r) => !isOrthoRow(r));
  const notesByVisit = new Map<number, ClinicalNoteLite>();
  for (const n of list) {
    const v = visitOf(n);
    const had = notesByVisit.get(v);
    if (!had || (n.createdMs ?? 0) >= (had.createdMs ?? 0)) notesByVisit.set(v, n);
  }
  const currentVisit = notesByVisit.size ? Math.max(...notesByVisit.keys()) : 0;
  const first = notesByVisit.get(1) || null;

  // Charges: the note's own link, and any charge pointing back at one of the job's notes.
  const ids = new Set(list.map((n) => n.id));
  const chargeRowIds: string[] = [];
  for (const row of ledger) {
    if (row.type !== "procedure") continue;
    const linked = list.some((n) => n.ledgerId === row.id) || (typeof row.clinicalNoteId === "string" && ids.has(row.clinicalNoteId));
    if (linked && !chargeRowIds.includes(row.id)) chargeRowIds.push(row.id);
  }
  // A company row is the company's to pay: off the patient's balance, Bill and "Paid".
  const patientChargeRowIds = chargeRowIds.filter((id) => !isCompanyRow(ledger.find((r) => r.id === id)));
  const charged = r2(ledger.filter((r) => patientChargeRowIds.includes(r.id)).reduce((a, r) => a + (Number(r.cost) || 0), 0));
  const paymentsTo = (ids: readonly string[]) =>
    ledger.filter((r) => r.type === "payment" && typeof r.procedureId === "string" && ids.includes(r.procedureId));
  const paid = r2(paymentsTo(patientChargeRowIds).reduce((a, r) => a + (Number(r.paid) || Number(r.amount) || 0), 0));

  let state: LineState;
  const visits = Math.max(1, line?.visits || 1);
  const last = notesByVisit.get(Math.max(visits, currentVisit));
  if (line?.cancelled === true) state = "cancelled";
  else if (!list.length) state = "planned";
  else if (currentVisit >= visits && last && last.status === "Completed") state = "done";
  else if ([...notesByVisit.values()].some((n) => n.status === "Ongoing" || n.status === "Completed")) state = "started";
  else state = "charged";

  return {
    state,
    notesByVisit,
    firstNoteId: first ? first.id : null,
    currentVisit,
    noteIds: list.map((n) => n.id),
    chargeRowIds,
    patientChargeRowIds,
    insurerPays: chargeRowIds.length > 0 && patientChargeRowIds.length === 0,
    anyPayment: paymentsTo(chargeRowIds).length > 0,
    charged,
    paid,
    balance: r2(Math.max(0, charged - paid)),
  };
}

/** Every line of every option of the plan, with where it stands. */
export function lineStates(planId: string, plan: PlanV2, notes: readonly ClinicalNoteLite[], ledger: readonly LedgerLite[] = []): Map<string, LineProgress> {
  const byLine = notesOfPlan(planId, notes);
  const out = new Map<string, LineProgress>();
  for (const o of plan.options) {
    for (const l of o.lines) {
      if (!isLiveLine(l)) continue;
      out.set(l.id, progressOf(l, byLine.get(l.id) || [], ledger));
    }
  }
  return out;
}

export type NextAction =
  | { kind: "create" }
  | { kind: "start"; noteId: string; visit: number }
  | { kind: "complete"; noteId: string; visit: number }
  | { kind: "continue"; fromNoteId: string; visit: number }
  | { kind: "none" };

/**
 * What the row's main button does now. Planned → Start creates the first visit (charged). Charged →
 * Start moves its note to Ongoing. Started → Complete the current visit; when that visit is done and
 * more are planned, Start continues into the next (no charge).
 */
export function nextAction(p: LineProgress, line: PlanLine): NextAction {
  if (p.state === "cancelled" || p.state === "done") return { kind: "none" };
  if (p.state === "planned") return { kind: "create" };
  const cur = p.notesByVisit.get(p.currentVisit);
  if (!cur) return { kind: "none" };
  if (cur.status === "Ongoing") return { kind: "complete", noteId: cur.id, visit: p.currentVisit };
  if (cur.status === "Completed") {
    return p.currentVisit < Math.max(1, line.visits) ? { kind: "continue", fromNoteId: cur.id, visit: p.currentVisit + 1 } : { kind: "none" };
  }
  return { kind: "start", noteId: cur.id, visit: p.currentVisit };
}

/** Charged notes whose line is no longer in the plan: shown once per line, never charged again. */
export function orphanNotes(planId: string, plan: PlanV2, notes: readonly ClinicalNoteLite[]): Array<{ lineId: string; note: ClinicalNoteLite }> {
  const known = new Set(plan.options.flatMap((o) => o.lines.map((l) => l.id)));
  const out: Array<{ lineId: string; note: ClinicalNoteLite }> = [];
  for (const [lineId, list] of notesOfPlan(planId, notes)) {
    if (known.has(lineId)) continue;
    const first = list.find((n) => visitOf(n) === 1) || list[0];
    out.push({ lineId, note: first });
  }
  return out;
}

/** "x of y done" on a plan card: the option shown, cancelled lines left out. */
export function planDoneCount(planId: string, plan: PlanV2, notes: readonly ClinicalNoteLite[]): { done: number; total: number } {
  const lines = shownOption(plan).lines.filter(isActiveLine);
  const states = lineStates(planId, plan, notes);
  return { done: lines.filter((l) => states.get(l.id)?.state === "done").length, total: lines.length };
}

export function doneCountWords(c: { done: number; total: number }, lang: Lang): string {
  if (!c.total) return lang === "ar" ? "فاضية" : "empty";
  return lang === "ar" ? `${c.done} من ${c.total} خلصوا` : `${c.done} of ${c.total} done`;
}

/** The row's state line. */
export function stateWords(p: LineProgress, line: PlanLine, lang: Lang): string {
  const ar = lang === "ar";
  const visits = Math.max(1, line.visits);
  switch (p.state) {
    case "planned":
      return ar ? "متخطط · لسه متحسبش" : "Planned · not charged yet";
    case "charged":
      return ar ? "اتحسب · لسه مبدأش" : "Charged · not started";
    case "started":
      if (visits <= 1) return ar ? "بدأ" : "Started";
      return ar ? `بدأ · زيارة ${p.currentVisit} من ${visits}` : `Started · visit ${p.currentVisit} of ${visits}`;
    case "done":
      return ar ? "خلص" : "Done";
    default:
      return ar ? "اتلغى" : "Cancelled";
  }
}

export const ORPHAN_WORDS = { en: "Charged · no longer in this plan", ar: "اتحسب · مبقاش في الخطة" };

/** Teeth of a saved note: "16,17" / "16, 17" → [16, 17]; "Gen" or blank → []. */
function noteTeeth(tooth: unknown): number[] {
  return String(tooth || "")
    .split(/[,\s]+/)
    .map((t) => t.trim())
    .filter((t) => /^\d{2}$/.test(t))
    .map(Number);
}

export type PlanMatch = { planId: string; optionId: string; lineId: string; title: string };

/**
 * The link-ask (part 8, tightened after review): a treatment saved by hand that can stand in for a
 * job of an Active plan. Same service; it covers EVERY tooth of the line (a line with no teeth: any);
 * it carries a real charge of its own (a charge link, a price above 0, not a continued visit, not
 * saved off the account); the job not charged yet and not cancelled, in the option the patient
 * chose. The first match in plan order; null when there is none. A note from a plan is never asked
 * about. The server checks all of it again when the answer is yes.
 */
export function matchPlannedLine(
  plans: ReadonlyArray<{ id: string; plan: PlanV2 }>,
  saved: { serviceId?: unknown; tooth?: unknown; planId?: unknown; ledgerId?: unknown; cost?: unknown; isContinued?: unknown; continuedFromNoteId?: unknown },
  notes: readonly ClinicalNoteLite[],
): PlanMatch | null {
  if (saved.planId) return null;
  const serviceId = typeof saved.serviceId === "string" ? saved.serviceId : "";
  if (!serviceId) return null;
  const realCharge =
    typeof saved.ledgerId === "string" && saved.ledgerId !== "" && (Number(saved.cost) || 0) > 0 && saved.isContinued !== true && !saved.continuedFromNoteId;
  if (!realCharge) return null;
  const teeth = noteTeeth(saved.tooth);
  for (const { id, plan } of plans) {
    if (plan.planStatus !== "active") continue;
    const option = shownOption(plan);
    if (plan.chosenOptionId !== option.id) continue;
    const states = lineStates(id, plan, notes);
    for (const line of option.lines) {
      if (!isActiveLine(line) || line.serviceId !== serviceId) continue;
      if (states.get(line.id)?.state !== "planned") continue;
      if (line.teeth.every((t) => teeth.includes(t))) return { planId: id, optionId: option.id, lineId: line.id, title: plan.title };
    }
  }
  return null;
}
