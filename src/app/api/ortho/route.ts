import { reportServerError } from "@/lib/server/reportError";
/**
 * Every write to an ortho instalment case, and the only door ortho money comes in through.
 *
 * Spec: docs/superpowers/specs/2026-12-07-ortho-money-design.md §1, §3.
 *
 * An ortho case (`ortho_plans`) has no charge row: what the patient owes is worked out from the
 * plan and the case's payments (`lib/ortho/schedule`). The payments are ordinary ledger `payment`
 * rows marked `orthoCaseId`, so cash totals, the daily sheet and the dentist's earnings read them
 * with no change. Their share (the orthodontist's, the lab's, the clinic's) is worked out here,
 * once, when the money is taken, from the payments actually in the database, inside the same
 * transaction as the write — the same rules `/api/finance/ledger` keeps for normal payments.
 *
 * Nothing about how a payment is applied to the instalments is stored: the table is redrawn from
 * the plan and the payments every time it is read.
 */

import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";
import { staffDataWithPay } from "@/lib/server/staffPay";
import { adminClinicCollection, adminClinicDoc, resolveUserClinicId } from "@/lib/adminClinicDb";
import { requireStaffPermission } from "@/lib/apiStaffAuth";
import { hasFeature } from "@/lib/subscriptions";
import type { Clinic } from "@/types/saas";
import { recordMoneyChange } from "@/lib/server/ledgerAudit";
import { afterLedgerCreate, afterLedgerUpdate } from "@/lib/alerts/moneyAlerts";
import { assertBranchAllowed, assertRowBranchAllowed, automaticBranch } from "@/lib/server/branchAccess";
import { mintReceiptNumber } from "@/lib/server/receiptCounter";
import { DISCOUNTS_DOC, parseDiscountSettings } from "@/lib/priceLists";
import { PAST_DAY_LOCKED_MESSAGE, refusesPastPayment, refusesPastPaymentEdit } from "@/lib/pastDayLock";
import { isFullAccessRole } from "@/lib/permissions";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";
import { orthoPaymentOrder, orthoState } from "@/lib/ortho/schedule";
import { orthoShare, readOrthoPay } from "@/lib/ortho/share";
import { groupOrthoPayments, orthoPaymentFromLedger, ORTHO_PAYMENT_CATEGORY, ORTHO_REFUND_CATEGORY } from "@/lib/ortho/workRows";
import { finishedCaseNowOwes, orthoCaseFromDoc } from "@/lib/ortho/caseDoc";
import type { OrthoCase, OrthoPayment, OrthoStopEnding } from "@/lib/ortho/types";
import { logActivityServer } from "@/lib/server/systemLog";
import { SETTLEMENTS_COLLECTION } from "@/lib/staffSettlement";
import { setNewSettlement } from "@/lib/server/staffSettlementWrite";
import { restampStaffSettlementsFor } from "@/lib/server/staffSettlementSync";
import { DAY_CLOSED, newRowDay } from "@/lib/dayClose";
import { dayClosedRefusal, moneyTodayFor, placeNewRow, readCloseDaySettings, sentDateOf, sitsOnClosedDay } from "@/lib/dayCloseServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PLANS = "ortho_plans";

type Actor = { uid: string; name: string; role: string };
type Body = Record<string, unknown>;

/**
 * A refusal, thrown from anywhere (inside a transaction too) and answered by the dispatcher as
 * `{ ok: false, reason, error, ...extra }`. `error` is the sentence a person reads, English / Arabic.
 */
class OrthoRefusal extends Error {
  constructor(readonly status: number, readonly reason: string, readonly text: string, readonly extra: Record<string, unknown> = {}) {
    super(reason);
    this.name = "OrthoRefusal";
  }
}
const refuse = (status: number, reason: string, text: string, extra?: Record<string, unknown>) => new OrthoRefusal(status, reason, text, extra);
const badInput = (text: string) => refuse(400, "BAD_INPUT", text);

const NOT_FOUND = () => refuse(404, "NOT_FOUND", "That ortho case no longer exists. Refresh and try again. / حالة التقويم دي مش موجودة. حدّث الصفحة وحاول تاني.");

/**
 * Rounded the way the row stores it, so a figure is judged as it will be saved. Anything that is not
 * a finite number stays NaN, so text like "abc" is refused rather than read as 0.
 */
const money = (value: number) => (Number.isFinite(value) ? Number(value.toFixed(2)) : NaN);
const EPS = 0.005;

/** A number from JSON, or NaN for anything that is not one (a blank or missing field included). */
function num(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "") return Number(v);
  return NaN;
}

/** A real calendar day in YYYY-MM-DD form (2026-02-30 is not one). */
function isYmd(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** Today in the clinic's zone. */
const clinicToday = () => ymdInTimeZone(clinicTimeZone());

/** Whether the past-day lock can refuse this person (read only when it could matter, as in the ledger route). */
async function pastDayLockOn(clinicId: string, actor: Actor): Promise<boolean> {
  if (isFullAccessRole(actor.role)) return false;
  const snap = await adminClinicDoc(clinicId, "settings", DISCOUNTS_DOC).get();
  return parseDiscountSettings(snap.data() ?? null).lockPastPaymentsNonAdmin;
}

/** The plan's numbers, checked together. Null when they hold; otherwise the sentence to show. */
function planError(p: { total: number; downPayment: number; months: number; dueDay: number; openingPaid: number; startDate: unknown }): string | null {
  if (!Number.isFinite(p.total) || p.total <= 0) return "Enter a total greater than zero. / اكتب إجمالي أكبر من صفر.";
  if (!Number.isFinite(p.downPayment) || p.downPayment < 0 || p.downPayment > p.total) {
    return "The down payment must be between 0 and the total. / المقدم لازم يكون بين صفر والإجمالي.";
  }
  if (!Number.isInteger(p.months) || p.months < 1 || p.months > 60) return "Months must be a whole number from 1 to 60. / عدد الشهور لازم يكون رقم صحيح من ١ لـ ٦٠.";
  if (!Number.isInteger(p.dueDay) || p.dueDay < 1 || p.dueDay > 28) return "The due day must be a day from 1 to 28. / يوم القسط لازم يكون من ١ لـ ٢٨.";
  if (!Number.isFinite(p.openingPaid) || p.openingPaid < 0 || p.openingPaid > p.total) {
    return "Already paid must be between 0 and the total. / المدفوع قبل كده لازم يكون بين صفر والإجمالي.";
  }
  if (!isYmd(p.startDate)) return "Enter a valid start date. / اكتب تاريخ بداية صحيح.";
  return null;
}

/** A staff member who can be the case's orthodontist, or a refusal. */
async function readDoctor(clinicId: string, doctorId: unknown): Promise<{ id: string; name: string }> {
  const id = typeof doctorId === "string" ? doctorId.trim() : "";
  const snap = id ? await adminClinicDoc(clinicId, "staff", id).get() : null;
  if (!snap?.exists) throw badInput("Choose the orthodontist from the staff list. / اختار أخصائي التقويم من قائمة الفريق.");
  const name = snap.data()?.name;
  return { id, name: typeof name === "string" ? name : "" };
}

/** The case, read outside a transaction, for the branch check. Every action re-reads it inside its transaction. */
async function caseForGate(clinicId: string, actor: Actor, caseId: string) {
  if (!caseId) throw badInput("Which ortho case? / أنهي حالة تقويم؟");
  const snap = await adminClinicDoc(clinicId, PLANS, caseId).get();
  if (!snap.exists) throw NOT_FOUND();
  const data = snap.data() || {};
  const gate = await assertRowBranchAllowed({ clinicId, uid: actor.uid, role: actor.role, rowBranchId: data.branchId });
  return { data, gate };
}

/** The case's ortho money, read inside the transaction: its rows, and its payments and refunds as the engine reads them. */
async function readCaseMoney(txn: FirebaseFirestore.Transaction, clinicId: string, caseId: string) {
  const snap = await txn.get(adminClinicCollection(clinicId, "ledger").where("orthoCaseId", "==", caseId));
  const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }));
  const { paymentsByCase, refundsByCase } = groupOrthoPayments(rows);
  return { rows, payments: paymentsByCase[caseId] || [], refunds: refundsByCase[caseId] || [] };
}

/** What the lab bills already took from these payments (their saved `labFee`). */
function labTakenBy(rows: readonly Record<string, unknown>[], payments: readonly OrthoPayment[]): number {
  const ids = new Set(payments.map((p) => p.id));
  return money(rows.reduce((a, r) => a + (ids.has(String(r.id)) && r.category === ORTHO_PAYMENT_CATEGORY ? Number(r.labFee) || 0 : 0), 0));
}

/** The clinic day the case document was created on ("" when it has no readable `createdAt`). */
function createdYmd(d: Record<string, unknown>): string {
  const raw = d.createdAt as { toDate?: () => Date } | null | undefined;
  if (!raw || typeof raw.toDate !== "function") return "";
  const at = raw.toDate();
  return Number.isNaN(at.getTime()) ? "" : ymdInTimeZone(clinicTimeZone(), at);
}

/**
 * A payment's day: not after today (R18), and not before the case exists. A case may start on a
 * later day (owner, 2026-12-09, overturning R21), and the patient often pays the down payment the
 * day the case is opened, so the earliest day is the EARLIER of the start and the day it was created.
 */
function paymentDateError(date: string, startDate: string, createdOn: string, today: string): OrthoRefusal | null {
  if (date > today) return badInput("A payment can't be dated after today. / مينفعش الدفعة تتسجّل بتاريخ بعد النهارده.");
  const earliest = createdOn && (!startDate || createdOn < startDate) ? createdOn : startDate;
  if (earliest && date < earliest) return badInput("A payment can't be dated before the case was opened. / مينفعش الدفعة تتسجّل بتاريخ قبل فتح الحالة.");
  return null;
}

const stamp = (actor: Actor) => ({ updatedAt: FieldValue.serverTimestamp(), updatedBy: actor.uid, updatedByName: actor.name });

/** Audit + activity line for a change to the case document itself. */
function recordPlanChange(args: {
  clinicId: string; actor: Actor; caseId: string; action: "create" | "update"; via: string;
  before?: Record<string, unknown>; after: Record<string, unknown>; activity: string; details: string;
}) {
  return recordMoneyChange({
    entry: {
      clinicId: args.clinicId, action: args.action, collection: "ortho_plans", documentId: args.caseId,
      before: args.before ?? null, after: args.after, actor: args.actor, via: `ortho:${args.via}`,
    },
    action: args.activity,
    details: args.details,
  });
}

// ---------------------------------------------------------------------------------------------
// start-case
// ---------------------------------------------------------------------------------------------

async function startCase(clinicId: string, actor: Actor, body: Body) {
  const patientId = typeof body.patientId === "string" ? body.patientId.trim() : "";
  if (!patientId) throw badInput("Choose the patient. / اختار المريض.");
  const plan = {
    total: money(num(body.total)),
    downPayment: money(num(body.downPayment ?? 0)),
    months: num(body.months),
    dueDay: num(body.dueDay),
    openingPaid: money(num(body.openingPaid ?? 0)),
    startDate: body.startDate,
  };
  const wrong = planError(plan);
  if (wrong) throw badInput(wrong);
  // A case may start on a later day (owner, 2026-12-09, overturning R21): the down payment can be
  // taken today, before the start (see paymentDateError).
  const startDate = plan.startDate as string;

  const patientSnap = await adminClinicDoc(clinicId, "patients", patientId).get();
  if (!patientSnap.exists) throw refuse(404, "NO_PATIENT", "That patient no longer exists. / المريض ده مش موجود.");
  const patientName = typeof patientSnap.data()?.name === "string" ? (patientSnap.data()!.name as string) : "";
  const doctor = await readDoctor(clinicId, body.doctorId);

  const branch = await assertBranchAllowed({
    clinicId, uid: actor.uid, role: actor.role, branchId: body.branchId,
    fallback: (branches) => automaticBranch(clinicId, branches, { patientId }),
  });
  if (!branch.ok) return branch.response;

  const ref = adminClinicCollection(clinicId, PLANS).doc();
  const doc: Record<string, unknown> = {
    patientId,
    patientName,
    doctorId: doctor.id,
    doctorName: doctor.name,
    // The first orthodontist from the start, so "who was it on this day" always has an answer.
    doctorHistory: [{ doctorId: doctor.id, doctorName: doctor.name, from: startDate }],
    total: plan.total,
    downPayment: plan.downPayment,
    months: plan.months,
    dueDay: plan.dueDay,
    startDate,
    openingPaid: plan.openingPaid,
    labBills: [],
    status: "active",
    ...(branch.branchId ? { branchId: branch.branchId } : {}),
    createdBy: actor.uid,
    createdByName: actor.name,
  };

  await adminDb().runTransaction(async (txn) => {
    // One active case per patient. Read in the transaction, so two starts at once cannot both pass.
    const existing = await txn.get(adminClinicCollection(clinicId, PLANS).where("patientId", "==", patientId));
    if (existing.docs.some((d) => d.data().status === "active")) {
      throw refuse(409, "ACTIVE_EXISTS", "This patient already has an active ortho case. / المريض ده عنده حالة تقويم شغّالة بالفعل.");
    }
    txn.set(ref, { ...doc, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), updatedBy: actor.uid, updatedByName: actor.name });
  });

  await recordPlanChange({
    clinicId, actor, caseId: ref.id, action: "create", via: "start-case", after: doc,
    activity: "Ortho Case Started",
    details: `${patientName || patientId}: ${plan.total} EGP, ${plan.downPayment} down, ${plan.months} months, with ${doctor.name || doctor.id}`,
  });
  return NextResponse.json({ ok: true, id: ref.id });
}

// ---------------------------------------------------------------------------------------------
// change-plan
// ---------------------------------------------------------------------------------------------

async function changePlan(clinicId: string, actor: Actor, body: Body) {
  const caseId = String(body.caseId || "").trim();
  const { gate } = await caseForGate(clinicId, actor, caseId);
  if (!gate.ok) return gate.response;

  const result = await adminDb().runTransaction(async (txn) => {
    const ref = adminClinicDoc(clinicId, PLANS, caseId);
    const snap = await txn.get(ref);
    if (!snap.exists) throw NOT_FOUND();
    const before = snap.data() || {};
    const c = orthoCaseFromDoc(caseId, before);
    if (c.status !== "active") throw refuse(409, "CASE_CLOSED", "This case is no longer active, so its plan can't change. / الحالة دي مش شغّالة، فمينفعش تتغيّر خطتها.");

    const next = {
      total: body.total === undefined ? c.total : money(num(body.total)),
      months: body.months === undefined ? c.months : num(body.months),
      dueDay: body.dueDay === undefined ? c.dueDay : num(body.dueDay),
    };
    const wrong = planError({ ...next, downPayment: c.downPayment, openingPaid: c.openingPaid, startDate: c.startDate });
    if (wrong) throw badInput(wrong);

    const { payments } = await readCaseMoney(txn, clinicId, caseId);
    const paid = money(c.openingPaid + payments.reduce((a, p) => a + p.amount, 0));
    if (next.total < paid - EPS) {
      throw refuse(409, "BELOW_PAID", `The total can't be less than the ${paid} EGP already paid. / الإجمالي مينفعش يبقى أقل من ${paid} جنيه اتدفعوا بالفعل.`, { paid });
    }

    const update = { ...next, ...stamp(actor) };
    txn.update(ref, update);
    return { before, after: next, c };
  });

  await recordPlanChange({
    clinicId, actor, caseId, action: "update", via: "change-plan", before: result.before, after: result.after,
    activity: "Ortho Plan Changed",
    details: `${result.c.patientName || result.c.patientId}: ${result.c.total} → ${result.after.total} EGP, ${result.c.months} → ${result.after.months} months, day ${result.c.dueDay} → ${result.after.dueDay}`,
  });
  return NextResponse.json({ ok: true, id: caseId });
}

// ---------------------------------------------------------------------------------------------
// move-doctor
// ---------------------------------------------------------------------------------------------

async function moveDoctor(clinicId: string, actor: Actor, body: Body) {
  const caseId = String(body.caseId || "").trim();
  const { gate } = await caseForGate(clinicId, actor, caseId);
  if (!gate.ok) return gate.response;
  const doctor = await readDoctor(clinicId, body.doctorId);
  if (body.date !== undefined && !isYmd(body.date)) throw badInput("Enter a valid date. / اكتب تاريخ صحيح.");
  let from = isYmd(body.date) ? body.date : clinicToday();

  const result = await adminDb().runTransaction(async (txn) => {
    const ref = adminClinicDoc(clinicId, PLANS, caseId);
    const snap = await txn.get(ref);
    if (!snap.exists) throw NOT_FOUND();
    const before = snap.data() || {};
    const c = orthoCaseFromDoc(caseId, before);
    if (c.status === "finished") throw refuse(409, "CASE_CLOSED", "This case is finished. / الحالة دي خلصت.");
    if (c.doctorId === doctor.id) throw badInput("This orthodontist already has the case. / الحالة مع أخصائي التقويم ده بالفعل.");
    let doctorHistory: OrthoCase["doctorHistory"];
    if (c.startDate > clinicToday()) {
      // The case has not started yet, so the first orthodontist never treated it: the new one
      // takes it from the start, in place of the first, and no move is added.
      from = c.startDate;
      doctorHistory = [{ doctorId: doctor.id, doctorName: doctor.name, from }, ...c.doctorHistory.slice(1)];
    } else {
      // A move lands on the case's timeline: not before the start or the last move, not in the future.
      const earliest = c.doctorHistory.reduce((a, h) => (typeof h.from === "string" && h.from > a ? h.from : a), c.startDate);
      if (from < earliest) {
        throw badInput(`The move can't be dated before ${earliest} (the start or the last move). / مينفعش النقل يبقى قبل ${earliest} (البداية أو آخر نقل).`);
      }
      if (from > clinicToday()) throw badInput("The move can't be dated after today. / مينفعش النقل يبقى بتاريخ بعد النهارده.");
      doctorHistory = [...c.doctorHistory, { doctorId: doctor.id, doctorName: doctor.name, from }];
    }
    const after = { doctorId: doctor.id, doctorName: doctor.name, doctorHistory };
    txn.update(ref, { ...after, ...stamp(actor) });
    return { before, after, c };
  });

  await recordPlanChange({
    clinicId, actor, caseId, action: "update", via: "move-doctor", before: result.before, after: result.after,
    activity: "Ortho Doctor Moved",
    details: `${result.c.patientName || result.c.patientId}: ${result.c.doctorName || result.c.doctorId} → ${doctor.name || doctor.id} from ${from}`,
  });
  return NextResponse.json({ ok: true, id: caseId });
}

// ---------------------------------------------------------------------------------------------
// add-lab-bill
// ---------------------------------------------------------------------------------------------

async function addLabBill(clinicId: string, actor: Actor, body: Body) {
  const caseId = String(body.caseId || "").trim();
  const amount = money(num(body.amount));
  if (!Number.isFinite(amount) || amount < 0.01) throw badInput("Enter an amount greater than zero. / اكتب مبلغ أكبر من صفر.");
  if (body.date !== undefined && !isYmd(body.date)) throw badInput("Enter a valid date. / اكتب تاريخ صحيح.");
  const date = isYmd(body.date) ? body.date : clinicToday();
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 200) : "";
  const { gate } = await caseForGate(clinicId, actor, caseId);
  if (!gate.ok) return gate.response;

  const bill = { id: adminClinicCollection(clinicId, PLANS).doc().id, amount, date, note };
  const result = await adminDb().runTransaction(async (txn) => {
    const ref = adminClinicDoc(clinicId, PLANS, caseId);
    const snap = await txn.get(ref);
    if (!snap.exists) throw NOT_FOUND();
    const before = snap.data() || {};
    const c = orthoCaseFromDoc(caseId, before);
    if (c.status === "finished") throw refuse(409, "CASE_CLOSED", "This case is finished, so it takes no more lab bills. / الحالة دي خلصت، فمينفعش يتضاف عليها فواتير معمل.");
    const after = { labBills: [...c.labBills, bill] };
    txn.update(ref, { ...after, ...stamp(actor) });
    return { before, after, c };
  });

  await recordPlanChange({
    clinicId, actor, caseId, action: "update", via: "add-lab-bill", before: result.before, after: result.after,
    activity: "Ortho Lab Bill Added",
    details: `${result.c.patientName || result.c.patientId}: lab bill ${amount} EGP on ${date}${note ? ` (${note})` : ""}`,
  });
  return NextResponse.json({ ok: true, id: caseId, billId: bill.id });
}

// ---------------------------------------------------------------------------------------------
// take-payment
// ---------------------------------------------------------------------------------------------

/** A payment method is a short label ("Cash", "InstaPay"), capped like stop-case's refund method. */
const METHOD_MAX = 40;
function methodFrom(raw: unknown): string | null {
  const method = typeof raw === "string" && raw.trim() ? raw.trim() : null;
  if (method && method.length > METHOD_MAX) {
    throw badInput(`Keep the payment method to ${METHOD_MAX} characters. / طريقة الدفع لازم تكون ${METHOD_MAX} حرف أو أقل.`);
  }
  return method;
}

const OVERPAY_TEXT = (remaining: number) =>
  `This is more than the ${remaining} EGP left on the case. / المبلغ ده أكتر من ${remaining} جنيه الباقيين على الحالة.`;

async function takePayment(clinicId: string, actor: Actor, body: Body) {
  const caseId = String(body.caseId || "").trim();
  const amount = money(num(body.amount));
  if (!Number.isFinite(amount) || amount < 0.01) throw badInput("Enter an amount greater than zero. / اكتب مبلغ أكبر من صفر.");
  if (body.date !== undefined && !isYmd(body.date)) throw badInput("Enter a valid date. / اكتب تاريخ صحيح.");
  const today = clinicToday();
  const date = isYmd(body.date) ? body.date : today;
  const method = methodFrom(body.method) ?? "Cash";

  // Close the day, read once (as in the ledger route). Off: the lock below is judged as always.
  // On: the lock's "today" is the money day, and a sent date is judged where it will land.
  const closeDay = await readCloseDaySettings(clinicId);
  const sentDate = isYmd(body.date) ? sentDateOf(body.date) : "";
  const lockToday = closeDay.enabled ? moneyTodayFor(closeDay) : today;
  const lockDate = closeDay.enabled ? newRowDay({ sentDate, calendarToday: today, moneyToday: lockToday }) : date;
  if (lockDate < lockToday) {
    const locked = await pastDayLockOn(clinicId, actor);
    if (refusesPastPayment({ locked, role: actor.role, today: lockToday, date: lockDate })) throw refuse(403, "PAST_DAY_LOCKED", PAST_DAY_LOCKED_MESSAGE);
  }

  if (!caseId) throw badInput("Which ortho case? / أنهي حالة تقويم؟");
  const caseSnap = await adminClinicDoc(clinicId, PLANS, caseId).get();
  if (!caseSnap.exists) throw NOT_FOUND();
  const caseData = caseSnap.data() || {};
  // The money belongs to the branch on screen, as with any payment; the phone sends none, and then
  // it is the case's own branch, else the patient's, else the first.
  const branch = await assertBranchAllowed({
    clinicId, uid: actor.uid, role: actor.role, branchId: body.branchId,
    fallback: async (branches) =>
      typeof caseData.branchId === "string" && branches.some((b) => b.id === caseData.branchId)
        ? caseData.branchId
        : automaticBranch(clinicId, branches, { patientId: typeof caseData.patientId === "string" ? caseData.patientId : null }),
  });
  if (!branch.ok) return branch.response;

  // Close the day: off, the date above stands, as always. On, the money day, and a closed day for
  // this branch's drawer moves it on (placeNewRow); the row, its share, its receipt number and the
  // audit all carry the placed day, and the row says which closed day it was meant for.
  const placed: { date: string; movedFromClosedDay?: string } = closeDay.enabled
    ? await placeNewRow(clinicId, closeDay, sentDate, branch.branchId)
    : { date };
  const payDate = placed.date;
  const moved = placed.movedFromClosedDay ? { movedFromClosedDay: placed.movedFromClosedDay } : {};

  const result = await adminDb().runTransaction(async (txn) => {
    // ---- reads (a transaction takes all of them before its first write) ----
    const caseRef = adminClinicDoc(clinicId, PLANS, caseId);
    const snap = await txn.get(caseRef);
    if (!snap.exists) throw NOT_FOUND();
    const caseDoc = snap.data() || {};
    const c = orthoCaseFromDoc(caseId, caseDoc);
    if (c.status === "finished") throw refuse(409, "CASE_FINISHED", "This case is finished and takes no more payments. / الحالة دي خلصت ومبتاخدش دفعات تاني.");
    // The date the desk sent is judged first, as always.
    const dateWrong = paymentDateError(date, c.startDate, createdYmd(caseDoc), today);
    if (dateWrong) throw dateWrong;
    // A placed day EARLIER than that (the money day, before the closing time) must not fall before
    // the case was opened either. A later one (moved past a closed day) may be tomorrow: that is
    // the drawer the money is counted in, so "not after today" does not apply to it.
    if (payDate < date) {
      const placedWrong = paymentDateError(payDate, c.startDate, createdYmd(caseDoc), today);
      if (placedWrong) throw placedWrong;
    }

    // The case's payments as they stand in the database, not as a screen last saw them: two people
    // taking money at once must not both fit into the same remaining amount.
    const caseMoney = await readCaseMoney(txn, clinicId, caseId);
    const { remaining } = orthoState(c, caseMoney.payments, caseMoney.refunds, today);
    if (amount > remaining + EPS) throw refuse(409, "OVERPAY", OVERPAY_TEXT(remaining), { remaining });

    const staffSnap = c.doctorId ? await txn.get(adminClinicDoc(clinicId, "staff", c.doctorId)) : null;
    const pay = readOrthoPay(staffSnap?.exists ? await staffDataWithPay(clinicId, staffSnap, txn) : null);
    const patientSnap = await txn.get(adminClinicDoc(clinicId, "patients", c.patientId));
    const patientName = (patientSnap.exists && typeof patientSnap.data()?.name === "string" && (patientSnap.data()!.name as string)) || c.patientName || null;
    const receipt = await mintReceiptNumber(txn, { clinicId, branchId: branch.branchId, branch: branch.branch, branches: branch.branches, date: payDate });

    // Worked out once, here, and saved on the row. The new payment comes after every one already taken.
    const share = orthoShare({
      c, prior: caseMoney.payments, priorLabTaken: labTakenBy(caseMoney.rows, caseMoney.payments), amount, date: payDate, pay,
    });

    // ---- writes ----
    const ref = adminClinicCollection(clinicId, "ledger").doc();
    const actorName = actor.name.trim() || "Staff";
    const row: Record<string, unknown> = {
      patientId: c.patientId,
      patientName,
      type: "payment",
      category: ORTHO_PAYMENT_CATEGORY,
      orthoCaseId: caseId,
      date: payDate,
      ...moved,
      description: typeof body.description === "string" && body.description.trim() ? body.description.trim().slice(0, 200) : "Ortho payment",
      paid: amount,
      amount,
      cost: 0,
      method,
      // Ortho is the patient's own cash: it settles no treatment and has no payer.
      procedureId: null,
      payerId: null,
      payerName: null,
      doctorId: c.doctorId || null,
      doctorName: c.doctorName || null,
      doctorCommissionAmount: share.doctorCommissionAmount,
      doctorCommissionPercentage: share.doctorCommissionPercentage,
      labFee: share.labFee,
      clinicProfit: share.clinicProfit,
      addedBy: actorName,
      receivedBy: actorName,
      createdBy: actor.uid,
      ...(branch.branchId ? { branchId: branch.branchId } : {}),
      receiptNumber: receipt.receiptNumber,
      receiptSeq: receipt.receiptSeq,
    };
    txn.set(ref, { ...row, createdAt: FieldValue.serverTimestamp() });
    receipt.claim();
    // Touching the case makes two payments on it at once conflict, so one always re-runs and sees
    // the other's money (the ledger query alone is not a guaranteed conflict).
    txn.update(caseRef, { lastPaymentAt: FieldValue.serverTimestamp() });
    return { id: ref.id, row, patientName };
  });

  await recordMoneyChange({
    entry: { clinicId, action: "create", collection: "ledger", documentId: result.id, after: result.row, actor, via: "ortho:take-payment" },
    action: "Ortho Payment Received",
    details: `${amount} EGP from ${result.patientName || caseId} toward ortho case ${caseId}`,
  });
  void afterLedgerCreate(clinicId, result.row, actor);
  // With the switch off nothing moves, so the answer is the old one.
  return NextResponse.json({ ok: true, id: result.id, receiptNumber: result.row.receiptNumber, ...(placed.movedFromClosedDay ? { date: payDate, movedFromClosedDay: placed.movedFromClosedDay } : {}) });
}

// ---------------------------------------------------------------------------------------------
// edit-payment
// ---------------------------------------------------------------------------------------------

async function editPayment(clinicId: string, actor: Actor, body: Body) {
  const id = String(body.id || "").trim();
  if (!id) throw badInput("Which payment? / أنهي دفعة؟");
  const amountSent = body.amount !== undefined;
  const amount = amountSent ? money(num(body.amount)) : NaN;
  if (amountSent && (!Number.isFinite(amount) || amount < 0.01)) throw badInput("Enter an amount greater than zero. / اكتب مبلغ أكبر من صفر.");
  if (body.date !== undefined && !isYmd(body.date)) throw badInput("Enter a valid date. / اكتب تاريخ صحيح.");
  const method = methodFrom(body.method);

  const notOrtho = () => badInput("This is not an ortho payment. / دي مش دفعة تقويم.");
  const firstSnap = await adminClinicDoc(clinicId, "ledger", id).get();
  if (!firstSnap.exists) throw refuse(404, "NOT_FOUND", "That payment no longer exists. Refresh and try again. / الدفعة دي مش موجودة. حدّث الصفحة وحاول تاني.");
  const first = firstSnap.data() || {};
  if (typeof first.orthoCaseId !== "string" || !first.orthoCaseId || first.category !== ORTHO_PAYMENT_CATEGORY) throw notOrtho();
  const gate = await assertRowBranchAllowed({ clinicId, uid: actor.uid, role: actor.role, rowBranchId: first.branchId });
  if (!gate.ok) return gate.response;

  const today = clinicToday();
  // Close the day, read once (as in the ledger route). Off: no closure is looked up below, and the
  // lock's "today" is the calendar day as always. On: the lock's "today" is the money day.
  const closeDay = await readCloseDaySettings(clinicId);
  const lockToday = closeDay.enabled ? moneyTodayFor(closeDay) : today;
  const patchForLock = { ...(isYmd(body.date) ? { date: body.date } : {}), ...(amountSent ? { paid: amount } : {}) };
  if (Object.keys(patchForLock).length > 0) {
    const locked = await pastDayLockOn(clinicId, actor);
    if (refusesPastPaymentEdit({ locked, role: actor.role, today: lockToday, before: first, patch: patchForLock })) {
      throw refuse(403, "PAST_DAY_LOCKED", PAST_DAY_LOCKED_MESSAGE);
    }
  }

  const result = await adminDb().runTransaction(async (txn) => {
    const ref = adminClinicDoc(clinicId, "ledger", id);
    const snap = await txn.get(ref);
    if (!snap.exists) throw refuse(404, "NOT_FOUND", "That payment no longer exists. Refresh and try again. / الدفعة دي مش موجودة. حدّث الصفحة وحاول تاني.");
    const before = snap.data() || {};
    const caseId = typeof before.orthoCaseId === "string" ? before.orthoCaseId : "";
    if (!caseId || before.category !== ORTHO_PAYMENT_CATEGORY) throw notOrtho();
    // A payment on a closed day, or one moved onto it: only the Owner — any change, the method
    // included. Read here, before any write, from the row as it stands in this transaction.
    if (closeDay.enabled && (await sitsOnClosedDay({ clinicId, actor, row: before, newDate: isYmd(body.date) ? body.date : undefined, txn }))) {
      throw new Error(DAY_CLOSED);
    }
    const caseRef = adminClinicDoc(clinicId, PLANS, caseId);
    const caseSnap = await txn.get(caseRef);
    if (!caseSnap.exists) throw NOT_FOUND();
    const caseDoc = caseSnap.data() || {};
    const c = orthoCaseFromDoc(caseId, caseDoc);
    // R24: a case stopped with a refund is settled; its payments are what the refund was measured against.
    if (c.status === "stopped" && c.stop?.ending === "refund") {
      throw refuse(409, "CASE_CLOSED", "This case was stopped with a refund, so its payments can't change. / الحالة دي اتوقّفت بمرتجع، فدفعاتها مينفعش تتغيّر.");
    }
    const caseMoney = await readCaseMoney(txn, clinicId, caseId);

    const stored = orthoPaymentFromLedger({ ...before, id });
    if (!stored) throw notOrtho();
    const edited: OrthoPayment = {
      ...stored,
      date: isYmd(body.date) ? body.date : stored.date,
      amount: amountSent ? amount : money(stored.amount),
    };
    if (edited.date !== stored.date) {
      const dateWrong = paymentDateError(edited.date, c.startDate, createdYmd(caseDoc), today);
      if (dateWrong) throw dateWrong;
    }
    const others = caseMoney.payments.filter((p) => p.id !== id);

    // What the case still owes without this payment is the most it may now be — but only an edit
    // that RAISES the amount is held to that. A stopped or paid-up case owes nothing, and a method,
    // a date or a lower amount must still be correctable there.
    const { remaining } = orthoState(c, others, caseMoney.refunds, today);
    const raised = edited.amount > money(stored.amount) + EPS;
    if (raised && edited.amount > remaining + EPS) throw refuse(409, "OVERPAY", OVERPAY_TEXT(remaining), { remaining });

    // The share again, as if the payment had been taken this way: applied after the payments before
    // it. The lab bills it may carry are what every OTHER payment has not already carried: the
    // other rows keep their saved lab fee, so counting only the earlier ones would take a lab bill
    // added after this payment a second time (once on the later payment, once here).
    const prior = others.filter((p) => orthoPaymentOrder(p, edited) < 0);
    const doctorId = typeof before.doctorId === "string" ? before.doctorId : "";
    const staffSnap = doctorId ? await txn.get(adminClinicDoc(clinicId, "staff", doctorId)) : null;
    const pay = readOrthoPay(staffSnap?.exists ? await staffDataWithPay(clinicId, staffSnap, txn) : null);
    const share = orthoShare({ c, prior, priorLabTaken: labTakenBy(caseMoney.rows, others), amount: edited.amount, date: edited.date, pay });

    const update: Record<string, unknown> = {
      paid: edited.amount,
      amount: edited.amount,
      date: edited.date,
      ...(method ? { method } : {}),
      doctorCommissionAmount: share.doctorCommissionAmount,
      doctorCommissionPercentage: share.doctorCommissionPercentage,
      labFee: share.labFee,
      clinicProfit: share.clinicProfit,
      updatedAt: FieldValue.serverTimestamp(),
      updatedByUid: actor.uid,
      updatedByName: actor.name,
    };
    txn.update(ref, update);
    // Same reason as take-payment: a second payment change on this case at once must conflict.
    // R17: a finished case this edit leaves owing money is active again.
    const reopen = finishedCaseNowOwes(c, [...others, edited], caseMoney.refunds, today);
    txn.update(caseRef, { lastPaymentAt: FieldValue.serverTimestamp(), ...(reopen ? { status: "active", reopenedAt: today, ...stamp(actor) } : {}) });
    return { before, update, caseId, reopen };
  });

  await recordMoneyChange({
    entry: { clinicId, action: "update", collection: "ledger", documentId: id, before: result.before, after: result.update, actor, via: "ortho:edit-payment" },
    action: "Ortho Payment Edited",
    details: `Ortho payment ${id} on case ${result.caseId}: ${Number(result.before.paid ?? result.before.amount) || 0} → ${result.update.paid} EGP`,
  });
  if (result.reopen) {
    await recordPlanChange({
      clinicId, actor, caseId: result.caseId, action: "update", via: "edit-payment",
      before: { status: "finished" }, after: { status: "active" },
      activity: "Ortho Case Reopened", details: `Case ${result.caseId} owes money again after payment ${id} was edited`,
    });
  }
  void afterLedgerUpdate(clinicId, result.before, result.update, actor);
  return NextResponse.json({ ok: true, id });
}

// ---------------------------------------------------------------------------------------------
// finish-case
// ---------------------------------------------------------------------------------------------

async function finishCase(clinicId: string, actor: Actor, body: Body) {
  const caseId = String(body.caseId || "").trim();
  const { gate } = await caseForGate(clinicId, actor, caseId);
  if (!gate.ok) return gate.response;

  const result = await adminDb().runTransaction(async (txn) => {
    const ref = adminClinicDoc(clinicId, PLANS, caseId);
    const snap = await txn.get(ref);
    if (!snap.exists) throw NOT_FOUND();
    const before = snap.data() || {};
    const c = orthoCaseFromDoc(caseId, before);
    if (c.status !== "active") throw refuse(409, "CASE_CLOSED", "Only an active case can be finished. / الحالة الشغّالة بس هي اللي تتقفل.");
    const caseMoney = await readCaseMoney(txn, clinicId, caseId);
    const { remaining } = orthoState(c, caseMoney.payments, caseMoney.refunds, clinicToday());
    if (remaining > EPS) {
      throw refuse(409, "NOT_PAID_UP", `${remaining} EGP is still owed on this case. / لسه فيه ${remaining} جنيه على الحالة.`, { remaining });
    }
    const after = { status: "finished", finishedAt: clinicToday(), finishedBy: actor.uid };
    txn.update(ref, { ...after, ...stamp(actor) });
    return { before, after, c };
  });

  await recordPlanChange({
    clinicId, actor, caseId, action: "update", via: "finish-case", before: result.before, after: result.after,
    activity: "Ortho Case Finished",
    details: `${result.c.patientName || result.c.patientId}: case ${caseId} finished`,
  });
  return NextResponse.json({ ok: true, id: caseId });
}

// ---------------------------------------------------------------------------------------------
// stop-case
// ---------------------------------------------------------------------------------------------

const STOP_ENDINGS: readonly OrthoStopEnding[] = ["keepOwed", "writeOff", "finalAmount", "refund"];

/**
 * The orthodontist's share to take back on a refund, per orthodontist: the refund comes off the
 * latest payments first (the last one it reaches only in part), and on each it takes back the share
 * that payment paid in the same proportion. A moved case can split it between orthodontists.
 */
function shareToTakeBack(rows: readonly Record<string, unknown>[], payments: readonly OrthoPayment[], refundAmount: number): Map<string, number> {
  const byId = new Map(rows.map((r) => [String(r.id), r]));
  const out = new Map<string, number>();
  let left = refundAmount;
  for (const p of [...payments].sort(orthoPaymentOrder).reverse()) {
    if (left <= EPS) break;
    const r = byId.get(p.id);
    const paid = p.amount;
    if (!r || paid <= 0) continue;
    const part = Math.min(left, paid);
    left = money(left - part);
    const doctorId = typeof r.doctorId === "string" ? r.doctorId : "";
    const share = Number(r.doctorCommissionAmount) || 0;
    if (!doctorId || share <= 0) continue;
    out.set(doctorId, (out.get(doctorId) || 0) + (share * part) / paid);
  }
  for (const [id, v] of out) out.set(id, money(v));
  return out;
}

async function stopCase(clinicId: string, actor: Actor, body: Body) {
  const caseId = String(body.caseId || "").trim();
  const ending = body.ending as OrthoStopEnding;
  if (!STOP_ENDINGS.includes(ending)) throw badInput("Choose how the case ends. / اختار الحالة هتتقفل إزاي.");
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "";
  const finalAmount = ending === "finalAmount" ? money(num(body.finalAmount)) : NaN;
  if (ending === "finalAmount" && (!Number.isFinite(finalAmount) || finalAmount < 0)) {
    throw badInput("Enter the final amount, zero or more. / اكتب المبلغ النهائي، صفر أو أكتر.");
  }
  const refundAmount = ending === "refund" ? money(num(body.refundAmount)) : NaN;
  if (ending === "refund" && (!Number.isFinite(refundAmount) || refundAmount < 0.01)) {
    throw badInput("Enter a refund greater than zero. / اكتب مبلغ مرتجع أكبر من صفر.");
  }
  const refundMethod = typeof body.refundMethod === "string" && body.refundMethod.trim() ? body.refundMethod.trim().slice(0, 40) : "Cash";
  const takeBackShare = ending === "refund" && body.takeBackShare === true;
  const today = clinicToday();

  const { data: caseData, gate } = await caseForGate(clinicId, actor, caseId);
  if (!gate.ok) return gate.response;
  // A refund is cash leaving a branch: the branch on screen, else the case's own, as with a payment.
  const branch = await assertBranchAllowed({
    clinicId, uid: actor.uid, role: actor.role, branchId: body.branchId,
    fallback: async (branches) =>
      typeof caseData.branchId === "string" && branches.some((b) => b.id === caseData.branchId)
        ? caseData.branchId
        : automaticBranch(clinicId, branches, { patientId: typeof caseData.patientId === "string" ? caseData.patientId : null }),
  });
  if (!branch.ok) return branch.response;
  const actorName = actor.name.trim() || "Staff";

  // Close the day, for a refund only (the one ending that moves cash). Off, or another ending: the
  // stop is dated today, as always. On: the refund lands on the money day, and a closed day for this
  // branch's drawer moves it on (placeNewRow); the stop, the refund row, the share taken back and
  // the audit all carry that day, so the case's books and the drawer agree.
  let placed: { date: string; movedFromClosedDay?: string } = { date: today };
  if (ending === "refund") {
    const closeDay = await readCloseDaySettings(clinicId);
    if (closeDay.enabled) placed = await placeNewRow(clinicId, closeDay, "", branch.branchId);
  }
  const stopDate = placed.date;
  const moved = placed.movedFromClosedDay ? { movedFromClosedDay: placed.movedFromClosedDay } : {};

  const result = await adminDb().runTransaction(async (txn) => {
    // ---- reads ----
    const caseRef = adminClinicDoc(clinicId, PLANS, caseId);
    const snap = await txn.get(caseRef);
    if (!snap.exists) throw NOT_FOUND();
    const before = snap.data() || {};
    const c = orthoCaseFromDoc(caseId, before);
    if (c.status !== "active") throw refuse(409, "CASE_CLOSED", "Only an active case can be stopped. / الحالة الشغّالة بس هي اللي تتوقّف.");
    if (ending === "finalAmount" && finalAmount < c.openingPaid - EPS) {
      throw badInput(`The final amount can't be less than the ${c.openingPaid} EGP paid before. / المبلغ النهائي مينفعش يبقى أقل من ${c.openingPaid} جنيه اتدفعوا قبل كده.`);
    }
    const caseMoney = await readCaseMoney(txn, clinicId, caseId);
    let takeBack = new Map<string, number>();
    const staffNames = new Map<string, string>();
    if (ending === "refund") {
      // Only money taken through the app can go back through it: the opening figure is not refundable.
      const refundable = money(caseMoney.payments.reduce((a, p) => a + p.amount, 0) - caseMoney.refunds.reduce((a, p) => a + p.amount, 0));
      if (refundAmount > refundable + EPS) {
        throw refuse(409, "REFUND_TOO_BIG", `The refund can't be more than the ${refundable} EGP paid on this case. / المرتجع مينفعش يبقى أكتر من ${refundable} جنيه اتدفعوا على الحالة.`, { refundable });
      }
      if (takeBackShare) {
        takeBack = shareToTakeBack(caseMoney.rows, caseMoney.payments, refundAmount);
        for (const [id, amount] of takeBack) if (amount < 0.01) takeBack.delete(id);
        for (const id of takeBack.keys()) {
          const s = await txn.get(adminClinicDoc(clinicId, "staff", id));
          staffNames.set(id, String((s.exists && s.get("name")) || "").trim() || "Staff");
        }
      }
    }
    const patientName = c.patientName || null;

    // ---- writes ----
    const stop: Record<string, unknown> = {
      date: stopDate, ending, note, by: actorName,
      ...(ending === "finalAmount" ? { finalAmount } : {}),
      ...(ending === "refund" ? { refundAmount } : {}),
    };
    const after = { status: "stopped", stop };
    txn.update(caseRef, { ...after, ...stamp(actor) });

    let refund: { id: string; row: Record<string, unknown> } | null = null;
    if (ending === "refund") {
      const ref = adminClinicCollection(clinicId, "ledger").doc();
      const row: Record<string, unknown> = {
        type: "expense",
        category: ORTHO_REFUND_CATEGORY,
        orthoCaseId: caseId,
        patientId: c.patientId,
        patientName,
        date: stopDate,
        ...moved,
        description: `Ortho refund – ${patientName || c.patientId} / مرتجع تقويم – ${patientName || c.patientId}`,
        // The manual-expense convention (`buildManualEntryRow`): paid 0, cost = amount. The case
        // engine reads the refund from `amount`.
        paid: 0,
        amount: refundAmount,
        cost: refundAmount,
        method: refundMethod,
        isRecurring: false,
        payerId: null,
        payerName: null,
        addedBy: actorName,
        createdBy: actor.uid,
        ...(branch.branchId ? { branchId: branch.branchId } : {}),
      };
      txn.set(ref, { ...row, createdAt: FieldValue.serverTimestamp() });
      refund = { id: ref.id, row };
    }
    const deductions: { staffId: string; staffName: string; amount: number }[] = [];
    for (const [staffId, amount] of takeBack) {
      const staffName = staffNames.get(staffId) || "Staff";
      setNewSettlement(txn, adminClinicCollection(clinicId, SETTLEMENTS_COLLECTION).doc(), {
        staffId, staffName, kind: "deduction", amount, date: stopDate,
        note: `Ortho refund – ${patientName || c.patientId}: share of ${refundAmount} EGP taken back / مرتجع تقويم – ${patientName || c.patientId}: استرجاع النسبة من ${refundAmount} جنيه`,
        method: null, ledgerId: null, branchId: branch.branchId, actor: { uid: actor.uid, name: actor.name }, ...moved,
      });
      deductions.push({ staffId, staffName, amount });
    }
    return { before, after, c, refund, deductions };
  });

  await recordPlanChange({
    clinicId, actor, caseId, action: "update", via: "stop-case", before: result.before, after: result.after,
    activity: "Ortho Case Stopped",
    details: `${result.c.patientName || result.c.patientId}: case ${caseId} stopped (${ending}${ending === "finalAmount" ? ` ${finalAmount} EGP` : ""}${ending === "refund" ? ` ${refundAmount} EGP` : ""})${note ? ` — ${note}` : ""}`,
  });
  if (result.refund) {
    await recordMoneyChange({
      entry: { clinicId, action: "create", collection: "ledger", documentId: result.refund.id, after: result.refund.row, actor, via: "ortho:stop-case" },
      action: "Ortho Refund Paid",
      details: `${refundAmount} EGP refunded to ${result.c.patientName || result.c.patientId} on ortho case ${caseId}`,
    });
    void afterLedgerCreate(clinicId, result.refund.row, actor);
  }
  for (const d of result.deductions) {
    await logActivityServer({ clinicId, user: actor, action: "Staff Deduction Recorded", details: `${d.amount} EGP held from ${d.staffName} on ${stopDate} — ortho refund on case ${caseId}`, severity: "MEDIUM", module: "finance" });
  }
  await restampStaffSettlementsFor(clinicId, result.deductions.map((d) => d.staffId));
  // With the switch off nothing moves, so the answer is the old one.
  return NextResponse.json({ ok: true, id: caseId, refundId: result.refund?.id ?? null, ...(placed.movedFromClosedDay ? { date: stopDate, movedFromClosedDay: placed.movedFromClosedDay } : {}) });
}

// ---------------------------------------------------------------------------------------------

const PERMISSION_BY_ACTION: Record<string, string> = {
  "start-case": "finance.add",
  "change-plan": "ortho.manage",
  "move-doctor": "ortho.manage",
  "add-lab-bill": "finance.add",
  "take-payment": "finance.add",
  "edit-payment": "finance.edit",
  "finish-case": "finance.add",
  "stop-case": "ortho.manage",
};

export async function POST(request: Request) {
  let body: Body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
  }

  const action = String(body.action || "");
  const permission = PERMISSION_BY_ACTION[action];
  if (!permission) return NextResponse.json({ ok: false, error: "Unknown action." }, { status: 400 });

  const requestedClinicId = typeof body.clinicId === "string" ? body.clinicId : null;
  // Membership is proved before the permission is checked, and the clinic is resolved from the
  // authenticated user, exactly as in the ledger route.
  const authz = await requireStaffPermission(request, requestedClinicId || undefined, permission);
  if (!authz.ok) return authz.response;

  let clinicId: string;
  try {
    clinicId = await resolveUserClinicId(authz.uid, requestedClinicId);
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "No clinic for this account." }, { status: 403 });
  }

  const clinicSnap = await adminDb().collection("clinics").doc(clinicId).get();
  const clinic = clinicSnap.exists ? ({ id: clinicSnap.id, ...clinicSnap.data() } as Clinic) : null;
  if (!hasFeature(clinic, "orthoPlans")) {
    return NextResponse.json(
      { ok: false, reason: "MODULE_OFF", error: "Ortho plans are not switched on for this clinic. / خطط التقويم مش متفعّلة للعيادة دي." },
      { status: 403 },
    );
  }

  const actor: Actor = { uid: authz.uid, name: authz.name, role: authz.role };

  try {
    switch (action) {
      case "start-case":
        return await startCase(clinicId, actor, body);
      case "change-plan":
        return await changePlan(clinicId, actor, body);
      case "move-doctor":
        return await moveDoctor(clinicId, actor, body);
      case "add-lab-bill":
        return await addLabBill(clinicId, actor, body);
      case "take-payment":
        return await takePayment(clinicId, actor, body);
      case "edit-payment":
        return await editPayment(clinicId, actor, body);
      case "finish-case":
        return await finishCase(clinicId, actor, body);
      case "stop-case":
        return await stopCase(clinicId, actor, body);
      default:
        return NextResponse.json({ ok: false, error: "Unknown action." }, { status: 400 });
    }
  } catch (e) {
    if (e instanceof OrthoRefusal) {
      return NextResponse.json({ ok: false, reason: e.reason, error: e.text, ...e.extra }, { status: e.status });
    }
    // Close the day: a cash row on a closed day, changed by someone who is not the Owner.
    if (e instanceof Error && e.message === DAY_CLOSED) return dayClosedRefusal();
    reportServerError("ortho route failed", e, { action });
    return NextResponse.json({ ok: false, error: "Something went wrong saving that. Nothing was changed. / حصلت مشكلة ومفيش حاجة اتحفظت." }, { status: 500 });
  }
}
