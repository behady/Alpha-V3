import { reportServerError } from "@/lib/server/reportError";
import { NextResponse } from "next/server";
import { FieldPath, FieldValue, type DocumentData, type DocumentReference, type DocumentSnapshot, type Transaction } from "firebase-admin/firestore";
import { adminBucket, adminDb } from "@/lib/firebaseAdmin";
import { staffDataWithPay } from "@/lib/server/staffPay";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { requireStaffPermission } from "@/lib/apiStaffAuth";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { clinicInsuranceEnded, freePatientsFull } from "@/lib/server/freePlanUsage";
import { FREE_REFUSALS } from "@/lib/freePlan";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";
import { findPayer, isInsurerFormat, parsePayers, PRIVATE_PAYER_ID, type CommissionRates } from "@/lib/payers";
import { holdsPermission, isFullAccessRole } from "@/lib/permissions";
import { logActivityServer } from "@/lib/server/systemLog";
import { assertBranchAllowed, automaticBranch } from "@/lib/server/branchAccess";
import { buildManualEntryRow, buildPaymentRow, sumPayments } from "@/lib/ledgerWrite";
import { RECEIPT_SETTINGS_DOC, formatReceiptNumber, normalizeReceiptSettings, receiptCounterBase, receiptCounterDocId, receiptPrefixOrClinic } from "@/lib/receiptSettings";
import type { ClinicBranch } from "@/lib/clinicLocations";
import { applyProcedureSync, readProcedurePayments, stampPaymentsDentist, type PaymentRowLite } from "@/lib/server/ledgerSync";
import { recordMoneyChange } from "@/lib/server/ledgerAudit";
import { addHistoryToBatch, writeHistory } from "@/lib/server/history";
import { requireStaffUser } from "@/lib/apiStaffAuth";
import { restampStaffSettlementsFor } from "@/lib/server/staffSettlementSync";
import { afterLedgerCreate } from "@/lib/alerts/moneyAlerts";
import { placeNewRow, readCloseDaySettings } from "@/lib/dayCloseServer";
import { normalizeToE164AssumingCountry } from "@/lib/phoneNumber";
import { phoneIndexFields } from "@/lib/patientPhone";
import { writeInsurance } from "@/lib/patientInsurance";
import { binEntry, liveEntryId, stripUndefined } from "@/lib/server/recycleBinStore";
import { binNoticeOf, type BinNotice } from "@/lib/recycleBin";
import { INSURER_PAYMENT_METHOD, patientPortion } from "@/lib/ledgerInsurer";
import { isDentistStaff } from "@/lib/staffRoles";
import { DISCOUNTS_DOC, parseDiscountSettings } from "@/lib/priceLists";
import { nameSimilarity } from "@/lib/insurance/matchPatient";
import { cardOwnerIds } from "@/lib/insurance/cardOwners";
import { hasHardFailure, normalizeMetlife, type Check } from "@/lib/insurance/metlife";
import { checkApproval } from "@/lib/insurance/formats";
import { foldToothDigits, isFdiTooth, sheetTeethOf, withLineTeeth } from "@/lib/insurance/nextcare";
import { billingFields, isLineRemoved, lineDateOf, lineDatesAfterStates, movesSentMonth, type BillingClaim } from "@/lib/insurance/billingMonth";
import {
  claimDocId,
  claimExtraction,
  claimFromExtraction,
  claimMetlifeFrom,
  claimTotals,
  CLAIMS_COLLECTION,
  DOCS_COLLECTION,
  insuranceEntryToWrite,
  membershipFromPaper,
  isClaimStatus,
  isIsoDate,
  normalizeConfirmed,
  parseClaim,
  treatedDateAfter,
  WORDING_DOC,
  type ClaimStatus,
  type InsuranceClaim,
  applyDentistPicks,
  cappedPayment,
  dentistRowPatch,
  insuranceTreatmentRows,
  reshareLineDentists,
  isLineStatus,
  lineStatusOf,
  lineDentistFor,
  lineCharge,
  dentistBase,
  shareDiscountOf,
  shareDiscountReason,
  rowsActionForStatus,
  type LineDentist,
  type LineLedger,
  type LineStatus,
  type ShareCollected,
  type TreatmentRowArgs,
} from "@/lib/insurance/claims";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PERMISSION = "patients.edit";
const MAX_LINES = 100;
const MAX_NAME = 200;
const MAX_WORDING = 200;
const PATCH_KEYS = new Set(["status", "treatedDate", "approvalDate", "patientId", "lines", "metlife", "dentists", "lineStatus", "lineDates", "removeLine", "restoreLine", "collectShare", "insurerPaid", "shareDiscount", "sheetMonth", "lineTeeth"]);
const SHEET_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
/** How far ahead an approval may be placed. */
const SHEET_MONTHS_AHEAD = 12;
const LINE_KEY = /^\d{1,3}$/;
const LINE_STATUS_ERROR = 'A service state must be "Completed", "Planned" or "Ongoing".';
/** How the insurer's own payment is filed: its own method and category, so cash reports never mistake it for cash. */
const INSURER_METHOD = INSURER_PAYMENT_METHOD;
const INSURER_CATEGORY = "Insurance Payment";
/** The ledger category the patient's share is filed under: a readable word, as every other category is. */
const SHARE_CATEGORY = "Insurance patient share";

function fail(status: number, error: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ ok: false, error, ...extra }, { status });
}

/** One path segment as it arrived in the body: present, short, and unable to step out of its folder. */
function segment(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s || s.length > 200) return "";
  if (s === "." || s === ".." || /[/\\]/.test(s) || /[\u0000-\u001f]/.test(s)) return "";
  return s;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isAlreadyExists(err: unknown): boolean {
  const code = (err as { code?: unknown })?.code;
  return code === 6 || code === "already-exists" || code === "ALREADY_EXISTS";
}

function savedAtOf(data: DocumentData | undefined): string | null {
  const at = (data?.createdAt as { toDate?: () => Date } | undefined)?.toDate?.();
  return at ? at.toISOString() : null;
}

/** The settings wording a desk typed on the card: code → Arabic, only for codes on this paper. */
function postedWording(raw: unknown, codes: Set<string>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!isRecord(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const code = k.trim().toUpperCase();
    const ar = typeof v === "string" ? v.trim() : "";
    if (!codes.has(code) || !ar || ar.length > MAX_WORDING) continue;
    out[code] = ar;
  }
  return out;
}

/**
 * The wording the treatment rows are named by: the clinic's stored wording wins (it is what the
 * clinic calls a code everywhere else), and what the desk typed on this card fills codes it lacks.
 */
function rowWording(stored: unknown, posted: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  if (isRecord(stored)) {
    for (const [code, entry] of Object.entries(stored)) {
      const ar = isRecord(entry) ? entry.ar : undefined;
      if (typeof ar === "string" && ar.trim()) out[code] = ar.trim();
    }
  }
  for (const [code, ar] of Object.entries(posted)) {
    if (!out[code]) out[code] = ar;
  }
  return out;
}

type Charge = { id: string; row: Record<string, unknown> };

/**
 * The treatments themselves, as the patient's file records any other work: one clinical note and
 * one ledger charge per approved line, under this insurer, so Finance, the reports and the
 * patient's balance all see insurance work without a second entry. Writes only; the caller has
 * done every read. Returns the links to keep on the claim and the charges for the audit trail.
 */
function writeTreatmentRows(tx: Transaction, clinicId: string, args: TreatmentRowArgs, branchId: string | null, only?: number): { ledgerIds: Record<number, LineLedger>; charges: Charge[] } {
  const ledgerIds: Record<number, LineLedger> = {};
  const charges: Charge[] = [];
  for (const r of insuranceTreatmentRows(args)) {
    // `only`: one service put back on the approval writes its own row and no other.
    if (only !== undefined && r.lineIndex !== only) continue;
    const noteRef = adminClinicCollection(clinicId, "clinical_notes").doc();
    const ledgerRef = adminClinicCollection(clinicId, "ledger").doc();
    tx.set(noteRef, { ...stripUndefined(r.note), ledgerId: ledgerRef.id, createdAt: FieldValue.serverTimestamp() });
    // The charge is money, so it belongs to a branch; the clinical note is not stamped.
    const charge = branchId ? { ...r.charge, branchId } : r.charge;
    tx.set(ledgerRef, { ...stripUndefined(charge), clinicalNoteId: noteRef.id, createdAt: FieldValue.serverTimestamp() });
    ledgerIds[r.lineIndex] = { ledgerId: ledgerRef.id, noteId: noteRef.id };
    charges.push({ id: ledgerRef.id, row: charge });
  }
  return { ledgerIds, charges };
}

type Actor = { uid: string; name: string; role: string };

/**
 * The trail a treatment logged by hand leaves: one audit row per charge. No discount alert: a
 * line the insurer approved for less than the paper asked is the insurer's decision, not a
 * discount anyone at the desk gave, and every reduced line would otherwise raise one.
 */
async function auditCharges(clinicId: string, charges: Charge[], actor: Actor, via: string): Promise<void> {
  await Promise.all(
    charges.map((c) =>
      recordMoneyChange({
        entry: { clinicId, action: "create", collection: "ledger", documentId: c.id, after: c.row, actor, via },
        action: "Procedure Logged",
        details: `${String(c.row.description)} - ${c.row.amount} EGP`,
      }).catch((err) => reportServerError("Insurance treatment audit failed:", err)),
    ),
  );
}

/** What a payment looks like once the treatment it settled is gone: money on the patient's account. */
const ON_ACCOUNT_CATEGORY = "Advance Payment";

/**
 * Deletes one service from an approval, or puts it back.
 *
 * The clinic bills an approval in the month its last service was done, so a service the patient
 * never comes back for would hold the approval open for ever. Deleting it takes its treatment row
 * (clinical note + charge) out of the patient's file and off every sheet and payroll; the line
 * itself stays in `lines`, because the paper is a record. Restoring writes that one row again.
 *
 * - Only a service that is not Completed can be deleted (409 `line_done`): done work is billed.
 * - Money the PATIENT paid on it is never erased (owner, 2026-11-11: a paid service can still be
 *   deleted). Each payment is kept, detached from the deleted charge: it becomes money on the
 *   patient's account, earning no dentist commission. The answer says how much (`creditKept`).
 * - The insurer's own payment is not the patient's money, so a service the insurer has paid for is
 *   refused (409 `insurer_paid_line`) until that payment is deleted in the patient's Finance tab.
 * - A change that would move or reopen an approval already sent to the company is refused
 *   (409 `sent_locked`), as in PATCH.
 */
async function changeLineMembership(args: { clinicId: string; claimId: string; op: "remove" | "restore"; index: number; actor: Actor; branchId: unknown }): Promise<NextResponse> {
  const { clinicId, claimId, op, index, actor } = args;
  const claimRef = adminClinicDoc(clinicId, CLAIMS_COLLECTION, claimId);
  const today = ymdInTimeZone(clinicTimeZone());

  // A restored service on a treated approval writes a charge, and a charge belongs to a branch:
  // the one the approval's rows already carry, else the patient's, resolved before the transaction.
  let newRowBranch: string | null = null;
  let branchResolved = false;
  if (op === "restore") {
    const pre = parseClaim(claimId, (await claimRef.get()).data());
    if (pre && (pre.status === "treated" || pre.status === "sent")) {
      if (pre.branchId) newRowBranch = pre.branchId;
      else {
        const branch = await assertBranchAllowed({
          clinicId, uid: actor.uid, role: actor.role, branchId: args.branchId,
          fallback: async (branches) => automaticBranch(clinicId, branches, { patientId: pre.patientId }),
        });
        if (!branch.ok) return branch.response;
        newRowBranch = branch.branchId;
      }
      branchResolved = true;
    }
  }

  type Detached = { id: string; amount: number; before: Record<string, unknown>; after: Record<string, unknown> };
  type Outcome =
    | { kind: "no_claim" }
    | { kind: "unreadable" }
    | { kind: "bad_line" }
    | { kind: "state_changed" }
    | { kind: "line_done" }
    | { kind: "insurer_paid_line" }
    | { kind: "sent_locked" }
    | { kind: "ok"; removed: Charge | null; created: Charge[]; detached: Detached[]; restamp: Array<string | null>; service: string };
  const result = await adminDb().runTransaction(async (tx): Promise<Outcome> => {
    // --- reads ----------------------------------------------------------------------------------
    const claimSnap = await tx.get(claimRef);
    if (!claimSnap.exists) return { kind: "no_claim" };
    const claim = parseClaim(claimId, claimSnap.data());
    if (!claim) return { kind: "unreadable" };
    const line = claim.lines[index];
    if (!line) return { kind: "bad_line" };
    const service = line.description || line.code;
    const stamp = { updatedAt: FieldValue.serverTimestamp(), updatedBy: actor.uid };

    if (op === "remove") {
      if (isLineRemoved(claim, index)) return { kind: "state_changed" };
      if (lineStatusOf(claim, index) === "Completed") return { kind: "line_done" };
      const link: LineLedger | undefined = claim.ledgerIds[index];
      const chargeSnap = link ? await tx.get(adminClinicDoc(clinicId, "ledger", link.ledgerId)) : null;
      const payments = link && chargeSnap?.exists ? await readProcedurePayments(tx, clinicId, link.ledgerId) : [];
      if (payments.some((p) => p.method === INSURER_METHOD)) return { kind: "insurer_paid_line" };

      const removedLines = { ...claim.removedLines, [index]: { at: today, by: actor.uid } };
      const lineDates = { ...claim.lineDates };
      delete lineDates[index];
      const ledgerIds = { ...claim.ledgerIds };
      delete ledgerIds[index];
      const after: BillingClaim = { ...claim, removedLines, lineDates };
      if (movesSentMonth(claim, after)) return { kind: "sent_locked" };

      // --- writes -------------------------------------------------------------------------------
      const detached: Detached[] = [];
      for (const p of payments) {
        const amount = round2(Number(p.paid ?? p.amount) || 0);
        const fields = {
          procedureId: null,
          category: ON_ACCOUNT_CATEGORY,
          payerId: null,
          payerName: null,
          doctorId: null,
          doctorName: null,
          doctorCommissionPercentage: 0,
          doctorCommissionAmount: 0,
          clinicProfit: amount,
          labFee: 0,
        };
        // `claimId` goes: the payment no longer belongs to the approval, so nothing that follows
        // an approval's rows (its deletion, its reports) may take the patient's money with it.
        tx.update(adminClinicDoc(clinicId, "ledger", p.id), { ...fields, claimId: FieldValue.delete(), commissionSetManually: FieldValue.delete(), detachedFrom: { claimId, service, at: today }, updatedAt: FieldValue.serverTimestamp() });
        detached.push({ id: p.id, amount, before: { procedureId: link?.ledgerId ?? null, claimId, doctorId: p.doctorId ?? null, doctorCommissionPercentage: p.doctorCommissionPercentage ?? null }, after: fields });
      }
      let removed: Charge | null = null;
      if (link) {
        if (chargeSnap?.exists) {
          tx.delete(adminClinicDoc(clinicId, "ledger", link.ledgerId));
          removed = { id: link.ledgerId, row: chargeSnap.data() ?? {} };
        }
        tx.delete(adminClinicDoc(clinicId, "clinical_notes", link.noteId));
      }
      tx.update(claimRef, { removedLines, lineDates, ledgerIds, ...billingFields(after), ...stamp });
      return { kind: "ok", removed, created: [], detached, restamp: [claim.dentists[index]?.staffId ?? null, ...payments.map((p) => p.doctorId ?? null)], service };
    }

    // --- restore ---------------------------------------------------------------------------------
    if (!isLineRemoved(claim, index)) return { kind: "state_changed" };
    const removedLines = { ...claim.removedLines };
    delete removedLines[index];
    const after: BillingClaim = { ...claim, removedLines };
    if (movesSentMonth(claim, after)) return { kind: "sent_locked" };
    const worked = claim.status === "treated" || claim.status === "sent";
    // It became treated between the branch decision and this read: nobody chose a branch for the row.
    if (worked && !branchResolved) return { kind: "state_changed" };
    const payersSnap = worked ? await tx.get(adminClinicDoc(clinicId, "settings", "payers")) : null;
    const wordingSnap = worked ? await tx.get(adminClinicDoc(clinicId, "settings", WORDING_DOC)) : null;

    let ledgerIds = claim.ledgerIds;
    let created: Charge[] = [];
    if (worked) {
      const payerName = findPayer(parsePayers(payersSnap?.data()), claim.payerId)?.name ?? claim.payerId;
      const written = writeTreatmentRows(tx, clinicId, { claimId, claim: { ...claim, removedLines }, payerName, wording: rowWording(wordingSnap?.get(claim.insurer), {}), actor }, newRowBranch, index);
      ledgerIds = { ...claim.ledgerIds, ...written.ledgerIds };
      created = written.charges;
    }
    tx.update(claimRef, { removedLines, ledgerIds, ...billingFields(after), ...stamp });
    return { kind: "ok", removed: null, created, detached: [], restamp: [claim.dentists[index]?.staffId ?? null], service };
  });

  if (result.kind === "no_claim") return fail(404, "That claim was not found.");
  if (result.kind === "unreadable") return fail(500, "That claim could not be read. Please contact support.");
  if (result.kind === "bad_line") return fail(400, "That names a service line that is not on this approval.");
  if (result.kind === "state_changed") return fail(409, "This approval just changed. Refresh and try again.");
  if (result.kind === "line_done") {
    return fail(409, "This service is done, so it is billed. Set it back to Planned before deleting it. / الخدمة دي اتعملت. رجّعها مخطط الأول لو عايز تمسحها.", { reason: "line_done" });
  }
  if (result.kind === "insurer_paid_line") {
    return fail(409, "The insurer's payment is recorded on this service. Delete that payment in the patient's Finance tab first. / الشركة دافعة على الخدمة دي. امسح الدفعة من مالية المريض الأول.", { reason: "insurer_paid_line" });
  }
  if (result.kind === "sent_locked") {
    return fail(409, "This approval was already sent to the company. Mark it not sent first. / دي اتبعتت للشركة. علّمها ماتبعتتش الأول.", { reason: "sent_locked" });
  }

  await restampStaffSettlementsFor(clinicId, result.restamp);
  if (result.removed) {
    const c = result.removed;
    await recordMoneyChange({
      entry: { clinicId, action: "delete", collection: "ledger", documentId: c.id, before: c.row, actor, via: "insurance/claims:line-removed" },
      action: "Procedure Deleted",
      details: `${String(c.row.description ?? result.service)} - deleted from approval ${claimId}`,
    }).catch((err) => reportServerError("Insurance service removal audit failed:", err));
  }
  await Promise.all(
    result.detached.map((p) =>
      recordMoneyChange({
        entry: { clinicId, action: "update", collection: "ledger", documentId: p.id, before: p.before, after: p.after, actor, via: "insurance/claims:line-removed (payment kept as credit)" },
        action: "Payment Moved",
        details: `${p.amount} EGP paid on ${result.service} (approval ${claimId}) stays on the patient's account: the service was deleted`,
        severity: "HIGH",
      }).catch((err) => reportServerError("Insurance kept-payment audit failed:", err)),
    ),
  );
  if (result.created.length) await auditCharges(clinicId, result.created, actor, "insurance/claims:line-restored");
  if (op === "remove") return NextResponse.json({ ok: true, creditKept: round2(result.detached.reduce((sum, p) => sum + p.amount, 0)) });
  return NextResponse.json({ ok: true });
}

/**
 * Put an approval on a month's closing sheet (`month` null = back to automatic: the month it was
 * finished). The pick only matters when the page lists "by finish date". The whole approval moves:
 * the company's sheet has one row per approval number.
 *
 * Refused for an approval that is not treated yet (409 `not_treated`: nothing of it is billed)
 * and for one already sent (409 `sent_locked`: mark it not sent first), as every other edit that
 * would move a sent approval's month is.
 */
async function pickSheetMonth(args: { clinicId: string; claimId: string; month: string | null; actor: Actor }): Promise<NextResponse> {
  const { clinicId, claimId, month, actor } = args;
  const claimRef = adminClinicDoc(clinicId, CLAIMS_COLLECTION, claimId);
  type Outcome = { kind: "no_claim" | "unreadable" | "not_treated" | "sent_locked" | "same" } | { kind: "ok"; number: string; patient: string; was: string | null };
  const result = await adminDb().runTransaction(async (tx): Promise<Outcome> => {
    const snap = await tx.get(claimRef);
    if (!snap.exists) return { kind: "no_claim" };
    const claim = parseClaim(claimId, snap.data());
    if (!claim) return { kind: "unreadable" };
    if (claim.status === "sent") return { kind: "sent_locked" };
    if (claim.status !== "treated") return { kind: "not_treated" };
    if ((claim.sheetMonth ?? null) === month) return { kind: "same" };
    tx.update(claimRef, {
      sheetMonth: month === null ? FieldValue.delete() : month,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: actor.uid,
    });
    return { kind: "ok", number: claim.approvalNumber, patient: claim.patientName, was: claim.sheetMonth ?? null };
  });
  if (result.kind === "no_claim") return fail(404, "That claim was not found.");
  if (result.kind === "unreadable") return fail(500, "That claim could not be read. Please contact support.");
  if (result.kind === "not_treated") {
    return fail(409, "Mark this approval treated first: nothing of it is billed yet. / علّم الموافقة اتعالجت الأول: لسه مفيش حاجة منها بتتحاسب.", { reason: "not_treated" });
  }
  if (result.kind === "sent_locked") {
    return fail(409, "This approval was already sent to the company. Mark it not sent first. / دي اتبعتت للشركة. علّمها ماتبعتتش الأول.", { reason: "sent_locked" });
  }
  if (result.kind === "ok") {
    void logActivityServer({
      clinicId,
      user: actor,
      action: "Approval Sheet Month Picked",
      details: `Approval ${result.number} (${result.patient}): ${result.was ?? "automatic"} -> ${month ?? "automatic"}`,
      severity: "LOW",
      module: "finance",
    });
  }
  return NextResponse.json({ ok: true });
}

/** The teeth as a charge's description carries them: `Composite (T: 46) | NextCare C-1`. */
const TOOTH_MARK = /\(T: [^)]*\)/;
const LINE_TEETH_MESSAGE ="Pick real tooth numbers (11–48, or 51–85 for milk teeth). / اكتب أرقام أسنان صحيحة (11–48، أو 51–85 للأسنان اللبنية).";

/**
 * The teeth of one service of an approval, typed on the Insurance page. The approval's line is what
 * the monthly sheet prints; once the treatment rows exist the patient's file and the charge must say
 * the same, so the note's `tooth` and the charge's `(T: …)` change in the same transaction —
 * exactly what the clinical editor's own teeth edit writes (clinical/procedures: updateApprovalNote).
 * A flat insurance price: the teeth never move the money, the dates or the sheet month.
 *
 * Typed teeth become the line's own; cleared teeth are remembered as cleared, so the paper's
 * conditions do not bring them back. "Nothing to do" means the sheet, the line and the patient's
 * file already say exactly this — teeth the sheet only borrowed from the paper's conditions are
 * saved (and the file put right) when the desk types them.
 *
 * An approval already sent to the company printed its teeth on the sheet the company holds: only
 * an Owner or Admin may change them, and only after the screen has warned them (`confirmSent`) —
 * the same lock a sent company sheet has.
 */
async function setLineTeeth(args: { clinicId: string; claimId: string; index: number; teeth: string[]; actor: Actor; confirmSent: boolean }): Promise<NextResponse> {
  const { clinicId, claimId, index, teeth, actor, confirmSent } = args;
  const claimRef = adminClinicDoc(clinicId, CLAIMS_COLLECTION, claimId);
  type Outcome =
    | { kind: "no_claim" | "unreadable" | "no_line" | "no_teeth" | "same" | "sent_role" | "sent_confirm" }
    | { kind: "ok"; number: string; patient: string; service: string; was: string[]; noteId: string | null; fileWas: string };
  const result = await adminDb().runTransaction(async (tx): Promise<Outcome> => {
    const snap = await tx.get(claimRef);
    if (!snap.exists) return { kind: "no_claim" };
    const claim = parseClaim(claimId, snap.data());
    if (!claim) return { kind: "unreadable" };
    const line = claim.lines[index];
    if (!line || claim.status === "cancelled" || isLineRemoved(claim, index)) return { kind: "no_line" };
    // MetLife's paper and sheet name no teeth, and its lines do not keep any.
    if (claim.insurer === "metlife") return { kind: "no_teeth" };
    // Read before any write: the treatment rows this line wrote, when it has been treated.
    const link = claim.ledgerIds[index];
    const noteRef = link?.noteId ? adminClinicDoc(clinicId, "clinical_notes", link.noteId) : null;
    const ledgerRef = link?.ledgerId ? adminClinicDoc(clinicId, "ledger", link.ledgerId) : null;
    const noteSnap = noteRef ? await tx.get(noteRef) : null;
    const ledgerSnap = ledgerRef ? await tx.get(ledgerRef) : null;

    const toothText = teeth.length ? teeth.join(",") : "Gen";
    // What the company sees for this service today, and what the patient's file says.
    const was = sheetTeethOf(claim)[index] ?? [];
    const own = line.teeth ?? [];
    const fileWas = noteSnap?.exists ? fileTeethText(noteSnap.get("tooth")) : null;
    const sheetSame = was.join(",") === teeth.join(",");
    const ownSame = teeth.length === 0 || own.join(",") === teeth.join(",");
    if (sheetSame && ownSame && (fileWas === null || fileWas === toothText)) return { kind: "same" };
    if (claim.status === "sent") {
      if (!isFullAccessRole(actor.role)) return { kind: "sent_role" };
      if (!confirmSent) return { kind: "sent_confirm" };
    }

    tx.update(claimRef, { lines: withLineTeeth(claim.lines, index, teeth), updatedAt: FieldValue.serverTimestamp(), updatedBy: actor.uid });
    if (noteRef && noteSnap?.exists) {
      tx.update(noteRef, { tooth: toothText, updatedByUid: actor.uid, updatedByName: actor.name, updatedAt: FieldValue.serverTimestamp() });
    }
    if (ledgerRef && ledgerSnap?.exists) {
      const d = typeof ledgerSnap.get("description") === "string" ? (ledgerSnap.get("description") as string) : "";
      if (TOOTH_MARK.test(d)) tx.update(ledgerRef, { description: d.replace(TOOTH_MARK, `(T: ${toothText})`), updatedAt: FieldValue.serverTimestamp() });
    }
    return { kind: "ok", number: claim.approvalNumber, patient: claim.patientName, service: line.description || line.code, was, noteId: noteRef && noteSnap?.exists ? noteRef.id : null, fileWas: fileWas ?? "Gen" };
  });
  if (result.kind === "no_claim") return fail(404, "That claim was not found.");
  if (result.kind === "unreadable") return fail(500, "That claim could not be read. Please contact support.");
  if (result.kind === "no_line") return fail(400, "That names a service line that is not on this approval.", { reason: "no_line" });
  if (result.kind === "no_teeth") return fail(409, "This insurer's sheet has no tooth numbers. / تقفيلة الشركة دي مفيهاش أرقام أسنان.", { reason: "no_teeth" });
  if (result.kind === "sent_role") {
    return fail(409, "This approval was already sent to the company. Only the owner or an admin can change its teeth. / الموافقة دي اتبعتت للشركة. المالك أو المدير بس اللي يقدر يغيّر أسنانها.", { reason: "approval_sent" });
  }
  if (result.kind === "sent_confirm") {
    return fail(409, "This approval was already sent to the company. Confirm to change its teeth. / الموافقة دي اتبعتت للشركة. أكّد عشان تغيّر أسنانها.", { reason: "approval_sent_confirm" });
  }
  if (result.kind === "ok") {
    const was = result.was.join(",") || "none";
    const now = teeth.join(",") || "none";
    if (result.noteId) {
      await recordMoneyChange({
        entry: {
          clinicId, action: "update", collection: "clinical_notes", documentId: result.noteId,
          before: { tooth: result.fileWas }, after: { tooth: teeth.join(",") || "Gen" }, actor, via: "insurance/claims:line-teeth",
        },
        action: "Procedure Updated",
        details: `teeth ${was} -> ${now} on ${result.service} (insurance approval ${result.number}, ${result.patient})`,
      }).catch((err) => reportServerError("Line teeth audit failed:", err));
    } else {
      void logActivityServer({
        clinicId,
        user: actor,
        action: "Approval Teeth Changed",
        details: `Approval ${result.number} (${result.patient}), ${result.service}: ${was} -> ${now}`,
        severity: "LOW",
        module: "finance",
      });
    }
  }
  return NextResponse.json({ ok: true });
}

/** A treatment note's `tooth` as the approval writes it: "44,46", or "Gen" for none. */
function fileTeethText(tooth: unknown): string {
  const codes = String(tooth ?? "").split(/[,\s]+/).map((t) => t.trim()).filter((t) => t && t.toLowerCase() !== "gen");
  return codes.length ? codes.join(",") : "Gen";
}

type DocFacts = InsuranceClaim["doc"];
const NO_DOC: DocFacts = { path: "", contentType: "", bytes: 0, pages: null };

function docFactsOf(data: DocumentData | undefined): DocFacts | null {
  if (!data || typeof data.path !== "string" || !data.path) return null;
  return {
    path: data.path,
    contentType: typeof data.contentType === "string" ? data.contentType : "",
    bytes: typeof data.bytes === "number" && Number.isFinite(data.bytes) ? data.bytes : 0,
    pages: typeof data.pages === "number" && Number.isFinite(data.pages) ? data.pages : null,
  };
}

/**
 * Saves a confirmed insurer approval as a claim.
 *
 * POST { clinicId, docId, payerId, extraction, patient: { id } | { create: { name, phone? } },
 *        status?: "approved" | "treated" (default "treated"), treatedDate?, dentistId?,
 *        lines?: { [lineIndex]: { dentistId?: string | null, status?: "Completed" | "Planned" | "Ongoing" } },
 *        wording?: { [code]: arabic }, docPath? }
 *   → 201 { ok: true, claimId, patientId }
 *   → 409 { ok: false, duplicate: { claimId, savedAt } } when this approval is already a claim
 *   → 409 { ok: false, error, reason: "card_taken", owners: [{ id, name, fileId }] } when saving as a
 *     new patient and a patient file already holds this card (lib/insurance/cardOwners.ts). The desk
 *     confirms: the same person (save again with { id }) or someone else ({ create: { …, allowSameCard: true } }).
 *   → 409 { ok: false, error, claimId } when this document is already attached to another claim
 *   → 400 { ok: false, error, checks } when the extraction fails a hard check
 *
 * Gates, as in /api/insurance/read: body → staff with `patients.edit` → the `insurance` add-on → an
 * active payer with a document format → the hard checks, run again here because the browser's Save
 * button is not the only way to reach this route.
 *
 * One transaction does every write, so two tabs saving the same paper make exactly one claim: it reads
 * the claim (exists → 409), the document row (linked to another claim → 409), the patient (or the patient counter when creating one)
 * and the wording table, then creates the claim, links the document row to it (set+merge: a read that
 * failed leaves no row), writes `insurance.{payerId}` on the patient when it is missing or different,
 * and adds any Arabic wording the clinic did not have yet. Existing wording is never overwritten here.
 * The claim keeps `read: { checks, at }`: the soft warnings the desk saved over.
 *
 * A claim saved as `treated` also writes its treatment rows in the same transaction (one clinical
 * note and one ledger charge per approved line, dated the treated day, named by the clinic's stored
 * wording where it has one); an `approved` claim writes them when PATCH marks it treated or sent.
 * Every line gets its row whatever its state: the note carries the state, the charge exists either way.
 *
 * `lines` is the confirm card's per-service choice: who did each service (null or "" = nobody yet) and
 * where it stands. A line with no entry, or an entry with no `dentistId`, takes `dentistId` (the older
 * one-dentist-for-the-paper shape, kept for compatibility); a line with no state is Completed. Every
 * index must be a line on the paper and every dentist must be a dentist (400 otherwise).
 *
 * `docPath` is optional and only used when no document row exists (the read failed and the desk typed
 * the paper in): it must sit in this clinic's `insurance_docs/{docId}/` folder, and the file's type
 * and size are taken from Storage, never from the body.
 */
export async function POST(req: Request) {
  try {
    // --- body -------------------------------------------------------------------------------
    const body = await req.json().catch(() => ({}));
    const clinicId = segment(body?.clinicId);
    const payerId = segment(body?.payerId);
    const docId = segment(body?.docId);
    if (!clinicId || !payerId || !docId || !isRecord(body?.extraction)) {
      return fail(400, "clinicId, docId, payerId and extraction are required.");
    }
    // The confirm card no longer sends a status: the paper it saves is treated work. "approved" is
    // still accepted from any other caller.
    const rawStatus: unknown = body.status === undefined || body.status === null ? "treated" : body.status;
    if (rawStatus !== "approved" && rawStatus !== "treated") return fail(400, 'status must be "approved" or "treated".');
    const status: "approved" | "treated" = rawStatus;
    if (body.treatedDate !== undefined && body.treatedDate !== null && !isIsoDate(body.treatedDate)) {
      return fail(400, "treatedDate must be a yyyy-mm-dd date.");
    }
    // The dentist who did the work, if the desk knows at save time: every line is assigned to
    // them and the treatment rows carry them. Optional: the patient's Insurance tab assigns later.
    const dentistId = body.dentistId === undefined || body.dentistId === null || body.dentistId === "" ? "" : segment(body.dentistId);
    if (body.dentistId && !dentistId) return fail(400, "dentistId must name a staff member.");
    // Per service: { "<lineIndex>": { dentistId?, status? } }. A `dentistId` of "" here means
    // "nobody yet" and overrides the paper-wide one; an absent one falls back to it.
    const lineIn: Record<number, { dentistId?: string; status?: LineStatus }> = {};
    if (body.lines !== undefined && body.lines !== null) {
      if (!isRecord(body.lines)) return fail(400, "lines must map a line index to { dentistId?, status? }.");
      for (const [k, v] of Object.entries(body.lines)) {
        if (!LINE_KEY.test(k)) return fail(400, "lines keys must be line indices.");
        if (!isRecord(v)) return fail(400, "lines must map a line index to { dentistId?, status? }.");
        const entry: { dentistId?: string; status?: LineStatus } = {};
        if (v.dentistId !== undefined) {
          if (v.dentistId === null || v.dentistId === "") entry.dentistId = "";
          else {
            const id = segment(v.dentistId);
            if (!id) return fail(400, "A service's dentistId must name a staff member or be null.");
            entry.dentistId = id;
          }
        }
        if (v.status !== undefined) {
          if (!isLineStatus(v.status)) return fail(400, LINE_STATUS_ERROR);
          entry.status = v.status;
        }
        lineIn[Number(k)] = entry;
      }
    }
    const patientIn = isRecord(body.patient) ? body.patient : null;
    const existingId = patientIn && typeof patientIn.id === "string" ? segment(patientIn.id) : "";
    const create = patientIn && isRecord(patientIn.create) ? patientIn.create : null;
    const newName = create && typeof create.name === "string" ? create.name.trim().replace(/\s+/g, " ") : "";
    const rawPhone = create && typeof create.phone === "string" ? create.phone.trim() : "";
    const newPhone = rawPhone ? normalizeToE164AssumingCountry(rawPhone) : "";
    // The desk has seen that this card is already on a patient file and said it is someone else.
    const allowSameCard = create?.allowSameCard === true;
    if (existingId ? create : !create) return fail(400, "patient must be either { id } or { create: { name } }.");
    if (create && (!newName || newName.length > MAX_NAME)) return fail(400, "The new patient needs a name.");
    if (rawPhone && !newPhone) return fail(400, "The new patient's phone number is not valid.");
    const docPathIn = typeof body.docPath === "string" ? body.docPath.trim() : "";

    // --- who --------------------------------------------------------------------------------
    const authz = await requireStaffPermission(req, clinicId, PERMISSION);
    if (!authz.ok) return authz.response;

    // --- add-on -----------------------------------------------------------------------------
    if (!(await clinicHasFeature(clinicId, "insurance"))) {
      return fail(403, "Insurance is not part of this clinic's subscription.", { reason: "feature_locked" });
    }
    // Closed on Free once the readings are used, except for a paper that was one of them: only the
    // read route (or a save) leaves a document row, so its row says it was read and waits here.
    if ((await clinicInsuranceEnded(clinicId)) && !(await adminClinicDoc(clinicId, DOCS_COLLECTION, docId).get()).exists) {
      return fail(403, FREE_REFUSALS["plan-insurance-used"].en, { reason: "plan-insurance-used" });
    }
    if (create && (await freePatientsFull(clinicId))) {
      return fail(403, FREE_REFUSALS["plan-patients-full"].en, { reason: "plan-patients-full" });
    }

    // --- payer and its document format ------------------------------------------------------
    const payersSnap = await adminClinicDoc(clinicId, "settings", "payers").get();
    const payer = findPayer(parsePayers(payersSnap.data()), payerId);
    if (!payer) return fail(400, "That insurer is not set up in this clinic.");
    if (!payer.active) return fail(403, "That insurer is retired in this clinic's settings.");
    if (payer.id === PRIVATE_PAYER_ID || !isInsurerFormat(payer.format)) {
      return fail(403, "This insurer has no document format set.");
    }
    const format = payer.format;

    // --- the patient, for the name check ----------------------------------------------------
    const patients = adminClinicCollection(clinicId, "patients");
    let checkName = newName;
    if (existingId) {
      const snap = await patients.doc(existingId).get();
      if (!snap.exists) return fail(404, "That patient was not found.");
      checkName = typeof snap.get("name") === "string" ? (snap.get("name") as string) : "";
    }

    // --- the branch the treatment charges belong to, resolved once --------------------------
    const branch = await assertBranchAllowed({
      clinicId, uid: authz.uid, role: authz.role, branchId: body.branchId,
      fallback: (branches) => automaticBranch(clinicId, branches, { patientId: existingId }),
    });
    if (!branch.ok) return branch.response;

    // --- the extraction, read and checked again ---------------------------------------------
    const extraction = normalizeConfirmed(body.extraction, format);
    const h = extraction.header;
    if (extraction.lines.length > MAX_LINES) return fail(400, "Too many service lines.");
    if (Object.keys(lineIn).some((k) => Number(k) >= extraction.lines.length)) {
      return fail(400, "lines names a service line that is not on the paper.");
    }
    /** Who did line i: its own pick when the card sent one ("" = nobody yet), else the paper-wide one. */
    const dentistOfLine = (i: number): string => (lineIn[i]?.dentistId !== undefined ? (lineIn[i].dentistId as string) : dentistId);
    // Every dentist named, the paper-wide one included, is read and must be a dentist.
    const staffIds = [...new Set([dentistId, ...extraction.lines.map((_, i) => dentistOfLine(i))].filter(Boolean))];
    const checks = checkApproval(format, extraction, {
      today: ymdInTimeZone(clinicTimeZone()),
      providerCode: payer.providerCode,
      ...(checkName ? { matchedPatientName: checkName, nameScore: nameSimilarity(h.paperPatientName, checkName) } : {}),
    });
    if (hasHardFailure(checks)) {
      return fail(400, "The approval does not add up yet. Fix the marked fields and save again.", { checks });
    }
    const softChecks: Check[] = checks.filter((c) => c.severity === "soft");
    const claimId = claimDocId(format, h.approvalNumber);
    // Saved as treated with no date: treated TODAY, not on the date printed on the approval.
    const treatedDate = status === "treated" ? (isIsoDate(body.treatedDate) ? body.treatedDate : ymdInTimeZone(clinicTimeZone())) : null;
    const wording = postedWording(body.wording, new Set(extraction.lines.map((l) => l.code).filter(Boolean)));

    // --- the document's facts, when no row records them yet ---------------------------------
    const docsRef = adminClinicDoc(clinicId, DOCS_COLLECTION, docId);
    let fallbackDoc: DocFacts = NO_DOC;
    if (docPathIn && !docFactsOf((await docsRef.get()).data())) {
      const prefix = `clinics/${clinicId}/${DOCS_COLLECTION}/${docId}/`;
      const fileName = docPathIn.startsWith(prefix) ? docPathIn.slice(prefix.length) : "";
      if (!segment(fileName) || fileName !== fileName.trim()) {
        return fail(400, "That document is not in this clinic's insurance folder.");
      }
      try {
        const [meta] = await adminBucket().file(docPathIn).getMetadata();
        fallbackDoc = {
          path: docPathIn,
          contentType: String(meta.contentType || "").split(";")[0].trim().toLowerCase(),
          bytes: Number(meta.size) || 0,
          pages: null,
        };
      } catch (err) {
        if ((err as { code?: unknown })?.code === 404) return fail(404, "The uploaded document was not found. Upload it again.");
        throw err;
      }
    }

    // --- one transaction for every write ----------------------------------------------------
    const claimRef = adminClinicDoc(clinicId, CLAIMS_COLLECTION, claimId);
    const wordingRef = adminClinicDoc(clinicId, "settings", WORDING_DOC);
    const counterRef = adminClinicDoc(clinicId, "settings", "counters");
    const patientRef: DocumentReference = existingId ? patients.doc(existingId) : patients.doc();
    // What the paper says about the patient's membership, per format (lib/insurance/claims membershipFromPaper).
    const paperEntry = membershipFromPaper(format, h);

    type Outcome =
      | { kind: "duplicate"; savedAt: string | null }
      | { kind: "in_bin"; notice: BinNotice }
      | { kind: "doc_taken"; claimId: string }
      | { kind: "no_patient" }
      | { kind: "no_staff" }
      | { kind: "not_dentist" }
      | { kind: "card_taken"; owners: Array<{ id: string; name: string; fileId: string }> }
      | { kind: "saved"; charges: Charge[] };
    let outcome: Outcome;
    try {
      outcome = await adminDb().runTransaction(async (tx): Promise<Outcome> => {
        // Reads first: a transaction may not read after it writes.
        const claimSnap = await tx.get(claimRef);
        if (claimSnap.exists) return { kind: "duplicate", savedAt: savedAtOf(claimSnap.data()) };
        // The same approval, deleted and still in Recently Deleted: saving it again would make a
        // second copy the bin could never take (it keeps one per approval number). Restore instead.
        const binSnap = await tx.get(binEntry(liveEntryId(clinicId, CLAIMS_COLLECTION, claimId)));
        const inBin = binNoticeOf(binSnap.data());
        if (inBin) return { kind: "in_bin", notice: inBin };
        const docsSnap = await tx.get(docsRef);
        const wordingSnap = await tx.get(wordingRef);
        const payersSnap = await tx.get(adminClinicDoc(clinicId, "settings", "payers"));
        const staffSnaps = await Promise.all(staffIds.map((id) => tx.get(adminClinicDoc(clinicId, "staff", id))));
        const patientSnap = existingId ? await tx.get(patientRef) : null;
        const counterSnap = existingId ? null : await tx.get(counterRef);
        // A new patient whose card a file already holds: read inside the transaction, so a paper of
        // the same person saved a second earlier (another card, another tab) is seen.
        const card = String(paperEntry.certificateNumber ?? "").trim();
        const holdersSnap =
          !existingId && !allowSameCard && card
            ? await tx.get(patients.where(new FieldPath("insurance", payerId, "certificateNumber"), "==", card).limit(10))
            : null;
        if (patientSnap && !patientSnap.exists) return { kind: "no_patient" };
        if (holdersSnap && !holdersSnap.empty) {
          const owners = cardOwnerIds(payerId, format, paperEntry, holdersSnap.docs.map((d) => ({ id: d.id, insurance: d.get("insurance") })));
          if (owners.length) {
            return {
              kind: "card_taken",
              owners: owners.map((id) => {
                const d = holdersSnap.docs.find((x) => x.id === id);
                return { id, name: String(d?.get("name") ?? ""), fileId: String(d?.get("fileId") ?? "") };
              }),
            };
          }
        }
        if (staffSnaps.some((s) => !s.exists)) return { kind: "no_staff" };
        if (staffSnaps.some((s) => !isDentistStaff(s.data()))) return { kind: "not_dentist" };
        const staffPay = await Promise.all(staffSnaps.map((s) => staffDataWithPay(clinicId, s, tx)));
        const staffById = new Map<string, { id: string; name: string } & CommissionRates>();
        staffSnaps.forEach((s, k) => {
          const d = staffPay[k];
          staffById.set(staffIds[k], {
            id: staffIds[k],
            name: typeof d.name === "string" ? d.name : "",
            // Raw: commissionRateFor coerces, and a rate stored as "25" must not stamp as 0%.
            commissionPercentage: d.commissionPercentage as number | null | undefined,
            commissionByPayer: isRecord(d.commissionByPayer) ? d.commissionByPayer : null,
          });
        });
        const linked = docsSnap.get("claimId");
        if (typeof linked === "string" && linked && linked !== claimId) return { kind: "doc_taken", claimId: linked };

        const stamp = { updatedAt: FieldValue.serverTimestamp(), updatedBy: authz.uid };
        let patientName = newName;

        if (patientSnap) {
          const data = patientSnap.data() ?? {};
          patientName = typeof data.name === "string" ? data.name : "";
          // Only when missing or different; a dotted path, so other payers' entries are untouched.
          const entry = insuranceEntryToWrite(payerId, h, data, format);
          if (entry) tx.update(patientRef, { [`insurance.${payerId}`]: stripUndefined(entry) });
        } else {
          // The shape NewPatientModal writes, with the file number from the same counter.
          const counter = counterSnap?.data();
          const last = typeof counter?.patientId === "number" ? counter.patientId : null;
          const nextId = last === null ? 1000 : last + 1;
          tx.set(counterRef, { patientId: nextId }, { merge: true });
          tx.create(patientRef, {
            ...stripUndefined({
              fileId: `PT-${nextId}`,
              name: newName,
              // The paper's Latin spelling, kept so a later approval can still be matched by name.
              nameLatin: h.paperPatientName && h.paperPatientName !== newName ? h.paperPatientName : undefined,
              phone: newPhone,
              allergies: "",
              medicalHistory: "",
              status: "New",
              teethData: {},
              insurance: writeInsurance({ [payerId]: paperEntry }),
            }),
            ...phoneIndexFields({ phone: newPhone }),
            createdAt: FieldValue.serverTimestamp(),
            createdBy: authz.uid,
          });
        }

        const rowFacts = docFactsOf(docsSnap.data());
        const docFacts = rowFacts ?? fallbackDoc;
        const claim = claimFromExtraction({ payerId, format, extraction, patientId: patientRef.id, patientName, status, treatedDate, doc: docFacts });
        // The dentist on each line, stamped with their rate on this payer and the share on the
        // approved amount (the owner's rule: earned when assigned, on what the insurer approved),
        // and the state of each line the card named.
        claim.lines.forEach((line, i) => {
          const staff = staffById.get(dentistOfLine(i));
          if (staff) claim.dentists[i] = lineDentistFor(line, staff, payerId, parsePayers(payersSnap.data()));
          const state = lineIn[i]?.status;
          if (state) claim.lineStatus[i] = state;
        });
        // The month it is billed in and the months it has work in, stored so screens can query by them.
        Object.assign(claim, billingFields(claim));
        // The treatments are recorded only once they are done: a claim saved as `treated` writes
        // its rows now, dated the treated day; an `approved` one writes them when it is marked
        // treated (or sent).
        let charges: Charge[] = [];
        if (status === "treated") {
          const payerName = findPayer(parsePayers(payersSnap.data()), payerId)?.name ?? payerId;
          const written = writeTreatmentRows(tx, clinicId, {
            claimId,
            claim,
            payerName,
            wording: rowWording(wordingSnap.get(format), wording),
            actor: { uid: authz.uid, name: authz.name, role: authz.role },
          }, branch.branchId);
          claim.ledgerIds = written.ledgerIds;
          charges = written.charges;
        }
        tx.create(claimRef, {
          ...stripUndefined(claim),
          sentAt: null,
          // The warnings the desk saw and saved over. The model's raw answer is not stored anywhere; the
          // read's token count is in the AI usage log.
          read: { checks: stripUndefined(softChecks), at: FieldValue.serverTimestamp() },
          createdAt: FieldValue.serverTimestamp(),
          createdBy: authz.uid,
          // The claim carries the branch its rows were written for, so the Team page can read it per branch.
          ...(branch.branchId ? { branchId: branch.branchId } : {}),
          ...stamp,
        });

        // The row may be missing (a read that failed writes none): set+merge, never update.
        tx.set(
          docsRef,
          {
            ...stripUndefined({ claimId, payerId, ...(!rowFacts && docFacts.path ? docFacts : {}) }),
            ...(docsSnap.exists ? {} : { uploadedAt: FieldValue.serverTimestamp(), uploadedBy: authz.uid }),
          },
          { merge: true },
        );

        // Learn the wording the clinic did not have; never overwrite what it already calls a code.
        const storedWording = wordingSnap.get(format) as Record<string, unknown> | undefined;
        const learned = Object.fromEntries(
          Object.entries(wording)
            .filter(([code]) => !(isRecord(storedWording) && Object.hasOwn(storedWording, code)))
            .map(([code, ar]) => [code, { ar }]),
        );
        if (Object.keys(learned).length) {
          tx.set(wordingRef, { [format]: stripUndefined(learned), ...stamp }, { merge: true });
        }
        // The clinic's history, committed with the approval (its charges are recorded by the
        // ledger audit as each is written).
        addHistoryToBatch(tx, {
          clinicId,
          kind: "change",
          action: "create",
          area: "insurance_approval",
          collection: CLAIMS_COLLECTION,
          docId: claimId,
          patientId: patientRef.id,
          patientName: typeof claim.patientName === "string" ? claim.patientName : null,
          label: claim.approvalNumber ? String(claim.approvalNumber) : null,
          by: { uid: authz.uid, name: authz.name, role: authz.role },
          via: "insurance/claims:create",
          source: "server",
          changes: [
            { field: "status", from: null, to: claim.status ?? null },
            { field: "payerId", from: null, to: payerId },
            { field: "approvalDate", from: null, to: claim.approvalDate ?? null },
            { field: "lines", from: null, to: Array.isArray(claim.lines) ? claim.lines.length : null },
            { field: "approved", from: null, to: claim.totals?.approved ?? null },
            ...(existingId ? [] : [{ field: "newPatientFile", from: null, to: true }]),
          ],
        });
        return { kind: "saved", charges };
      });
    } catch (err) {
      // Two tabs in the same instant: the loser's create fails rather than retrying into the read.
      if (!isAlreadyExists(err)) throw err;
      const snap = await claimRef.get();
      if (!snap.exists) throw err;
      outcome = { kind: "duplicate", savedAt: savedAtOf(snap.data()) };
    }

    if (outcome.kind === "duplicate") {
      return NextResponse.json({ ok: false, duplicate: { claimId, savedAt: outcome.savedAt } }, { status: 409 });
    }
    if (outcome.kind === "in_bin") {
      return fail(
        409,
        outcome.notice.withParent
          ? `This approval was deleted together with ${outcome.notice.withParent}. Restore the patient from Recently Deleted to bring it back.`
          : "This approval is in Recently Deleted. Restore it from there instead of saving the paper again.",
        { inBin: outcome.notice },
      );
    }
    if (outcome.kind === "doc_taken") {
      return fail(409, "This document is already attached to another claim.", { claimId: outcome.claimId });
    }
    if (outcome.kind === "no_patient") return fail(404, "That patient was not found.");
    if (outcome.kind === "card_taken") {
      return fail(409, "This card already belongs to a patient file. Save to that file, or confirm it is someone else.", {
        reason: "card_taken",
        owners: outcome.owners,
      });
    }
    if (outcome.kind === "no_staff") return fail(404, "That dentist was not found.");
    if (outcome.kind === "not_dentist") return fail(400, "That staff member is not a dentist.");
    if (outcome.kind === "saved" && outcome.charges.length) {
      await auditCharges(clinicId, outcome.charges, { uid: authz.uid, name: authz.name, role: authz.role }, "insurance/claims:save");
    }
    return NextResponse.json({ ok: true, claimId, patientId: patientRef.id }, { status: 201 });
  } catch (error) {
    reportServerError("Insurance claim save failed:", error);
    return fail(500, "Saving the claim failed. Please try again.");
  }
}

/**
 * Edits a saved claim.
 *
 * PATCH { clinicId, claimId, patch: { status?, treatedDate?, approvalDate?, patientId?, lines?, metlife?, dentists?, lineStatus?, collectShare?, insurerPaid? } }
 *   → 200 { ok: true } (plus `payments` or `shareCollected` when money was recorded)
 *
 * Only those keys; anything else is a 400, so a typo never silently does nothing.
 *
 * - `lines` / `metlife`: laid over the stored claim, read through the reader's own normaliser, and the
 *   hard checks run again with the same context as a save (400 { ok: false, error, checks } on a hard
 *   failure; nothing written). Totals are recomputed from the lines. To claim less than the paper
 *   approved, the printed totals in `metlife` are edited along with the lines.
 * - `status`: `approved` clears the treated date; `treated` without a date keeps the stored one or takes
 *   the approval date; `sent` stamps `sentAt` and, with no treated date yet, fills it as `treated`
 *   does. The treatment rows follow the status: becoming `treated` or `sent` with no rows yet
 *   writes them (dated the treated day); going back to `approved`, or
 *   `cancelled`, deletes them in the same transaction — refused (409) once any of them has money
 *   against it.
 * - A treated date that moves while the rows stay re-dates those rows (charges and notes; never
 *   the payments) in the same transaction, so Finance agrees with the statement and payroll.
 * - `approvalDate`: corrects a misread date (2026 read as 2020 left DENT INN's D6984719 off every
 *   statement). Never after tomorrow, as at save. The rows dated by it (no treated date) move with
 *   it, as above; rows dated by a treated date stay where they are.
 * - `patientId`: re-snapshots the patient's name (404 when the patient does not exist) and writes
 *   `insurance.{payerId}` on that patient when missing or different, as a save does. A `metlife` edit
 *   is never pushed to the patient: the patient's own editor owns that.
 * - Once the approval has written its treatment rows, `lines`, `metlife` and `patientId` are refused
 *   (409): the rows are the record of what was done and to whom. The dentist and the status stay
 *   editable.
 * - `dentists`: { lineIndex: staffId | null }, each staff member a dentist (400 otherwise); the rate and
 *   share are stamped from the staff record and follow into the treatment rows that exist.
 * - `lineStatus`: { lineIndex: "Completed" | "Planned" | "Ongoing" }, merged into the stored map; each
 *   index must be a line of the claim. The state follows into the clinical note of each treatment
 *   row that exists (the ledger charge carries no state, as in the clinical editor).
 * - `lineDates`: { lineIndex: "yyyy-mm-dd" | null }, the day each service was done (null = back to
 *   the default). Not before the approval date, not after today, and only on a Completed service
 *   (400 otherwise). A service that becomes Completed with no day is done today; one that goes back
 *   to Planned or Ongoing loses its day. That service's charge and note move to its day (never its
 *   payments). The treated-date re-dating above now moves only services with no day of their own.
 * - Every edit stores `finishedDate` and `workMonths` (lib/insurance/billingMonth.ts): the day the
 *   last service was done once nothing is left open, and the months that have work.
 * - A `sent` approval's finish month is locked (409, reason `sent_locked`): no edit may move it to
 *   another month or reopen it. Mark it not sent (`status: "treated"`) first.
 * - `collectShare` / `insurerPaid` (one at a time, never with a status change): one payment per
 *   treatment row, capped at what is still open on it, only on a `treated` or `sent` approval.
 *
 * - `removeLine` / `restoreLine` (a line index, each alone in its patch): see `changeLineMembership`.
 *
 * Every edit stamps `updatedAt`/`updatedBy`.
 */
/**
 * A discount on the PATIENT'S share of one approval service (owner's decision, 2026-11-16).
 *
 * The insurer's approved part does not move: the company is billed exactly what it approved, and
 * the approval's paper, totals and monthly sheet are untouched. What moves is the treatment row's
 * price (approved + share − discount) and so the patient's open share, which "Collect share" reads.
 * A dentist stamped under the "charge" rule (`dentistBase`) earns their rate on the lower price; an
 * entry stamped before that rule keeps its figure. The discount is kept on the claim, so rows the
 * approval rebuilds later carry it. 0 removes it.
 *
 * Refused when the patient already paid more of the share than the discount would leave owing —
 * that would turn a discount into a silent refund.
 */
async function applyShareDiscount(args: { clinicId: string; claimId: string; ledgerId: string; amount: number; reason: string; actor: Actor }) {
  const { clinicId, claimId, ledgerId, amount, reason, actor } = args;
  const claimRef = adminClinicDoc(clinicId, CLAIMS_COLLECTION, claimId);
  type Outcome =
    | { kind: "no_claim" }
    | { kind: "unreadable" }
    | { kind: "cancelled" }
    | { kind: "no_row" }
    | { kind: "too_big"; share: number }
    | { kind: "already_paid"; paid: number; left: number }
    | { kind: "ok"; before: Record<string, unknown>; after: Record<string, unknown>; restamp: Array<string | null>; service: string; from: number };
  const result = await adminDb().runTransaction(async (tx): Promise<Outcome> => {
    // --- reads ----------------------------------------------------------------------------------
    const claimSnap = await tx.get(claimRef);
    if (!claimSnap.exists) return { kind: "no_claim" };
    const claim = parseClaim(claimId, claimSnap.data());
    if (!claim) return { kind: "unreadable" };
    if (claim.status === "cancelled") return { kind: "cancelled" };
    const entry = Object.entries(claim.ledgerIds).find(([, l]) => l.ledgerId === ledgerId);
    if (!entry) return { kind: "no_row" };
    const index = Number(entry[0]);
    const link = entry[1];
    const line = claim.lines[index];
    if (!line || isLineRemoved(claim, index)) return { kind: "no_row" };
    const share = round2(Math.max(0, line.patientShare));
    if (amount > share + 0.009) return { kind: "too_big", share };
    const chargeRef = adminClinicDoc(clinicId, "ledger", link.ledgerId);
    const noteRef = adminClinicDoc(clinicId, "clinical_notes", link.noteId);
    const [chargeSnap, noteSnap] = await Promise.all([tx.get(chargeRef), tx.get(noteRef)]);
    if (!chargeSnap.exists) return { kind: "no_row" };
    const payments = await readProcedurePayments(tx, clinicId, link.ledgerId);
    // The patient's own money on this row; the insurer's payment is the insurer's.
    const patientPaid = sumPayments(payments.filter((p) => p.method !== INSURER_METHOD));
    const leftOwing = round2(share - amount);
    if (patientPaid > leftOwing + 0.009) return { kind: "already_paid", paid: patientPaid, left: leftOwing };

    // --- the new figures -------------------------------------------------------------------------
    const before = chargeSnap.data() ?? {};
    const from = shareDiscountOf(claim, index);
    const charge = lineCharge(line, amount);
    const units = Math.max(1, line.unitsApproved || line.unitsRequested || 1);
    const unitCost = round2(charge / units);
    const listPrice = round2(line.grossTotal);
    const discountAmount = Math.max(0, round2(listPrice - charge));
    const payerName = String(before.payerName || claim.payerId);
    const discountReason = shareDiscountReason({
      insurerGap: round2(listPrice - lineCharge(line)),
      approvalText: `${payerName} approved ${round2(line.approvedAmount)} of ${listPrice}`,
      shareOff: amount,
      shareReason: reason,
    });
    const priceFields = {
      cost: charge,
      unitCost,
      pricingFormula: `${units} x ${unitCost}`,
      discountMode: discountAmount > 0 ? "fixed" : "none",
      discountFixed: discountAmount > 0 ? discountAmount : null,
      discountPercent: null,
      discountValue: discountAmount > 0 ? discountAmount : null,
      discountAmount,
      discountReason,
      shareDiscount: amount > 0 ? amount : null,
      shareDiscountReason: amount > 0 ? reason : null,
    };

    // The dentist: only an entry stamped under the "charge" rule follows the price.
    const dentist: LineDentist | undefined = claim.dentists[index];
    let dentists = claim.dentists;
    let commission = Number(before.doctorCommissionAmount) || 0;
    const restamp: Array<string | null> = [];
    if (dentist && dentist.basis === "charge") {
      const nextShare = round2((dentistBase(line, "charge", amount) * dentist.rate) / 100);
      if (nextShare !== dentist.share) {
        dentists = { ...claim.dentists, [index]: { ...dentist, share: nextShare } };
        commission = nextShare;
        restamp.push(dentist.staffId);
      }
    }

    // --- writes ----------------------------------------------------------------------------------
    const stamp = { updatedAt: FieldValue.serverTimestamp(), updatedBy: actor.uid };
    const after = { ...priceFields, amount: charge, doctorCommissionAmount: commission, clinicProfit: round2(charge - commission) };
    tx.update(chargeRef, { ...after, updatedAt: FieldValue.serverTimestamp() });
    if (noteSnap.exists) tx.update(noteRef, { ...priceFields, updatedAt: FieldValue.serverTimestamp() });
    const claimUpdate: Record<string, unknown> = {
      [`shareDiscounts.${index}`]: amount > 0 ? { amount, reason, by: actor.uid, at: ymdInTimeZone(clinicTimeZone()) } : FieldValue.delete(),
      ...stamp,
    };
    if (dentists !== claim.dentists) claimUpdate.dentists = dentists;
    tx.update(claimRef, claimUpdate);
    return { kind: "ok", before, after, restamp, service: String(before.serviceName || line.description || line.code), from };
  });

  if (result.kind === "no_claim") return fail(404, "That claim was not found.");
  if (result.kind === "unreadable") return fail(500, "That claim could not be read. Please contact support.");
  if (result.kind === "cancelled") return fail(409, "This approval is cancelled. / الموافقة دي ملغية.");
  if (result.kind === "no_row") return fail(404, "That treatment is not on this approval any more. Refresh and try again.");
  if (result.kind === "too_big") {
    return fail(400, `The discount can't be more than the patient's share (${result.share}). / الخصم مينفعش يكون أكتر من نصيب المريض (${result.share}).`);
  }
  if (result.kind === "already_paid") {
    return fail(409, `The patient already paid ${result.paid} of this share; this discount would leave only ${result.left} owing. Refund the difference first. / المريض دفع ${result.paid} من نصيبه، والخصم ده هيخلي المطلوب ${result.left} بس. رجّعله الفرق الأول.`, { reason: "already_paid" });
  }

  await restampStaffSettlementsFor(clinicId, result.restamp);
  await recordMoneyChange({
    entry: { clinicId, action: "update", collection: "ledger", documentId: ledgerId, before: result.before, after: result.after, actor, via: "insurance/claims:share-discount" },
    action: amount > 0 ? "Discount Applied" : "Discount Removed",
    details: amount > 0
      ? `${result.service} - patient share discount ${amount} EGP (${reason})${result.from > 0 ? `, was ${result.from}` : ""}`
      : `${result.service} - patient share discount removed (was ${result.from} EGP)`,
  }).catch((err) => reportServerError("Share discount audit failed:", err));
  return NextResponse.json({ ok: true, amount });
}

/**
 * Every edit to an approval, one history row (record everything): the approval as it stood before
 * and after, diffed field by field. One place for every kind of PATCH (status, lines, line state,
 * dates, dentists, teeth, delete/restore a service, share discount, sheet month, collect share,
 * insurer paid, patient), so a new kind cannot be forgotten. "treated -> approved" is the
 * "not treated" press that removes the approval's treatments; those rows are recorded by the
 * ledger audit. Written after the edit is saved and only when it succeeded; never fails it.
 */
export async function PATCH(req: Request) {
  const probe = await req.clone().json().catch(() => null);
  const clinicId = segment(probe?.clinicId);
  const claimId = segment(probe?.claimId);
  const ref = clinicId && claimId && req.headers.get("authorization") ? adminClinicDoc(clinicId, CLAIMS_COLLECTION, claimId) : null;
  const before = ref ? await ref.get().then((s) => s.data() ?? null).catch(() => null) : null;
  const res = await patchClaim(req);
  if (ref && before && res.status === 200) {
    try {
      const [after, who] = await Promise.all([ref.get().then((s) => s.data() ?? null), requireStaffUser(req, clinicId)]);
      if (after && who.ok) {
        const number = typeof after.approvalNumber === "string" ? after.approvalNumber : "";
        await writeHistory({
          clinicId,
          kind: "change",
          action: "update",
          area: "insurance_approval",
          collection: CLAIMS_COLLECTION,
          docId: claimId,
          patientId: typeof after.patientId === "string" ? after.patientId : null,
          patientName: typeof after.patientName === "string" ? after.patientName : null,
          label: number ? String(number) : null,
          by: { uid: who.uid, name: who.name, role: who.isSuperAdmin ? "superadmin" : who.role },
          via: `insurance/claims:${Object.keys(isRecord(probe?.patch) ? probe.patch : {}).join(",").slice(0, 60) || "patch"}`,
          source: "server",
          before,
          after,
          wholeDocs: true,
        });
      }
    } catch (error) {
      reportServerError("insurance/claims: history row not written", error, { clinicId, claimId });
    }
  }
  return res;
}

async function patchClaim(req: Request): Promise<Response> {
  try {
    // --- body -------------------------------------------------------------------------------
    const body = await req.json().catch(() => ({}));
    const clinicId = segment(body?.clinicId);
    const claimId = segment(body?.claimId);
    const patch = body?.patch;
    if (!clinicId || !claimId || !isRecord(patch)) return fail(400, "clinicId, claimId and patch are required.");
    const keys = Object.keys(patch);
    if (keys.length === 0) return fail(400, "Nothing to change.");
    const unknown = keys.filter((k) => !PATCH_KEYS.has(k));
    if (unknown.length) return fail(400, `Unknown field: ${unknown.join(", ")}.`);

    // Deleting a service from the approval, or putting it back: its own small transaction, and
    // never mixed with another edit (each acts on rows the other would read).
    if ("removeLine" in patch || "restoreLine" in patch) {
      if (keys.length !== 1) return fail(400, "Delete or restore a service on its own, not with another change.");
      const op = "removeLine" in patch ? "remove" : "restore";
      const index = op === "remove" ? patch.removeLine : patch.restoreLine;
      if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= MAX_LINES) return fail(400, "That names a service line that is not on this approval.");
      const authz = await requireStaffPermission(req, clinicId, PERMISSION);
      if (!authz.ok) return authz.response;
      if (!(await clinicHasFeature(clinicId, "insurance"))) {
        return fail(403, "Insurance is not part of this clinic's subscription.", { reason: "feature_locked" });
      }
      return await changeLineMembership({ clinicId, claimId, op, index, actor: { uid: authz.uid, name: authz.name, role: authz.role }, branchId: body.branchId });
    }

    // The month of the closing sheet the approval goes on: its own transaction, never mixed.
    if ("sheetMonth" in patch) {
      if (keys.length !== 1) return fail(400, "Pick the sheet month on its own, not with another change.");
      const month = patch.sheetMonth;
      if (month !== null) {
        const now = ymdInTimeZone(clinicTimeZone()).slice(0, 7);
        const [y, m] = now.split("-").map(Number);
        const ahead = new Date(Date.UTC(y, m - 1 + SHEET_MONTHS_AHEAD, 1));
        const last = `${ahead.getUTCFullYear()}-${String(ahead.getUTCMonth() + 1).padStart(2, "0")}`;
        if (typeof month !== "string" || !SHEET_MONTH.test(month) || month > last) {
          return fail(400, `sheetMonth must be yyyy-mm, no later than ${last}, or null.`, { reason: "bad_month" });
        }
      }
      const authz = await requireStaffPermission(req, clinicId, PERMISSION);
      if (!authz.ok) return authz.response;
      // On for everyone until switched off for a person (config/permissionsCatalog).
      if (!holdsPermission(authz.role, authz.permissions, "insurance.edit")) {
        return fail(403, "You do not have permission to do this (insurance.edit).", { reason: "no_permission" });
      }
      if (!(await clinicHasFeature(clinicId, "insurance"))) {
        return fail(403, "Insurance is not part of this clinic's subscription.", { reason: "feature_locked" });
      }
      return await pickSheetMonth({ clinicId, claimId, month, actor: { uid: authz.uid, name: authz.name, role: authz.role } });
    }

    // The teeth of one service: its own transaction, never mixed.
    if ("lineTeeth" in patch) {
      if (keys.length !== 1) return fail(400, "Change a service's teeth on its own, not with another change.");
      const picks = isRecord(patch.lineTeeth) ? Object.entries(patch.lineTeeth) : [];
      if (picks.length !== 1 || !LINE_KEY.test(picks[0][0])) return fail(400, "lineTeeth must map one line index to its teeth.");
      const index = Number(picks[0][0]);
      const typed = picks[0][1];
      if (index >= MAX_LINES || !Array.isArray(typed) || typed.length > 32) return fail(400, LINE_TEETH_MESSAGE, { reason: "bad_teeth" });
      const teeth: string[] = [];
      for (const v of typed) {
        const code = typeof v === "string" ? foldToothDigits(v).trim() : "";
        if (!isFdiTooth(code)) return fail(400, LINE_TEETH_MESSAGE, { reason: "bad_teeth" });
        if (!teeth.includes(code)) teeth.push(code);
      }
      const authz = await requireStaffPermission(req, clinicId, PERMISSION);
      if (!authz.ok) return authz.response;
      if (!holdsPermission(authz.role, authz.permissions, "insurance.edit")) {
        return fail(403, "You do not have permission to do this (insurance.edit).", { reason: "no_permission" });
      }
      if (!(await clinicHasFeature(clinicId, "insurance"))) {
        return fail(403, "Insurance is not part of this clinic's subscription.", { reason: "feature_locked" });
      }
      return await setLineTeeth({ clinicId, claimId, index, teeth, actor: { uid: authz.uid, name: authz.name, role: authz.role }, confirmSent: body?.confirmSent === true });
    }

    // A discount on the patient's share of one service: its own transaction, never mixed.
    if ("shareDiscount" in patch) {
      if (keys.length !== 1) return fail(400, "Discount the patient's share on its own, not with another change.");
      const sd = patch.shareDiscount;
      if (!isRecord(sd)) return fail(400, "shareDiscount must be { ledgerId, amount, reason }.");
      const ledgerId = segment(sd.ledgerId);
      const amount = Math.round((Number(sd.amount) || 0) * 100) / 100;
      const reason = typeof sd.reason === "string" ? sd.reason.trim().slice(0, 200) : "";
      if (!ledgerId) return fail(400, "shareDiscount.ledgerId names the treatment row.");
      if (!Number.isFinite(amount) || amount < 0) return fail(400, "The discount must be zero or more.");
      const authz = await requireStaffPermission(req, clinicId, PERMISSION);
      if (!authz.ok) return authz.response;
      // Dentists and admins (owner's decision, 2026-11-16): clinical work, not the finance desk's.
      if (!(isFullAccessRole(authz.role) || authz.permissions.includes("clinical.edit"))) {
        return fail(403, "Only a dentist or an admin can discount the patient's share.");
      }
      if (!(await clinicHasFeature(clinicId, "insurance"))) {
        return fail(403, "Insurance is not part of this clinic's subscription.", { reason: "feature_locked" });
      }
      if (amount > 0) {
        if (!reason) return fail(400, "Choose a reason for this discount.");
        const settings = parseDiscountSettings((await adminClinicDoc(clinicId, "settings", DISCOUNTS_DOC).get()).data() ?? null);
        if (settings.reasons.length > 0 && !settings.reasons.includes(reason)) return fail(400, "That discount reason is not one this clinic offers.");
      }
      return await applyShareDiscount({ clinicId, claimId, ledgerId, amount, reason, actor: { uid: authz.uid, name: authz.name, role: authz.role } });
    }

    let status: ClaimStatus | undefined;
    if ("status" in patch) {
      if (!isClaimStatus(patch.status)) return fail(400, 'status must be "approved", "treated", "sent" or "cancelled".');
      status = patch.status;
    }
    let treatedDate: string | null | undefined;
    if ("treatedDate" in patch) {
      if (patch.treatedDate !== null && !isIsoDate(patch.treatedDate)) return fail(400, "treatedDate must be a yyyy-mm-dd date or null.");
      treatedDate = patch.treatedDate;
    }
    let approvalDate: string | undefined;
    if ("approvalDate" in patch) {
      if (!isIsoDate(patch.approvalDate)) return fail(400, "approvalDate must be a yyyy-mm-dd date.");
      const tomorrow = new Date(`${ymdInTimeZone(clinicTimeZone())}T00:00:00Z`);
      tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
      if (patch.approvalDate > tomorrow.toISOString().slice(0, 10)) return fail(400, "The approval date cannot be in the future.");
      approvalDate = patch.approvalDate;
    }
    let newPatientId = "";
    if ("patientId" in patch) {
      newPatientId = segment(patch.patientId);
      if (!newPatientId) return fail(400, "patientId must name a patient.");
    }
    let rawLines: unknown[] | undefined;
    if ("lines" in patch) {
      if (!Array.isArray(patch.lines) || patch.lines.length === 0 || patch.lines.length > MAX_LINES) {
        return fail(400, "lines must be a list of 1 to 100 service lines.");
      }
      rawLines = patch.lines;
      if (normalizeMetlife({ lines: rawLines }).lines.length === 0) return fail(400, "lines must hold at least one service line.");
    }
    let rawMetlife: Record<string, unknown> | undefined;
    if ("metlife" in patch) {
      if (!isRecord(patch.metlife)) return fail(400, "metlife must be an object.");
      rawMetlife = patch.metlife;
    }
    // Who did each line: { "<lineIndex>": staffId | null }. The rate and share are stamped here,
    // from the staff record, never trusted from the browser.
    let picks: Record<string, string | null> | undefined;
    if ("dentists" in patch) {
      if (!isRecord(patch.dentists)) return fail(400, "dentists must map a line index to a staff id or null.");
      picks = {};
      for (const [k, v] of Object.entries(patch.dentists)) {
        if (!/^\d{1,3}$/.test(k)) return fail(400, "dentists keys must be line indices.");
        if (v !== null && !segment(v)) return fail(400, "dentists values must be a staff id or null.");
        picks[k] = v === null ? null : segment(v);
      }
      if (Object.keys(picks).length === 0) return fail(400, "dentists is empty.");
    }
    // Where each service stands: { "<lineIndex>": "Completed" | "Planned" | "Ongoing" }.
    let statePicks: Record<number, LineStatus> | undefined;
    if ("lineStatus" in patch) {
      if (!isRecord(patch.lineStatus)) return fail(400, "lineStatus must map a line index to a state.");
      statePicks = {};
      for (const [k, v] of Object.entries(patch.lineStatus)) {
        if (!LINE_KEY.test(k)) return fail(400, "lineStatus keys must be line indices.");
        if (!isLineStatus(v)) return fail(400, LINE_STATUS_ERROR);
        statePicks[Number(k)] = v;
      }
      if (Object.keys(statePicks).length === 0) return fail(400, "lineStatus is empty.");
    }
    // The day each service was done: { "<lineIndex>": "yyyy-mm-dd" | null } (null = the default again).
    let datePicks: Record<number, string | null> | undefined;
    if ("lineDates" in patch) {
      if (!isRecord(patch.lineDates)) return fail(400, "lineDates must map a line index to a date or null.");
      if (rawLines !== undefined) return fail(400, "Edit the approval's services and their dates one at a time.");
      const today = ymdInTimeZone(clinicTimeZone());
      datePicks = {};
      for (const [k, v] of Object.entries(patch.lineDates)) {
        if (!LINE_KEY.test(k)) return fail(400, "lineDates keys must be line indices.");
        if (v !== null && !isIsoDate(v)) return fail(400, "A service's date must be a yyyy-mm-dd date or null.");
        if (v !== null && v > today) return fail(400, "A service cannot be done in the future.");
        datePicks[Number(k)] = v;
      }
      if (Object.keys(datePicks).length === 0) return fail(400, "lineDates is empty.");
    }
    // The patient's share taken as cash. The ledger rows and the claim's stamp are written in ONE
    // transaction here — two separate calls left a stray cash row whenever the second one failed.
    const collectShare = patch.collectShare === true;
    if ("collectShare" in patch && !collectShare) return fail(400, "collectShare must be true.");
    // The insurer's own payment against the treatment rows: its own method, no commission (the
    // dentist's share was earned when the line was assigned), the rows stamped as settled.
    const insurerPaid = patch.insurerPaid === true;
    if ("insurerPaid" in patch && !insurerPaid) return fail(400, "insurerPaid must be true.");
    if ("collectShare" in patch && "insurerPaid" in patch) {
      return fail(400, "Record the patient's share and the insurer's payment one at a time.");
    }
    const paying = collectShare || insurerPaid;
    // A status change can write or delete the very rows a payment would settle.
    if (paying && status !== undefined) return fail(400, "Change the status and record a payment one at a time.");

    // --- who --------------------------------------------------------------------------------
    const authz = await requireStaffPermission(req, clinicId, PERMISSION);
    if (!authz.ok) return authz.response;
    // Cash into the ledger is the finance permission's business, exactly as a manual income row is.
    if (paying && !(isFullAccessRole(authz.role) || authz.permissions.includes("finance.add"))) {
      return fail(403, "Recording the patient's share needs the finance permission.");
    }
    const actor: Actor = { uid: authz.uid, name: authz.name, role: authz.role };

    // --- add-on -----------------------------------------------------------------------------
    if (!(await clinicHasFeature(clinicId, "insurance"))) {
      return fail(403, "Insurance is not part of this clinic's subscription.", { reason: "feature_locked" });
    }

    const claimRef = adminClinicDoc(clinicId, CLAIMS_COLLECTION, claimId);

    // The branch every row this request writes belongs to, resolved once, and ONLY when the request
    // writes money: a payment, rows written by a status change, or rows rebuilt by an edit. Any
    // other edit (a dentist pick, a line state, the treated date) never touches the branch check,
    // so someone on "All branches" can still edit a claim. The patient's share is cash taken at a
    // screen, so it must name the branch on screen; anything else falls back to the patient's
    // branch, then the clinic's first, when the call sent none (the insurer's money, a status
    // change's charges). No linked-visit tier: insurance money never queries appointments.
    let preData: DocumentData | undefined;
    let preLoaded = false;
    const loadPre = async () => {
      if (!preLoaded) {
        preData = (await claimRef.get()).data();
        preLoaded = true;
      }
      return preData;
    };
    // Marking an approval sent, or taking that back, is its own permission: on for everyone until
    // it is switched off for a person (config/permissionsCatalog), so nobody loses it on the update.
    if (status !== undefined && !holdsPermission(authz.role, authz.permissions, "insurance.send")) {
      const wasSent = status === "sent" ? false : parseClaim(claimId, await loadPre())?.status === "sent";
      if (status === "sent" || wasSent) {
        return fail(403, "You do not have permission to do this (insurance.send).", { reason: "no_permission" });
      }
    }
    let writesMoney = paying;
    if (!writesMoney && (status !== undefined || rawLines !== undefined || rawMetlife !== undefined || newPatientId)) {
      const pre = parseClaim(claimId, await loadPre());
      if (pre) {
        const hasRows = Object.keys(pre.ledgerIds).length > 0;
        const rebuilds = hasRows && (rawLines !== undefined || rawMetlife !== undefined || !!newPatientId);
        writesMoney = rebuilds || rowsActionForStatus({ from: pre.status, to: status, hasRows }) === "write";
      }
    }
    let branchId: string | null = null;
    let branchEntry: ClinicBranch | null = null;
    let allBranches: ClinicBranch[] = [];
    if (writesMoney) {
      const branch = await assertBranchAllowed({
        clinicId, uid: authz.uid, role: authz.role, branchId: body.branchId,
        fallback: collectShare
          ? undefined
          : async (branches) => automaticBranch(clinicId, branches, { patientId: newPatientId || String((await loadPre())?.patientId || "") }),
      });
      if (!branch.ok) return branch.response;
      branchId = branch.branchId;
      branchEntry = branch.branch;
      allBranches = branch.branches;
    }
    // Close the day (only while the clinic's switch is on): a payment taken here is dated today, so
    // it lands on the money day, or on the next open day when that day is closed for its branch.
    // Off, `placed` stays null and the date is today on the clinic's clock, exactly as before.
    let placed: { date: string; movedFromClosedDay?: string } | null = null;
    if (paying) {
      const closeDay = await readCloseDaySettings(clinicId);
      if (closeDay.enabled) placed = await placeNewRow(clinicId, closeDay, "", branchId);
    }
    const moved = placed?.movedFromClosedDay ? { movedFromClosedDay: placed.movedFromClosedDay } : {};
    const movedAnswer = placed?.movedFromClosedDay ? { date: placed.date, movedFromClosedDay: placed.movedFromClosedDay } : {};
    type Collected = { ledgerId: string; amount: number; row: Record<string, unknown> };
    type PatchOutcome =
      | { kind: "no_claim" }
      | { kind: "unreadable" }
      | { kind: "no_patient" }
      | { kind: "no_staff"; ids: string[] }
      | { kind: "not_dentist" }
      | { kind: "bad_line" }
      | { kind: "bad_line_date" }
      | { kind: "line_not_done" }
      | { kind: "sent_locked" }
      | { kind: "state_changed" }
      | { kind: "rows_exist" }
      | { kind: "rows_paid_edit" }
      | { kind: "not_treated" }
      | { kind: "rows_paid" }
      | { kind: "already_collected"; share: ShareCollected }
      | { kind: "nothing_to_collect" }
      | { kind: "no_dentist"; services: string[] }
      | { kind: "already_insurer_paid" }
      | { kind: "no_rows" }
      | { kind: "nothing_left" }
      | { kind: "checks"; checks: Check[] }
      | { kind: "ok"; created: Charge[]; removed: Charge[]; payments: Charge[] | null; what: "share" | "insurer"; collected: Collected | null; rebuilt: boolean; restamp: Array<string | null>; redated: Array<{ id: string; from: unknown; to: string; own: boolean }>; approvalMoved: { from: string; to: string } | null };
    const result = await adminDb().runTransaction(async (tx): Promise<PatchOutcome> => {
      // --- reads: every one of them before the first write --------------------------------------
      const claimSnap = await tx.get(claimRef);
      if (!claimSnap.exists) return { kind: "no_claim" };
      const claim = parseClaim(claimId, claimSnap.data());
      if (!claim) return { kind: "unreadable" };
      const links = Object.entries(claim.ledgerIds).map(([k, link]) => ({ index: Number(k), ...link }));
      const hasRows = links.length > 0;
      // Editing a saved approval (its services, its header or its patient) rewrites the treatment
      // rows it put in the patient's file: the old ones leave, the new ones are written from the
      // edited paper in the same transaction. Not while money sits on them (checked below), and not
      // together with a status change or a payment, which act on the rows being replaced.
      const rebuild = hasRows && (rawLines !== undefined || rawMetlife !== undefined || !!newPatientId);
      if (rebuild && (status !== undefined || paying)) return { kind: "rows_exist" };
      if (paying && claim.status !== "treated" && claim.status !== "sent") return { kind: "not_treated" };
      if (collectShare && claim.shareCollected) return { kind: "already_collected", share: claim.shareCollected };
      if (collectShare && claim.totals.patientShare <= 0) return { kind: "nothing_to_collect" };
      if (insurerPaid && claim.insurerPaid) return { kind: "already_insurer_paid" };
      if (insurerPaid && !hasRows) return { kind: "no_rows" };
      const rowsAction = rowsActionForStatus({ from: claim.status, to: status, hasRows });
      // The claim moved between the branch decision above and this read: it would now write rows
      // nobody chose a branch for. Ask the caller to retry rather than write them unstamped.
      if (!writesMoney && (rowsAction === "write" || rebuild)) return { kind: "state_changed" };
      // The approval's date after this edit: everything below that falls back on it reads this one.
      const approvalAfter = approvalDate ?? claim.approvalDate;
      const treated = treatedDateAfter({
        status,
        treatedDate,
        current: claim.treatedDate,
        approvalDate: approvalAfter,
        today: ymdInTimeZone(clinicTimeZone()),
      });
      // The day each service was done, after this edit. A service that becomes Completed with no
      // day is done today; one that goes back to Planned/Ongoing loses its day; a day typed on the
      // screen (or sent by a finished visit) is laid over that. Going back to approved/cancelled
      // means the work did not happen: the days go with it, so treating it again starts from today.
      const today = ymdInTimeZone(clinicTimeZone());
      let lineDatesNext: Record<number, string> = statePicks ? lineDatesAfterStates(claim, statePicks, today) : { ...claim.lineDates };
      if (datePicks) {
        for (const [k, v] of Object.entries(datePicks)) {
          const i = Number(k);
          if (i >= claim.lines.length) return { kind: "bad_line" };
          if (v === null) {
            delete lineDatesNext[i];
            continue;
          }
          if (v < approvalAfter) return { kind: "bad_line_date" };
          if ((statePicks?.[i] ?? lineStatusOf(claim, i)) !== "Completed") return { kind: "line_not_done" };
          lineDatesNext[i] = v;
        }
      }
      if (status !== undefined && status !== claim.status && (status === "approved" || status === "cancelled")) lineDatesNext = {};
      // Each row is dated the day ITS service was done: its own day, else the treated day, else the
      // approval's (as insuranceTreatmentRows writes them). When that day moves on a row that
      // stays, the books move with it: the statement and payroll read the claim, Finance and the
      // payer report read the rows. A treated-date edit therefore moves only the services with no
      // day of their own.
      const datesAfter = { lineDates: lineDatesNext, treatedDate: treated === undefined ? claim.treatedDate : treated, approvalDate: approvalAfter };
      const moving = hasRows && rowsAction === "none" && !rebuild ? links.filter((l) => lineDateOf(claim, l.index) !== lineDateOf(datesAfter, l.index)) : [];
      const redate = moving.length > 0;

      const patientRef = newPatientId ? adminClinicDoc(clinicId, "patients", newPatientId) : null;
      const patientSnap = patientRef ? await tx.get(patientRef) : null;
      if (patientSnap && !patientSnap.exists) return { kind: "no_patient" };
      const reshape = rawLines !== undefined || rawMetlife !== undefined;
      // Read whenever a dentist may be stamped too: the company's own dentist rate lives on the payer.
      const payersSnap = reshape || rebuild || paying || rowsAction === "write" || picks ? await tx.get(adminClinicDoc(clinicId, "settings", "payers")) : null;
      const wordingSnap = rowsAction === "write" || rebuild ? await tx.get(adminClinicDoc(clinicId, "settings", WORDING_DOC)) : null;
      // The staff records behind the picks, read inside the transaction so the stamped rate is the
      // one on file at this moment. Only a dentist can be paid for a line.
      const staffById = new Map<string, { id: string; name: string } & CommissionRates>();
      let notDentist = false;
      if (picks) {
        const ids = [...new Set(Object.values(picks).filter((v): v is string => typeof v === "string"))];
        const snaps = await Promise.all(ids.map((id) => tx.get(adminClinicDoc(clinicId, "staff", id))));
        const withRates = await Promise.all(snaps.map((snap) => staffDataWithPay(clinicId, snap, tx)));
        snaps.forEach((snap, i) => {
          if (!snap.exists) return;
          const d = withRates[i];
          if (!isDentistStaff(d)) notDentist = true;
          staffById.set(ids[i], {
            id: ids[i],
            name: typeof d.name === "string" ? d.name : "",
            // Raw: commissionRateFor coerces, and a rate stored as "25" must not stamp as 0%.
            commissionPercentage: d.commissionPercentage as number | null | undefined,
            commissionByPayer: isRecord(d.commissionByPayer) ? d.commissionByPayer : null,
          });
        });
      }
      // The treatment rows themselves: whether they still exist, what they cost, what is paid on
      // them. A row deleted from under the claim is skipped, never updated (that would fail the
      // whole transaction).
      const chargeSnaps = new Map<string, DocumentSnapshot>();
      const noteSnaps = new Map<string, DocumentSnapshot>();
      if (hasRows && (rowsAction === "remove" || paying || picks || rebuild || redate)) {
        const snaps = await Promise.all(links.map((l) => tx.get(adminClinicDoc(clinicId, "ledger", l.ledgerId))));
        links.forEach((l, i) => chargeSnaps.set(l.ledgerId, snaps[i]));
      }
      if (hasRows && (picks || statePicks || redate) && rowsAction !== "remove" && !rebuild) {
        const snaps = await Promise.all(links.map((l) => tx.get(adminClinicDoc(clinicId, "clinical_notes", l.noteId))));
        links.forEach((l, i) => noteSnaps.set(l.noteId, snaps[i]));
      }
      const paidOn = (snap: DocumentSnapshot | undefined) => (snap?.exists ? Number(snap.get("paid")) || 0 : 0);
      if (rowsAction === "remove" && links.some((l) => paidOn(chargeSnaps.get(l.ledgerId)) > 0)) return { kind: "rows_paid" };
      if (rebuild && links.some((l) => paidOn(chargeSnaps.get(l.ledgerId)) > 0)) return { kind: "rows_paid_edit" };
      // Payments settle the treatment rows, so every read they need comes now: the receipt
      // counter, and each live row's existing payments (the rebalance must see the real set).
      const liveLinks = links.filter((l) => chargeSnaps.get(l.ledgerId)?.exists);
      const [receiptSettingsSnap, receiptCounterSnap] =
        paying && hasRows
          ? await Promise.all([tx.get(adminClinicDoc(clinicId, "settings", RECEIPT_SETTINGS_DOC)), tx.get(adminClinicDoc(clinicId, "settings", receiptCounterDocId(branchId)))])
          : [null, null];
      const siblingsByRow = new Map<string, PaymentRowLite[]>();
      // Also when a dentist is picked: the receipts already taken for that service get them too.
      if ((paying || picks) && hasRows) {
        const sets = await Promise.all(liveLinks.map((l) => readProcedurePayments(tx, clinicId, l.ledgerId)));
        liveLinks.forEach((l, i) => siblingsByRow.set(l.ledgerId, sets[i]));
      }

      // --- decisions: nothing is written until every refusal has had its say ------------------
      const update: Record<string, unknown> = {};
      if (status !== undefined) update.status = status;
      if (treated !== undefined) update.treatedDate = treated;
      if (approvalAfter !== claim.approvalDate) update.approvalDate = approvalAfter;

      let patientName = claim.patientName;
      if (patientSnap) {
        patientName = typeof patientSnap.get("name") === "string" ? (patientSnap.get("name") as string) : "";
        update.patientId = newPatientId;
        update.patientName = patientName;
      }

      let metlife = claim.metlife;
      let lines = claim.lines;
      if (reshape) {
        const merged = claimExtraction({ ...claim, approvalDate: approvalAfter }, { lines: rawLines, metlife: rawMetlife });
        const payer = findPayer(parsePayers(payersSnap?.data()), claim.payerId);
        const checks = checkApproval(claim.insurer, merged, {
          today: ymdInTimeZone(clinicTimeZone()),
          providerCode: payer?.providerCode,
          ...(patientName ? { matchedPatientName: patientName, nameScore: nameSimilarity(merged.header.paperPatientName, patientName) } : {}),
        });
        if (hasHardFailure(checks)) return { kind: "checks", checks };
        if (rawMetlife !== undefined) {
          metlife = claimMetlifeFrom(merged.header);
          update.metlife = metlife;
        }
        if (rawLines !== undefined) {
          lines = merged.lines;
          update.lines = lines;
          update.totals = claimTotals(lines);
        }
      }

      // Lines removed by the edit take their dentist and state with them; the dentists kept earn
      // their stamped rate on the edited amounts, and the rebuilt rows below carry that share.
      const onLines = <T,>(m: Record<number, T>): Record<number, T> =>
        Object.fromEntries(Object.entries(m).filter(([k]) => Number(k) < lines.length)) as Record<number, T>;
      let dentists = rawLines !== undefined ? reshareLineDentists(lines, claim.dentists, claim.shareDiscounts) : claim.dentists;
      if (rawLines !== undefined) update.dentists = dentists;
      // Whose payouts sit on work this edit changes hands or amount: re-stamped once it commits.
      const restamp: Array<string | null> = [];
      if (rawLines !== undefined) restamp.push(...Object.values(claim.dentists).map((d) => d.staffId));
      if (picks) {
        const applied = applyDentistPicks({ lines, dentists, payerId: claim.payerId }, picks, staffById, parsePayers(payersSnap?.data()));
        if (applied.unknownStaff.length) return { kind: "no_staff", ids: applied.unknownStaff };
        if (notDentist) return { kind: "not_dentist" };
        // A picked line's entry is stamped afresh (no paid/deducted), and its receipts change
        // dentist: the old and new dentist on each named line, and whoever those receipts named.
        for (const k of Object.keys(picks)) {
          const i = Number(k);
          restamp.push(claim.dentists[i]?.staffId ?? null, applied.dentists[i]?.staffId ?? null);
          const link: LineLedger | undefined = claim.ledgerIds[i];
          if (link) restamp.push(...(siblingsByRow.get(link.ledgerId) ?? []).map((p) => p.doctorId ?? null));
        }
        dentists = applied.dentists;
        update.dentists = dentists;
      }

      let lineStatus = rawLines !== undefined ? onLines(claim.lineStatus) : claim.lineStatus;
      if (rawLines !== undefined) update.lineStatus = lineStatus;
      if (statePicks) {
        if (Object.keys(statePicks).some((k) => Number(k) >= lines.length)) return { kind: "bad_line" };
        lineStatus = { ...lineStatus, ...statePicks };
        update.lineStatus = lineStatus;
      }

      // The services' days and the deleted services follow an edit of the paper the same way, and
      // the month the approval is billed in is derived from all of it.
      const lineDates = rawLines !== undefined ? onLines(lineDatesNext) : lineDatesNext;
      const removedLines = rawLines !== undefined ? onLines(claim.removedLines) : claim.removedLines;
      if (JSON.stringify(lineDates) !== JSON.stringify(claim.lineDates)) update.lineDates = lineDates;
      if (JSON.stringify(removedLines) !== JSON.stringify(claim.removedLines)) update.removedLines = removedLines;
      const after: BillingClaim = { status: status ?? claim.status, lines, lineStatus, lineDates, removedLines, treatedDate: datesAfter.treatedDate, approvalDate: approvalAfter, sheetMonth: claim.sheetMonth };
      // Already sent to the company: it stays on the month's sheet it went out on (owner, 2026-11-11).
      if (movesSentMonth(claim, after)) return { kind: "sent_locked" };
      Object.assign(update, billingFields(after));

      // One payment per live treatment row, each capped at what is still open on that row, so a row
      // the patient already settled at the counter is never paid twice.
      const plan: Array<{ index: number; ledgerId: string; amount: number; labFee: number; service: string }> = [];
      if (paying && hasRows) {
        for (const l of liveLinks) {
          const line = claim.lines[l.index];
          if (!line) continue;
          const data = chargeSnaps.get(l.ledgerId)?.data() ?? {};
          const cost = Number(data.cost) || Number(data.amount) || 0;
          const wanted = collectShare ? line.patientShare : line.approvedAmount;
          // The share is capped at the PATIENT'S open part (the insurer's part is not theirs to
          // pay), so a share already taken at the Finance counter is never recorded twice; the
          // insurer's payment is capped at whatever is still open on the row.
          const ceiling = collectShare ? patientPortion({ type: "procedure", cost, insurerCovered: data.insurerCovered, insurerPaidAt: data.insurerPaidAt }) : cost;
          const amount = cappedPayment(wanted, ceiling, sumPayments(siblingsByRow.get(l.ledgerId) ?? []));
          // The treatment row's name (the clinic's wording for the code), so the payment reads as
          // what was done rather than as a paper number.
          const service = String(data.serviceName || line.description || "").trim();
          if (amount > 0) plan.push({ index: l.index, ledgerId: l.ledgerId, amount, labFee: Math.max(0, Number(data.labFee) || 0), service });
        }
        // Nothing recorded, nothing stamped: a claim marked collected with no cash behind it is
        // worse than a refusal.
        if (plan.length === 0) return { kind: "nothing_left" };
        // The owner's rule: money from the PATIENT names the dentist who did the work. The
        // insurer's own payment is not the patient's money and is not held back.
        if (collectShare) {
          const missing = plan.filter((p) => !claim.dentists[p.index]).map((p) => p.service || claim.lines[p.index]?.description || `#${p.index + 1}`);
          if (missing.length > 0) return { kind: "no_dentist", services: missing };
        }
      }

      // --- writes ----------------------------------------------------------------------------
      // The dentist change follows into the rows that still exist: doctor, rate and share, so the
      // patient's file and the payer report agree with the Insurance tab. A state change follows
      // into the clinical note. One update per note, whatever changed on it.
      const noteUpdates = new Map<string, Record<string, unknown>>();
      const noteUpdate = (noteId: string, fields: Record<string, unknown>) => noteUpdates.set(noteId, { ...(noteUpdates.get(noteId) ?? {}), ...fields });
      const chargeUpdates = new Map<string, Record<string, unknown>>();
      const chargeUpdate = (ledgerId: string, fields: Record<string, unknown>) => chargeUpdates.set(ledgerId, { ...(chargeUpdates.get(ledgerId) ?? {}), ...fields });
      if (picks && rowsAction !== "remove" && !rebuild) {
        for (const k of Object.keys(picks)) {
          const i = Number(k);
          const link: LineLedger | undefined = claim.ledgerIds[i];
          const line = lines[i];
          if (!link || !line) continue;
          const dentist: LineDentist | null = dentists[i] ?? null;
          const rowPatch = dentistRowPatch(line, dentist, shareDiscountOf(claim, i));
          if (chargeSnaps.get(link.ledgerId)?.exists) {
            chargeUpdate(link.ledgerId, { doctorId: rowPatch.doctorId, doctorName: rowPatch.doctorName, doctorCommissionPercentage: rowPatch.doctorCommissionPercentage, doctorCommissionAmount: rowPatch.doctorCommissionAmount, clinicProfit: rowPatch.clinicProfit, updatedAt: FieldValue.serverTimestamp() });
            stampPaymentsDentist(tx, clinicId, siblingsByRow.get(link.ledgerId) ?? [], { doctorId: (rowPatch.doctorId as string | null) ?? null, doctorName: String(rowPatch.doctorName ?? "") });
          }
          if (noteSnaps.get(link.noteId)?.exists) noteUpdate(link.noteId, { doctorId: rowPatch.doctorId, doctor: rowPatch.doctor });
        }
      }
      // A service's day moved: its charge and its note move with it. The payments against them keep
      // their own dates; the money arrived when it arrived.
      const redated: Array<{ id: string; from: unknown; to: string; own: boolean }> = [];
      for (const l of moving) {
        const to = lineDateOf(datesAfter, l.index);
        const snap = chargeSnaps.get(l.ledgerId);
        if (snap?.exists && snap.get("date") !== to) {
          chargeUpdate(l.ledgerId, { date: to, updatedAt: FieldValue.serverTimestamp() });
          redated.push({ id: l.ledgerId, from: snap.get("date") ?? null, to, own: lineDatesNext[l.index] !== claim.lineDates[l.index] });
        }
        const note = noteSnaps.get(l.noteId);
        if (note?.exists && note.get("date") !== to) noteUpdate(l.noteId, { date: to, updatedAt: FieldValue.serverTimestamp() });
      }
      for (const [ledgerId, fields] of chargeUpdates) tx.update(adminClinicDoc(clinicId, "ledger", ledgerId), fields);
      if (statePicks && rowsAction !== "remove" && !rebuild) {
        for (const [k, state] of Object.entries(statePicks)) {
          const link: LineLedger | undefined = claim.ledgerIds[Number(k)];
          if (link && noteSnaps.get(link.noteId)?.exists) noteUpdate(link.noteId, { status: state, updatedAt: FieldValue.serverTimestamp() });
        }
      }
      for (const [noteId, fields] of noteUpdates) tx.update(adminClinicDoc(clinicId, "clinical_notes", noteId), fields);

      // An edited approval: its old rows leave the patient's file before the new ones are written.
      const removed: Charge[] = [];
      if (rebuild) {
        for (const l of links) {
          const snap = chargeSnaps.get(l.ledgerId);
          if (snap?.exists) tx.delete(adminClinicDoc(clinicId, "ledger", l.ledgerId));
          tx.delete(adminClinicDoc(clinicId, "clinical_notes", l.noteId));
          if (snap?.exists) removed.push({ id: l.ledgerId, row: snap.data() ?? {} });
        }
      }

      // The work is done: record it in the patient's file now, dated the treated day.
      let created: Charge[] = [];
      if (rowsAction === "write" || rebuild) {
        const payerName = findPayer(parsePayers(payersSnap?.data()), claim.payerId)?.name ?? claim.payerId;
        // A row's branch never changes by edit: rebuilt rows keep the branch the old ones carried
        // (they share one); only pre-branch rows take the fresh check's answer.
        const rowsBranch: string | null = rebuild
          ? links.map((l) => chargeSnaps.get(l.ledgerId)).map((s) => (s?.exists ? s.get("branchId") : null)).find((b): b is string => typeof b === "string" && b !== "") ?? branchId
          : branchId;
        const written = writeTreatmentRows(tx, clinicId, {
          claimId,
          claim: {
            insurer: claim.insurer,
            metlife,
            payerId: claim.payerId,
            approvalNumber: claim.approvalNumber,
            approvalDate: approvalAfter,
            treatedDate: treated ?? claim.treatedDate,
            patientId: patientSnap ? newPatientId : claim.patientId,
            patientName,
            lines,
            dentists,
            lineStatus,
            lineDates,
            removedLines,
            // Rebuilt rows keep the clinic's discount on each patient share (capped to the new share).
            shareDiscounts: claim.shareDiscounts,
          },
          payerName,
          wording: rowWording(wordingSnap?.get(claim.insurer), {}),
          actor,
        }, rowsBranch);
        update.ledgerIds = written.ledgerIds;
        // The claim names the branch its rows belong to (the same value the rows got).
        if (rowsBranch) update.branchId = rowsBranch;
        created = written.charges;
      }

      // The work did not happen after all: its rows leave the patient's file (nothing is paid on
      // them, checked above). The dentist picks stay on the claim for when it is treated again.
      if (rowsAction === "remove") {
        for (const l of links) {
          const snap = chargeSnaps.get(l.ledgerId);
          tx.delete(adminClinicDoc(clinicId, "ledger", l.ledgerId));
          tx.delete(adminClinicDoc(clinicId, "clinical_notes", l.noteId));
          if (snap?.exists) removed.push({ id: l.ledgerId, row: snap.data() ?? {} });
        }
        update.ledgerIds = {};
      }

      let collected: Collected | null = null;
      let payments: Charge[] | null = null;
      if (plan.length > 0) {
        // One payment per treatment row, with a real receipt number each, settling that row: the
        // patient's share in cash, or the insurer's approved amount by "Insurance". Neither carries
        // commission: by the owner's rule the dentist's share was earned when the line was
        // assigned, on the approved amount, and lives on the row and the Insurance tab.
        const date = placed?.date ?? ymdInTimeZone(clinicTimeZone());
        const payer = findPayer(parsePayers(payersSnap?.data()), claim.payerId);
        const payerName = payer?.name ?? claim.payerId;
        const receiptSettings = normalizeReceiptSettings(receiptSettingsSnap?.exists ? receiptSettingsSnap.data() : null);
        let seq = receiptCounterBase(receiptCounterSnap?.exists ? receiptCounterSnap.data()?.last : 0, receiptSettings);
        let lastReceipt = "";
        const made: Charge[] = [];
        let sum = 0;
        for (const p of plan) {
          const dentist = claim.dentists[p.index] ?? null;
          const row = buildPaymentRow({
            patientId: claim.patientId,
            patientName: claim.patientName,
            amount: p.amount,
            method: collectShare ? "Cash" : INSURER_METHOD,
            description: collectShare
              ? `Patient share - ${p.service || claim.approvalNumber}`
              : `${payerName} paid - ${p.service || `approval ${claim.approvalNumber}`}`,
            date,
            procedure: { id: p.ledgerId, doctorId: dentist?.staffId ?? null, doctorName: dentist?.name ?? null, payerId: claim.payerId, payerName, labFee: 0 },
            appliedLabFee: 0,
            staff: [],
            actor: { uid: authz.uid, name: authz.name },
            category: collectShare ? SHARE_CATEGORY : INSURER_CATEGORY,
          });
          seq += 1;
          lastReceipt = formatReceiptNumber(receiptSettings, seq, date, receiptPrefixOrClinic(branchEntry, allBranches));
          const ref = adminClinicCollection(clinicId, "ledger").doc();
          const full = {
            ...row,
            ...(branchId ? { branchId } : {}),
            receiptNumber: lastReceipt,
            receiptSeq: seq,
            claimId,
            approvalNumber: claim.approvalNumber,
            ...moved,
          };
          tx.set(ref, { ...stripUndefined(full), createdAt: FieldValue.serverTimestamp() });
          const siblings = siblingsByRow.get(p.ledgerId) ?? [];
          applyProcedureSync(tx, { clinicId, procedureLedgerId: p.ledgerId, payments: [...siblings, { id: ref.id, date, paid: p.amount, amount: p.amount }], labFee: p.labFee, commissionPct: 0 });
          made.push({ id: ref.id, row: full });
          sum = round2(sum + p.amount);
        }
        // The insurer has settled the approval: every live row says so, including one the patient
        // had already paid off in full (nothing was left on it for the insurer's money).
        if (insurerPaid) {
          for (const l of liveLinks) tx.update(adminClinicDoc(clinicId, "ledger", l.ledgerId), { insurerPaidAt: date });
        }
        tx.set(adminClinicDoc(clinicId, "settings", receiptCounterDocId(branchId)), { last: seq, lastReceiptNumber: lastReceipt, updatedAt: new Date().toISOString() }, { merge: true });
        if (collectShare) update.shareCollected = { ledgerId: made[0].id, amount: sum, date };
        if (insurerPaid) update.insurerPaid = { date, amount: sum };
        payments = made;
      } else if (collectShare) {
        // A claim saved before treatment rows existed: the share still lands in the books, as
        // clinic income filed under its own category.
        const amount = claim.totals.patientShare;
        const date = placed?.date ?? ymdInTimeZone(clinicTimeZone());
        const payer = findPayer(parsePayers(payersSnap?.data()), claim.payerId);
        const row = buildManualEntryRow({
          type: "income",
          amount,
          description: `Patient share - ${payer?.name ?? claim.payerId} approval ${claim.approvalNumber} - ${claim.patientName}`,
          category: SHARE_CATEGORY,
          date,
          method: "Cash",
          actor: { uid: authz.uid, name: authz.name },
        });
        if (branchId) row.branchId = branchId;
        Object.assign(row, moved);
        const ledgerRef = adminClinicCollection(clinicId, "ledger").doc();
        collected = { ledgerId: ledgerRef.id, amount, row };
        update.shareCollected = { ledgerId: ledgerRef.id, amount, date };
        tx.create(ledgerRef, { ...row, createdAt: FieldValue.serverTimestamp() });
      }

      if (patientRef && patientSnap) {
        const entry = insuranceEntryToWrite(claim.payerId, metlife, patientSnap.data() ?? {}, claim.insurer);
        if (entry) tx.update(patientRef, { [`insurance.${claim.payerId}`]: stripUndefined(entry) });
      }
      tx.update(claimRef, {
        ...stripUndefined(update),
        ...(status === "sent" ? { sentAt: FieldValue.serverTimestamp() } : {}),
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: authz.uid,
      });
      return { kind: "ok", created, removed, payments, what: collectShare ? "share" : "insurer", collected, rebuilt: rebuild, restamp, redated, approvalMoved: approvalAfter !== claim.approvalDate ? { from: claim.approvalDate, to: approvalAfter } : null };
    });

    if (result.kind === "no_claim") return fail(404, "That claim was not found.");
    if (result.kind === "unreadable") return fail(500, "That claim could not be read. Please contact support.");
    if (result.kind === "no_patient") return fail(404, "That patient was not found.");
    if (result.kind === "no_staff") return fail(404, `Staff not found: ${result.ids.join(", ")}.`);
    if (result.kind === "not_dentist") return fail(400, "That staff member is not a dentist.");
    if (result.kind === "bad_line") return fail(400, "That names a service line that is not on this approval.");
    if (result.kind === "bad_line_date") return fail(400, "A service cannot be done before the approval date. / الخدمة ماينفعش تتعمل قبل تاريخ الموافقة.");
    if (result.kind === "line_not_done") return fail(400, "Mark the service Completed before dating it.");
    if (result.kind === "sent_locked") {
      return fail(409, "This approval was already sent to the company. Mark it not sent first. / دي اتبعتت للشركة. علّمها ماتبعتتش الأول.", { reason: "sent_locked" });
    }
    if (result.kind === "state_changed") return fail(409, "This approval just changed. Refresh and try again.");
    if (result.kind === "rows_exist") {
      return fail(409, "Save the approval's edits first, then change its status or record a payment.");
    }
    if (result.kind === "rows_paid_edit") {
      return fail(409, "Payments are recorded against this approval's treatments. Delete those payments in the patient's Finance tab first, then edit the approval.");
    }
    if (result.kind === "not_treated") return fail(400, "Mark the approval treated before recording payments against it.");
    if (result.kind === "rows_paid") return fail(409, "This approval has payments recorded against its treatments; reverse them first.");
    if (result.kind === "already_collected") return fail(409, "The patient's share was already collected.", { shareCollected: result.share });
    if (result.kind === "nothing_to_collect") return fail(400, "This approval has no patient share to collect.");
    if (result.kind === "no_dentist")
      return fail(409, `Choose the dentist first for: ${result.services.join(", ")}. / اختار الطبيب الأول لـ: ${result.services.join("، ")}.`);
    if (result.kind === "already_insurer_paid") return fail(409, "The insurer's payment was already recorded for this approval.");
    if (result.kind === "no_rows") return fail(400, "This approval has no treatment rows to settle (it was saved before treatments were recorded from approvals).");
    if (result.kind === "nothing_left") {
      return fail(
        400,
        collectShare
          ? "The patient's share is already paid on these treatments. / حصة المريض مدفوعة بالفعل على العلاجات دي."
          : "Nothing left to settle on this approval.",
      );
    }
    if (result.kind === "checks") {
      return fail(400, "The edit does not add up. Fix the marked fields and save again.", { checks: result.checks });
    }

    await restampStaffSettlementsFor(clinicId, result.restamp);
    if (result.redated.length) {
      await Promise.all(
        result.redated.map((r) =>
          recordMoneyChange({
            entry: { clinicId, action: "update", collection: "ledger", documentId: r.id, before: { date: r.from }, after: { date: r.to }, actor, via: r.own ? "insurance/claims:line-date" : result.approvalMoved ? "insurance/claims:approval-date" : "insurance/claims:treated-date" },
            action: "Procedure Moved",
            details: r.own
              ? `Approval ${claimId}: service done ${r.to}, its charge moved from ${String(r.from)}`
              : result.approvalMoved
                ? `Approval ${claimId} date corrected ${result.approvalMoved.from} -> ${result.approvalMoved.to}: its charge moved from ${String(r.from)}`
                : `Approval ${claimId} treated ${r.to}: its charge moved from ${String(r.from)}`,
          }).catch((err) => reportServerError("Insurance re-date audit failed:", err)),
        ),
      );
    }
    if (result.created.length) await auditCharges(clinicId, result.created, actor, result.rebuilt ? "insurance/claims:edited" : "insurance/claims:treated");
    if (result.removed.length) {
      await Promise.all(
        result.removed.map((c) =>
          recordMoneyChange({
            entry: { clinicId, action: "delete", collection: "ledger", documentId: c.id, before: c.row, actor, via: result.rebuilt ? "insurance/claims:edited" : "insurance/claims:not-treated" },
            action: "Procedure Deleted",
            details: `${String(c.row.description)} - ${result.rebuilt ? "replaced by the edited approval" : "the approval is no longer marked treated"}`,
          }).catch((err) => reportServerError("Insurance treatment removal audit failed:", err)),
        ),
      );
    }
    if (result.payments) {
      const what = result.what;
      await Promise.all(
        result.payments.map((p) =>
          recordMoneyChange({
            entry: { clinicId, action: "create", collection: "ledger", documentId: p.id, after: p.row, actor, via: what === "share" ? "insurance/claims:collect-share" : "insurance/claims:insurer-paid" },
            action: "Payment Received",
            details: `${p.row.paid} EGP ${what === "share" ? "patient share" : "from the insurer"} - ${String(p.row.description)}`,
          }).catch((err) => reportServerError("Insurance payment audit failed:", err)),
        ),
      );
      for (const p of result.payments) void afterLedgerCreate(clinicId, p.row, actor);
      return NextResponse.json({ ok: true, payments: result.payments.map((p) => p.id), ...movedAnswer });
    }
    if (result.collected) {
      // The same trail a manual income row leaves: the money audit, the activity log, the owner's alerts.
      const c = result.collected;
      await recordMoneyChange({
        entry: { clinicId, action: "create", collection: "ledger", documentId: c.ledgerId, after: c.row, actor, via: "insurance/claims:collect-share" },
        action: "Finance Entry Created",
        details: `INCOME ${c.amount} EGP - ${String(c.row.description)}`,
      }).catch((err) => reportServerError("Insurance share audit failed:", err));
      void afterLedgerCreate(clinicId, c.row, actor);
      return NextResponse.json({ ok: true, shareCollected: { ledgerId: c.ledgerId, amount: c.amount }, ...movedAnswer });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    reportServerError("Insurance claim edit failed:", error);
    return fail(500, "Saving the change failed. Please try again.");
  }
}
