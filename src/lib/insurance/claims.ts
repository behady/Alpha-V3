/**
 * The insurance claim record: one document per insurer approval, in
 * `clinics/{clinicId}/insurance_claims/{claimId}`.
 *
 * The id is the approval number itself (`metlife_d6000001`), so the same paper can never be saved
 * twice — from two tabs, or by two receptionists — and a re-read of a saved paper finds its claim.
 *
 * Pure: no Firestore, no SDK. The claims route (`/api/insurance/claims`) builds the record here and
 * adds the stamps (`createdAt`, `updatedAt`, `sentAt`, who) itself.
 */

import { normalizeMetlife, type MetlifeExtraction, type MetlifeHeader, type MetlifeLine } from "./metlife";
import { normalizeNextcare, sheetTeethOf } from "./nextcare";
import { normalizeAxa } from "./axa";
import { commissionRateFor, isInsurerFormat, type CommissionRates, type InsurerFormat, type Payer } from "@/lib/payers";
import { readInsurance, writeInsurance, type PatientInsuranceEntry } from "../patientInsurance";
import { patientPortion, type InsurerRowLite } from "../ledgerInsurer";

export const CLAIMS_COLLECTION = "insurance_claims";
export const DOCS_COLLECTION = "insurance_docs";
export const WORDING_DOC = "insurance_wording";

export type ClaimStatus = "approved" | "treated" | "sent" | "cancelled";
export const CLAIM_STATUSES: readonly ClaimStatus[] = ["approved", "treated", "sent", "cancelled"];

/**
 * The paper's header fields that live in `metlife` on the claim; the rest sit on the claim itself.
 * The field is named for the first format; a NextCare claim keeps its header there too (see
 * lib/insurance/nextcare.ts for how NextCare's paper maps onto these fields).
 */
export type ClaimMetlife = Omit<MetlifeHeader, "approvalNumber" | "approvalDate" | "paperPatientName" | "confidence">;

export type InsuranceClaim = {
  id: string;
  payerId: string;
  /** Which paper this was read from; it decides the reader, the checks and the monthly sheet. */
  insurer: InsurerFormat;
  approvalNumber: string;
  approvalDate: string;
  status: ClaimStatus;
  treatedDate: string | null;
  /** The branch the claim's treatment rows were written for; absent on claims from before branches. */
  branchId?: string;
  patientId: string;
  patientName: string;
  paperPatientName: string;
  metlife: ClaimMetlife;
  lines: MetlifeLine[];
  totals: { requested: number; approved: number; patientShare: number };
  doc: { path: string; contentType: string; bytes: number; pages: number | null };
  /**
   * Who did each service line, keyed by the line's index, with the rate and share stamped at
   * assignment time — a payroll figure that moved when a setting changed is a figure nobody
   * can sign. Lines with no entry are unassigned. Never printed on the insurer's sheet.
   */
  dentists: Record<number, LineDentist>;
  /**
   * Where each service line stands, keyed by the line's index, as the clinical editor words it.
   * A line with no entry is `Completed` (`lineStatusOf`), so a claim saved before states existed
   * reads exactly as it did. Only Completed lines go on the insurer's sheet and into payroll.
   */
  lineStatus: Record<number, LineStatus>;
  /** The patient's share, once the desk took it as cash; null until then. */
  shareCollected: ShareCollected | null;
  /**
   * The treatment rows this approval wrote into the patient's file, keyed by line index: the
   * clinical note and its ledger charge. Lines the insurer rejected outright (nothing approved,
   * no patient share) have no row.
   */
  ledgerIds: Record<number, LineLedger>;
  /** Stamped when the insurer's payment was recorded against those rows; null until then. */
  insurerPaid: InsurerPaid | null;
  /**
   * The day each service was done (`yyyy-mm-dd`), keyed by the line's index. It decides the month
   * the dentist's share lands in and, through the last one, the month the approval is billed in.
   * A line with no entry reads as the approval's treated date (`lineDateOf`), so a claim saved
   * before per-service dates existed reads exactly as it did.
   */
  lineDates: Record<number, string>;
  /**
   * Services deleted from the approval because the patient will not come back for them. The line
   * stays in `lines` (the paper is a record) but prints nowhere, earns nothing and has no row.
   */
  removedLines: Record<number, RemovedLine>;
  /**
   * The day the approval's last service was done, once nothing on it is left open; null until then.
   * Derived by the server on every write (`billingFields`) so a screen can query by it — never sent
   * by a client.
   */
  finishedDate: string | null;
  /** `yyyy-mm` of every month a service on this approval was done in. Server-derived, like `finishedDate`. */
  workMonths: string[];
  /**
   * The month (`yyyy-mm`) the clinic picked for this approval's closing sheet, or null: it then
   * goes on the month it was finished. Only read when the page lists "by finish date".
   */
  sheetMonth: string | null;
  /**
   * Discounts the clinic gave on the PATIENT'S share of a line, keyed by the line's index. The
   * insurer's approved part is never touched: the company is billed exactly what it approved. A
   * line with no entry has no discount. Capped at the line's share whenever it is read.
   */
  shareDiscounts: Record<number, ShareDiscount>;
};

/** A discount on a line's patient share: how much, why, who, when. */
export type ShareDiscount = { amount: number; reason: string; by: string; at: string };

export type RemovedLine = { at: string; by: string };

/** A service line's state, in the clinical editor's own words (the note's `status`). */
export type LineStatus = "Completed" | "Planned" | "Ongoing";
export const LINE_STATUSES: readonly LineStatus[] = ["Completed", "Planned", "Ongoing"];

export type LineLedger = { ledgerId: string; noteId: string };
export type InsurerPaid = { date: string; amount: number };

export type LineDentist = {
  staffId: string;
  name: string;
  rate: number;
  share: number;
  /**
   * What the rate is applied to. Absent = the insurer's approved amount only (every entry stamped
   * before 2026-11-16). "charge" = the approved amount plus the patient's share, less any discount
   * on that share (the owner's rule from 2026-11-16, for dentists assigned from then on). Old
   * entries keep their own rule, so no figure already stamped ever moves.
   */
  basis?: "charge";
  /** Of the share, what the clinic has handed over / held back — stamped by the staff settlements sync. */
  paid?: number;
  deducted?: number;
};
export type ShareCollected = { ledgerId: string; amount: number; date: string };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function isClaimStatus(v: unknown): v is ClaimStatus {
  return typeof v === "string" && (CLAIM_STATUSES as readonly string[]).includes(v);
}

/** A real `yyyy-mm-dd` calendar day? */
export function isIsoDate(v: unknown): v is string {
  if (typeof v !== "string" || !ISO_DATE.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** `("metlife", " D-6000001 ")` → `metlife_d6000001`: lower-case, non-alphanumerics stripped. */
export function claimDocId(insurer: string, approvalNumber: string): string {
  const tidy = (s: string) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return `${tidy(insurer)}_${tidy(approvalNumber)}`;
}

/** What the statement adds up: the lines, never a printed total the model may have misread. */
export function claimTotals(lines: readonly MetlifeLine[]): InsuranceClaim["totals"] {
  const sum = (pick: (l: MetlifeLine) => number) => round2(lines.reduce((t, l) => t + pick(l), 0));
  return { requested: sum((l) => l.grossTotal), approved: sum((l) => l.approvedAmount), patientShare: sum((l) => l.patientShare) };
}

function trimmed(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** The paper's lone dash means "empty", as in the reader. */
const LONE_DASH = /^[-–—]$/;

function plain(v: unknown): string {
  const t = typeof v === "string" ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : "";
  return LONE_DASH.test(t) ? "" : t;
}

/**
 * The extraction the confirm card posts back, read again on the server.
 *
 * `normalizeMetlife` splits the printed "6481234567 - EXAMPLE TRAVEL" into number and employer, so on
 * an already-normalised extraction the employer (and the physician, from the provider line) would
 * come back empty, and a policy number typed with a dash in it would be cut in two. A header that
 * already carries `employer` (or `physician`) is in the split shape: its pair is taken as posted.
 * Everything else is `normalizeMetlife` unchanged, which is idempotent on its own output.
 */
export function normalizeConfirmed(raw: unknown, format: InsurerFormat = "metlife"): MetlifeExtraction {
  // NextCare's and AXA's normalisers are idempotent on their own output: no split shape to protect.
  if (format === "nextcare") return normalizeNextcare(raw);
  if (format === "axa") return normalizeAxa(raw);
  const x = normalizeMetlife(raw);
  const h = isRecord(raw) && isRecord(raw.header) ? raw.header : {};
  const header: MetlifeHeader = { ...x.header };
  if (typeof h.employer === "string") {
    header.policyNumber = plain(h.policyNumber);
    header.employer = plain(h.employer);
  }
  if (typeof h.physician === "string") {
    header.providerCode = plain(h.providerCode).toUpperCase();
    header.physician = plain(h.physician);
  }
  return { header, lines: x.lines };
}

/** Service lines read again with the format's own normaliser (NextCare keeps each line's teeth). */
export function normalizeLinesFor(format: InsurerFormat, lines: unknown[]): MetlifeLine[] {
  if (format === "nextcare") return normalizeNextcare({ lines }).lines;
  if (format === "axa") return normalizeAxa({ lines }).lines;
  return normalizeMetlife({ lines }).lines;
}

/** The header fields kept under `metlife`, in a fixed order. NextCare's own fields only when present (never `undefined`: Firestore refuses it). */
export function claimMetlifeFrom(h: MetlifeHeader): ClaimMetlife {
  return {
    ...(h.validUntil !== undefined ? { validUntil: h.validUntil } : {}),
    ...(h.insurerName !== undefined ? { insurerName: h.insurerName } : {}),
    ...(h.productName !== undefined ? { productName: h.productName } : {}),
    ...(h.memberCode !== undefined ? { memberCode: h.memberCode } : {}),
    ...(h.claimNumber !== undefined ? { claimNumber: h.claimNumber } : {}),
    ...(h.copayPercent !== undefined ? { copayPercent: h.copayPercent } : {}),
    ...(h.overLimit !== undefined ? { overLimit: h.overLimit } : {}),
    policyNumber: h.policyNumber,
    employer: h.employer,
    certificateNumber: h.certificateNumber,
    dependentCode: h.dependentCode,
    paperPatientNameAr: h.paperPatientNameAr,
    providerCode: h.providerCode,
    physician: h.physician,
    statusText: h.statusText,
    diagnosisCode: h.diagnosisCode,
    estimatedCost: h.estimatedCost,
    requestedTotal: h.requestedTotal,
    approvedTotal: h.approvedTotal,
    patientShareTotal: h.patientShareTotal,
    collectNote: h.collectNote,
    terminationDate: h.terminationDate,
    comment: h.comment,
  };
}

/**
 * The name an approval is listed and billed under: its Arabic name as the desk last corrected it
 * (the confirm card labels that box "printed on the statement"), else the patient file's name, else
 * the paper's Latin name. `patientName` alone is a copy of the file's name taken when the claim was
 * saved, so a correction made on the approval afterwards never reached it.
 */
export function claimStatementName(c: Pick<InsuranceClaim, "metlife" | "patientName" | "paperPatientName">): string {
  return (c.metlife.paperPatientNameAr ?? "").trim() || c.patientName || c.paperPatientName;
}

/**
 * The claim to store, from a confirmed extraction. The caller has already run the hard checks, so the
 * approval number and date are real; a missing date is stored as "" rather than invented.
 */
export function claimFromExtraction(args: {
  payerId: string;
  /** The paper's format; MetLife when not given (every claim saved before NextCare existed). */
  format?: InsurerFormat;
  extraction: MetlifeExtraction;
  patientId: string;
  patientName: string;
  status: ClaimStatus;
  treatedDate: string | null;
  doc: InsuranceClaim["doc"];
}): Omit<InsuranceClaim, "id"> {
  const h = args.extraction.header;
  const lines = args.extraction.lines.map((l) => ({ ...l }));
  return {
    payerId: args.payerId,
    insurer: args.format ?? "metlife",
    approvalNumber: h.approvalNumber,
    approvalDate: h.approvalDate ?? "",
    status: args.status,
    treatedDate: args.treatedDate,
    patientId: args.patientId,
    patientName: args.patientName,
    paperPatientName: h.paperPatientName,
    metlife: claimMetlifeFrom(h),
    lines,
    totals: claimTotals(lines),
    doc: {
      path: args.doc.path,
      contentType: args.doc.contentType,
      bytes: args.doc.bytes,
      pages: args.doc.pages,
    },
    dentists: {},
    lineStatus: {},
    shareCollected: null,
    ledgerIds: {},
    insurerPaid: null,
    lineDates: {},
    removedLines: {},
    finishedDate: null,
    workMonths: [],
    sheetMonth: null,
    shareDiscounts: {},
  };
}

function parseDoc(raw: unknown): InsuranceClaim["doc"] {
  const d = isRecord(raw) ? raw : {};
  const bytes = typeof d.bytes === "number" && Number.isFinite(d.bytes) && d.bytes >= 0 ? d.bytes : 0;
  const pages = typeof d.pages === "number" && Number.isFinite(d.pages) && d.pages > 0 ? d.pages : null;
  return { path: typeof d.path === "string" ? d.path : "", contentType: typeof d.contentType === "string" ? d.contentType : "", bytes, pages };
}

/**
 * A stored claim, or null when it is not one: an unknown status, no patient, no approval number, a
 * malformed date. Lines and the `metlife` header are read through the reader's own normaliser, so a
 * hand-edited document cannot smuggle in a string where a number belongs; totals are recomputed from
 * the lines.
 */
export function parseClaim(id: string, raw: unknown): InsuranceClaim | null {
  if (!id || !isRecord(raw)) return null;
  const r = raw;
  if (!isInsurerFormat(r.insurer)) return null;
  const insurer = r.insurer;
  if (!isClaimStatus(r.status)) return null;
  const payerId = trimmed(r.payerId);
  const patientId = trimmed(r.patientId);
  const approvalNumber = trimmed(r.approvalNumber);
  if (!payerId || !patientId || !approvalNumber) return null;
  const approvalDate = typeof r.approvalDate === "string" ? r.approvalDate : "";
  if (approvalDate !== "" && !isIsoDate(approvalDate)) return null;
  const treatedDate = r.treatedDate === null || r.treatedDate === undefined ? null : r.treatedDate;
  if (treatedDate !== null && !isIsoDate(treatedDate)) return null;
  if (!Array.isArray(r.lines) || !isRecord(r.metlife)) return null;

  const x = normalizeConfirmed({ header: r.metlife, lines: r.lines }, insurer);
  const removedLines = parseRemovedLines(r.removedLines, x.lines.length);
  return {
    id,
    payerId,
    insurer,
    approvalNumber,
    approvalDate,
    status: r.status,
    treatedDate,
    patientId,
    patientName: typeof r.patientName === "string" ? r.patientName : "",
    paperPatientName: typeof r.paperPatientName === "string" ? r.paperPatientName : "",
    metlife: claimMetlifeFrom(x.header),
    lines: x.lines,
    // A deleted service is still on the paper (`lines`) but is no part of the approval's money.
    totals: claimTotals(x.lines.filter((_, i) => !removedLines[i])),
    doc: parseDoc(r.doc),
    dentists: parseLineDentists(r.dentists, x.lines.length),
    lineStatus: parseLineStatus(r.lineStatus, x.lines.length),
    shareCollected: parseShareCollected(r.shareCollected),
    ledgerIds: parseLineLedger(r.ledgerIds, x.lines.length),
    insurerPaid: parseInsurerPaid(r.insurerPaid),
    lineDates: parseLineDates(r.lineDates, x.lines.length),
    removedLines,
    finishedDate: isIsoDate(r.finishedDate) ? r.finishedDate : null,
    workMonths: Array.isArray(r.workMonths) ? r.workMonths.filter((m): m is string => typeof m === "string" && /^\d{4}-\d{2}$/.test(m)) : [],
    sheetMonth: typeof r.sheetMonth === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(r.sheetMonth) ? r.sheetMonth : null,
    shareDiscounts: parseShareDiscounts(r.shareDiscounts, x.lines),
    ...(trimmed(r.branchId) ? { branchId: trimmed(r.branchId) } : {}),
  };
}

// --- Edits and the patient's membership ------------------------------------------------------------

/**
 * The treated date a status change implies. `undefined` means "leave the stored one".
 *
 * - `approved` (not treated yet): always null, whatever date came with it.
 * - `treated`: the date sent, else the one already stored, else TODAY. Not the approval date: an
 *   approval is often treated weeks after it was issued, and the treated date decides which month's
 *   pay and sheet the work lands on (owner, 2026-10-12).
 * - `sent`: sent work was done, so a claim with no treated date yet gets one exactly as `treated` does
 *   (the date sent, else today); one that has a date keeps it unless a new one is sent.
 * - anything else, or no status change: the date sent when one was sent, else unchanged.
 */
export function treatedDateAfter(args: {
  status?: ClaimStatus;
  treatedDate?: string | null;
  current: string | null;
  approvalDate: string;
  /** Today on the clinic's clock, yyyy-mm-dd. */
  today: string;
}): string | null | undefined {
  if (args.status === "approved") return null;
  if (args.status === "treated") {
    if (args.treatedDate) return args.treatedDate;
    return args.current ?? (args.today || args.approvalDate || null);
  }
  if (args.status === "sent" && args.current === null) {
    return args.treatedDate || args.today || args.approvalDate || null;
  }
  return args.treatedDate === undefined ? undefined : args.treatedDate;
}

/**
 * The claim as an extraction again, with an edit's `lines` and/or `metlife` laid over it, so the
 * reader's hard checks can be run on what the claim would become. The claim's own approval number,
 * date and paper name always win over anything in the patched `metlife`; no header confidence is
 * carried (a saved claim was already looked at by a person).
 */
export function claimExtraction(claim: InsuranceClaim, patch: { lines?: unknown[]; metlife?: Record<string, unknown> } = {}): MetlifeExtraction {
  const header = normalizeConfirmed({
    header: {
      // claim.metlife carries employer and physician, so this is the split shape normalizeConfirmed keeps.
      ...claim.metlife,
      ...(patch.metlife ?? {}),
      approvalNumber: claim.approvalNumber,
      approvalDate: claim.approvalDate,
      paperPatientName: claim.paperPatientName,
      confidence: {},
    },
    lines: [],
  }, claim.insurer).header;
  const lines = patch.lines ? normalizeLinesFor(claim.insurer, patch.lines) : claim.lines.map((l) => ({ ...l, ...(l.teeth ? { teeth: [...l.teeth] } : {}) }));
  return { header, lines };
}

/**
 * What to write to `patients/{id}.insurance.{payerId}` for this paper, or null when the stored entry
 * already says the same (or the payer id is not storable). The paper's certificate, dependent code and
 * policy number win; a policy number the paper leaves blank keeps the one the clinic typed.
 */
/**
 * The membership a paper gives the patient, before any stored entry is consulted.
 *
 * MetLife: certificate and dependent code (together they are the member number, `987/1`).
 * NextCare: the card number for finding the patient again, and the sheet's bracket code as the member
 * number. The beneficiary code stays on the claim: stored as a dependent it would turn the member
 * number into `card/code`.
 * AXA: the card number only; it has no sheet code, so the member number is whatever the clinic typed.
 */
export function membershipFromPaper(
  format: InsurerFormat,
  paper: { certificateNumber: string; dependentCode: string; policyNumber: string; memberCode?: string },
): PatientInsuranceEntry {
  if (format === "nextcare" || format === "axa") {
    return { memberNumber: paper.memberCode ?? "", certificateNumber: paper.certificateNumber, dependentCode: "", policyNumber: paper.policyNumber };
  }
  return { memberNumber: "", certificateNumber: paper.certificateNumber, dependentCode: paper.dependentCode, policyNumber: paper.policyNumber };
}

export function insuranceEntryToWrite(
  payerId: string,
  paper: { certificateNumber: string; dependentCode: string; policyNumber: string; memberCode?: string },
  patient: Record<string, unknown>,
  format: InsurerFormat = "metlife",
): PatientInsuranceEntry | null {
  const stored = readInsurance(patient)[payerId];
  const fromPaper = membershipFromPaper(format, paper);
  const entry = writeInsurance({
    [payerId]: {
      ...fromPaper,
      // A NextCare or AXA paper with no code keeps the one the clinic typed.
      memberNumber: fromPaper.memberNumber || (format === "nextcare" || format === "axa" ? stored?.memberNumber ?? "" : ""),
      policyNumber: paper.policyNumber || stored?.policyNumber || "",
    },
  })[payerId];
  if (!entry) return null;
  const same = stored && (["memberNumber", "certificateNumber", "dependentCode", "policyNumber"] as const).every((k) => (stored[k] ?? "") === (entry[k] ?? ""));
  return same ? null : entry;
}

// --- The dentist on each line, and the patient's share ---------------------------------------------

/** `dentists` as stored: a map of line index -> entry; junk and out-of-range indices are dropped. */
export function parseLineDentists(raw: unknown, lineCount: number): Record<number, LineDentist> {
  const out: Record<number, LineDentist> = {};
  if (!isRecord(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const i = Number(k);
    if (!Number.isInteger(i) || i < 0 || i >= lineCount || !isRecord(v)) continue;
    const staffId = trimmed(v.staffId);
    if (!staffId) continue;
    const rate = Number(v.rate);
    const share = Number(v.share);
    out[i] = {
      staffId,
      name: typeof v.name === "string" ? v.name : "",
      rate: Number.isFinite(rate) ? Math.min(Math.max(rate, 0), 100) : 0,
      share: Number.isFinite(share) ? round2(share) : 0,
    };
    const paid = Number(v.paid);
    const deducted = Number(v.deducted);
    if (Number.isFinite(paid) && paid > 0) out[i].paid = round2(paid);
    if (Number.isFinite(deducted) && deducted > 0) out[i].deducted = round2(deducted);
    if (v.basis === "charge") out[i].basis = "charge";
  }
  return out;
}

/**
 * `shareDiscounts` as stored: line index -> discount. Junk, out-of-range indices and non-positive
 * amounts are dropped, and each amount is capped at its line's patient share — an edit of the
 * paper that lowered the share must not leave a discount bigger than what it discounts.
 */
export function parseShareDiscounts(raw: unknown, lines: readonly Pick<MetlifeLine, "patientShare">[]): Record<number, ShareDiscount> {
  const out: Record<number, ShareDiscount> = {};
  if (!isRecord(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const i = Number(k);
    if (!Number.isInteger(i) || i < 0 || i >= lines.length || !isRecord(v)) continue;
    const amount = Math.min(round2(Number(v.amount) || 0), round2(Number(lines[i].patientShare) || 0));
    if (!(amount > 0)) continue;
    out[i] = {
      amount,
      reason: typeof v.reason === "string" ? v.reason : "",
      by: typeof v.by === "string" ? v.by : "",
      at: typeof v.at === "string" ? v.at : "",
    };
  }
  return out;
}

/** The discount on line `i`'s patient share; 0 when there is none. */
export function shareDiscountOf(claim: { shareDiscounts?: Record<number, ShareDiscount> }, i: number): number {
  return claim.shareDiscounts?.[i]?.amount ?? 0;
}

/**
 * The services of an approval whose patient share can take a discount: the line has a share, is
 * still on the approval, and has a treatment row (rows exist only while the approval is treated or
 * sent). A cancelled approval has none. The discount is saved against that row's id.
 */
export function shareDiscountableLines(
  claim: Pick<InsuranceClaim, "status" | "lines" | "ledgerIds"> & { removedLines?: InsuranceClaim["removedLines"] },
): Array<{ index: number; ledgerId: string; share: number }> {
  if (claim.status === "cancelled") return [];
  const out: Array<{ index: number; ledgerId: string; share: number }> = [];
  claim.lines.forEach((line, index) => {
    const share = round2(Math.max(0, Number(line.patientShare) || 0));
    const ledgerId = claim.ledgerIds[index]?.ledgerId;
    if (share > 0 && ledgerId && !claim.removedLines?.[index]) out.push({ index, ledgerId, share });
  });
  return out;
}

export function isLineStatus(v: unknown): v is LineStatus {
  return typeof v === "string" && (LINE_STATUSES as readonly string[]).includes(v);
}

/** `lineStatus` as stored: a map of line index -> state; junk and out-of-range indices are dropped. */
export function parseLineStatus(raw: unknown, lineCount: number): Record<number, LineStatus> {
  const out: Record<number, LineStatus> = {};
  if (!isRecord(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const i = Number(k);
    if (!Number.isInteger(i) || i < 0 || i >= lineCount || !isLineStatus(v)) continue;
    out[i] = v;
  }
  return out;
}

/** `lineDates` as stored: line index -> the day it was done; junk and out-of-range indices are dropped. */
export function parseLineDates(raw: unknown, lineCount: number): Record<number, string> {
  const out: Record<number, string> = {};
  if (!isRecord(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const i = Number(k);
    if (!Number.isInteger(i) || i < 0 || i >= lineCount || !isIsoDate(v)) continue;
    out[i] = v;
  }
  return out;
}

/** `removedLines` as stored: line index -> who deleted it and when; junk and out-of-range indices are dropped. */
export function parseRemovedLines(raw: unknown, lineCount: number): Record<number, RemovedLine> {
  const out: Record<number, RemovedLine> = {};
  if (!isRecord(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const i = Number(k);
    if (!Number.isInteger(i) || i < 0 || i >= lineCount || !isRecord(v)) continue;
    out[i] = { at: typeof v.at === "string" ? v.at : "", by: typeof v.by === "string" ? v.by : "" };
  }
  return out;
}

/** A service deleted from its approval: it prints nowhere, earns nothing, and no longer holds the approval open. */
export function isLineRemoved(claim: { removedLines?: InsuranceClaim["removedLines"] }, lineIndex: number): boolean {
  return Boolean(claim.removedLines?.[lineIndex]);
}

/**
 * The day a service was done: its own day, else the approval's treated date, else the approval
 * date — which is where every service of a claim saved before per-service dates has always sat.
 */
export function lineDateOf(
  claim: Pick<InsuranceClaim, "treatedDate" | "approvalDate"> & { lineDates?: InsuranceClaim["lineDates"] },
  lineIndex: number,
): string {
  return claim.lineDates?.[lineIndex] ?? claim.treatedDate ?? claim.approvalDate;
}

/** A line's state: what was stored for it, else `Completed` (every claim saved before states existed). */
export function lineStatusOf(claim: Pick<InsuranceClaim, "lineStatus">, lineIndex: number): LineStatus {
  return claim.lineStatus?.[lineIndex] ?? "Completed";
}

export function parseShareCollected(raw: unknown): ShareCollected | null {
  if (!isRecord(raw)) return null;
  const ledgerId = trimmed(raw.ledgerId);
  const amount = Number(raw.amount);
  if (!ledgerId || !Number.isFinite(amount) || amount <= 0) return null;
  return { ledgerId, amount: round2(amount), date: isIsoDate(raw.date) ? raw.date : "" };
}

/**
 * What a dentist's rate is applied to on a line, by the rule their entry was stamped under.
 *
 * Before 2026-11-16 (no `basis`): the APPROVED amount only — approved, not requested, and not what
 * the insurer eventually pays. From 2026-11-16 (`basis: "charge"`): the approved amount plus the
 * patient's share, less any discount on that share, so a discount on the share costs the dentist
 * their rate on it (owner's decision, 2026-11-16).
 */
export function dentistBase(
  line: Pick<MetlifeLine, "approvedAmount"> & Partial<Pick<MetlifeLine, "patientShare">>,
  basis: LineDentist["basis"],
  shareDiscount = 0,
): number {
  if (basis !== "charge") return round2(line.approvedAmount);
  return lineCharge({ approvedAmount: line.approvedAmount, patientShare: Number(line.patientShare) || 0 }, shareDiscount);
}

/**
 * The entry to stamp when a dentist is picked for a line: their rate on this payer, and the share
 * that rate earns. Every pick from 2026-11-16 is stamped under the "charge" rule (`dentistBase`).
 */
export function lineDentistFor(
  line: Pick<MetlifeLine, "approvedAmount"> & Partial<Pick<MetlifeLine, "patientShare">>,
  staff: { id: string; name: string } & CommissionRates,
  payerId: string,
  payers?: readonly Payer[],
  shareDiscount = 0,
): LineDentist {
  const rate = commissionRateFor(staff, payerId, payers);
  return { staffId: staff.id, name: staff.name, rate, share: round2((dentistBase(line, "charge", shareDiscount) * rate) / 100), basis: "charge" };
}

/**
 * Apply a set of picks to the stored map: a staff id assigns the line, null clears it, lines not
 * named keep what they had. Returns the new map, never mutating the old one.
 */
export function applyDentistPicks(
  claim: Pick<InsuranceClaim, "lines" | "dentists" | "payerId"> & Partial<Pick<InsuranceClaim, "shareDiscounts">>,
  picks: Record<string, string | null>,
  staffById: ReadonlyMap<string, { id: string; name: string } & CommissionRates>,
  payers?: readonly Payer[],
): { dentists: Record<number, LineDentist>; unknownStaff: string[] } {
  const dentists: Record<number, LineDentist> = { ...claim.dentists };
  const unknownStaff: string[] = [];
  for (const [k, staffId] of Object.entries(picks)) {
    const i = Number(k);
    if (!Number.isInteger(i) || i < 0 || i >= claim.lines.length) continue;
    if (staffId === null) {
      delete dentists[i];
      continue;
    }
    const staff = staffById.get(staffId);
    if (!staff) {
      unknownStaff.push(staffId);
      continue;
    }
    dentists[i] = lineDentistFor(claim.lines[i], staff, claim.payerId, payers, shareDiscountOf(claim, i));
  }
  return { dentists, unknownStaff };
}

/**
 * The kept dentists after the lines themselves were edited: each share worked out again on the
 * line's NEW amounts, at the rate stamped when the dentist was assigned and under the rule it was
 * stamped with (`dentistBase`). The rate is the promise, the amount is the insurer's; an inlay
 * corrected from 600 to 400 at 25% earns 100, not the 150 stamped on the old figure. Entries for
 * lines that no longer exist are dropped.
 */
export function reshareLineDentists(
  lines: readonly (Pick<MetlifeLine, "approvedAmount"> & Partial<Pick<MetlifeLine, "patientShare">>)[],
  dentists: Record<number, LineDentist>,
  shareDiscounts: Record<number, ShareDiscount> = {},
): Record<number, LineDentist> {
  const out: Record<number, LineDentist> = {};
  for (const [k, d] of Object.entries(dentists)) {
    const i = Number(k);
    const line = lines[i];
    if (!line) continue;
    out[i] = { ...d, share: round2((dentistBase(line, d.basis, shareDiscounts[i]?.amount ?? 0) * d.rate) / 100) };
  }
  return out;
}

export function parseLineLedger(raw: unknown, lineCount: number): Record<number, LineLedger> {
  const out: Record<number, LineLedger> = {};
  if (!isRecord(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const i = Number(k);
    if (!Number.isInteger(i) || i < 0 || i >= lineCount || !isRecord(v)) continue;
    const ledgerId = trimmed(v.ledgerId);
    const noteId = trimmed(v.noteId);
    if (!ledgerId || !noteId) continue;
    out[i] = { ledgerId, noteId };
  }
  return out;
}

export function parseInsurerPaid(raw: unknown): InsurerPaid | null {
  if (!isRecord(raw)) return null;
  const amount = Number(raw.amount);
  if (!isIsoDate(raw.date) || !Number.isFinite(amount) || amount < 0) return null;
  return { date: raw.date, amount: round2(amount) };
}

// --- The treatment rows an approval writes into the patient's file --------------------------------

/**
 * What a line is worth to the clinic: the insurer's approved part plus what the patient pays,
 * less any discount the clinic gave on the patient's share (never more than the share itself).
 */
export function lineCharge(line: Pick<MetlifeLine, "approvedAmount" | "patientShare">, shareDiscount = 0): number {
  const share = Math.max(0, Number(line.patientShare) || 0);
  const off = Math.min(Math.max(0, Number(shareDiscount) || 0), share);
  return round2(line.approvedAmount + share - off);
}

export type TreatmentRowArgs = {
  claimId: string;
  claim: Pick<InsuranceClaim, "insurer" | "metlife" | "payerId" | "approvalNumber" | "approvalDate" | "treatedDate" | "patientId" | "patientName" | "lines" | "dentists" | "lineStatus"> &
    Partial<Pick<InsuranceClaim, "lineDates" | "removedLines" | "shareDiscounts">>;
  payerName: string;
  /** The clinic's own name per code, else the paper's description prints. */
  wording: Record<string, string>;
  actor: { uid: string; name: string; role: string };
};

export type TreatmentRow = {
  lineIndex: number;
  note: Record<string, unknown>;
  charge: Record<string, unknown>;
};

/**
 * One clinical note and one ledger charge per line the insurer approved (or the patient pays for),
 * in the shape `/api/clinical/procedures` writes, so every report, the patient's finance tab and
 * the payer report read them as ordinary treatments under this insurer.
 *
 * The charge is what the clinic will actually receive — the approved amount plus the patient's
 * share. The paper's requested figure is kept as the list price, and the gap as a discount with
 * its reason, so a crown asked at 2,700 and approved at 500 is not silently a 500 crown.
 *
 * The dentist's share is NOT the ordinary commission-on-payment: by the owner's rule it is the
 * stamped rate on the approved amount, earned when the line is assigned. It is written onto the
 * charge so the row reads correctly, and the payments made later carry no commission of their own.
 */
export function insuranceTreatmentRows(args: TreatmentRowArgs): TreatmentRow[] {
  const { claim, claimId, payerName, wording, actor } = args;
  const out: TreatmentRow[] = [];
  // NextCare's and AXA's services name their teeth — the ones the monthly sheet prints (their own,
  // else the paper's conditions), so the patient's file and the sheet agree from the first day.
  // MetLife's never do ("Gen", as before).
  const sheetTeeth = claim.insurer === "metlife" ? [] : sheetTeethOf(claim);
  claim.lines.forEach((line, i) => {
    // A service deleted from the approval has no row in the patient's file.
    if (isLineRemoved(claim, i)) return;
    // A rejected line (nothing approved, no share) has no row; a share discounted to nothing still
    // has one — the insurer's part is real work to bill.
    if (lineCharge(line) <= 0) return;
    const shareOff = Math.min(shareDiscountOf(claim, i), Math.max(0, line.patientShare));
    const charge = lineCharge(line, shareOff);
    const name = wording[line.code]?.trim() || line.description.trim() || line.code;
    const dentist = claim.dentists[i] ?? null;
    const units = Math.max(1, line.unitsApproved || line.unitsRequested || 1);
    const unitCost = round2(charge / units);
    const listPrice = round2(line.grossTotal);
    const discountAmount = Math.max(0, round2(listPrice - charge));
    const commissionAmount = dentist ? dentist.share : 0;
    const teeth = sheetTeeth[i] ?? [];
    const toothText = teeth.length ? teeth.join(",") : "Gen";
    const base = {
      cost: charge,
      unitCost,
      unitsCount: units,
      pricingFormula: `${units} x ${unitCost}`,
      pricingMode: "flat",
      listPrice,
      priceListId: null,
      priceListName: null,
      // The app's own discount vocabulary ("percent" | "fixed" | "none"): an unknown mode reads
      // as no discount, and any editor that re-saved the row would then charge the full list price.
      discountMode: discountAmount > 0 ? "fixed" : "none",
      discountFixed: discountAmount > 0 ? discountAmount : null,
      discountPercent: null,
      discountValue: discountAmount > 0 ? discountAmount : null,
      discountAmount,
      discountReason: shareDiscountReason({
        insurerGap: round2(listPrice - lineCharge(line)),
        approvalText: `${payerName} approved ${round2(line.approvedAmount)} of ${listPrice}`,
        shareOff,
        shareReason: claim.shareDiscounts?.[i]?.reason ?? "",
      }),
      // The clinic's own discount on the patient's share, apart from the insurer's gap above.
      shareDiscount: shareOff > 0 ? shareOff : null,
      shareDiscountReason: shareOff > 0 ? claim.shareDiscounts?.[i]?.reason ?? "" : null,
      payerId: claim.payerId,
      payerName,
      doctorId: dentist?.staffId ?? null,
      serviceId: null,
      serviceIds: [] as string[],
      serviceName: name,
      // The day THIS service was done: its own day, else the treated date, else the approval's.
      date: lineDateOf(claim, i),
      claimId,
      approvalNumber: claim.approvalNumber,
      serviceCode: line.code,
      insurerCovered: round2(line.approvedAmount),
      patientShare: round2(line.patientShare),
    };
    out.push({
      lineIndex: i,
      note: {
        patientId: claim.patientId,
        appointmentId: null,
        tooth: toothText,
        procedure: name,
        procedures: [name],
        ...base,
        note: `${payerName} approval ${claim.approvalNumber}`,
        doctor: dentist?.name ?? "",
        unmatchedProcedures: [] as string[],
        // The line's own state. Every line gets its row whatever the state (the charge exists
        // either way, as the clinical editor does); the ledger row carries no status of its own.
        status: lineStatusOf(claim, i),
        createdByUid: actor.uid,
        createdByName: actor.name,
        createdByRole: actor.role,
      },
      charge: {
        patientId: claim.patientId,
        patientName: claim.patientName,
        type: "procedure",
        category: "Treatment",
        amount: charge,
        ...base,
        description: `${name} (T: ${toothText}) | ${payerName} ${claim.approvalNumber}`,
        doctorName: dentist?.name ?? "",
        doctorCommissionPercentage: dentist?.rate ?? 0,
        doctorCommissionAmount: commissionAmount,
        clinicProfit: round2(charge - commissionAmount),
        labFee: 0,
        labFeePerUnit: 0,
        labOrderService: "",
        appointmentId: null,
        paid: 0,
        createdBy: actor.uid,
      },
    });
  });
  return out;
}

/**
 * What a payment against a treatment row may actually be: what was asked, capped at what is still
 * open on the row (its cost less the payments already against it), never below zero. A row the
 * patient already paid in full at the counter takes nothing more from the insurer's settlement.
 */
export function cappedPayment(wanted: number, cost: number, alreadyPaid: number): number {
  const open = round2(Number(cost) - Number(alreadyPaid));
  return Math.max(0, round2(Math.min(Number(wanted) || 0, Number.isFinite(open) ? open : 0)));
}

/** Does the patient's share of this approval still need a look at its rows? */
export function shareMayBeOpen(claim: Pick<InsuranceClaim, "status" | "totals" | "shareCollected">): boolean {
  return claim.status !== "cancelled" && claim.totals.patientShare > 0 && !claim.shareCollected;
}

/**
 * How much of the patient's share is still unpaid, read from the treatment rows themselves.
 *
 * `shareCollected` is stamped only by the "Collect" button. The desk may just as well take the
 * share with an ordinary payment against each treatment (Instapay at the counter, say), and then
 * the stamp never comes — the money is in, the button keeps asking for it. So the rows decide:
 * each line's share capped at the patient's open part of its row, exactly as the claims route caps
 * what Collect would record. `rows` maps a ledger id to its row, `null` for a row that no longer
 * exists (skipped, as the route skips it); an id not in the map yet means "still loading" → null.
 * A claim with no rows (saved before treatment) has nothing to read: its whole share is open.
 */
export function shareStillOpen(
  claim: Pick<InsuranceClaim, "status" | "totals" | "shareCollected" | "lines" | "ledgerIds">,
  rows: ReadonlyMap<string, InsurerRowLite | null>,
): number | null {
  if (!shareMayBeOpen(claim)) return 0;
  const links = Object.entries(claim.ledgerIds);
  if (links.length === 0) return claim.totals.patientShare;
  let open = 0;
  for (const [index, link] of links) {
    if (!rows.has(link.ledgerId)) return null;
    const row = rows.get(link.ledgerId);
    const line = claim.lines[Number(index)];
    if (!row || !line) continue;
    open += cappedPayment(line.patientShare, patientPortion(row), Number(row.paid) || 0);
  }
  return round2(open);
}

/**
 * What a status change does to the treatment rows an approval writes.
 *
 * - `write`: the claim becomes `treated` or `sent` and has no rows yet — the work is done (a claim
 *   sent to the insurer was treated, even if nobody marked it so first), record it.
 * - `remove`: the claim goes back to `approved` or is `cancelled` while rows exist — the work did
 *   not happen (the caller refuses when any row already has money against it).
 * - `none`: anything else, including `treated` ↔ `sent` and a claim that already has its rows.
 */
export function rowsActionForStatus(args: { from: ClaimStatus; to: ClaimStatus | undefined; hasRows: boolean }): "write" | "remove" | "none" {
  const { from, to, hasRows } = args;
  if (to === undefined || to === from) return "none";
  if ((to === "treated" || to === "sent") && !hasRows) return "write";
  if ((to === "approved" || to === "cancelled") && hasRows) return "remove";
  return "none";
}

/**
 * The discount reason on an approval's row: the insurer's gap (requested vs approved) and the
 * clinic's own discount on the patient's share, each named when it exists. Null when neither does.
 */
export function shareDiscountReason(args: { insurerGap: number; approvalText: string; shareOff: number; shareReason: string }): string | null {
  const parts: string[] = [];
  if (args.insurerGap > 0.009) parts.push(args.approvalText);
  if (args.shareOff > 0.009) parts.push(`Patient share discount ${round2(args.shareOff)}${args.shareReason ? `: ${args.shareReason}` : ""}`);
  return parts.length ? parts.join("; ") : null;
}

/** The doctor fields to write on an existing row when a line's dentist changes. */
export function dentistRowPatch(line: Pick<MetlifeLine, "approvedAmount" | "patientShare">, dentist: LineDentist | null, shareDiscount = 0): Record<string, unknown> {
  const charge = lineCharge(line, shareDiscount);
  const commissionAmount = dentist ? dentist.share : 0;
  return {
    doctorId: dentist?.staffId ?? null,
    doctorName: dentist?.name ?? "",
    doctor: dentist?.name ?? "",
    doctorCommissionPercentage: dentist?.rate ?? 0,
    doctorCommissionAmount: commissionAmount,
    clinicProfit: round2(charge - commissionAmount),
  };
}
