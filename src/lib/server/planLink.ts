/**
 * Plan jobs on the clinical procedures route (dentist web part 8, W4 part 2).
 *
 * A plan job's progress lives on its clinical notes, never on the plan: a note made from a plan
 * carries `planId`, `planOptionId`, `planLineId` and `planVisit` (1-based). The FIRST visit's note is
 * the job's charge; later visits are Continue notes at no cost. Owner, 2026-12-09: a job is charged
 * ONCE, only by Start or by Charge — never twice.
 *
 * Charge-once has two locks: the first visit's note id is fixed (`req_pl_{planId}_{lineId}`, so a
 * second create lands on the same document and is answered as a repeat), and the create transaction
 * refuses when ANY other note already holds that plan line's first visit (a treatment saved by hand
 * and then linked to the line).
 *
 * A note without plan fields never reaches anything here: old records behave exactly as before.
 *
 * Every plan transaction (charge, link, continue, cancel) also reads and writes one small lock
 * document per plan (`plan_job_locks/{planId}`, server only). Two of them on the same plan therefore
 * never run side by side: the second is retried by Firestore and sees what the first wrote — a
 * charge racing a link, or two lines racing for the plan discount.
 */

import { FieldValue } from "firebase-admin/firestore";
import { adminClinicDoc } from "@/lib/adminClinicDb";
import { DISCOUNTS_DOC, parseDiscountSettings } from "@/lib/priceLists";
import { PRIVATE_PAYER_ID } from "@/lib/payers";
import { isActiveLine, isPlanV2, lineChargeFigures, toPlanV2, type PlanLine, type PlanOption, type PlanV2 } from "@/lib/plansV2";

/** Ids that go into a document id: letters, digits, `_` and `-` only. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,60}$/;
export const MAX_PLAN_VISIT = 20;

export type PlanRef = { planId: string; optionId: string; lineId: string; visit: number };

/** `plan` from a request body: null when absent, "bad" when present but malformed. */
export function parsePlanRef(raw: unknown): PlanRef | null | "bad" {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object") return "bad";
  const r = raw as Record<string, unknown>;
  const planId = typeof r.planId === "string" ? r.planId.trim() : "";
  const optionId = typeof r.optionId === "string" ? r.optionId.trim() : "";
  const lineId = typeof r.lineId === "string" ? r.lineId.trim() : "";
  const visit = r.visit === undefined ? 1 : Number(r.visit);
  if (!SAFE_ID.test(planId) || !SAFE_ID.test(optionId) || !SAFE_ID.test(lineId)) return "bad";
  if (!Number.isInteger(visit) || visit < 1 || visit > MAX_PLAN_VISIT) return "bad";
  return { planId, optionId, lineId, visit };
}

/** The first visit's note id: one per plan line, so a second Charge/Start lands on the same document. */
export function planChargeKey(ref: Pick<PlanRef, "planId" | "lineId">): string {
  return `pl_${ref.planId}_${ref.lineId}`;
}

/** The fields a plan note and its charge carry. */
export function planNoteFields(ref: PlanRef, visit = ref.visit) {
  return { planId: ref.planId, planOptionId: ref.optionId, planLineId: ref.lineId, planVisit: visit };
}

/** The per-plan lock every plan transaction reads first and writes last (see the header). */
export const PLAN_LOCKS = "plan_job_locks";
export function planLockRef(clinicId: string, planId: string) {
  return adminClinicDoc(clinicId, PLAN_LOCKS, planId);
}
export function planLockWrite(planId: string) {
  return { planId, touchedAt: FieldValue.serverTimestamp() };
}

/** True when a stored note carries a plan link (any of the four fields). */
export function hasPlanFields(note: Record<string, unknown> | undefined | null): boolean {
  if (!note) return false;
  return ["planId", "planOptionId", "planLineId", "planVisit"].some((k) => note[k] !== undefined && note[k] !== null && note[k] !== "");
}

export type PlanLineHit = { plan: PlanV2; option: PlanOption; line: PlanLine; priceListId: string; title: string };
export type PlanLineMiss = { status: number; reason: string; error: string };

export const PLAN_MESSAGES = {
  notFound: "That plan no longer exists. Refresh the Plan tab.",
  notV2: "Only plans made with the new plan builder can charge treatments.",
  otherPatient: "That plan belongs to another patient.",
  noLine: "That treatment is no longer in this plan. Refresh the Plan tab.",
  cancelled: "That treatment was cancelled in the plan.",
  serviceChanged: "That treatment changed in the plan. Refresh the Plan tab and try again.",
  alreadyCharged: "This treatment was already charged from the plan.",
  alreadyLinked: "That treatment is already linked to a plan.",
  lineTaken: "That plan treatment already has a treatment in the clinical notes.",
  badRef: "Invalid plan treatment.",
  notChosen: "That option is not the one the patient chose. Refresh the Plan tab.",
  notActive: "That plan is not Active. Refresh the Plan tab.",
  noDentist: "Pick a dentist first.",
  linkNotCharged: "Only a treatment saved with its own charge can be marked in the plan.",
  linkTeeth: "That treatment does not cover all the teeth of the plan treatment.",
  statusBack: "That visit is already further on.",
  shareMoved: "Another treatment of this plan was charged at the same moment. Press again.",
  allVisits: "All visits of this treatment are already there.",
  jobPaid: "This treatment has a payment. Refund it from the Money tab first.",
  jobDone: "Done treatments can't be cancelled.",
  jobChanged: "That treatment changed meanwhile. Refresh the Plan tab and try again.",
};

/** Teeth of a stored note's tooth text: "16,17" → [16, 17]; "Gen" or blank → []. */
export function toothList(tooth: unknown): number[] {
  return String(tooth || "")
    .split(/[,\s]+/)
    .map((t) => t.trim())
    .filter((t) => /^\d{2}$/.test(t))
    .map(Number);
}

/** Does a saved treatment cover the whole plan line (every tooth of it; a line with no teeth: yes)? */
export function coversLine(lineTeeth: readonly number[], tooth: unknown): boolean {
  const teeth = toothList(tooth);
  return lineTeeth.every((t) => teeth.includes(t));
}

/** The dentist a plan job is charged to: the line's own, else the plan's; "" = none. */
export function planLineDentist(hit: Pick<PlanLineHit, "line" | "plan">): string {
  return hit.line.dentistId || hit.plan.dentistId || "";
}

/** Where a visit stands, for "a plan Start never moves it back". */
export function statusRank(status: unknown): number {
  return status === "Completed" ? 2 : status === "Ongoing" ? 1 : 0;
}

/**
 * The plan line a request names, checked: a v2 plan of this patient, the line in that option, not
 * cancelled. `data` is the plan document as read (inside or outside a transaction).
 *
 * `strict` (charge, link, a Plan-tab continue): the plan is Active and the line is in the option the
 * patient chose. Lenient (the Clinical tab's Continue, Cancel): the line only has to be there.
 */
export function checkPlanLine(
  data: Record<string, unknown> | undefined,
  exists: boolean,
  ref: Pick<PlanRef, "planId" | "optionId" | "lineId">,
  patientId: string,
  strict = true,
): PlanLineHit | PlanLineMiss {
  if (!exists || !data) return { status: 404, reason: "planNotFound", error: PLAN_MESSAGES.notFound };
  if (!isPlanV2(data)) return { status: 400, reason: "planNotV2", error: PLAN_MESSAGES.notV2 };
  if (String(data.patientId || "") !== patientId) return { status: 409, reason: "planOtherPatient", error: PLAN_MESSAGES.otherPatient };
  const plan = toPlanV2(data);
  const option = plan.options.find((o) => o.id === ref.optionId);
  const line = option?.lines.find((l) => l.id === ref.lineId);
  if (!option || !line || !line.serviceId) return { status: 409, reason: "planLineGone", error: PLAN_MESSAGES.noLine };
  if (!isActiveLine(line)) return { status: 409, reason: "planLineCancelled", error: PLAN_MESSAGES.cancelled };
  if (strict && plan.planStatus !== "active") return { status: 409, reason: "planNotActive", error: PLAN_MESSAGES.notActive };
  if (strict && plan.chosenOptionId !== ref.optionId) return { status: 409, reason: "planNotChosen", error: PLAN_MESSAGES.notChosen };
  return { plan, option, line, priceListId: typeof data.priceListId === "string" ? data.priceListId : "", title: plan.title };
}

export function isMiss(x: PlanLineHit | PlanLineMiss): x is PlanLineMiss {
  return "error" in x;
}

/**
 * The request a plan Charge/Start is priced from: everything comes from the stored plan line (the
 * server never trusts the screen's copy of a plan that may have changed on another device). The
 * discount is the line's own plus its share of the whole-plan discount, capped so the shares of the
 * plan's charged lines never add up to more than the whole-plan discount (`alreadyShared`; the
 * create transaction re-reads it and refuses when it moved meanwhile).
 * It then goes through the route's own pricing, discount limits (W7) and payer rules.
 *
 * Built from a whitelist: of the request only the patient, the visit, the state, the day, the note
 * text and the branch are kept. Nothing else the screen sent is spread in, and a plan job always
 * goes on the account (`addToLedger: true`).
 */
export async function planChargeRequest(args: {
  clinicId: string;
  body: Record<string, unknown>;
  hit: PlanLineHit;
  serviceName: string;
  alreadyShared: number;
}): Promise<{ body: Record<string, unknown>; share: number }> {
  const { hit } = args;
  const f = lineChargeFigures(hit.option, hit.plan.planDiscount, hit.line.id);
  const share = Math.max(0, Math.min(f.share, Math.round((f.planOff - args.alreadyShared) * 100) / 100));
  const discount = Math.round((f.gross - f.net + share) * 100) / 100;
  let reason: string | null = null;
  if (discount > 0) {
    const snap = await adminClinicDoc(args.clinicId, "settings", DISCOUNTS_DOC).get();
    const reasons = parseDiscountSettings(snap.exists ? snap.data() : null).reasons;
    reason = reasons.includes("Other") ? "Other" : reasons[0] || "Other";
  }
  const payerId = hit.line.payerId && hit.line.payerId !== PRIVATE_PAYER_ID ? hit.line.payerId : PRIVATE_PAYER_ID;
  const sent = args.body;
  const text = (k: string) => (typeof sent[k] === "string" && (sent[k] as string).trim() ? { [k]: sent[k] as string } : {});
  const body: Record<string, unknown> = {
    patientId: sent.patientId,
    ...text("appointmentId"),
    ...text("status"),
    ...text("date"),
    ...text("note"),
    ...text("branchId"),
    ...text("clinicId"),
    addToLedger: true,
    procedures: [args.serviceName],
    selectedTeeth: hit.line.teeth.map(String),
    tooth: "",
    unitCost: hit.line.unitPrice,
    pricingMode: hit.line.pricingMode,
    doctorId: planLineDentist(hit),
    payerId,
    discountMode: discount > 0 ? "fixed" : "none",
    discountValue: discount > 0 ? discount : null,
    discountReason: reason,
  };
  if (payerId === PRIVATE_PAYER_ID && hit.priceListId) body.priceListId = hit.priceListId;
  return { body, share };
}
