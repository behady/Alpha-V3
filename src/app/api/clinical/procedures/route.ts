import { reportServerError } from "@/lib/server/reportError";
import { afterChargeCreate } from "@/lib/alerts/moneyAlerts";
/**
 * Recording, changing and removing a treatment — as one indivisible operation.
 *
 * Saving a procedure touches four documents: the clinical note, its ledger charge, the back-link
 * that ties them together, and the appointment's denormalised `services[]` list. The browser wrote
 * them one at a time, so a dropped connection between any two left the patient's record in a state
 * the app itself calls broken: a charge with no treatment behind it, or — the expensive direction —
 * a treatment that was performed and never invoiced. Both recovery engines exist to hunt for
 * exactly those, which is a strong hint they should not be possible to create.
 *
 * Everything here runs in a single Firestore transaction. All four land, or none do.
 *
 * The second reason this route exists: the numbers. The client sends what it displayed, but the
 * server recomputes the cost, the lab fee and the commission from the price list and the staff
 * records it reads itself. A cost arriving in a request body is a number the caller chose, and
 * before this route the caller was the only one who decided it.
 */

import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";
import { staffDataWithPay } from "@/lib/server/staffPay";
import { adminClinicCollection, adminClinicDoc, resolveUserClinicId } from "@/lib/adminClinicDb";
import { requireStaffPermission } from "@/lib/apiStaffAuth";
import { computeProcedurePricing, type PricedService } from "@/lib/procedurePricing";
import { allowedDiscount, discountDecision, effectiveDiscountPercent } from "@/lib/discountMath";
import { actorDiscountLimit, openDiscountRequestSafely, rowFigures, type RequestOutcome } from "@/lib/server/discountRequests";
import {
  DISCOUNTS_DOC,
  PRICE_LISTS_DOC,
  findPriceList,
  parseDiscountSettings,
  parsePriceLists,
  resolveActiveListId,
} from "@/lib/priceLists";
import {
  commissionRateFor,
  findPayer,
  parsePayers,
  payerStamp,
  payerForPriceList,
} from "@/lib/payers";
import { buildDeleteContext, evaluateDelete } from "@/lib/deletePolicy";
import { applyProcedureSync, readProcedureCommissionBasis, readProcedurePayments, stampPaymentsDentist } from "@/lib/server/ledgerSync";
import { restampStaffSettlementsFor } from "@/lib/server/staffSettlementSync";
import { recordLedgerAudit, recordMoneyChange } from "@/lib/server/ledgerAudit";
import { writeHistory } from "@/lib/server/history";
import { isApprovalRow } from "@/lib/ledgerInsurer";
import { isDentistStaff } from "@/lib/staffRoles";
import { CLAIMS_COLLECTION, applyDentistPicks, dentistRowPatch, isLineStatus, parseClaim, shareDiscountOf } from "@/lib/insurance/claims";
import { billingFields, lineDateOf, lineDatesAfterStates, movesSentMonth } from "@/lib/insurance/billingMonth";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";
import { isFdiTooth, withLineTeeth } from "@/lib/insurance/nextcare";
import { MAX_NOTE_PHOTOS, acceptNotePhoto, parseNotePhotos } from "@/lib/notePhotos";
import { assertBranchAllowed, assertRowBranchAllowed, automaticBranch } from "@/lib/server/branchAccess";
import { sentSheetGate } from "@/lib/server/companySheetLock";
import { isFullAccessRole } from "@/lib/permissions";
import { parseTeeth } from "@/lib/labCases";
import { fitLabCasesSafely } from "@/lib/server/labAutoFit";
import {
  PLAN_MESSAGES,
  checkPlanLine,
  coversLine,
  hasPlanFields,
  isMiss,
  parsePlanRef,
  planChargeKey,
  planChargeRequest,
  planLineDentist,
  planLockRef,
  planLockWrite,
  planNoteFields,
  statusRank,
  type PlanLineMiss,
  type PlanRef,
} from "@/lib/server/planLink";
import { listHoldsPermission } from "@/config/permissionsCatalog";
import { isActiveLine, legacyCopy, toPlanV2 } from "@/lib/plansV2";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Actor = { uid: string; name: string; role: string; permissions: string[] };

/** A discount the caller is not allowed to give. Carries the reason so the user reads it. */
class DiscountRefused extends Error {}

/** A plan job the route will not charge, link or continue (part 8). Nothing was written. */
class PlanRefused extends Error {
  constructor(readonly status: number, readonly payload: Record<string, unknown>) {
    super(String(payload.error || "plan refused"));
  }
}
const planMiss = (m: PlanLineMiss, extra: Record<string, unknown> = {}) => new PlanRefused(m.status, { reason: m.reason, error: m.error, ...extra });

/**
 * The Firestore emulator sometimes ends a contended transaction with INVALID_ARGUMENT "Transaction
 * is invalid or closed", which the SDK does not retry. A keyed request is idempotent (a second run
 * finds what the first wrote and answers it as a repeat), so it gets one more run; anything else
 * throws as before.
 */
function isClosedTransaction(e: unknown): boolean {
  return String((e as { message?: unknown } | null)?.message ?? "").includes("Transaction is invalid or closed");
}

async function withOneRetry<T>(idempotent: boolean, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (!idempotent || !isClosedTransaction(e)) throw e;
    return run();
  }
}

function bad(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status });
}

function todayKey(): string {
  return new Date().toISOString().split("T")[0];
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

async function loadServices(clinicId: string): Promise<PricedService[]> {
  const snap = await adminClinicCollection(clinicId, "services").get();
  return snap.docs.map((d) => {
    const data = d.data() || {};
    return {
      id: d.id,
      name: String(data.name || ""),
      price: Number(data.price) || 0,
      // Per-list overrides. Only numbers survive; a malformed entry falls back to `price` rather
      // than pricing a treatment at NaN.
      prices:
        data.prices && typeof data.prices === "object"
          ? Object.fromEntries(
              Object.entries(data.prices as Record<string, unknown>)
                .filter(([, v]) => typeof v === "number" && Number.isFinite(v))
                .map(([k, v]) => [k, Number(v)])
            )
          : null,
      requiresLab: data.requiresLab === true,
      estimatedLabFee: Number(data.estimatedLabFee) || 0,
      pricingMode: typeof data.pricingMode === "string" ? data.pricingMode : null,
    };
  });
}

/** The clinic's price lists, its discount policy and its payers, all seeded on first read. */
async function loadPricingPolicy(clinicId: string) {
  const [listsSnap, discountsSnap, payersSnap] = await Promise.all([
    adminClinicDoc(clinicId, "settings", PRICE_LISTS_DOC).get(),
    adminClinicDoc(clinicId, "settings", DISCOUNTS_DOC).get(),
    adminClinicDoc(clinicId, "settings", "payers").get(),
  ]);
  return {
    priceLists: parsePriceLists(listsSnap.exists ? listsSnap.data() : null),
    discountSettings: parseDiscountSettings(discountsSnap.exists ? discountsSnap.data() : null),
    // Always at least Private, so a clinic that has never opened the payers screen prices exactly
    // as it did before — one payer, one rate, one column in every report.
    payers: parsePayers(payersSnap.exists ? payersSnap.data() : null),
  };
}

/**
 * The shape both create and update need: the priced treatment plus who performed it.
 *
 * `doctorId` is the treating dentist and is what the payout follows. It is separate from the actor,
 * who is whoever is at the keyboard — an assistant typing up a session is a different person, and
 * the note is only trustworthy if it says which is which.
 *
 * `fallbackPayerId` is the payer an EDITED treatment already carries. A request that names no
 * payer, or names that same one, keeps it (retired or not) instead of re-deriving one from the list.
 */
async function priceRequest(
  clinicId: string,
  body: Record<string, unknown>,
  actor: Actor,
  fallbackPayerId: string | null = null,
  /** The treatment as stored, on an edit: its own discount is what "grows" is judged against. */
  stored: Record<string, unknown> | null = null,
) {
  const services = await loadServices(clinicId);
  const { priceLists, discountSettings, payers } = await loadPricingPolicy(clinicId);

  // No dentist at all is allowed: it is a "General" treatment, one the clinic did rather than a
  // person. It earns no commission — there is nobody to pay — and the whole amount is clinic
  // profit, which is what the payment builder already does for a charge it cannot attribute.
  // A dentist who IS named still has to exist, because a charge pointing at a staff record that
  // has gone is attributed to nobody while claiming otherwise.
  const requestedDoctorId = String(body.doctorId || "").trim();
  const staffSnap = requestedDoctorId
    ? await adminClinicDoc(clinicId, "staff", requestedDoctorId).get()
    : null;
  // Two different failures wearing one message. "Choose the dentist" is true when the field was
  // left empty and a lie when a name is sitting in the dropdown — which is what the owner saw:
  // Dr Omar Sherif selected on screen, and the app telling him to pick a dentist. The dentist he
  // picked no longer resolves to a staff record, and that is what it should say.
  if (staffSnap && !staffSnap.exists) throw new Error("DOCTOR_NOT_FOUND");
  const staff = staffSnap ? await staffDataWithPay(clinicId, staffSnap) : {};
  const doctorId = requestedDoctorId || null;
  const doctorName = doctorId ? String(staff.name || "").trim() || "Unknown Doctor" : "";

  const selectedTeeth = asStringArray(body.selectedTeeth);
  const procedures = asStringArray(body.procedures);
  if (procedures.length === 0) throw new Error("NO_PROCEDURE_NAME");

  /**
   * Which list to charge from, and therefore who is paying.
   *
   * The price list IS the insurer. There is no second question anywhere: charge a treatment on
   * the AXA list and it is AXA's case — AXA's prices, AXA's column in the reports, and the
   * dentist's AXA percentage. Charge the next treatment in the same visit on the clinic's own
   * list and that one is private. The receptionist picks a list per treatment and nothing is
   * remembered between them, which is what makes a mixed visit ordinary rather than a feature.
   *
   * An unknown or deactivated list falls back to the clinic default rather than being honoured —
   * a request naming a retired list must not resurrect its prices, and a retired insurer's list
   * therefore resolves to private work rather than to a tariff nobody sells any more.
   */
  const patientDefaultListId =
    typeof body.patientDefaultPriceListId === "string" ? body.patientDefaultPriceListId : null;
  const priceListId = resolveActiveListId(
    priceLists,
    typeof body.priceListId === "string" ? body.priceListId : null,
    patientDefaultListId
  );
  /**
   * Who is paying is chosen outright, on the treatment, by the person recording it.
   *
   * It used to be derived from the price list ("charge on the AXA list and it is AXA's case"),
   * which forced every service through a catalogue and a coverage list before it could be
   * recorded at all. Now the payer is its own field, any service can be billed to any payer,
   * and the price list only PREFILLS a price for a catalogue service — the typed price wins.
   *
   * A request with no payer (older screens, the phone) still falls back to the list's owner, so
   * nothing that worked yesterday records differently today — except on an edit, where the
   * treatment's own stored payer comes first. The phone's edit sends no payer, and re-deriving
   * one from the list silently moved a treatment's revenue to whoever owns that list.
   *
   * The stored payer stands even once it is retired. Retiring an insurer stops NEW work being
   * billed to it; it must not stop the desk marking last month's Allianz crown Completed, nor let
   * an edit quietly re-file that crown (and the dentist's rate on it) as private work. Only a
   * change TO a retired payer is refused.
   */
  const requestedPayerId = String(body.payerId || "").trim();
  const storedPayer = fallbackPayerId ? findPayer(payers, fallbackPayerId) : null;
  const keepsStored = !!storedPayer && (!requestedPayerId || requestedPayerId === storedPayer.id);
  const explicitPayer = requestedPayerId && !keepsStored ? findPayer(payers, requestedPayerId) : null;
  if (requestedPayerId && !keepsStored && (!explicitPayer || !explicitPayer.active)) throw new Error("PAYER_NOT_FOUND");
  const askedPayer = (keepsStored ? storedPayer : explicitPayer) ?? payerForPriceList(payers, priceListId);
  // The list to read catalogue prices from: the one named, else the payer's own prefill list,
  // else the clinic default. It never changes who pays.
  const namedListId = typeof body.priceListId === "string" && body.priceListId.trim() ? priceListId : null;
  const effectiveListId = namedListId ?? resolveActiveListId(priceLists, askedPayer.priceListId ?? null, patientDefaultListId);
  const payer = payerStamp(payers, askedPayer.id);
  const payerId = payer.payerId;

  const priceList = findPriceList(priceLists, effectiveListId);

  const pricingInput = {
    procedures,
    services,
    selectedTeeth,
    typedUnitCost: body.unitCost === undefined || body.unitCost === null || body.unitCost === "" ? null : Number(body.unitCost),
    pricingModeOverride: typeof body.pricingMode === "string" ? body.pricingMode : null,
    // This dentist's rate FOR THIS PAYER — their per-payer exception if they have one, their
    // ordinary percentage otherwise. Resolved here, snapshotted below, and never recomputed.
    commissionPct: commissionRateFor(staff, payerId, payers, effectiveListId),
    priceListId: effectiveListId,
    priceListName: priceList?.name || null,
  };
  const askedPricing = computeProcedurePricing({
    ...pricingInput,
    discountMode: typeof body.discountMode === "string" ? body.discountMode : null,
    discountValue:
      body.discountValue === undefined || body.discountValue === null || body.discountValue === ""
        ? null
        : Number(body.discountValue),
    discountReason: typeof body.discountReason === "string" ? body.discountReason : null,
  });
  /**
   * The discount this treatment already carries, on the price this save leaves (none on a new one).
   * A discount that does not grow beyond it — the same, lower, or an edit of the date, the note or
   * the price list under the same discount — is not someone giving a discount: it saves as it
   * always did, even when that old discount is above the person's limit today (owner, 2026-12-09:
   * "the most important thing is to not affect the old records").
   */
  const storedValue = stored && stored.discountValue !== undefined && stored.discountValue !== null && stored.discountValue !== "" ? Number(stored.discountValue) : null;
  const keptPricing = computeProcedurePricing({
    ...pricingInput,
    discountMode: stored && typeof stored.discountMode === "string" ? stored.discountMode : null,
    discountValue: storedValue !== null && Number.isFinite(storedValue) ? storedValue : null,
    discountReason: stored && typeof stored.discountReason === "string" ? stored.discountReason : null,
  });
  /**
   * "Grows" in money OR in percent (review B). The limit is a percentage, so the same 200 off a
   * crown moved onto a 250 filling (20% → 80%) is a bigger discount even though the money did not
   * move. The percentage is judged against what the treatment carried as saved: its own discount
   * over its own list price. A date, note or reason edit leaves both unchanged.
   */
  const storedList = stored ? Number(stored.listPrice) || (Number(stored.cost) || 0) + (Number(stored.discountAmount) || 0) : 0;
  const keptRefPercent =
    stored && storedList > 0 && typeof stored.discountAmount === "number"
      ? effectiveDiscountPercent(storedList, stored.discountAmount)
      : effectiveDiscountPercent(keptPricing.listPrice, keptPricing.discountAmount);
  const askedPercent = effectiveDiscountPercent(askedPricing.listPrice, askedPricing.discountAmount);
  const grows =
    askedPricing.discountAmount > keptPricing.discountAmount + 0.001 ||
    (askedPricing.discountAmount > 0 && askedPercent > keptRefPercent + PERCENT_SLACK);
  const reasonChanged = String(askedPricing.discountReason || "").trim() !== String(keptPricing.discountReason || "").trim();

  // The ceiling and the reason are enforced here, which is the only place either means anything.
  // A cap checked in the browser decides whether a field is disabled; it does not stop a request.
  // Above the saving person's limit (their own, else the clinic's) the treatment saves WITHOUT the
  // extra discount and the asked one goes to the Owner and Admins as a request (W7).
  let pricing = askedPricing;
  let asked: { pricing: typeof askedPricing; limit: number } | null = null;
  if (grows || (askedPricing.discountAmount > 0 && reasonChanged)) {
    const authority = allowedDiscount(
      actor.role,
      actor.permissions,
      discountSettings,
      isFullAccessRole(actor.role) ? null : await actorDiscountLimit(clinicId, actor.uid),
    );
    const verdict = discountDecision({
      listPrice: askedPricing.listPrice,
      discountAmount: askedPricing.discountAmount,
      reason: askedPricing.discountReason,
      // A reworded reason on a discount that did not grow is checked for its reason only.
      authority: grows ? authority : { maxPercent: null, isAdmin: authority.isAdmin },
      availableReasons: discountSettings.reasons,
    });
    if (verdict.kind === "refused") throw new DiscountRefused(verdict.error);
    if (verdict.kind === "request") {
      asked = { pricing: askedPricing, limit: verdict.max };
      // Saved without the extra discount: the treatment keeps its own discount when that is no
      // bigger a share than it was (or within the limit); otherwise it saves at full price.
      const keptPercent = effectiveDiscountPercent(keptPricing.listPrice, keptPricing.discountAmount);
      pricing =
        keptPercent <= Math.max(keptRefPercent, verdict.max) + PERCENT_SLACK
          ? keptPricing
          : computeProcedurePricing({ ...pricingInput, discountMode: null, discountValue: null, discountReason: null });
    }
  }

  const toothText = selectedTeeth.length > 0 ? selectedTeeth.join(",") : String(body.tooth || "").trim() || "Gen";
  const displayProcedure = pricing.procedures.join(" + ");
  const status = ["Planned", "Ongoing", "Completed"].includes(String(body.status))
    ? String(body.status)
    : "Planned";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date || "")) ? String(body.date) : todayKey();

  return { pricing, doctorId, doctorName, selectedTeeth, toothText, displayProcedure, status, date, payer, asked };
}

type Priced = Awaited<ReturnType<typeof priceRequest>>;

/** Percentages compare with a little room: two-decimal money on a small price moves the percent. */
const PERCENT_SLACK = 0.05;

/**
 * A discount request needs a charge to land on. A treatment that will not be billed (no ledger
 * row) keeps today's refusal rather than a request nobody could ever apply.
 */
function refuseUnbillableRequest(p: Priced, addToLedger: boolean) {
  if (!p.asked || (addToLedger && p.pricing.cost > 0)) return;
  const percent = effectiveDiscountPercent(p.asked.pricing.listPrice, p.asked.pricing.discountAmount);
  throw new DiscountRefused(`Discounts above ${p.asked.limit}% need a Clinic Admin. This one is ${percent.toFixed(1)}%.`);
}

/** Open the discount request for a treatment saved without the extra discount (W7). */
async function requestAskedDiscount(args: {
  clinicId: string; actor: Actor; p: Priced; ledgerId: string | null; noteId: string;
  patientId: string; patientName: string | null; branchId?: string | null;
}): Promise<RequestOutcome | Record<string, never>> {
  const { p } = args;
  if (!p.asked || !args.ledgerId) return {};
  const a = p.asked.pricing;
  const mode = a.discountMode === "fixed" ? "fixed" : "percent";
  return openDiscountRequestSafely(args.clinicId, {
    ledgerId: args.ledgerId,
    clinicalNoteId: args.noteId,
    patientId: args.patientId,
    patientName: args.patientName,
    description: p.displayProcedure,
    listPrice: a.listPrice,
    discount: { mode, value: Number(a.discountValue) || 0, reason: String(a.discountReason || "") },
    percent: Math.round(effectiveDiscountPercent(a.listPrice, a.discountAmount) * 10) / 10,
    limit: p.asked.limit,
    requestedByUid: args.actor.uid,
    requestedByName: args.actor.name,
    requestedByRole: args.actor.role,
    branchId: args.branchId ?? null,
    rowAtRequest: rowFigures({ listPrice: p.pricing.listPrice, discountAmount: p.pricing.discountAmount, cost: p.pricing.cost }),
  });
}

/**
 * The day a treatment was finished, kept apart from the day it was written.
 *
 * A crown is written up on the day it is started and marked Completed weeks later; its `date`
 * stays the first day, so "what did we finish this month" had nothing to count on. The stamp is
 * set once, when the state becomes Completed, and removed if the treatment is reopened. A card
 * that is already Completed is left as it is: one finished before the stamp existed keeps falling
 * back to its own date (see lib/reports/treatmentStatus).
 */
function finishStamp(before: Record<string, unknown> | null, p: Priced): Record<string, unknown> {
  if (p.status !== "Completed") return before && before.completedDate !== undefined ? { completedDate: FieldValue.delete() } : {};
  if (before && String(before.status) === "Completed") return {};
  const today = ymdInTimeZone(clinicTimeZone());
  // Written up afterwards with the visit's own day: that day. Marked done later: the day it was marked.
  return { completedDate: before === null || p.date > today ? p.date : today };
}

function noteFields(p: Priced, body: Record<string, unknown>, appointmentId: string | null) {
  return {
    appointmentId,
    tooth: p.toothText,
    procedure: p.displayProcedure,
    procedures: p.pricing.procedures,
    cost: p.pricing.cost,
    unitCost: p.pricing.unitCost,
    unitsCount: p.pricing.pricingUnits,
    pricingFormula: p.pricing.pricingFormula,
    pricingMode: p.pricing.pricingMode,
    // Structured, not prose. The old edit screen rewrote the description into
    // "Before 500 → After 400 (20% off)", so the only record of a discount was a sentence nothing
    // could total, group, or explain the reason for.
    listPrice: p.pricing.listPrice,
    priceListId: p.pricing.priceListId,
    priceListName: p.pricing.priceListName,
    discountMode: p.pricing.discountMode,
    discountValue: p.pricing.discountValue,
    discountAmount: p.pricing.discountAmount,
    discountReason: p.pricing.discountReason,
    note: String(body.note || ""),
    payerId: p.payer.payerId,
    payerName: p.payer.payerName,
    doctor: p.doctorName,
    doctorId: p.doctorId,
    serviceIds: p.pricing.serviceIds,
    serviceId: p.pricing.serviceIds[0] || null,
    serviceName: p.pricing.matchedServices[0]?.name || null,
    unmatchedProcedures: p.pricing.unmatchedProcedures,
    date: p.date,
    status: p.status,
  };
}

function ledgerFields(p: Priced, patientId: string, patientName: string | null, appointmentId: string | null) {
  return {
    patientId,
    patientName,
    type: "procedure" as const,
    category: "Treatment",
    amount: p.pricing.cost,
    cost: p.pricing.cost,
    unitCost: p.pricing.unitCost,
    unitsCount: p.pricing.pricingUnits,
    pricingFormula: p.pricing.pricingFormula,
    pricingMode: p.pricing.pricingMode,
    description: `${p.displayProcedure} (T: ${p.toothText}) | ${p.pricing.pricingFormula}=${p.pricing.cost}`,
    listPrice: p.pricing.listPrice,
    priceListId: p.pricing.priceListId,
    priceListName: p.pricing.priceListName,
    discountMode: p.pricing.discountMode,
    discountValue: p.pricing.discountValue,
    discountAmount: p.pricing.discountAmount,
    discountReason: p.pricing.discountReason,
    serviceId: p.pricing.serviceIds[0] || null,
    serviceIds: p.pricing.serviceIds,
    serviceName: p.pricing.matchedServices[0]?.name || null,
    // Stamped rather than joined. An insurer renamed or retired next year must still read
    // correctly on the treatment done under it today.
    payerId: p.payer.payerId,
    payerName: p.payer.payerName,
    doctorId: p.doctorId,
    doctorName: p.doctorName,
    doctorCommissionPercentage: p.pricing.commissionPct,
    doctorCommissionAmount: p.pricing.doctorCommissionAmount,
    clinicProfit: p.pricing.clinicProfit,
    labFee: p.pricing.labFee,
    labFeePerUnit: p.pricing.labFeePerUnit,
    labOrderService: "",
    date: p.date,
    appointmentId,
  };
}

/**
 * Keep the appointment's `services[]` mirror in step.
 *
 * That array is a denormalised copy of the visit's treatments, read by the calendar and the side
 * panel so they can show a total without loading the notes. It is a display convenience, not the
 * source of truth — but a stale one shows the patient a total that does not match their bill.
 */
function syncedAppointmentServices(
  appointmentData: Record<string, unknown>,
  entry: {
    clinicalNoteId: string;
    ledgerId: string | null;
    serviceId: string | null;
    serviceName: string;
    cost: number;
    /** What the treatment lists at before its own discount. */
    listPrice: number;
    status: string;
  }
) {
  const existing = Array.isArray(appointmentData.services) ? [...(appointmentData.services as Record<string, unknown>[])] : [];

  // A visit booked with a single service, before per-procedure notes existed, carries it on the
  // appointment itself. Fold it into the array once so it is not lost when the array takes over.
  if (existing.length === 0 && appointmentData.serviceId) {
    existing.push({
      serviceId: appointmentData.serviceId,
      serviceName: appointmentData.serviceName || appointmentData.treatment || "",
      cost: Number(appointmentData.cost) || 0,
      listPrice: Number(appointmentData.listPrice) || Number(appointmentData.cost) || 0,
      status: "Planned",
    });
  }

  const index = existing.findIndex((s) => s.clinicalNoteId === entry.clinicalNoteId);
  const row = {
    serviceId: entry.serviceId || "",
    serviceName: entry.serviceName,
    cost: entry.cost,
    listPrice: entry.listPrice > 0 ? entry.listPrice : entry.cost,
    clinicalNoteId: entry.clinicalNoteId,
    ledgerId: entry.ledgerId,
    status: entry.status,
  };
  if (index === -1) existing.push(row);
  else existing[index] = { ...existing[index], ...row };

  // Each treatment already carries its own discount inside `cost`, so the visit's total is the sum
  // of those — not the sum of list prices with the BOOKING's discount taken off again. That
  // second subtraction put a 10%-booked visit whose crown was already charged at 10% off on the
  // calendar at 20% off, while the bill said 10%.
  const round = (n: number) => Number(n.toFixed(2));
  const totalListPrice = round(existing.reduce((sum, s) => sum + (Number(s.listPrice) || Number(s.cost) || 0), 0));
  const totalCost = round(existing.reduce((sum, s) => sum + (Number(s.cost) || 0), 0));

  return {
    services: existing,
    listPrice: totalListPrice,
    cost: totalCost,
    discountAmount: round(Math.max(0, totalListPrice - totalCost)),
  };
}

// ---------------------------------------------------------------------------------------------
// create
// ---------------------------------------------------------------------------------------------

/**
 * A create that may be sent more than once for the same treatment carries a request key, and the
 * key becomes the note's document id: the first request writes it, every repeat finds it there.
 *
 * The booking form stages treatments in memory and sends them with a save of the visit. Its side
 * drawer autosaved an existing visit while treatments were still staged, so every later autosave
 * sent them again and one filling was charged twice. The browser can lose track of what it already
 * sent; a document id cannot be written twice. A request without a key (an ordinary add, or two
 * real fillings added one after the other) is written every time, as before.
 */
const REQUEST_KEY = /^[A-Za-z0-9_-]{8,100}$/;

/**
 * A plan Charge/Start, checked and priced from the STORED plan line (part 8): a v2 plan of this
 * patient, the line in that option, not cancelled, its service still on the price list. Its share of
 * the whole-plan discount is capped by the shares the plan's other charged lines already took.
 */
async function planCreateParts(clinicId: string, body: Record<string, unknown>, ref: PlanRef, patientId: string) {
  const planSnap = await adminClinicDoc(clinicId, "treatment_plans", ref.planId).get();
  const hit = checkPlanLine(planSnap.data(), planSnap.exists, ref, patientId);
  if (isMiss(hit)) throw planMiss(hit);
  // A plan job is always somebody's work: the line's dentist, else the plan's (review, 2026-12-10).
  if (!planLineDentist(hit)) throw new PlanRefused(409, { reason: "planNoDentist", error: PLAN_MESSAGES.noDentist });
  const svcSnap = await adminClinicDoc(clinicId, "services", hit.line.serviceId).get();
  const serviceName = svcSnap.exists ? String(svcSnap.data()?.name || "").trim() : "";
  if (!serviceName) throw new PlanRefused(409, { reason: "planServiceGone", error: "That treatment is no longer on the price list." });
  const held = await adminClinicCollection(clinicId, "clinical_notes").where("planId", "==", ref.planId).get();
  const alreadyShared = sharesHeld(held.docs, `req_${planChargeKey(ref)}`);
  const parts = await planChargeRequest({ clinicId, body, hit, serviceName, alreadyShared });
  return { ...parts, serviceId: hit.line.serviceId, alreadyShared };
}

/** The discount shares the plan's charged first visits hold, other than `ownId`'s (2 decimals). */
function sharesHeld(docs: FirebaseFirestore.QueryDocumentSnapshot[], ownId: string): number {
  const sum = docs
    .filter((d) => d.id !== ownId && Number(d.get("planVisit")) === 1)
    .reduce((s, d) => s + (Number(d.get("planDiscountShare")) || 0), 0);
  return Math.round(sum * 100) / 100;
}

async function createProcedure(args: { clinicId: string; actor: Actor; body: Record<string, unknown> }) {
  const { clinicId, actor, body } = args;
  const patientId = String(body.patientId || "").trim();
  if (!patientId) return bad("A treatment needs a patient.");
  const askedKey = body.requestKey === undefined || body.requestKey === null ? null : String(body.requestKey);
  if (askedKey !== null && !REQUEST_KEY.test(askedKey)) return bad("Invalid request key.");

  /**
   * A job from a v2 plan (part 8). Its first visit's note id is fixed per plan line, so a second
   * Charge or Start (a double tap, another device) lands on the same document and is answered as a
   * repeat; the price, teeth, dentist, payer and discount come from the stored plan line. A request
   * without `plan` is exactly the create it always was.
   */
  const planRef = parsePlanRef(body.plan);
  if (planRef === "bad" || (planRef && planRef.visit !== 1)) return bad(PLAN_MESSAGES.badRef);
  if (planRef && askedKey !== null && askedKey !== planChargeKey(planRef)) return bad("Invalid request key.");
  const requestKey = planRef ? planChargeKey(planRef) : askedKey;
  if (requestKey !== null && !REQUEST_KEY.test(requestKey)) return bad(PLAN_MESSAGES.badRef);
  const plan = planRef ? await planCreateParts(clinicId, body, planRef, patientId) : null;

  // A plan job reads ONLY the request built from its stored line (planChargeRequest's whitelist).
  const sent = plan ? plan.body : body;
  const priced = await priceRequest(clinicId, sent, actor);
  // The price list matches by name: a twin name resolving to another service is not this plan job.
  if (plan && priced.pricing.serviceIds[0] !== plan.serviceId) {
    return NextResponse.json({ ok: false, reason: "planServiceChanged", error: PLAN_MESSAGES.serviceChanged }, { status: 409 });
  }
  const appointmentId = sent.appointmentId ? String(sent.appointmentId).trim() : null;
  const addToLedger = sent.addToLedger !== false;
  refuseUnbillableRequest(priced, addToLedger);

  // The charge belongs to the branch on screen; the clinical note itself is not stamped.
  const branch = await assertBranchAllowed({
    clinicId, uid: actor.uid, role: actor.role, branchId: sent.branchId,
    fallback: (branches) => automaticBranch(clinicId, branches, { appointmentId, patientId }),
  });
  if (!branch.ok) return branch.response;

  const notes = adminClinicCollection(clinicId, "clinical_notes");
  const result = await withOneRetry(!!requestKey, () => adminDb().runTransaction(async (txn) => {
    const noteRef = requestKey ? notes.doc(`req_${requestKey}`) : notes.doc();
    // A plan job: the plan's lock first, so a link or another charge on this plan waits its turn.
    if (planRef) await txn.get(planLockRef(clinicId, planRef.planId));
    if (requestKey) {
      const already = await txn.get(noteRef);
      if (already.exists) {
        const stored = already.data() || {};
        // Someone else's treatment under the same key is a client bug, not a repeat: answering it
        // would hand this patient another patient's note id.
        if (String(stored.patientId || "") !== patientId) throw new Error("REQUEST_KEY_TAKEN");
        return { repeat: true as const, noteId: noteRef.id, ledgerId: (stored.ledgerId as string | null) ?? null, cost: Number(stored.cost) || 0 };
      }
    }

    if (planRef) {
      // Re-checked inside the transaction: cancelled or removed meanwhile is refused, and so is a
      // line whose first visit another note already holds (a treatment saved by hand, then linked).
      const planSnap = await txn.get(adminClinicDoc(clinicId, "treatment_plans", planRef.planId));
      const again = checkPlanLine(planSnap.data(), planSnap.exists, planRef, patientId);
      if (isMiss(again)) throw planMiss(again);
      const held = await txn.get(notes.where("planId", "==", planRef.planId));
      const other = held.docs.find((d) => d.id !== noteRef.id && d.get("planLineId") === planRef.lineId && Number(d.get("planVisit")) === 1);
      if (other) throw new PlanRefused(409, { reason: "alreadyCharged", error: PLAN_MESSAGES.alreadyCharged, noteId: other.id });
      // The plan discount shares, read again here: another line charged since the price was worked
      // out would make the shares pass the plan discount. Refused; pressing again prices it afresh.
      if (plan && Math.abs(sharesHeld(held.docs, noteRef.id) - plan.alreadyShared) > 0.004) {
        throw new PlanRefused(409, { reason: "planShareMoved", error: PLAN_MESSAGES.shareMoved });
      }
    }

    const patientSnap = await txn.get(adminClinicDoc(clinicId, "patients", patientId));
    if (!patientSnap.exists) throw new Error("NO_PATIENT");
    const patientName = String(patientSnap.data()?.name || "") || null;

    const appointmentRef = appointmentId ? adminClinicDoc(clinicId, "appointments", appointmentId) : null;
    const appointmentSnap = appointmentRef ? await txn.get(appointmentRef) : null;

    const shouldBill = addToLedger && priced.pricing.cost > 0;
    const ledgerRef = shouldBill ? adminClinicCollection(clinicId, "ledger").doc() : null;

    const note = {
      patientId,
      ...noteFields(priced, sent, appointmentId),
      ...finishStamp(null, priced),
      ledgerId: ledgerRef ? ledgerRef.id : null,
      // Who typed this up, as distinct from the dentist it is attributed to.
      createdByUid: actor.uid,
      createdByName: actor.name,
      createdByRole: actor.role,
      createdAt: FieldValue.serverTimestamp(),
      ...(requestKey ? { requestKey } : {}),
      // The share is stored only when the discount was actually given — not when it went to the
      // owner as a request (W7): then the charge carries none of it.
      ...(planRef && plan ? { ...planNoteFields(planRef), ...(!priced.asked && plan.share > 0 ? { planDiscountShare: plan.share } : {}) } : {}),
    };
    txn.set(noteRef, note);
    if (planRef) txn.set(planLockRef(clinicId, planRef.planId), planLockWrite(planRef.planId), { merge: true });

    if (ledgerRef) {
      txn.set(ledgerRef, {
        ...ledgerFields(priced, patientId, patientName, appointmentId),
        ...(branch.branchId ? { branchId: branch.branchId } : {}),
        ...(planRef ? planNoteFields(planRef) : {}),
        clinicalNoteId: noteRef.id,
        paid: 0,
        createdAt: FieldValue.serverTimestamp(),
        createdBy: actor.uid,
      });
    }

    if (appointmentRef && appointmentSnap?.exists) {
      txn.update(
        appointmentRef,
        syncedAppointmentServices(appointmentSnap.data() || {}, {
          clinicalNoteId: noteRef.id,
          ledgerId: ledgerRef ? ledgerRef.id : null,
          serviceId: priced.pricing.serviceIds[0] || null,
          serviceName: priced.pricing.matchedServices[0]?.name || priced.displayProcedure,
          cost: priced.pricing.cost,
          listPrice: priced.pricing.listPrice,
          status: priced.status,
        })
      );
    }

    return { repeat: false as const, noteId: noteRef.id, ledgerId: ledgerRef?.id || null, note, patientName };
  }));

  // A repeat wrote nothing, so there is nothing to audit or alert on — just the original's ids.
  if (result.repeat) {
    return NextResponse.json({ ok: true, noteId: result.noteId, ledgerId: result.ledgerId, cost: result.cost, repeat: true });
  }

  await recordMoneyChange({
    entry: {
      clinicId, action: "create", collection: "clinical_notes", documentId: result.noteId,
      after: result.note, actor, via: "clinical/procedures:create",
    },
    action: "Procedure Logged",
    details: `${priced.displayProcedure} (${priced.pricing.cost} EGP) for ${result.patientName || patientId}`,
  });

  if (result.ledgerId) {
    void afterChargeCreate(
      clinicId,
      { type: "procedure", patientName: result.patientName, description: priced.displayProcedure, listPrice: priced.pricing.listPrice, discountAmount: priced.pricing.discountAmount },
      actor,
    );
  }
  const asked = await requestAskedDiscount({
    clinicId, actor, p: priced, ledgerId: result.ledgerId, noteId: result.noteId,
    patientId, patientName: result.patientName, branchId: branch.branchId,
  });
  // W9: a ticked fit/cement treatment saved Completed marks the patient's case Fitted. Never fails the save.
  if (priced.status === "Completed") {
    await fitLabCasesSafely(clinicId, { patientId, teeth: parseTeeth(priced.toothText), serviceIds: priced.pricing.serviceIds, status: priced.status, date: priced.date }, actor);
  }
  return NextResponse.json({ ok: true, noteId: result.noteId, ledgerId: result.ledgerId, cost: priced.pricing.cost, ...asked });
}

// ---------------------------------------------------------------------------------------------
// update
// ---------------------------------------------------------------------------------------------

const APPROVAL_NOTE_MESSAGE = "This treatment comes from an insurance approval; change it on the patient's Insurance tab.";
const APPROVAL_DELETE_MESSAGE = "This treatment comes from an insurance approval; delete the approval instead.";
const APPROVAL_MOVE_MESSAGE = "This treatment comes from an insurance approval; change its treated date on the patient's Insurance tab instead of moving it to another visit.";

/**
 * Which of the treatment's own facts an edit to an approval's note would change. A field is only a
 * change when the request carries it AND it differs from what is stored: the clinical editor now
 * sends just the state, dentist and note for these rows, and an absent field is "leave it".
 */
function approvalNoteChanges(body: Record<string, unknown>, before: Record<string, unknown>): string[] {
  const blank = (v: unknown) => v === undefined || v === null || v === "";
  const differs = (posted: unknown, stored: unknown) => {
    if (blank(posted) && blank(stored)) return false;
    if (blank(posted) || blank(stored)) return true;
    const a = Number(posted);
    const b = Number(stored);
    if (Number.isFinite(a) && Number.isFinite(b)) return Math.abs(a - b) > 0.005;
    return String(posted) !== String(stored);
  };
  const changed: string[] = [];
  if (body.procedures !== undefined) {
    const procedures = asStringArray(body.procedures);
    const storedProcedures = asStringArray(before.procedures);
    if (procedures.join("\u0000") !== (storedProcedures.length ? storedProcedures : [String(before.procedure || "")]).join("\u0000")) changed.push("procedures");
  }
  if (body.doctorId !== undefined && differs(String(body.doctorId || "").trim(), before.doctorId)) changed.push("doctorId");
  if (body.selectedTeeth !== undefined || body.tooth !== undefined) {
    const teeth = asStringArray(body.selectedTeeth);
    const tooth = teeth.length > 0 ? teeth.join(",") : String(body.tooth || "").trim() || "Gen";
    if (tooth !== String(before.tooth || "Gen")) changed.push("tooth");
  }
  if (body.status !== undefined && differs(body.status, before.status)) changed.push("status");
  if (body.date !== undefined && differs(body.date, before.date)) changed.push("date");
  if (!blank(body.unitCost) && differs(body.unitCost, before.unitCost)) changed.push("unitCost");
  if (!blank(body.priceListId) && differs(body.priceListId, before.priceListId)) changed.push("priceListId");
  if (typeof body.discountMode === "string" && differs(body.discountMode, before.discountMode ?? "none")) changed.push("discountMode");
  if (!blank(body.discountValue) && differs(body.discountValue, before.discountValue)) changed.push("discountValue");
  if (body.addToLedger === false) changed.push("addToLedger");
  return changed;
}

/**
 * What the clinical editor may change on an approval's treatment: where it stands, who did it, and
 * which teeth. The teeth were the approval's alone, but once the rows exist the Insurance tab
 * refuses every line edit — so a paper whose conditions named no teeth (or the wrong line) left
 * the monthly sheet with no tooth numbers and no screen anywhere that could add them.
 */
const APPROVAL_LINE_FIELDS = new Set(["status", "doctorId", "tooth"]);
const APPROVAL_TEETH_MESSAGE = "Pick real tooth numbers (11–48, or 51–85 for milk teeth).";

/** The posted teeth for an approval's line: FDI codes, de-duplicated, in the order picked; null when one is not a tooth. */
function approvalTeeth(body: Record<string, unknown>): string[] | null {
  const raw = body.selectedTeeth !== undefined ? asStringArray(body.selectedTeeth) : String(body.tooth || "").split(/[,\s]+/);
  const out: string[] = [];
  for (const t of raw.map((s) => s.trim()).filter((s) => s && s.toLowerCase() !== "gen")) {
    if (!isFdiTooth(t)) return null;
    if (!out.includes(t)) out.push(t);
  }
  return out;
}

/** `Composite (T: 46) | MetLife C-1` → the same with the new teeth; a description without the marker is left alone. */
function withToothText(description: unknown, toothText: string): string | null {
  const d = typeof description === "string" ? description : "";
  return /\(T: [^)]*\)/.test(d) ? d.replace(/\(T: [^)]*\)/, `(T: ${toothText})`) : null;
}
const NOT_A_DENTIST_MESSAGE = "Only a dentist can be put on an insurance approval's service.";
const LINE_STATUS_MESSAGE = "An insurance service is Completed, Planned or Ongoing.";
const APPROVAL_SENT_MESSAGE = "This approval was already sent to the company. Mark it not sent on the Insurance page first. / دي اتبعتت للشركة. علّمها ماتبعتتش من صفحة التأمين الأول.";

/**
 * An edit to a treatment an insurance approval wrote. Its price and payer come from the approval
 * and change on the patient's Insurance tab; repricing it from the catalogue here would charge the
 * paper's list price. The free-text note, the state and the dentist may change — the dentist marks
 * a service done from the clinical tab the way he does private work — and state and dentist are
 * written to the approval in the same transaction, so the Insurance tab, the monthly sheet and
 * payroll see exactly what the clinical tab shows.
 *
 * A state change dates the service exactly as the claims route does (lib/insurance/billingMonth.ts):
 * done today when it becomes Completed, no day once it is Planned or Ongoing again, its note and
 * charge moved to that day, and the approval's finished month re-derived — refused when that would
 * move an approval already sent to the company.
 */
async function updateApprovalNote(args: { clinicId: string; actor: Actor; body: Record<string, unknown>; noteId: string; before: Record<string, unknown> }) {
  const { clinicId, actor, body, noteId, before } = args;
  const changed = approvalNoteChanges(body, before);
  if (changed.some((field) => !APPROVAL_LINE_FIELDS.has(field))) return bad(APPROVAL_NOTE_MESSAGE, 409);
  const note = String(body.note ?? before.note ?? "");
  const noteChanged = note !== String(before.note || "");
  const status = changed.includes("status") ? body.status : undefined;
  if (status !== undefined && !isLineStatus(status)) return bad(LINE_STATUS_MESSAGE);
  const doctorId = changed.includes("doctorId") ? String(body.doctorId || "").trim() : undefined;
  const teeth = changed.includes("tooth") ? approvalTeeth(body) : undefined;
  if (teeth === null) return bad(APPROVAL_TEETH_MESSAGE);
  const answer = () => NextResponse.json({ ok: true, noteId, ledgerId: typeof before.ledgerId === "string" ? before.ledgerId : null, cost: Number(before.cost) || 0 });
  if (!noteChanged && status === undefined && doctorId === undefined && teeth === undefined) return answer();

  const claimId = String(before.claimId || "");
  const claimRef = adminClinicDoc(clinicId, CLAIMS_COLLECTION, claimId);
  const noteRef = adminClinicDoc(clinicId, "clinical_notes", noteId);
  type Outcome =
    | { kind: "no_line" }
    | { kind: "no_staff" }
    | { kind: "not_dentist" }
    | { kind: "sent_locked" }
    | { kind: "teeth_sent_role" }
    | { kind: "teeth_sent_confirm" }
    | { kind: "ok"; after: Record<string, unknown>; restamp: Array<string | null>; moved: { ledgerId: string; from: unknown; to: string } | null };
  const outcome = await adminDb().runTransaction(async (tx): Promise<Outcome> => {
    const claimSnap = await tx.get(claimRef);
    // The company's own dentist rate lives on the payer; read before any write.
    const payersSnap = doctorId ? await tx.get(adminClinicDoc(clinicId, "settings", "payers")) : null;
    const claim = claimSnap.exists ? parseClaim(claimId, claimSnap.data()) : null;
    // Which line this row is: the approval remembers the note it wrote for each one.
    const entry = claim ? Object.entries(claim.ledgerIds).find(([, link]) => link.noteId === noteId) : undefined;
    if (!claim || !entry) return { kind: "no_line" };
    const i = Number(entry[0]);
    const line = claim.lines[i];
    if (!line) return { kind: "no_line" };

    const staffById = new Map<string, { id: string; name: string; commissionPercentage?: number | null; commissionByPayer?: Record<string, unknown> | null }>();
    if (doctorId) {
      const staffSnap = await tx.get(adminClinicDoc(clinicId, "staff", doctorId));
      if (!staffSnap.exists) return { kind: "no_staff" };
      const d = await staffDataWithPay(clinicId, staffSnap, tx);
      if (!isDentistStaff(d)) return { kind: "not_dentist" };
      staffById.set(doctorId, {
        id: doctorId,
        name: typeof d.name === "string" ? d.name : "",
        commissionPercentage: d.commissionPercentage as number | null | undefined,
        commissionByPayer: d.commissionByPayer && typeof d.commissionByPayer === "object" ? (d.commissionByPayer as Record<string, unknown>) : null,
      });
    }
    const ledgerRef = adminClinicDoc(clinicId, "ledger", entry[1].ledgerId);
    const ledgerSnap = doctorId !== undefined || teeth !== undefined || status !== undefined ? await tx.get(ledgerRef) : null;
    // Read before any write: the receipts already taken for this service get its dentist too.
    const paidAgainst = doctorId !== undefined ? await readProcedurePayments(tx, clinicId, entry[1].ledgerId) : [];

    const claimUpdate: Record<string, unknown> = {};
    // A new dentist on the line takes its share and its receipts from the old one: both re-stamp.
    const restamp: Array<string | null> = doctorId !== undefined ? [claim.dentists[i]?.staffId ?? null, doctorId || null, ...paidAgainst.map((p) => p.doctorId ?? null)] : [];
    const noteUpdate: Record<string, unknown> = { updatedByUid: actor.uid, updatedByName: actor.name, updatedAt: FieldValue.serverTimestamp() };
    if (noteChanged) noteUpdate.note = note;
    let moved: { ledgerId: string; from: unknown; to: string } | null = null;
    if (status !== undefined) {
      const lineStatus = { ...claim.lineStatus, [i]: status };
      const lineDates = lineDatesAfterStates(claim, { [i]: status }, ymdInTimeZone(clinicTimeZone()));
      const next = { ...claim, lineStatus, lineDates };
      if (movesSentMonth(claim, next)) return { kind: "sent_locked" };
      claimUpdate.lineStatus = lineStatus;
      if (JSON.stringify(lineDates) !== JSON.stringify(claim.lineDates)) claimUpdate.lineDates = lineDates;
      Object.assign(claimUpdate, billingFields(next));
      noteUpdate.status = status;
      // The service's day moved with its state: its note and its charge move too (never its payments).
      const to = lineDateOf(next, i);
      if (to !== lineDateOf(claim, i)) {
        noteUpdate.date = to;
        if (ledgerSnap?.exists && ledgerSnap.get("date") !== to) {
          tx.update(ledgerRef, { date: to, updatedAt: FieldValue.serverTimestamp() });
          moved = { ledgerId: ledgerRef.id, from: ledgerSnap.get("date") ?? null, to };
        }
      }
    }
    if (doctorId !== undefined) {
      // The same stamping the Insurance tab does: rate and share fixed at assignment time, and the
      // ledger row's attribution follows so the payer report and payroll agree.
      const applied = applyDentistPicks(claim, { [i]: doctorId || null }, staffById, parsePayers(payersSnap?.data()));
      claimUpdate.dentists = applied.dentists;
      const rowPatch = dentistRowPatch(line, applied.dentists[i] ?? null, shareDiscountOf(claim, i));
      noteUpdate.doctorId = rowPatch.doctorId;
      noteUpdate.doctor = rowPatch.doctor;
      if (ledgerSnap?.exists) {
        tx.update(ledgerRef, {
          doctorId: rowPatch.doctorId,
          doctorName: rowPatch.doctorName,
          doctorCommissionPercentage: rowPatch.doctorCommissionPercentage,
          doctorCommissionAmount: rowPatch.doctorCommissionAmount,
          clinicProfit: rowPatch.clinicProfit,
          updatedAt: FieldValue.serverTimestamp(),
        });
        stampPaymentsDentist(tx, clinicId, paidAgainst, { doctorId: (rowPatch.doctorId as string | null) ?? null, doctorName: String(rowPatch.doctorName ?? "") });
      }
    }
    if (teeth !== undefined) {
      // An approval already sent printed these teeth on the sheet the company holds: only an Owner
      // or Admin changes them, after the warning — the same rule the Insurance page's teeth box has.
      if (claim.status === "sent") {
        if (!isFullAccessRole(actor.role)) return { kind: "teeth_sent_role" };
        if (body.confirmSentApproval !== true) return { kind: "teeth_sent_confirm" };
      }
      // The approval's line is what the monthly sheet prints; the note and its charge say the same.
      // A flat insurance price: the teeth never move the money. Cleared teeth are remembered as
      // cleared, so the paper's conditions do not print teeth the file no longer has.
      claimUpdate.lines = withLineTeeth(claim.lines, i, teeth);
      const toothText = teeth.length ? teeth.join(",") : "Gen";
      noteUpdate.tooth = toothText;
      const description = withToothText(ledgerSnap?.data()?.description, toothText);
      if (ledgerSnap?.exists && description !== null) tx.update(ledgerRef, { description, updatedAt: FieldValue.serverTimestamp() });
    }
    if (Object.keys(claimUpdate).length > 0) tx.update(claimRef, { ...claimUpdate, updatedAt: FieldValue.serverTimestamp(), updatedBy: actor.uid });
    tx.update(noteRef, noteUpdate);
    const { updatedAt: _stamp, ...after } = noteUpdate;
    void _stamp;
    return { kind: "ok", after, restamp, moved };
  });

  if (outcome.kind === "no_staff") return bad("That dentist is not on staff any more.");
  if (outcome.kind === "not_dentist") return bad(NOT_A_DENTIST_MESSAGE);
  if (outcome.kind === "sent_locked") return bad(APPROVAL_SENT_MESSAGE, 409);
  if (outcome.kind === "teeth_sent_role") {
    return NextResponse.json({ ok: false, reason: "approval_sent", error: "This approval was already sent to the company. Only the owner or an admin can change its teeth. / الموافقة دي اتبعتت للشركة. المالك أو المدير بس اللي يقدر يغيّر أسنانها." }, { status: 409 });
  }
  if (outcome.kind === "teeth_sent_confirm") {
    return NextResponse.json({ ok: false, reason: "approval_sent_confirm", error: "This approval was already sent to the company. Confirm to change its teeth. / الموافقة دي اتبعتت للشركة. أكّد عشان تغيّر أسنانها." }, { status: 409 });
  }
  // The approval no longer knows this row (deleted, or saved again): the row is frozen as before.
  if (outcome.kind === "no_line") return bad(APPROVAL_NOTE_MESSAGE, 409);
  await restampStaffSettlementsFor(clinicId, outcome.restamp);

  if (outcome.moved) {
    const m = outcome.moved;
    await recordMoneyChange({
      entry: {
        clinicId, action: "update", collection: "ledger", documentId: m.ledgerId,
        before: { date: m.from }, after: { date: m.to }, actor, via: "clinical/procedures:line-date",
      },
      action: "Procedure Moved",
      details: `Approval ${claimId}: service done ${m.to}, its charge moved from ${String(m.from)}`,
    });
  }

  const what = [noteChanged ? "note" : "", status !== undefined ? `state ${String(status)}` : "", doctorId !== undefined ? "dentist" : "", teeth !== undefined ? `teeth ${teeth.join(",") || "none"}` : ""].filter(Boolean).join(", ");
  await recordMoneyChange({
    entry: {
      clinicId, action: "update", collection: "clinical_notes", documentId: noteId,
      before, after: outcome.after, actor, via: "clinical/procedures:update",
    },
    action: "Procedure Updated",
    details: `${what} on ${String(before.procedure || "treatment")} (insurance approval ${claimId})`,
  });
  return answer();
}

/**
 * The branch of the charge a treatment note is billed through: the note's own `ledgerId`, else the
 * charge pointing back at it (both link directions exist). Null when it has no charge.
 */
async function linkedChargeBranch(clinicId: string, noteId: string, note: Record<string, unknown> | undefined): Promise<unknown> {
  const legacyId = typeof note?.ledgerId === "string" ? note.ledgerId.trim() : "";
  if (legacyId) {
    const legacy = await adminClinicDoc(clinicId, "ledger", legacyId).get();
    if (legacy.exists && String(legacy.data()?.type) === "procedure") return legacy.data()?.branchId ?? null;
  }
  const linked = await adminClinicCollection(clinicId, "ledger")
    .where("clinicalNoteId", "==", noteId)
    .where("type", "==", "procedure")
    .limit(1)
    .get();
  return linked.empty ? null : linked.docs[0].data().branchId ?? null;
}

/** The charges a treatment card carries: its own link, and any charge that points back at it. */
async function noteChargeIds(clinicId: string, noteId: string, note: Record<string, unknown> | undefined): Promise<string[]> {
  const legacyId = typeof note?.ledgerId === "string" ? note.ledgerId.trim() : "";
  const linked = await adminClinicCollection(clinicId, "ledger").where("clinicalNoteId", "==", noteId).where("type", "==", "procedure").get();
  return [...new Set([legacyId, ...linked.docs.map((d) => d.id)].filter(Boolean))];
}

/**
 * A treatment on a company sheet that was already sent: nobody but an Owner or Admin changes it,
 * and they only after the screen's warning (see lib/server/companySheetLock). A private treatment
 * is on no company's sheet, so it is not looked up.
 */
async function sentSheetRefusal(clinicId: string, actor: Actor, noteId: string, note: Record<string, unknown> | undefined, body: Record<string, unknown>) {
  const payerId = typeof note?.payerId === "string" ? note.payerId.trim() : "";
  if (!payerId || payerId === "private") return null;
  return sentSheetGate({ clinicId, role: actor.role, chargeIds: await noteChargeIds(clinicId, noteId, note), confirmed: body.confirmSentSheet });
}

/**
 * Link a treatment saved by hand to the plan line it matches (part 8, the link-ask's "yes"). Only a
 * note with no plan fields, only a plan line that no note holds yet, only the same service. Writes
 * the four plan fields on the note and on its charge, nothing else: no price, no status, no money.
 */
async function linkNoteToPlan(args: { clinicId: string; actor: Actor; body: Record<string, unknown>; noteId: string }) {
  const { clinicId, actor, body, noteId } = args;
  const ref = parsePlanRef(body.linkPlan);
  if (ref === null || ref === "bad" || ref.visit !== 1) return bad(PLAN_MESSAGES.badRef);
  const current = await adminClinicDoc(clinicId, "clinical_notes", noteId).get();
  if (!current.exists) return bad("That treatment no longer exists. Refresh and try again.", 404);
  const gate = await assertRowBranchAllowed({
    clinicId, uid: actor.uid, role: actor.role,
    rowBranchId: await linkedChargeBranch(clinicId, noteId, current.data()),
  });
  if (!gate.ok) return gate.response;
  const chargeIds = await noteChargeIds(clinicId, noteId, current.data());
  const notesCol = adminClinicCollection(clinicId, "clinical_notes");

  const linked = await adminDb().runTransaction(async (txn) => {
    // The plan's lock first: a Start/Charge on this plan and this link never run side by side.
    await txn.get(planLockRef(clinicId, ref.planId));
    const noteRef = adminClinicDoc(clinicId, "clinical_notes", noteId);
    const snap = await txn.get(noteRef);
    if (!snap.exists) throw new Error("NOT_FOUND");
    const note = snap.data() || {};
    if (isApprovalRow(note)) throw new Error("APPROVAL_NOTE");
    if (hasPlanFields(note)) throw new PlanRefused(409, { reason: "alreadyLinked", error: PLAN_MESSAGES.alreadyLinked });
    // Only a real, full charge stands in for the job's charge: its own charge row with a price, not
    // a continued visit, not saved off the account.
    const ownCharge = typeof note.ledgerId === "string" && note.ledgerId.trim() ? await txn.get(adminClinicDoc(clinicId, "ledger", note.ledgerId.trim())) : null;
    const real =
      !!ownCharge?.exists &&
      String(ownCharge.data()?.type) === "procedure" &&
      (Number(ownCharge.data()?.cost) || 0) > 0 &&
      note.isContinued !== true &&
      !note.continuedFromNoteId;
    if (!real) throw new PlanRefused(409, { reason: "planLinkNotCharged", error: PLAN_MESSAGES.linkNotCharged });
    const planSnap = await txn.get(adminClinicDoc(clinicId, "treatment_plans", ref.planId));
    const hit = checkPlanLine(planSnap.data(), planSnap.exists, ref, String(note.patientId || ""));
    if (isMiss(hit)) throw planMiss(hit);
    if (note.serviceId !== hit.line.serviceId && !asStringArray(note.serviceIds).includes(hit.line.serviceId)) {
      throw new PlanRefused(409, { reason: "planServiceChanged", error: PLAN_MESSAGES.serviceChanged });
    }
    if (!coversLine(hit.line.teeth, note.tooth)) throw new PlanRefused(409, { reason: "planLinkTeeth", error: PLAN_MESSAGES.linkTeeth });
    const held = await txn.get(notesCol.where("planId", "==", ref.planId));
    const taken = held.docs.find((d) => d.id !== noteId && d.get("planLineId") === ref.lineId);
    if (taken) throw new PlanRefused(409, { reason: "alreadyCharged", error: PLAN_MESSAGES.lineTaken, noteId: taken.id });
    const charges = [];
    for (const id of chargeIds) {
      const row = await txn.get(adminClinicDoc(clinicId, "ledger", id));
      if (row.exists && String(row.data()?.type) === "procedure") charges.push(row.ref);
    }
    const fields = planNoteFields(ref);
    txn.update(noteRef, { ...fields, updatedByUid: actor.uid, updatedByName: actor.name, updatedAt: FieldValue.serverTimestamp() });
    for (const r of charges) txn.update(r, fields);
    txn.set(planLockRef(clinicId, ref.planId), planLockWrite(ref.planId), { merge: true });
    return { fields, procedure: String(note.procedure || "treatment") };
  });

  await recordMoneyChange({
    entry: {
      clinicId, action: "update", collection: "clinical_notes", documentId: noteId,
      before: {}, after: linked.fields, actor, via: "clinical/procedures:link-plan",
    },
    action: "Procedure Updated",
    details: `Linked ${linked.procedure} to treatment plan ${ref.planId} (no charge)`,
  });
  return NextResponse.json({ ok: true, noteId, linked: true });
}

async function updateProcedure(args: { clinicId: string; actor: Actor; body: Record<string, unknown> }) {
  const { clinicId, actor, body } = args;
  const noteId = String(body.noteId || "").trim();
  if (!noteId) return bad("Which treatment?");
  // Part 8: "It's in Plan X, mark it done there?" yes. Links only; never prices or charges.
  if (body.linkPlan !== undefined) return await linkNoteToPlan({ clinicId, actor, body, noteId });

  // A treatment from an insurance approval is decided before anything is priced: the catalogue
  // has no say over what the insurer approved.
  const current = await adminClinicDoc(clinicId, "clinical_notes", noteId).get();
  // Another branch's charge is not this person's to change. Read before the transaction: a
  // charge's branch never changes by edit.
  if (current.exists) {
    const gate = await assertRowBranchAllowed({
      clinicId, uid: actor.uid, role: actor.role,
      rowBranchId: await linkedChargeBranch(clinicId, noteId, current.data()),
    });
    if (!gate.ok) return gate.response;
  }
  if (current.exists && isApprovalRow(current.data())) {
    return await updateApprovalNote({ clinicId, actor, body, noteId, before: current.data() || {} });
  }
  if (current.exists) {
    const locked = await sentSheetRefusal(clinicId, actor, noteId, current.data(), body);
    if (locked) return locked;
  }

  const storedPayerId = current.exists ? current.data()?.payerId : null;
  const priced = await priceRequest(
    clinicId,
    body,
    actor,
    typeof storedPayerId === "string" && storedPayerId.trim() ? storedPayerId.trim() : null,
    current.exists ? current.data() || {} : null
  );
  const addToLedger = body.addToLedger !== false;
  refuseUnbillableRequest(priced, addToLedger);

  // Resolved once. Used only if this edit has to create a charge the note never had; a charge that
  // already exists keeps the branch it was stamped with (ledgerFields carries no branchId).
  const branch = await assertBranchAllowed({
    clinicId, uid: actor.uid, role: actor.role, branchId: body.branchId,
    fallback: (branches) => automaticBranch(clinicId, branches, {
      appointmentId: typeof current.data()?.appointmentId === "string" ? (current.data()?.appointmentId as string) : null,
      patientId: String(current.data()?.patientId || ""),
    }),
  });
  if (!branch.ok) return branch.response;

  const result = await adminDb().runTransaction(async (txn) => {
    const noteRef = adminClinicDoc(clinicId, "clinical_notes", noteId);
    const noteSnap = await txn.get(noteRef);
    if (!noteSnap.exists) throw new Error("NOT_FOUND");
    const before = noteSnap.data() || {};
    if (isApprovalRow(before)) throw new Error("APPROVAL_NOTE");
    const patientId = String(before.patientId || "");

    // The note may point at its charge, or the charge may point back at the note — both link
    // directions have been written over the years, so both are followed.
    let ledgerId = typeof before.ledgerId === "string" ? before.ledgerId : "";
    if (ledgerId) {
      const existing = await txn.get(adminClinicDoc(clinicId, "ledger", ledgerId));
      if (!existing.exists || String(existing.data()?.type) !== "procedure") ledgerId = "";
    }
    if (!ledgerId) {
      const linked = await txn.get(
        adminClinicCollection(clinicId, "ledger")
          .where("clinicalNoteId", "==", noteId)
          .where("type", "==", "procedure")
      );
      if (!linked.empty) ledgerId = linked.docs[0].id;
    }

    // Payments have to be read before anything is written — a transaction cannot read after write.
    const existingPayments = ledgerId ? await readProcedurePayments(txn, clinicId, ledgerId) : [];

    const appointmentId = typeof before.appointmentId === "string" ? before.appointmentId : null;
    const appointmentRef = appointmentId ? adminClinicDoc(clinicId, "appointments", appointmentId) : null;
    const appointmentSnap = appointmentRef ? await txn.get(appointmentRef) : null;

    const patientSnap = patientId ? await txn.get(adminClinicDoc(clinicId, "patients", patientId)) : null;
    const patientName = patientSnap?.exists ? String(patientSnap.data()?.name || "") || null : null;

    const shouldBill = addToLedger && priced.pricing.cost > 0;

    if (!shouldBill && ledgerId) {
      // Un-billing a treatment that has already been paid for would strand those payments.
      if (existingPayments.length > 0) throw new Error("HAS_PAYMENTS");
      txn.delete(adminClinicDoc(clinicId, "ledger", ledgerId));
      ledgerId = "";
    }

    let ledgerRefId = ledgerId;
    if (shouldBill) {
      const fields = ledgerFields(priced, patientId, patientName, appointmentId);
      if (ledgerId) {
        txn.update(adminClinicDoc(clinicId, "ledger", ledgerId), { ...fields, clinicalNoteId: noteId });
      } else {
        const newRef = adminClinicCollection(clinicId, "ledger").doc();
        txn.set(newRef, {
          ...fields,
          ...(branch.branchId ? { branchId: branch.branchId } : {}),
          clinicalNoteId: noteId,
          paid: 0,
          createdAt: FieldValue.serverTimestamp(),
          createdBy: actor.uid,
        });
        ledgerRefId = newRef.id;
      }
    }

    txn.update(noteRef, {
      ...noteFields(priced, body, appointmentId),
      ...finishStamp(before, priced),
      ledgerId: shouldBill ? ledgerRefId : null,
      updatedByUid: actor.uid,
      updatedByName: actor.name,
      updatedAt: FieldValue.serverTimestamp(),
    });

    // The lab fee and the commission percentage may both have moved, so every payment against
    // this charge is recomputed against the new basis.
    let movedFrom: Array<string | null> = [];
    if (shouldBill && ledgerRefId && existingPayments.length > 0) {
      movedFrom = existingPayments.map((p) => p.doctorId ?? null).filter((id) => id !== priced.doctorId);
      applyProcedureSync(txn, {
        clinicId,
        procedureLedgerId: ledgerRefId,
        payments: existingPayments,
        labFee: priced.pricing.labFee,
        commissionPct: priced.pricing.commissionPct,
      });
      // And the receipts already taken name the treatment's dentist as it now stands.
      stampPaymentsDentist(txn, clinicId, existingPayments, { doctorId: priced.doctorId, doctorName: priced.doctorName });
    }

    if (appointmentRef && appointmentSnap?.exists) {
      txn.update(
        appointmentRef,
        syncedAppointmentServices(appointmentSnap.data() || {}, {
          clinicalNoteId: noteId,
          ledgerId: shouldBill ? ledgerRefId : null,
          serviceId: priced.pricing.serviceIds[0] || null,
          serviceName: priced.pricing.matchedServices[0]?.name || priced.displayProcedure,
          cost: priced.pricing.cost,
          listPrice: priced.pricing.listPrice,
          status: priced.status,
        })
      );
    }

    // Receipts that changed dentist: both dentists' payouts are re-stamped once this commits.
    const restamp = movedFrom.length > 0 ? [...movedFrom, priced.doctorId] : [];
    return { before, ledgerId: shouldBill ? ledgerRefId : null, patientName, patientId, restamp };
  });
  await restampStaffSettlementsFor(clinicId, result.restamp);

  await recordMoneyChange({
    entry: {
      clinicId, action: "update", collection: "clinical_notes", documentId: noteId,
      before: result.before, after: { cost: priced.pricing.cost, procedure: priced.displayProcedure, status: priced.status },
      actor, via: "clinical/procedures:update",
    },
    action: "Procedure Updated",
    details: `${priced.displayProcedure} (${priced.pricing.cost} EGP) for ${result.patientName || result.patientId}`,
  });

  // The request carries the charge's own branch (the one it was stamped with, or this save's for a
  // charge this edit created), the same as the create path and the ledger door. Read only when asked.
  const chargeBranch =
    priced.asked && result.ledgerId
      ? (await adminClinicDoc(clinicId, "ledger", result.ledgerId).get()).data()?.branchId
      : null;
  const asked = await requestAskedDiscount({
    clinicId, actor, p: priced, ledgerId: result.ledgerId, noteId,
    patientId: result.patientId, patientName: result.patientName,
    branchId: typeof chargeBranch === "string" ? chargeBranch : null,
  });
  // W9: only when this edit is what completes it; re-saving a Completed treatment fits nothing.
  if (priced.status === "Completed" && String(result.before.status || "") !== "Completed") {
    await fitLabCasesSafely(clinicId, { patientId: result.patientId, teeth: parseTeeth(priced.toothText), serviceIds: priced.pricing.serviceIds, status: priced.status, date: priced.date }, actor);
  }
  return NextResponse.json({ ok: true, noteId, ledgerId: result.ledgerId, cost: priced.pricing.cost, ...asked });
}

// ---------------------------------------------------------------------------------------------
// delete
// ---------------------------------------------------------------------------------------------

async function deleteProcedure(args: { clinicId: string; actor: Actor; body: Record<string, unknown> }) {
  const { clinicId, actor, body } = args;
  const noteId = String(body.noteId || "").trim();
  if (!noteId) return bad("Which treatment?");

  const noteSnap = await adminClinicDoc(clinicId, "clinical_notes", noteId).get();
  if (!noteSnap.exists) return bad("That treatment no longer exists.", 404);
  const note = noteSnap.data() || {};
  // The approval keeps a link to this note and its charge; deleting them here strands it.
  if (isApprovalRow(note)) return bad(APPROVAL_DELETE_MESSAGE, 409);

  // Both link directions, then every payment settling any charge among them.
  const linkedSnap = await adminClinicCollection(clinicId, "ledger").where("clinicalNoteId", "==", noteId).get();
  if (linkedSnap.docs.some((d) => isApprovalRow(d.data()))) return bad(APPROVAL_DELETE_MESSAGE, 409);
  const charge = linkedSnap.docs.find((d) => String(d.data().type) === "procedure");
  const gate = await assertRowBranchAllowed({
    clinicId, uid: actor.uid, role: actor.role,
    rowBranchId: charge ? charge.data().branchId : await linkedChargeBranch(clinicId, noteId, note),
  });
  if (!gate.ok) return gate.response;
  {
    const locked = await sentSheetRefusal(clinicId, actor, noteId, note, body);
    if (locked) return locked;
  }
  const related: Array<{ id: string; type?: string; procedureId?: string | null; clinicalNoteId?: string | null }> =
    linkedSnap.docs.map((d) => ({ id: d.id, type: String(d.data().type || ""), clinicalNoteId: noteId }));

  const legacyLedgerId = typeof note.ledgerId === "string" ? note.ledgerId.trim() : "";
  if (legacyLedgerId && !related.some((r) => r.id === legacyLedgerId)) {
    const legacy = await adminClinicDoc(clinicId, "ledger", legacyLedgerId).get();
    if (legacy.exists) {
      related.push({ id: legacy.id, type: String(legacy.data()?.type || ""), clinicalNoteId: noteId });
    }
  }

  for (const row of [...related]) {
    if (row.type !== "procedure") continue;
    const paymentsSnap = await adminClinicCollection(clinicId, "ledger").where("procedureId", "==", row.id).get();
    for (const d of paymentsSnap.docs) {
      related.push({ id: d.id, type: String(d.data().type || ""), procedureId: row.id });
    }
  }

  const verdict = evaluateDelete(
    { kind: "clinical-note", id: noteId, ledgerIds: legacyLedgerId ? [legacyLedgerId] : [] },
    buildDeleteContext(related)
  );
  if (!verdict.allowed) {
    return NextResponse.json(
      { ok: false, error: verdict.message, reason: verdict.reason, blockingPaymentIds: verdict.blockingPaymentIds },
      { status: 409 }
    );
  }

  const batch = adminDb().batch();
  for (const item of verdict.cascade) {
    batch.delete(adminClinicDoc(clinicId, item.collection, item.id));
  }
  await batch.commit();

  await recordMoneyChange({
    entry: {
      clinicId, action: "delete", collection: "clinical_notes", documentId: noteId,
      before: note, actor, via: "clinical/procedures:delete",
    },
    action: "Procedure Deleted",
    details: `Deleted ${String(note.procedure || "treatment")} and ${verdict.cascade.length - 1} linked finance row(s)`,
    severity: "HIGH",
  });
  for (const item of verdict.cascade) {
    if (item.id === noteId) continue;
    await recordLedgerAudit({
      clinicId, action: "delete", collection: item.collection, documentId: item.id,
      actor, via: "clinical/procedures:delete (cascade)",
    });
  }

  return NextResponse.json({ ok: true, deleted: verdict.cascade });
}

// ---------------------------------------------------------------------------------------------
// cancel a plan job (part 8, after review)
// ---------------------------------------------------------------------------------------------

/**
 * The Plan tab's Cancel, in one go. Every note of the job is checked first — a payment, a visit
 * already done, an insurance approval, a company sheet already sent, the branch — with the same
 * rules the delete above uses (evaluateDelete), and nothing is touched if any of them refuses. Then
 * one transaction re-checks the notes and their payments, deletes the job's notes and charges, and
 * marks that ONE line `cancelled: true` on the plan as stored (never a whole plan from a screen).
 * A job never charged only gets the mark. Cancelling a cancelled line again changes nothing.
 */
async function cancelPlanJob(args: { clinicId: string; actor: Actor; body: Record<string, unknown> }) {
  const { clinicId, actor, body } = args;
  const ref = parsePlanRef(body.plan);
  const patientId = String(body.patientId || "").trim();
  if (ref === null || ref === "bad" || !patientId) return bad(PLAN_MESSAGES.badRef);
  const planRef = adminClinicDoc(clinicId, "treatment_plans", ref.planId);
  const notesCol = adminClinicCollection(clinicId, "clinical_notes");

  const first = await planRef.get();
  const hit = checkPlanLine(first.data(), first.exists, ref, patientId, false);
  if (isMiss(hit)) {
    if (hit.reason === "planLineCancelled") return NextResponse.json({ ok: true, cancelled: true, repeat: true, deleted: [] });
    throw planMiss(hit);
  }

  const jobNotes = (await notesCol.where("planId", "==", ref.planId).get()).docs.filter((d) => d.get("planLineId") === ref.lineId);
  if (jobNotes.length && !isFullAccessRole(actor.role) && !listHoldsPermission(actor.permissions, "clinical.delete")) {
    return bad("You do not have permission to do this (clinical.delete).", 403);
  }
  if (jobNotes.some((d) => d.get("status") === "Completed")) {
    return NextResponse.json({ ok: false, reason: "planJobDone", error: PLAN_MESSAGES.jobDone }, { status: 409 });
  }

  // Each note as the delete above checks it; all of them pass before anything is removed.
  const plans: Array<{ noteId: string; note: Record<string, unknown>; cascade: ReturnType<typeof evaluateDelete>["cascade"]; chargeIds: string[] }> = [];
  for (const d of jobNotes) {
    const noteId = d.id;
    const note = d.data() || {};
    if (isApprovalRow(note)) return bad(APPROVAL_DELETE_MESSAGE, 409);
    const linkedSnap = await adminClinicCollection(clinicId, "ledger").where("clinicalNoteId", "==", noteId).get();
    if (linkedSnap.docs.some((x) => isApprovalRow(x.data()))) return bad(APPROVAL_DELETE_MESSAGE, 409);
    const charge = linkedSnap.docs.find((x) => String(x.data().type) === "procedure");
    const gate = await assertRowBranchAllowed({
      clinicId, uid: actor.uid, role: actor.role,
      rowBranchId: charge ? charge.data().branchId : await linkedChargeBranch(clinicId, noteId, note),
    });
    if (!gate.ok) return gate.response;
    const locked = await sentSheetRefusal(clinicId, actor, noteId, note, body);
    if (locked) return locked;
    const related: Array<{ id: string; type?: string; procedureId?: string | null; clinicalNoteId?: string | null }> =
      linkedSnap.docs.map((x) => ({ id: x.id, type: String(x.data().type || ""), clinicalNoteId: noteId }));
    const legacyLedgerId = typeof note.ledgerId === "string" ? note.ledgerId.trim() : "";
    if (legacyLedgerId && !related.some((r) => r.id === legacyLedgerId)) {
      const legacy = await adminClinicDoc(clinicId, "ledger", legacyLedgerId).get();
      if (legacy.exists) related.push({ id: legacy.id, type: String(legacy.data()?.type || ""), clinicalNoteId: noteId });
    }
    const chargeIds = related.filter((r) => r.type === "procedure").map((r) => r.id);
    for (const id of chargeIds) {
      const paymentsSnap = await adminClinicCollection(clinicId, "ledger").where("procedureId", "==", id).get();
      for (const p of paymentsSnap.docs) related.push({ id: p.id, type: String(p.data().type || ""), procedureId: id });
    }
    if (related.some((r) => r.procedureId)) {
      return NextResponse.json({ ok: false, reason: "planJobPaid", error: PLAN_MESSAGES.jobPaid }, { status: 409 });
    }
    const verdict = evaluateDelete(
      { kind: "clinical-note", id: noteId, ledgerIds: legacyLedgerId ? [legacyLedgerId] : [] },
      buildDeleteContext(related),
    );
    if (!verdict.allowed) {
      return NextResponse.json({ ok: false, error: verdict.message, reason: verdict.reason, blockingPaymentIds: verdict.blockingPaymentIds }, { status: 409 });
    }
    plans.push({ noteId, note, cascade: verdict.cascade, chargeIds });
  }
  const expectedIds = jobNotes.map((d) => d.id).sort().join(",");

  await adminDb().runTransaction(async (txn) => {
    await txn.get(planLockRef(clinicId, ref.planId));
    const snap = await txn.get(planRef);
    const again = checkPlanLine(snap.data(), snap.exists, ref, patientId, false);
    if (isMiss(again)) throw planMiss(again);
    // The job as it is now: the same notes, still nothing done, still no payment.
    const held = (await txn.get(notesCol.where("planId", "==", ref.planId))).docs.filter((d) => d.get("planLineId") === ref.lineId);
    if (held.map((d) => d.id).sort().join(",") !== expectedIds) {
      throw new PlanRefused(409, { reason: "planJobChanged", error: PLAN_MESSAGES.jobChanged });
    }
    if (held.some((d) => d.get("status") === "Completed")) throw new PlanRefused(409, { reason: "planJobDone", error: PLAN_MESSAGES.jobDone });
    for (const p of plans) {
      for (const id of p.chargeIds) {
        const paid = await txn.get(adminClinicCollection(clinicId, "ledger").where("procedureId", "==", id).limit(1));
        if (!paid.empty) throw new PlanRefused(409, { reason: "planJobPaid", error: PLAN_MESSAGES.jobPaid });
      }
    }

    // That one line, on the plan as stored: everything else on the document is left as it is,
    // except the old-shape copy (steps, visits, total) Reports read, worked out again without it.
    const raw = snap.data() || {};
    const options = (Array.isArray(raw.options) ? raw.options : []).map((o: Record<string, unknown>) => ({
      ...o,
      lines: (Array.isArray(o.lines) ? o.lines : []).map((l: Record<string, unknown>) => (l && l.id === ref.lineId ? { ...l, cancelled: true } : l)),
    }));
    const after = toPlanV2({ ...raw, options });
    const live = { ...after, options: after.options.map((o) => ({ ...o, lines: o.lines.filter(isActiveLine) })) };
    const legacy = legacyCopy(live, raw.status);

    for (const p of plans) for (const item of p.cascade) txn.delete(adminClinicDoc(clinicId, item.collection, item.id));
    txn.update(planRef, {
      options,
      steps: legacy.steps,
      visits: legacy.visits,
      total: legacy.total,
      translations: {},
      updatedAt: FieldValue.serverTimestamp(),
    });
    txn.set(planLockRef(clinicId, ref.planId), planLockWrite(ref.planId), { merge: true });
  });

  for (const p of plans) {
    await recordMoneyChange({
      entry: {
        clinicId, action: "delete", collection: "clinical_notes", documentId: p.noteId,
        before: p.note, actor, via: "clinical/procedures:cancel-plan-job",
      },
      action: "Procedure Deleted",
      details: `Cancelled plan treatment ${String(p.note.procedure || "treatment")}: removed it and ${p.cascade.length - 1} linked finance row(s)`,
      severity: "HIGH",
    });
    for (const item of p.cascade) {
      if (item.id === p.noteId) continue;
      await recordLedgerAudit({
        clinicId, action: "delete", collection: item.collection, documentId: item.id,
        actor, via: "clinical/procedures:cancel-plan-job (cascade)",
      });
    }
  }
  return NextResponse.json({ ok: true, cancelled: true, deleted: plans.flatMap((p) => p.cascade) });
}

// ---------------------------------------------------------------------------------------------
// move / continue
// ---------------------------------------------------------------------------------------------

async function moveProcedure(args: { clinicId: string; actor: Actor; body: Record<string, unknown> }) {
  const { clinicId, actor, body } = args;
  const noteId = String(body.noteId || "").trim();
  const targetAppointmentId = String(body.targetAppointmentId || "").trim();
  if (!noteId || !targetAppointmentId) return bad("Which treatment, and to which visit?");

  const linkedSnap = await adminClinicCollection(clinicId, "ledger").where("clinicalNoteId", "==", noteId).get();
  // An approval's treatment is dated by the approval's treated day, which the monthly sheet and
  // payroll read. Moving it here would re-date the books alone and the three would disagree.
  if (linkedSnap.docs.some((d) => isApprovalRow(d.data()))) return bad(APPROVAL_MOVE_MESSAGE, 409);
  const linkedIds = linkedSnap.docs.map((d) => d.id);
  {
    // Moving it re-dates its charge: on a sent sheet that is a change to what the company received.
    const moving = await adminClinicDoc(clinicId, "clinical_notes", noteId).get();
    const locked = moving.exists ? await sentSheetRefusal(clinicId, actor, noteId, moving.data(), body) : null;
    if (locked) return locked;
  }

  const result = await adminDb().runTransaction(async (txn) => {
    const noteRef = adminClinicDoc(clinicId, "clinical_notes", noteId);
    const noteSnap = await txn.get(noteRef);
    if (!noteSnap.exists) throw new Error("NOT_FOUND");
    const before = noteSnap.data() || {};
    if (isApprovalRow(before)) throw new Error("APPROVAL_MOVE");

    const apptSnap = await txn.get(adminClinicDoc(clinicId, "appointments", targetAppointmentId));
    if (!apptSnap.exists) throw new Error("NO_APPOINTMENT");
    const newDate = String(apptSnap.data()?.date || before.date || "");

    const legacyLedgerId = typeof before.ledgerId === "string" ? before.ledgerId.trim() : "";
    const allLedgerIds = Array.from(new Set([...linkedIds, ...(legacyLedgerId ? [legacyLedgerId] : [])]));

    txn.update(noteRef, { appointmentId: targetAppointmentId, date: newDate });
    // The charge moves with the treatment, so the ledger date matches the visit it belongs to.
    for (const ledgerId of allLedgerIds) {
      txn.update(adminClinicDoc(clinicId, "ledger", ledgerId), { date: newDate, appointmentId: targetAppointmentId });
    }

    return { before, newDate, movedLedgerIds: allLedgerIds };
  });

  await recordMoneyChange({
    entry: {
      clinicId, action: "update", collection: "clinical_notes", documentId: noteId,
      before: result.before, after: { appointmentId: targetAppointmentId, date: result.newDate },
      actor, via: "clinical/procedures:move",
    },
    action: "Procedure Moved",
    details: `Moved ${String(result.before.procedure || "treatment")} to visit ${targetAppointmentId}`,
  });

  return NextResponse.json({ ok: true, noteId, date: result.newDate });
}

async function continueProcedure(args: { clinicId: string; actor: Actor; body: Record<string, unknown> }) {
  const { clinicId, actor, body } = args;
  const noteId = String(body.noteId || "").trim();
  const targetAppointmentId = String(body.targetAppointmentId || "").trim();
  /**
   * The next visit of a plan job (part 8): `plan.visit` > 1, from the previous visit's note, at no
   * cost. The Plan tab books no visit, so none is needed, and it sends a request key so Start pressed
   * twice makes one note. A continue without `plan` is exactly the one it always was.
   */
  const planRef = parsePlanRef(body.plan);
  if (planRef === "bad" || (planRef && planRef.visit < 2)) return bad(PLAN_MESSAGES.badRef);
  if (!noteId || (!targetAppointmentId && !planRef)) return bad("Which treatment, and to which visit?");
  const continueKey = planRef && body.requestKey !== undefined && body.requestKey !== null ? String(body.requestKey) : null;
  if (continueKey !== null && !REQUEST_KEY.test(continueKey)) return bad("Invalid request key.");
  const notesCol = adminClinicCollection(clinicId, "clinical_notes");

  // The plan job a continue belongs to: named by the Plan tab, or carried by the source note (the
  // Clinical tab's Continue). Read before the transaction only to find the plan's lock.
  const sourcePlanId = planRef
    ? planRef.planId
    : String((await adminClinicDoc(clinicId, "clinical_notes", noteId).get()).data()?.planId || "");

  const result = await withOneRetry(!!planRef, () => adminDb().runTransaction(async (txn) => {
    if (sourcePlanId) await txn.get(planLockRef(clinicId, sourcePlanId));
    const keyedRef = continueKey ? notesCol.doc(`req_${continueKey}`) : null;
    const keyed = keyedRef ? await txn.get(keyedRef) : null;
    const sourceSnap = await txn.get(adminClinicDoc(clinicId, "clinical_notes", noteId));
    if (!sourceSnap.exists) throw new Error("NOT_FOUND");
    const source = sourceSnap.data() || {};
    if (keyed?.exists) {
      if (String(keyed.data()?.patientId || "") !== String(source.patientId || "")) throw new Error("REQUEST_KEY_TAKEN");
      return { repeat: true as const, newNoteId: keyed.id };
    }

    /**
     * A plan job's next visit (part 8, after review): the highest visit the job already has + 1,
     * never past the line's visits, never a second note for a visit. The Plan tab names the visit it
     * expects; when that visit already has its note, that note is the answer (a repeat).
     */
    let nextPlanVisit = 0;
    if (planRef && (source.planId !== planRef.planId || source.planLineId !== planRef.lineId)) {
      throw new PlanRefused(409, { reason: "planNoteMismatch", error: PLAN_MESSAGES.serviceChanged });
    }
    if (planRef || (hasPlanFields(source) && source.planId === sourcePlanId && sourcePlanId)) {
      const lineId = String(source.planLineId || "");
      const planSnap = await txn.get(adminClinicDoc(clinicId, "treatment_plans", sourcePlanId));
      const lineRef = { planId: sourcePlanId, optionId: String(source.planOptionId || planRef?.optionId || ""), lineId };
      // The Plan tab: the plan and line checked in full. The Clinical tab: only "is the line known".
      const hit = checkPlanLine(planSnap.data(), planSnap.exists, planRef ?? lineRef, String(source.patientId || ""), !!planRef);
      if (planRef && isMiss(hit)) throw planMiss(hit);
      const held = await txn.get(notesCol.where("planId", "==", sourcePlanId));
      const visits = held.docs.filter((d) => d.get("planLineId") === lineId).map((d) => Number(d.get("planVisit")) || 1);
      if (planRef) {
        const same = held.docs.find((d) => d.get("planLineId") === lineId && Number(d.get("planVisit")) === planRef.visit);
        if (same) return { repeat: true as const, newNoteId: same.id };
      }
      nextPlanVisit = Math.max(1, ...visits) + 1;
      if (!isMiss(hit) && nextPlanVisit > Math.max(1, hit.line.visits)) {
        throw new PlanRefused(409, { reason: "planAllVisits", error: PLAN_MESSAGES.allVisits });
      }
    }

    const apptSnap = targetAppointmentId ? await txn.get(adminClinicDoc(clinicId, "appointments", targetAppointmentId)) : null;
    if (apptSnap && !apptSnap.exists) throw new Error("NO_APPOINTMENT");
    const newDate = apptSnap ? String(apptSnap.data()?.date || source.date || "") : ymdInTimeZone(clinicTimeZone());

    const clone: Record<string, unknown> = { ...source };
    delete clone.id;
    delete clone.createdAt;
    // Never carry the charge forward: a continuation is the same treatment across two visits, and
    // copying its ledger link would bill the patient a second time for work already invoiced.
    delete clone.ledgerId;
    // Nor the approval link: the continuation is not a row the approval wrote, and carrying it
    // would lock the new note as an approval's (no edits, no delete) with no approval behind it.
    delete clone.claimId;
    // Nor a finish day: the continuation is the treatment still going.
    delete clone.completedDate;
    // A plan job's next visit (part 8): the same plan line, one visit on, carrying no discount share
    // (only the charged first visit does). A note without plan fields gains none.
    if (nextPlanVisit > 0) {
      clone.planVisit = nextPlanVisit;
      delete clone.planDiscountShare;
    }
    if (continueKey) clone.requestKey = continueKey;

    const newRef = keyedRef ?? adminClinicCollection(clinicId, "clinical_notes").doc();
    const continued = {
      ...clone,
      cost: 0,
      unitCost: 0,
      pricingFormula: "",
      appointmentId: targetAppointmentId || null,
      date: newDate,
      status: "Ongoing",
      isContinued: true,
      // Signed by whoever continued it; the original author is preserved separately.
      continuedFromName: source.createdByName || "",
      continuedFromNoteId: noteId,
      createdByUid: actor.uid,
      createdByName: actor.name,
      createdByRole: actor.role,
      createdAt: FieldValue.serverTimestamp(),
    };
    txn.set(newRef, continued);
    if (sourcePlanId && nextPlanVisit > 0) txn.set(planLockRef(clinicId, sourcePlanId), planLockWrite(sourcePlanId), { merge: true });

    return { repeat: false as const, newNoteId: newRef.id, continued, sourceProcedure: String(source.procedure || "treatment"), planVisit: nextPlanVisit };
  }));
  if (result.repeat) return NextResponse.json({ ok: true, noteId: result.newNoteId, repeat: true });

  await recordMoneyChange({
    entry: {
      clinicId, action: "create", collection: "clinical_notes", documentId: result.newNoteId,
      after: result.continued, actor, via: "clinical/procedures:continue",
    },
    action: "Procedure Continued",
    details: targetAppointmentId
      ? `Continued ${result.sourceProcedure} into visit ${targetAppointmentId} at no extra charge`
      : `Continued ${result.sourceProcedure} (plan visit ${result.planVisit || ""}) at no extra charge`,
  });

  return NextResponse.json({ ok: true, noteId: result.newNoteId });
}

// ---------------------------------------------------------------------------------------------
// photos
// ---------------------------------------------------------------------------------------------

/**
 * Attach photographs to a treatment, or take one off it. No money moves, so this touches the note
 * alone. A removed photo's file stays in Storage: the browser cannot delete there (storage.rules),
 * and an unreferenced picture costs less than a clinical photograph lost to a mis-tap.
 */
async function procedurePhotos(args: { clinicId: string; actor: Actor; body: Record<string, unknown> }) {
  const { clinicId, actor, body } = args;
  const noteId = String(body.noteId || "").trim();
  if (!noteId) return bad("Which treatment?");

  const add = Array.isArray(body.add) ? body.add : [];
  const accepted = add.map((p) => acceptNotePhoto(clinicId, noteId, p));
  if (accepted.some((p) => p === null)) return bad("That photo was not uploaded for this treatment.");
  const removePath = typeof body.removePath === "string" ? body.removePath : "";
  if (accepted.length === 0 && !removePath) return bad("No photo to add or remove.");

  const now = new Date().toISOString();
  const photos = await adminDb().runTransaction(async (txn) => {
    const noteRef = adminClinicDoc(clinicId, "clinical_notes", noteId);
    const snap = await txn.get(noteRef);
    if (!snap.exists) throw new Error("NOT_FOUND");
    const next = parseNotePhotos(snap.data()?.photos).filter((p) => p.path !== removePath);
    for (const p of accepted) {
      if (p && !next.some((n) => n.path === p.path)) next.push({ ...p, addedAt: now, addedBy: actor.name || "" });
    }
    if (next.length > MAX_NOTE_PHOTOS) throw new Error("TOO_MANY_PHOTOS");
    txn.update(noteRef, { photos: next });
    return { next, patientId: snap.data()?.patientId, label: snap.data()?.procedure };
  });

  await writeHistory({
    clinicId,
    kind: "change",
    action: "update",
    area: "treatment",
    collection: "clinical_notes",
    docId: noteId,
    patientId: typeof photos.patientId === "string" ? photos.patientId : null,
    label: typeof photos.label === "string" ? photos.label : null,
    by: actor,
    via: "clinical/procedures:photos",
    source: "server",
    changes: [
      ...(accepted.length ? [{ field: "photosAdded", from: null, to: accepted.length }] : []),
      ...(removePath ? [{ field: "photoRemoved", from: removePath.split("/").pop() || removePath, to: null }] : []),
    ],
  });

  return NextResponse.json({ ok: true, noteId, photos: photos.next });
}

// ---------------------------------------------------------------------------------------------
// status
// ---------------------------------------------------------------------------------------------

/**
 * Change where a treatment stands — Planned, In progress, Done — and nothing else.
 *
 * The Treatments report changes a row's state from a dropdown. A full `update` would re-price the
 * card from whatever the screen sent, and the report holds no price list, discount or payer to send,
 * so this touches only the state: the note, its finish stamp, and the visit's `services[]` mirror.
 * The charge carries no state and is left alone. An insurance approval's card goes through the
 * approval's own path, which moves its line state and billing month the same way the file does.
 */
async function setProcedureStatus(args: { clinicId: string; actor: Actor; body: Record<string, unknown> }) {
  const { clinicId, actor, body } = args;
  const noteId = String(body.noteId || "").trim();
  if (!noteId) return bad("Which treatment?");
  const status = String(body.status || "");
  if (!isLineStatus(status)) return bad("A treatment is Planned, Ongoing or Completed.");

  const current = await adminClinicDoc(clinicId, "clinical_notes", noteId).get();
  if (!current.exists) throw new Error("NOT_FOUND");
  const gate = await assertRowBranchAllowed({
    clinicId, uid: actor.uid, role: actor.role,
    rowBranchId: await linkedChargeBranch(clinicId, noteId, current.data()),
  });
  if (!gate.ok) return gate.response;
  if (isApprovalRow(current.data())) {
    return await updateApprovalNote({ clinicId, actor, body: { noteId, status }, noteId, before: current.data() || {} });
  }
  // The report's dropdown is one more door to a treatment on a company sheet already sent:
  // the same lock as the patient's file (Owner or Admin only, after the warning).
  if (String(current.data()?.status || "") !== status) {
    const locked = await sentSheetRefusal(clinicId, actor, noteId, current.data(), body);
    if (locked) return locked;
  }

  const result = await adminDb().runTransaction(async (txn) => {
    const noteRef = adminClinicDoc(clinicId, "clinical_notes", noteId);
    const snap = await txn.get(noteRef);
    if (!snap.exists) throw new Error("NOT_FOUND");
    const before = snap.data() || {};
    if (isApprovalRow(before)) throw new Error("APPROVAL_NOTE");
    if (String(before.status || "") === status) return { before, changed: false };
    // From the Plan tab's buttons (part 8): a visit only ever moves on. A Start pressed on a screen
    // that had not caught up never takes a Completed visit back to In progress.
    if (body.fromPlan === true && statusRank(status) < statusRank(before.status)) {
      throw new PlanRefused(409, { reason: "planStatusBack", error: PLAN_MESSAGES.statusBack });
    }

    const appointmentId = typeof before.appointmentId === "string" ? before.appointmentId : null;
    const appointmentRef = appointmentId ? adminClinicDoc(clinicId, "appointments", appointmentId) : null;
    const appointmentSnap = appointmentRef ? await txn.get(appointmentRef) : null;

    // The same finish stamp an edit in the patient's file writes (see finishStamp).
    const today = ymdInTimeZone(clinicTimeZone());
    const date = typeof before.date === "string" ? before.date : today;
    const stamp: Record<string, unknown> =
      status !== "Completed"
        ? before.completedDate !== undefined ? { completedDate: FieldValue.delete() } : {}
        : String(before.status) === "Completed" ? {} : { completedDate: date > today ? date : today };

    txn.update(noteRef, {
      status,
      ...stamp,
      updatedByUid: actor.uid,
      updatedByName: actor.name,
      updatedAt: FieldValue.serverTimestamp(),
    });

    if (appointmentRef && appointmentSnap?.exists) {
      const services = appointmentSnap.data()?.services;
      if (Array.isArray(services) && services.some((s) => s && s.clinicalNoteId === noteId)) {
        txn.update(appointmentRef, {
          services: services.map((s) => (s && s.clinicalNoteId === noteId ? { ...s, status } : s)),
        });
      }
    }
    return { before, changed: true };
  });

  if (result.changed) {
    await recordMoneyChange({
      entry: {
        clinicId, action: "update", collection: "clinical_notes", documentId: noteId,
        before: { status: result.before.status ?? null }, after: { status },
        actor, via: "clinical/procedures:status",
      },
      action: "Procedure Updated",
      details: `state ${status} on ${String(result.before.procedure || "treatment")}`,
    });
    if (status === "Completed") {
      const before = result.before;
      const serviceIds = asStringArray(before.serviceIds);
      await fitLabCasesSafely(
        clinicId,
        {
          patientId: String(before.patientId || ""),
          teeth: parseTeeth(before.tooth),
          serviceIds: serviceIds.length ? serviceIds : typeof before.serviceId === "string" ? [before.serviceId] : [],
          status,
          date: typeof before.date === "string" ? before.date : undefined,
        },
        actor,
      );
    }
  }
  return NextResponse.json({ ok: true, noteId, status });
}

// ---------------------------------------------------------------------------------------------

const PERMISSION_BY_ACTION: Record<string, string> = {
  create: "clinical.edit",
  update: "clinical.edit",
  status: "clinical.edit",
  move: "clinical.edit",
  continue: "clinical.edit",
  photos: "clinical.edit",
  delete: "clinical.delete",
  // A job never charged only gets its line marked; deleting a charged one also needs clinical.delete
  // (checked inside cancelPlanJob).
  "cancel-plan-job": "clinical.edit",
};

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return bad("Invalid request");
  }

  const action = String(body.action || "");
  const permission = PERMISSION_BY_ACTION[action];
  if (!permission) return bad("Unknown action.");

  const requestedClinicId = typeof body.clinicId === "string" ? body.clinicId : null;
  const authz = await requireStaffPermission(request, requestedClinicId || undefined, permission);
  if (!authz.ok) return authz.response;

  let clinicId: string;
  try {
    clinicId = await resolveUserClinicId(authz.uid, requestedClinicId);
  } catch (e) {
    return bad(e instanceof Error ? e.message : "No clinic for this account.", 403);
  }

  const actor: Actor = { uid: authz.uid, name: authz.name, role: authz.role, permissions: authz.permissions };

  try {
    switch (action) {
      case "create":
        return await createProcedure({ clinicId, actor, body });
      case "update":
        return await updateProcedure({ clinicId, actor, body });
      case "status":
        return await setProcedureStatus({ clinicId, actor, body });
      case "delete":
        return await deleteProcedure({ clinicId, actor, body });
      case "move":
        return await moveProcedure({ clinicId, actor, body });
      case "continue":
        return await continueProcedure({ clinicId, actor, body });
      case "photos":
        return await procedurePhotos({ clinicId, actor, body });
      case "cancel-plan-job":
        return await cancelPlanJob({ clinicId, actor, body });
      default:
        return bad("Unknown action.");
    }
  } catch (e) {
    if (e instanceof DiscountRefused) return bad(e.message, 403);
    if (e instanceof PlanRefused) return NextResponse.json({ ok: false, ...e.payload }, { status: e.status });
    const message = e instanceof Error ? e.message : "";
    switch (message) {
      // No "NO_DOCTOR" case: a treatment with no dentist is allowed and is charged as General.
      case "DOCTOR_NOT_FOUND":
        return bad(
          "That dentist is no longer on this clinic's team, so the treatment cannot be attributed " +
          "to them. Pick another name, or add them back under Settings → Users."
        );
      case "NO_PROCEDURE_NAME":
        return bad("Name the procedure.");
      case "PAYER_NOT_FOUND":
        return bad("That payer is not on this clinic's list any more. Pick another under Settings → Payers.");
      case "NO_PATIENT":
        return bad("That patient no longer exists.", 404);
      case "REQUEST_KEY_TAKEN":
        return bad("That treatment was already recorded for another patient. Refresh and add it again.", 409);
      case "NOT_FOUND":
        return bad("That treatment no longer exists. Refresh and try again.", 404);
      case "NO_APPOINTMENT":
        return bad("That visit no longer exists. Refresh and try again.", 404);
      case "TOO_MANY_PHOTOS":
        return bad(`A treatment holds up to ${MAX_NOTE_PHOTOS} photos. Remove one before adding more.`);
      case "APPROVAL_NOTE":
        return bad(APPROVAL_NOTE_MESSAGE, 409);
      case "APPROVAL_MOVE":
        return bad(APPROVAL_MOVE_MESSAGE, 409);
      case "HAS_PAYMENTS":
        return NextResponse.json(
          { ok: false, reason: "HAS_PAYMENTS", error: "Payments have been recorded against this treatment. Delete them before removing its charge." },
          { status: 409 }
        );
      default:
        reportServerError("clinical/procedures failed", e, { action });
        return bad("Something went wrong saving that. Nothing was changed.", 500);
    }
  }
}
