/**
 * Client-side calls to the routes that own money.
 *
 * Every screen used to write to Firestore directly. They now post here, and firestore.rules denies
 * them the collections, so the permission checks and the transaction boundaries in those routes
 * are the only path — not merely the intended one.
 *
 * Reads are untouched: `onSnapshot` on `ledger` and `clinical_notes` still works exactly as
 * before, so the live screens stay live. Only writes moved.
 *
 * Errors come back as thrown `MoneyApiError` with the server's own message, so a caller can show
 * the user what actually happened ("2 payments have been recorded against this") instead of a
 * generic failure. `reason` carries the machine-readable code where there is one, which is what
 * lets a caller offer the right next step rather than just reporting a refusal.
 */

import { auth } from "@/lib/firebase";
import { CLINIC_INACTIVE_CODE } from "@/lib/clinicStatus";
import { OVER_ALLOCATION_CODE } from "@/lib/paymentAllocation";
import { currentClinicId } from "@/lib/db-utils";
import type { ReceiptScan } from "@/lib/receiptScan";
import { currentBranchId, withBranch } from "@/lib/branchScope";
import { askConfirm, inLanguage, tellPerson } from "@/lib/confirmBridge";
import { movedRowText } from "@/lib/dayCloseText";

/**
 * The warning an Owner or Admin reads before changing a treatment that is on a company sheet
 * already sent (the server answers 409 `sheet_sent_confirm`; see lib/server/companySheetLock).
 */
/** "2026-11" as the words a person reads: November 2026 / نوفمبر ٢٠٢٦. */
function monthWords(month: string, locale: string): string {
  if (!/^\d{4}-\d{2}$/.test(month)) return month;
  return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
}

export function sentSheetWarning(month: string): { en: string; ar: string } {
  const en = monthWords(month, "en-US");
  const ar = monthWords(month, "ar-EG");
  return {
    en: `This treatment is on the ${en} company sheet, which was already sent. If you change it, that sheet changes too: what it shows and its total will no longer match what the company received, and the company is not told. Change it anyway?`,
    ar: `العلاج ده في تقفيلة ${ar} اللي اتبعتت للشركة. لو غيّرته، التقفيلة دي هتتغيّر معاه: اللي مكتوب فيها وإجماليها مش هيبقوا زي اللي الشركة استلمته، والشركة مش هتعرف. تغيّره برضه؟`,
  };
}
export const SENT_SHEET_CONFIRM = {
  en: { title: "Already sent to the company", confirmLabel: "Change it anyway", tone: "danger" as const },
  ar: { title: "اتبعتت للشركة خلاص", confirmLabel: "غيّره برضه", tone: "danger" as const },
};

/**
 * The same warning for an insurance approval (MetLife / NextCare / AXA) already sent: its teeth
 * are printed on the sheet the company holds. Shared by the Insurance page's teeth box and the
 * patient's file (the server answers 409 `approval_sent_confirm` to an Owner or Admin).
 */
export const SENT_APPROVAL_TEETH_WARNING = {
  en: "This approval was already sent to the company, with these teeth printed on its sheet. If you change them, the sheet will no longer match what the company received, and the company is not told. Change the teeth anyway?",
  ar: "الموافقة دي اتبعتت للشركة، والأسنان دي مكتوبة في تقفيلتها. لو غيّرتها، التقفيلة مش هتبقى زي اللي الشركة استلمته، والشركة مش هتعرف. تغيّر الأسنان برضه؟",
};
export const SENT_APPROVAL_TEETH_REFUSED = {
  en: "This approval was already sent to the company. Only the owner or an admin can change its teeth.",
  ar: "الموافقة دي اتبعتت للشركة. المالك أو المدير بس اللي يقدر يغيّر أسنانها.",
};

export class MoneyApiError extends Error {
  status: number;
  reason?: string;
  blockingPaymentIds?: string[];
  /** How much was still owed on the treatment, when the refusal was an over-allocation. */
  remaining?: number;
  /** How far past the charge the attempted payment would have gone. */
  excess?: number;

  constructor(message: string, status: number, reason?: string, blockingPaymentIds?: string[]) {
    super(message);
    this.name = "MoneyApiError";
    this.status = status;
    this.reason = reason;
    this.blockingPaymentIds = blockingPaymentIds;
  }
}

/**
 * True when the server refused because the payment would settle more than the treatment is worth.
 *
 * The error carries `remaining`, so a screen can offer the right next step — record what is
 * actually owed and take the rest on account — instead of just repeating the refusal.
 */
export function isOverAllocationError(error: unknown): error is MoneyApiError {
  return error instanceof MoneyApiError && error.reason === OVER_ALLOCATION_CODE;
}

/** True when the server refused because money has already been collected. */
export function isHasPaymentsError(error: unknown): error is MoneyApiError {
  return error instanceof MoneyApiError && error.reason === "HAS_PAYMENTS";
}

/**
 * True when the server refused because the clinic's subscription has lapsed, rather than because
 * this person lacks a permission. Both are 403s and, until this existed, both reached the user as
 * the same shrug. They need different words: one is "ask your admin", the other is "we need to
 * renew", and a receptionist who is told the wrong one will go and bother the wrong person.
 */
export function isClinicInactiveError(error: unknown): error is MoneyApiError {
  return error instanceof MoneyApiError && error.reason === CLINIC_INACTIVE_CODE;
}

async function authHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new MoneyApiError("You are signed out. Sign in and try again.", 401);
  const token = await user.getIdToken();
  return { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
}

/** The same call for the other money routes' client wrappers (lib/orthoApi): clinic, branch, auth and errors handled alike. */
export async function postMoney<T = Record<string, unknown>>(path: string, body: Record<string, unknown>): Promise<T> {
  return post<T>(path, body);
}

/** `quiet`: the caller says "sent to the owner" itself (a loop over several charges says it once). */
type PostOptions = { quiet?: boolean };

async function post<T = Record<string, unknown>>(path: string, body: Record<string, unknown>, options: PostOptions = {}): Promise<T> {
  /**
   * Which clinic this write belongs to, attached here rather than at each call site.
   *
   * The routes fall back to `resolveUserClinicId(uid, null)` when the body names no clinic — which
   * is the caller's `defaultClinicId`, or whichever key `Object.keys(clinicRoles)[0]` happens to
   * return. Six of the seven write paths never sent one. So somebody working at a second clinic
   * logged a procedure and it was priced against the FIRST clinic's price list, attributed to the
   * first clinic's staff, and written into the first clinic's records — with the only visible
   * symptom being "Choose the dentist who performed this treatment", because the dentist on screen
   * belonged to the clinic they were actually looking at.
   *
   * Attached once, here, for the same reason the auth token is: a value every request needs and
   * no request should have to remember. An explicit `clinicId` in the body still wins, so the
   * superadmin panel and anything else acting on another clinic is unaffected.
   */
  const clinicId = body.clinicId ?? currentClinicId();
  // The branch on screen rides along the same way (see withBranch for the one rule).

  const response = await fetch(path, {
    method: "POST",
    headers: await authHeaders(),
    body: JSON.stringify(withBranch({ ...body, ...(clinicId ? { clinicId } : {}) }, currentBranchId())),
  });

  let payload: Record<string, unknown> = {};
  try {
    payload = await response.json();
  } catch {
    // A route that died before writing JSON — the status is all we have to go on.
  }

  // A treatment on a sent company sheet: an Owner or Admin is asked once, then the same call goes
  // again with their yes. Staff never get here — the server answers them with a plain refusal.
  if (response.status === 409 && payload.reason === "sheet_sent_confirm" && body.confirmSentSheet !== true) {
    const yes = await askConfirm(sentSheetWarning(typeof payload.month === "string" ? payload.month : ""), SENT_SHEET_CONFIRM);
    if (yes) return post<T>(path, { ...body, confirmSentSheet: true }, options);
    throw new MoneyApiError(inLanguage({ en: "Nothing was changed.", ar: "مفيش حاجة اتغيّرت." }), 409, "sheet_sent_cancelled");
  }
  // The teeth of an insurance approval already sent: the same question, the same second call.
  if (response.status === 409 && payload.reason === "approval_sent_confirm" && body.confirmSentApproval !== true) {
    const yes = await askConfirm(SENT_APPROVAL_TEETH_WARNING, SENT_SHEET_CONFIRM);
    if (yes) return post<T>(path, { ...body, confirmSentApproval: true }, options);
    throw new MoneyApiError(inLanguage({ en: "Nothing was changed.", ar: "مفيش حاجة اتغيّرت." }), 409, "approval_sent_cancelled");
  }

  if (!response.ok || payload.ok === false) {
    const sheetSent =
      payload.reason === "approval_sent"
        ? inLanguage(SENT_APPROVAL_TEETH_REFUSED)
        : payload.reason === "sheet_sent"
        ? inLanguage({
            en: `This treatment is on the ${monthWords(String(payload.month || ""), "en-US")} company sheet, which was already sent. Only the owner or an admin can change it.`,
            ar: `العلاج ده في تقفيلة ${monthWords(String(payload.month || ""), "ar-EG")} اللي اتبعتت للشركة. المالك أو المدير بس اللي يقدر يغيّره.`,
          })
        : null;
    const error = new MoneyApiError(
      sheetSent ?? (typeof payload.error === "string" ? payload.error : "Something went wrong. Nothing was changed."),
      response.status,
      typeof payload.reason === "string" ? payload.reason : undefined,
      Array.isArray(payload.blockingPaymentIds) ? (payload.blockingPaymentIds as string[]) : undefined
    );
    if (typeof payload.remaining === "number") error.remaining = payload.remaining;
    if (typeof payload.excess === "number") error.excess = payload.excess;
    throw error;
  }

  // A discount above this person's limit (W7): the treatment saved without the extra discount and
  // the owner was asked. Said here, once, for every screen that saves a treatment or a charge.
  if (payload.discountRequested === true && !options.quiet) tellPerson(DISCOUNT_REQUESTED_TOAST, "info");

  return payload as T;
}

/**
 * The Owner or an Admin answers a discount request (W7). Approve applies the asked discount to the
 * charge's current list price on the server; decline leaves the charge as saved.
 */
export function decideDiscount(clinicId: string | null | undefined, requestId: string, decision: "approve" | "decline") {
  return post<{ status: string }>("/api/discounts/decide", { requestId, decision, ...(clinicId ? { clinicId } : {}) });
}

export const DISCOUNT_REQUESTED_TOAST = {
  en: "Saved without the extra discount — sent to the owner for approval.",
  ar: "اتحفظ من غير الخصم الزيادة — اتبعت للمالك يوافق عليه.",
};

async function get<T = Record<string, unknown>>(path: string): Promise<T> {
  const response = await fetch(path, { headers: await authHeaders() });
  let payload: Record<string, unknown> = {};
  try {
    payload = await response.json();
  } catch {
    /* see above */
  }
  if (!response.ok || payload.ok === false) {
    throw new MoneyApiError(
      typeof payload.error === "string" ? payload.error : "Could not load that.",
      response.status,
      typeof payload.reason === "string" ? payload.reason : undefined
    );
  }
  return payload as T;
}

// --- ledger -------------------------------------------------------------------------------------

export type CreatePaymentArgs = {
  patientId: string;
  patientName?: string | null;
  amount: number;
  method?: string;
  description?: string;
  /** The charge being settled. Omit for a payment on account. */
  procedureId?: string | null;
  date?: string;
  category?: string;
  clinicId?: string | null;
  /** Which branch the money belongs to. Only pass a real id; omitted, the on-screen branch rides along. */
  branchId?: string;
  /**
   * ONE payment over several services (lib/paymentSplit): each service's share, plus at most one
   * part with procedureId null for money on account. Shares add up to `amount`. The server writes
   * one row per part under ONE receipt number. Omit for a payment on one service or on account.
   */
  allocations?: { procedureId: string | null; amount: number }[];
};

/**
 * Record a payment. The dentist, the lab fee and the commission are all resolved server-side from
 * the procedure being settled — the caller does not (and must not) work them out.
 */
export function createPayment(
  args: CreatePaymentArgs,
): Promise<{ id: string; receiptNumber?: string; ids?: string[]; receiptGroupId?: string } & PlacedOn> {
  return post("/api/finance/ledger", { action: "create-payment", ...args });
}

/**
 * Where a new row landed, when Close the day moved it: `date` is the day it was stored on and
 * `movedFromClosedDay` the closed day it was meant for. Both absent = stored on the day sent.
 */
export type PlacedOn = { date?: string; movedFromClosedDay?: string };

/**
 * Tell the person, in their language, when a new row went to another day's sheet: which closed day
 * it was meant for and which day it was saved on (never assumed to be "today" and "tomorrow").
 */
export function tellIfMovedToNextDay(result: PlacedOn | null | undefined): void {
  if (result?.movedFromClosedDay) tellPerson(movedRowText(result.movedFromClosedDay, result.date), "info");
}

export type CreateEntryArgs = {
  type: "income" | "expense";
  amount: number;
  description: string;
  category?: string;
  date?: string;
  method?: string;
  isRecurring?: boolean;
  clinicId?: string | null;
  /** Which branch the money belongs to. Only pass a real id; omitted, the on-screen branch rides along. */
  branchId?: string;
};

/** Clinic income or overhead — money that belongs to no patient. */
export function createLedgerEntry(args: CreateEntryArgs): Promise<{ id: string } & PlacedOn> {
  return post("/api/finance/ledger", { action: "create-entry", ...args });
}

// --- close the day ------------------------------------------------------------------------------

/** The day's cash by way of paying, and what the drawer should hold (route: cashSummary). */
export type DayCashSummary = { cashIn: number; cashOut: number; cardIn: number; instapayIn: number; expectedCash: number };

/** A closed (or reopened) day, as the route stores it. */
export type DayClosureView = {
  date: string;
  branchId: string | null;
  status: "closed" | "reopened";
  expectedCash: number;
  countedCash: number;
  difference: number;
  reason?: string;
  closedByName: string;
  closedAtMs: number;
  reopenedByName?: string;
  reopenedAtMs?: number;
};

export type DayCloseStatus = {
  enabled: boolean;
  closingTime: string;
  /** The day asked about; with no date sent, the clinic's money day now. */
  date: string;
  branchId: string | null;
  closure: DayClosureView | null;
  summary: DayCashSummary;
};

/**
 * Close the day. Always for the clinic on screen (post adds it) and the branch given — the branch
 * on screen, passed by the caller so a branch switch asks again.
 */
function dayClose<T>(action: string, body: Record<string, unknown>, branchId: string): Promise<T> {
  return post<T>("/api/finance/day-close", { action, ...body, ...(branchId ? { branchId } : {}) });
}

export function dayCloseStatus(branchId: string, date?: string): Promise<DayCloseStatus> {
  return dayClose("status", date ? { date } : {}, branchId);
}

/**
 * `expectedCash` is the should-be the screen showed: when money moved meanwhile the route answers
 * 409 "numbers-changed". `alertSent` says whether the Owner's summary actually went out.
 */
export function closeTheDay(args: {
  branchId: string;
  date: string;
  countedCash: number;
  expectedCash: number;
  reason?: string;
  notes?: Record<string, number>;
}): Promise<{ closure: DayClosureView; alertSent?: boolean }> {
  const { branchId, ...rest } = args;
  return dayClose("close", rest, branchId);
}

/** Owner only. */
export function reopenTheDay(branchId: string, date: string): Promise<Record<string, never>> {
  return dayClose("reopen", { date }, branchId);
}

/** Owner only. The switch and the closing time ("HH:MM"); no branch involved. */
export function saveDayCloseSettings(enabled: boolean, closingTime: string): Promise<{ enabled: boolean; closingTime: string }> {
  return post("/api/finance/day-close", { action: "save-settings", enabled, closingTime });
}

/** Ask the AI to read an uploaded receipt. Writes no money; the answer fills the review sheet. */
export function scanReceipt(args: { receiptId: string; path: string; language: "ar" | "en" }): Promise<{ scan: ReceiptScan; credits: number }> {
  return post("/api/ai/receipt-scan", args);
}

export type CreateReceiptEntriesArgs = {
  receiptId: string;
  receiptPath: string;
  receiptImageUrl: string;
  date: string;
  method?: string;
  lines: Array<{ category: string; description: string; amount: number }>;
  /** Which branch the money belongs to. Only pass a real id; omitted, the on-screen branch rides along. */
  branchId?: string;
};

/** A checked receipt, saved as one expense per category in a single all-or-nothing write. */
export function createReceiptEntries(args: CreateReceiptEntriesArgs): Promise<{ ids: string[]; total: number }> {
  return post("/api/finance/ledger", { action: "create-receipt-entries", ...args });
}

/**
 * Edit a payment, or a clinic income/expense line. Treatment charges go through updateProcedure.
 *
 * `patch.procedureId` moves a payment to a different treatment of the same patient, or to no
 * treatment at all (`null`) — the repair for money recorded against the wrong charge. The server
 * re-derives the dentist, the lab fee and the commission on both the old charge and the new one,
 * so this is not the same as deleting the row and re-entering it: the payment keeps its date, its
 * method, who collected it, and its place in the audit trail.
 */
export function updateLedgerRow(id: string, patch: Record<string, unknown>, clinicId?: string | null, options: PostOptions = {}) {
  return post<{ id: string; discountRequested?: true; discountRequestId?: string }>("/api/finance/ledger", { action: "update", id, patch, clinicId }, options);
}

/** "Sent to the owner" said once, after a loop of quiet saves (see post's `quiet`). */
export function tellDiscountRequested(): void {
  tellPerson(DISCOUNT_REQUESTED_TOAST, "info");
}

/** Throws MoneyApiError with reason "HAS_PAYMENTS" when money has been collected against it. */
export function deleteLedgerRow(id: string, clinicId?: string | null) {
  return post<{ deleted: Array<{ collection: string; id: string }> }>("/api/finance/ledger", {
    action: "delete",
    id,
    clinicId,
  });
}

/**
 * Record that an insurance company paid what it owes on these treatments (one, or many at once).
 *
 * Each takes exactly what is still unpaid on it. The payment lands on the TREATMENT's own branch and
 * is numbered from that branch's counter: the branch on screen rides along through `post()` like
 * every write, but this action ignores it, because one company pays for both branches at once.
 * Throws MoneyApiError with reason "NOTHING_TO_DO" (409) when every row is already settled.
 */
export function collectFromInsurer(args: {
  payerId: string;
  chargeIds: string[];
  clinicId?: string | null;
}): Promise<{ ok: true; paid: number; count: number; receiptNumbers: string[] } & PlacedOn> {
  return post("/api/finance/ledger", { action: "insurer-collect", payerId: args.payerId, chargeIds: args.chargeIds, clinicId: args.clinicId });
}

/**
 * Override a payment's commission split by hand.
 *
 * The server stamps the row as manually set, which is what stops a later repair pass from
 * "correcting" a deliberate decision back to the dentist's standing rate.
 */
export function setPaymentCommission(id: string, commissionPercentage: number, clinicId?: string | null) {
  return post("/api/finance/ledger", { action: "set-commission", id, commissionPercentage, clinicId });
}

/** What the owner paid a staff member (a payout, cash out through the ledger) or held back (a deduction). */
export type StaffSettlementDraft = { kind: "payout" | "deduction"; amount: number; date: string; note: string; method?: string; branchId?: string };

export function createStaffSettlement(staffId: string, draft: StaffSettlementDraft, clinicId?: string | null) {
  return post<{ ok: true; id: string; ledgerId: string | null }>("/api/staff/settlements", { action: "create", staffId, ...draft, clinicId });
}

export function updateStaffSettlement(id: string, patch: Partial<Omit<StaffSettlementDraft, "kind">>, clinicId?: string | null) {
  return post("/api/staff/settlements", { action: "update", id, ...patch, clinicId });
}

export function deleteStaffSettlement(id: string, clinicId?: string | null) {
  return post("/api/staff/settlements", { action: "delete", id, clinicId });
}

/** Turn "Paid daily" on or off for one dentist (lib/dailyPay.ts). */
export function setStaffPaidDaily(staffId: string, paidDaily: boolean, clinicId?: string | null) {
  return post<{ ok: true; paidDaily: boolean; paidDailyFrom: string | null }>("/api/staff/daily-pay", { staffId, paidDaily, clinicId });
}

/**
 * Correct what a treatment was charged for its lab work, from what the lab actually agreed.
 *
 * The price list's estimate is what came off the top when the treatment was saved. This replaces
 * it and rebalances every payment already recorded against the charge, so the dentist's commission
 * and the clinic's profit reflect the real cost rather than a guess. Audited, because it changes a
 * figure a dentist may already have seen.
 */
export function setProcedureLabFee(
  id: string,
  labFee: number,
  reason?: string,
  clinicId?: string | null
): Promise<{ id: string; previousLabFee: number; labFee: number }> {
  return post("/api/finance/ledger", { action: "set-lab-fee", id, labFee, reason, clinicId });
}

// --- clinical procedures -------------------------------------------------------------------------

export type ProcedureWriteArgs = {
  patientId: string;
  appointmentId?: string | null;
  /** Procedure names. The first governs the billing rule when they differ. */
  procedures: string[];
  selectedTeeth: string[];
  /** Free-text tooth label, used only when no teeth are selected on the chart. */
  tooth?: string;
  /** A hand-typed unit cost. Leave null to price from the catalogue. */
  unitCost?: number | null;
  /** Manual override of the per_tooth / flat / per_arch rule. */
  pricingMode?: string | null;
  /**
   * The treating dentist. Empty or null is a General treatment — one the clinic did rather than a
   * person. It is charged normally and simply earns nobody a commission.
   */
  doctorId: string | null;
  status?: "Planned" | "Ongoing" | "Completed";
  note?: string;
  date?: string;
  addToLedger?: boolean;
  /**
   * Which price list to charge from — and therefore who is paying, since an insurer IS its list.
   *
   * Optional because most callers spread a discount payload that already carries it. Named here
   * so the quick-add on the appointment panel can send it on its own: that caller sent nothing,
   * the server fell back to the clinic default, and every treatment recorded from the front desk
   * was charged at clinic rates and counted as private revenue.
   */
  priceListId?: string | null;
  /** Who pays for this treatment: a payer id from Settings → Payers. Absent = the list's owner, else Private. */
  payerId?: string | null;
  clinicId?: string | null;
  /** Which branch the charge belongs to. Only pass a real id; omitted, the on-screen branch rides along. */
  branchId?: string;
  /**
   * Create only: a key unique to this one treatment, for a request that may be sent again (a
   * staged treatment riding a save of its visit). The server writes the first and answers every
   * repeat with what it already wrote. Leave it out for an ordinary add — two real fillings are two adds.
   */
  requestKey?: string;
};

export type ProcedureWriteResult = {
  noteId: string;
  ledgerId: string | null;
  cost: number;
  /** W7: the discount was above this person's limit; the treatment saved without it and a request went to the owner. */
  discountRequested?: true;
  discountRequestId?: string;
  /** The same save sent again (a request key already used): nothing new was written. */
  repeat?: true;
};

export function createProcedure(args: ProcedureWriteArgs): Promise<ProcedureWriteResult> {
  return post("/api/clinical/procedures", { action: "create", ...args });
}

export function updateProcedure(noteId: string, args: ProcedureWriteArgs): Promise<ProcedureWriteResult> {
  return post("/api/clinical/procedures", { action: "update", noteId, ...args });
}

/**
 * Save a treatment an insurance approval wrote. Only what the clinical editor may change on it is
 * sent — the state, the dentist, the free-text note, and the teeth only when the chart actually
 * changed them; the server treats every field it is not sent as unchanged, so nothing derived on
 * screen (a price list, a re-parsed tooth string) can read as an edit to the approval's service
 * or money. New teeth are written to the approval's line too, which the monthly sheet prints.
 */
export function updateApprovalProcedure(
  noteId: string,
  args: { patientId: string; appointmentId?: string | null; status: "Planned" | "Ongoing" | "Completed"; doctorId: string | null; note: string; selectedTeeth?: string[] }
): Promise<ProcedureWriteResult> {
  return post("/api/clinical/procedures", { action: "update", noteId, ...args });
}

/** Change only where a treatment stands; its price, dentist and charge are not touched. */
export function setProcedureStatus(noteId: string, status: "Planned" | "Ongoing" | "Completed") {
  return post<{ noteId: string; status: string }>("/api/clinical/procedures", { action: "status", noteId, status });
}

export function deleteProcedure(noteId: string, clinicId?: string | null) {
  return post<{ deleted: Array<{ collection: string; id: string }> }>("/api/clinical/procedures", {
    action: "delete",
    noteId,
    clinicId,
  });
}

/** Re-file a treatment under another visit; its charge follows, keeping the dates in step. */
export function moveProcedure(noteId: string, targetAppointmentId: string, clinicId?: string | null) {
  return post("/api/clinical/procedures", { action: "move", noteId, targetAppointmentId, clinicId });
}

/** Attach already-uploaded photos to a treatment (see lib/notePhotos). */
export function addProcedurePhotos(noteId: string, photos: Array<{ url: string; path: string }>) {
  return post("/api/clinical/procedures", { action: "photos", noteId, add: photos });
}

/** Take one photo off a treatment. The file itself stays in Storage. */
export function removeProcedurePhoto(noteId: string, path: string) {
  return post("/api/clinical/procedures", { action: "photos", noteId, removePath: path });
}

// --- plan jobs (dentist web part 8) ---------------------------------------------------------------

/** A v2 plan line, as the procedures route names it. `visit` is 1-based. */
export type PlanJobRef = { planId: string; optionId: string; lineId: string; visit: number };

/**
 * Charge (status Planned) or Start (status Ongoing) a plan job's FIRST visit. The server prices it
 * from the stored plan line and charges it once: a second press answers `repeat: true` with the
 * same note; a job whose first visit another note already holds answers 409 `alreadyCharged`.
 */
export async function chargePlanJob(args: {
  patientId: string;
  plan: PlanJobRef;
  status: "Planned" | "Ongoing";
  date?: string;
  note?: string;
  /** Today's booking of this job (part 9): the note goes on that visit. Absent = none, as before. */
  appointmentId?: string;
}): Promise<ProcedureWriteResult & { repeat?: true }> {
  // Another line of the same plan charged at the same moment moves the plan-discount shares; the
  // server refuses rather than over-share (`planShareMoved`). Pressing again prices it afresh.
  for (let tries = 0; ; tries++) {
    try {
      return await chargePlanJobOnce(args);
    } catch (e) {
      if (!(e instanceof MoneyApiError) || e.reason !== "planShareMoved" || tries >= 2) throw e;
    }
  }
}

function chargePlanJobOnce(args: Parameters<typeof chargePlanJob>[0]): Promise<ProcedureWriteResult & { repeat?: true }> {
  return post("/api/clinical/procedures", {
    action: "create",
    patientId: args.patientId,
    // Replaced on the server by the stored plan line; sent so the request reads as any create.
    procedures: ["plan"],
    selectedTeeth: [],
    doctorId: null,
    status: args.status,
    ...(args.date ? { date: args.date } : {}),
    ...(args.note ? { note: args.note } : {}),
    ...(args.appointmentId ? { appointmentId: args.appointmentId } : {}),
    plan: { ...args.plan, visit: 1 },
  });
}

/**
 * Start a plan job's next visit (2, 3…) from the previous visit's note, at no cost. Once per visit.
 * `targetAppointmentId` (part 9): today's booking of that visit, so the note lands on it.
 */
export function continuePlanJob(fromNoteId: string, plan: PlanJobRef, targetAppointmentId?: string) {
  return post<{ noteId: string; repeat?: true }>("/api/clinical/procedures", {
    action: "continue",
    noteId: fromNoteId,
    ...(targetAppointmentId ? { targetAppointmentId } : {}),
    plan,
    requestKey: `pv_${plan.planId}_${plan.lineId}_${plan.visit}`.slice(0, 100),
  });
}

/**
 * A plan job's visit moved on from the Plan tab (Start → In progress, Complete → Done). `fromPlan`
 * makes the server refuse a move backwards (`planStatusBack`): a Start pressed on a screen that had
 * not caught up never takes a Completed visit back to In progress.
 */
export function setPlanJobStatus(noteId: string, status: "Ongoing" | "Completed") {
  return post<{ noteId: string; status: string }>("/api/clinical/procedures", { action: "status", noteId, status, fromPlan: true });
}

/**
 * Cancel a plan job on the server, in one go: refused with the owner's words when it has a payment
 * or a visit done; otherwise its notes and charge are deleted and that one line is marked cancelled.
 */
export function cancelPlanJob(args: { patientId: string; plan: Omit<PlanJobRef, "visit"> }) {
  return post<{ cancelled: true; repeat?: true; deleted: Array<{ collection: string; id: string }> }>("/api/clinical/procedures", {
    action: "cancel-plan-job",
    patientId: args.patientId,
    plan: { ...args.plan, visit: 1 },
  });
}

/** "It's in Plan X — mark it done there?" → yes: link a saved treatment to its plan line. Never charges. */
export function linkProcedureToPlan(noteId: string, plan: Omit<PlanJobRef, "visit">) {
  return post<{ noteId: string; linked: true }>("/api/clinical/procedures", {
    action: "update",
    noteId,
    linkPlan: { ...plan, visit: 1 },
  });
}

/** Carry a treatment into a later visit at no extra charge. */
export function continueProcedure(noteId: string, targetAppointmentId: string, clinicId?: string | null) {
  return post<{ noteId: string }>("/api/clinical/procedures", {
    action: "continue",
    noteId,
    targetAppointmentId,
    clinicId,
  });
}

// --- appointment deletion --------------------------------------------------------------------------

export type VisitService = {
  noteId: string;
  name: string;
  tooth: string;
  cost: number;
  paid: number;
  status: string;
};

export type DeletePreview = {
  services: VisitService[];
  hasPayments: boolean;
  paymentCount: number;
};

/** What deleting this appointment would affect, so the screen can ask before doing it. */
export function previewAppointmentDelete(appointmentId: string, clinicId?: string | null): Promise<DeletePreview> {
  const params = new URLSearchParams({ appointmentId });
  // Same rule as the writes: default to the clinic on screen. A preview naming the wrong tenant
  // would describe an appointment that is not the one about to be deleted.
  const resolved = clinicId ?? currentClinicId();
  if (resolved) params.set("clinicId", resolved);
  return get(`/api/appointments/delete?${params.toString()}`);
}

export type DeleteAppointmentResult = {
  servicesAction: "keep" | "delete";
  deletedNotes: number;
  detachedNotes: number;
  deletedLedgerRows: number;
};

/**
 * Delete an appointment.
 *
 * `servicesAction` is required rather than defaulted, so no caller can delete a visit's treatments
 * without having decided to. "keep" detaches them into the patient's general history.
 */
export function deleteAppointment(
  appointmentId: string,
  servicesAction: "keep" | "delete",
  clinicId?: string | null
): Promise<DeleteAppointmentResult> {
  return post("/api/appointments/delete", { appointmentId, servicesAction, clinicId });
}
