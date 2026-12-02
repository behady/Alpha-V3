import { claimFinishedDate, claimSheetMonth } from "@/lib/insurance/billingMonth";
import type { InsuranceClaim } from "@/lib/insurance/claims";
import { daysUntil } from "@/lib/labCases";
import type { PdfSection } from "./reportDigest";

/**
 * Insurance approvals, as the Insurance page reads them.
 *
 * waiting: approved and not treated yet, or treated with a service still open.
 * expiring: one of those whose paper says it is valid until a day that is near, or past.
 * month: the approvals on one month's sheet, and whether each was sent to the company.
 * patient: one patient's approvals.
 *
 * The month an approval is billed in is the page's own rule (`claimSheetMonth`): the month picked
 * for it, else the month its last service was done.
 */

export type ApprovalFilter = "waiting" | "expiring" | "month" | "patient";
export const APPROVAL_FILTERS: ApprovalFilter[] = ["waiting", "expiring", "month", "patient"];

export type ApprovalLine = {
  approvalNumber: string;
  patient: string;
  company: string;
  approvalDate: string;
  validUntil: string;
  /** Days until it runs out; negative when it already has. null when the paper gives no date. */
  daysLeft: number | null;
  state: "Approved, not treated yet" | "Treatment in progress" | "Treated, not sent" | "Sent to the company" | "Cancelled";
  approved: number;
  patientShare: number;
  sheetMonth: string;
};

export type Approvals = {
  filter: ApprovalFilter;
  lines: ApprovalLine[];
  counts: { notTreatedYet: number; inProgress: number; treatedNotSent: number; sent: number };
  totals: { approved: number; patientShare: number };
  /** `expiring`: open approvals whose paper carries no expiry date, so nothing can be said about them. */
  noExpiryDate: number;
  note: string;
};

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const round = (n: number) => Number(n.toFixed(2));

function stateOf(c: InsuranceClaim): ApprovalLine["state"] {
  if (c.status === "cancelled") return "Cancelled";
  if (c.status === "sent") return "Sent to the company";
  if (c.status === "approved") return "Approved, not treated yet";
  return claimFinishedDate(c) ? "Treated, not sent" : "Treatment in progress";
}

export function buildApprovals(args: {
  claims: readonly InsuranceClaim[];
  payers: readonly { id: string; name: string }[];
  today: string;
  filter: ApprovalFilter;
  /** `expiring`: how many days ahead. */
  days?: number;
  /** `month`: yyyy-mm. */
  month?: string;
  /** Only this company, by name. */
  company?: string;
  patientId?: string;
}): Approvals {
  const { today, filter } = args;
  const payerName = new Map(args.payers.map((p) => [p.id, p.name]));
  const asked = text(args.company).toLowerCase();

  const all = args.claims
    .map((c) => {
      const validUntil = text((c.metlife as { validUntil?: unknown } | undefined)?.validUntil).slice(0, 10);
      const line: ApprovalLine = {
        approvalNumber: c.approvalNumber,
        patient: c.patientName || c.paperPatientName || "No name",
        company: payerName.get(c.payerId) || c.payerId,
        approvalDate: c.approvalDate,
        validUntil,
        daysLeft: validUntil ? daysUntil(validUntil, today) : null,
        state: stateOf(c),
        approved: round(Number(c.totals?.approved) || 0),
        patientShare: round(Number(c.totals?.patientShare) || 0),
        sheetMonth: claimSheetMonth(c) || "",
      };
      return { claim: c, line };
    })
    .filter(({ line }) => !asked || line.company.toLowerCase().includes(asked));

  const open = all.filter(({ line }) => line.state === "Approved, not treated yet" || line.state === "Treatment in progress");
  let picked = open;
  let noExpiryDate = 0;
  let note = "Waiting = approved and not treated yet, or treated with a service still open. Cancelled approvals are left out.";

  switch (filter) {
    case "expiring": {
      const days = Math.max(1, Math.min(90, Math.floor(args.days || 7)));
      picked = open.filter(({ line }) => line.daysLeft !== null && line.daysLeft <= days);
      noExpiryDate = open.filter(({ line }) => line.daysLeft === null).length;
      note = `Open approvals that run out within ${days} days or already have (negative days). ${noExpiryDate} open approval(s) carry no expiry date on the paper, so nothing can be said about them.`;
      break;
    }
    case "month": {
      const month = text(args.month);
      picked = all.filter(({ line }) => line.sheetMonth === month && line.state !== "Cancelled");
      note = `Approvals on the ${month} sheet: billed in the month picked for them, else the month their last service was done. 'Sent' is marked per approval on the Insurance page.`;
      break;
    }
    case "patient":
      picked = all.filter(({ claim }) => claim.patientId === text(args.patientId));
      note = "Every approval on this patient's file.";
      break;
    case "waiting":
    default:
      break;
  }

  const lines = picked.map((p) => p.line).sort((a, b) => (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999) || a.approvalDate.localeCompare(b.approvalDate));
  const count = (state: ApprovalLine["state"]) => lines.filter((l) => l.state === state).length;
  return {
    filter,
    lines,
    counts: { notTreatedYet: count("Approved, not treated yet"), inProgress: count("Treatment in progress"), treatedNotSent: count("Treated, not sent"), sent: count("Sent to the company") },
    totals: { approved: round(lines.reduce((s, l) => s + l.approved, 0)), patientShare: round(lines.reduce((s, l) => s + l.patientShare, 0)) },
    noExpiryDate,
    note,
  };
}

/** What the model sees. */
export function approvalsDigest(a: Approvals, maxLines = 12) {
  return {
    filter: a.filter,
    currency: "EGP",
    matching: a.lines.length,
    counts: a.counts,
    totals: { approvedByCompany: a.totals.approved, patientShare: a.totals.patientShare },
    ...(a.filter === "month" ? { sheetSent: a.lines.length === 0 ? "No approvals on this sheet." : a.counts.sent === a.lines.length ? "Yes, every approval on it is marked sent." : a.counts.sent === 0 ? "No, none is marked sent yet." : `Partly: ${a.counts.sent} of ${a.lines.length} are marked sent.` } : {}),
    shown: Math.min(maxLines, a.lines.length),
    lines: a.lines.slice(0, maxLines).map((l) => ({
      approval: l.approvalNumber,
      patient: l.patient,
      company: l.company,
      state: l.state,
      approvedOn: l.approvalDate,
      ...(l.validUntil ? { validUntil: l.validUntil, daysLeft: l.daysLeft } : {}),
      approved: l.approved,
      ...(l.patientShare > 0 ? { patientShare: l.patientShare } : {}),
    })),
    moreInPdf: a.lines.length > maxLines,
    notes: [a.note, "This is the complete answer from the Insurance page's own records. Do not look it up again with another tool; an empty list means there are none."],
  };
}

const money = (n: number) => Math.round(n).toLocaleString("en-US");

export function approvalsPdfSections(a: Approvals, isAr: boolean, maxRows = 400): PdfSection[] {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  if (a.lines.length === 0) return [];
  return [
    {
      heading: t("Insurance approvals", "موافقات التأمين"),
      columns: [t("Approval", "الموافقة"), t("Patient", "المريض"), t("Company", "الشركة"), t("State", "الحالة"), t("Approved on", "تاريخ الموافقة"), t("Valid until", "صالحة حتى"), t("Approved", "المعتمد"), t("Patient share", "نصيب المريض")],
      rows: a.lines.slice(0, maxRows).map((l) => [l.approvalNumber, l.patient, l.company, l.state, l.approvalDate, l.validUntil, money(l.approved), money(l.patientShare)]),
      note: a.note,
    },
  ];
}
