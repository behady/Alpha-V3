import { labAccounts, labAccountsTotal, type LabAccount, type LabPayment } from "@/lib/labAccounts";
import { daysUntil, dueStateFor, statusFor, statusLabel, type LabCase } from "@/lib/labCases";
import type { PdfSection } from "./reportDigest";

/**
 * The lab board's questions: what is out, what is late, what comes back tomorrow, what arrived and
 * is waiting for its patient, what one patient has at the lab, how many cases each lab got, and
 * what the clinic owes each lab.
 *
 * Every rule here is the Lab page's own (`labCases`, `labAccounts`): only a case physically at the
 * lab can be late, and a case is owed for once it is back in the building.
 */

export type LabFilter = "out" | "late" | "due" | "waiting" | "unbooked" | "patient" | "by_lab" | "owed";
export const LAB_FILTERS: LabFilter[] = ["out", "late", "due", "waiting", "unbooked", "patient", "by_lab", "owed"];

export type LabLine = {
  code: string;
  patientId: string;
  patient: string;
  work: string;
  lab: string;
  dentist: string;
  status: string;
  sent: string;
  due: string;
  /** Days past the due date, for a case still at the lab. 0 when not late. */
  daysLate: number;
};

export type LabAnswer = {
  filter: LabFilter;
  /** The whole board, whatever the filter. */
  board: { atLab: number; late: number; waitingForPatient: number; open: number };
  lines: LabLine[];
  /** For `by_lab`. */
  perLab: { lab: string; cases: number; value: number }[];
  /** For `owed`. */
  accounts: LabAccount[];
  totals: { delivered: number; committed: number; paid: number; outstanding: number; unpriced: number } | null;
  note: string;
};

const text = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const round = (n: number) => Number(n.toFixed(2));

function toLine(c: LabCase, today: string): LabLine {
  const late = dueStateFor(c, today) === "overdue" ? Math.abs(daysUntil(text(c.dueDate), today) || 0) : 0;
  return {
    code: text(c.code),
    patientId: text(c.patientId),
    patient: text(c.patientName) || "No name",
    work: text(c.workDescription) || text(c.workType),
    lab: text(c.labName),
    dentist: text(c.doctorName),
    status: statusLabel(c.status, "en"),
    sent: text(c.sentAt).slice(0, 10),
    due: text(c.dueDate).slice(0, 10),
    daysLate: late,
  };
}

export function buildLabAnswer(args: {
  cases: readonly LabCase[];
  payments?: readonly LabPayment[];
  labs?: readonly { id: string; name: string }[];
  today: string;
  filter: LabFilter;
  /** `due`: the day asked about. */
  date?: string;
  /** `by_lab`: cases sent in this period. */
  startDate?: string;
  endDate?: string;
  /** `patient`. */
  patientId?: string;
  /** `owed` / `by_lab` / any list: only this lab. */
  lab?: string;
  /** `unbooked`: patients who have an appointment from today on. */
  bookedPatientIds?: ReadonlySet<string>;
}): LabAnswer {
  const { today, filter } = args;
  const labAsked = text(args.lab).toLowerCase();
  const ofLab = (name: unknown) => !labAsked || text(name).toLowerCase().includes(labAsked);
  // A desk order ("requested", W9) has not gone anywhere yet, like a draft.
  const live = args.cases.filter((c) => c.status !== "cancelled" && c.status !== "draft" && c.status !== "requested");
  const open = live.filter((c) => !statusFor(c.status).closed);

  const board = {
    atLab: open.filter((c) => statusFor(c.status).atLab).length,
    late: open.filter((c) => dueStateFor(c, today) === "overdue").length,
    waitingForPatient: open.filter((c) => c.status === "back").length,
    open: open.length,
  };

  let picked: LabCase[] = [];
  let perLab: LabAnswer["perLab"] = [];
  let accounts: LabAccount[] = [];
  let totals: LabAnswer["totals"] = null;
  let note = "Late = still at the lab after its due date. A case that is back at the clinic is never late.";

  switch (filter) {
    case "out":
      picked = open.filter((c) => statusFor(c.status).atLab && ofLab(c.labName));
      break;
    case "late":
      picked = open.filter((c) => dueStateFor(c, today) === "overdue" && ofLab(c.labName));
      break;
    case "due": {
      const day = text(args.date) || today;
      picked = open.filter((c) => statusFor(c.status).atLab && text(c.dueDate).slice(0, 10) === day && ofLab(c.labName));
      note = `Cases at the lab that are due back on ${day}.`;
      break;
    }
    case "waiting":
      picked = open.filter((c) => c.status === "back");
      note = "Back at the clinic and not fitted yet.";
      break;
    case "unbooked": {
      const booked = args.bookedPatientIds || new Set<string>();
      picked = open.filter((c) => c.status === "back" && !booked.has(text(c.patientId)));
      note = "Back at the clinic, not fitted, and the patient has no appointment from today on.";
      break;
    }
    case "patient":
      picked = live.filter((c) => text(c.patientId) === text(args.patientId));
      note = picked.length === 0 ? "This patient has no lab case on file at all. Say so plainly and stop; do not search for it another way." : "Every lab case on this patient's file, open ones first.";
      break;
    case "by_lab": {
      const start = text(args.startDate);
      const end = text(args.endDate);
      const sent = live.filter((c) => {
        const day = text(c.sentAt).slice(0, 10) || text(c.createdAt).slice(0, 10);
        return day >= start && day <= end && ofLab(c.labName);
      });
      const by = new Map<string, { lab: string; cases: number; value: number }>();
      for (const c of sent) {
        const name = text(c.labName) || "No lab";
        const row = by.get(name) || { lab: name, cases: 0, value: 0 };
        row.cases += 1;
        row.value += Number(c.agreedPrice) || 0;
        by.set(name, row);
      }
      perLab = [...by.values()].map((r) => ({ ...r, value: round(r.value) })).sort((a, b) => b.cases - a.cases);
      picked = sent;
      note = `Cases sent between ${start} and ${end}. Value = the agreed lab price.`;
      break;
    }
    case "owed": {
      const all = labAccounts([...(args.labs || [])], args.cases as LabCase[], [...(args.payments || [])] as LabPayment[]);
      accounts = all.filter((a) => ofLab(a.labName) && (a.delivered !== 0 || a.paid !== 0 || a.committed !== 0));
      totals = labAccountsTotal(accounts, args.cases as LabCase[]);
      note = "Owed = work that is back at the clinic (fitted or not) minus what was paid to the lab. Work still at the lab is 'coming', not owed yet. Unpriced = delivered cases with no agreed price, which make the lab's invoice differ.";
      break;
    }
  }

  const order = (a: LabCase, b: LabCase) =>
    Number(statusFor(a.status).closed) - Number(statusFor(b.status).closed) || text(a.dueDate).localeCompare(text(b.dueDate)) || text(a.code).localeCompare(text(b.code));
  return { filter, board, lines: picked.sort(order).map((c) => toLine(c, today)), perLab, accounts, totals, note };
}

/** What the model sees. */
export function labDigest(a: LabAnswer, maxLines = 12) {
  return {
    filter: a.filter,
    board: a.board,
    ...(a.filter === "owed"
      ? { currency: "EGP", labs: a.accounts.map((x) => ({ lab: x.labName, owed: x.outstanding, deliveredValue: x.delivered, deliveredCases: x.deliveredCount, paid: x.paid, stillAtLabValue: x.committed, stillAtLabCases: x.committedCount })), totals: a.totals }
      : {
          matching: a.lines.length,
          shown: Math.min(maxLines, a.lines.length),
          ...(a.filter === "by_lab" ? { perLab: a.perLab } : {}),
          lines: a.lines.slice(0, maxLines).map((l) => ({ code: l.code, patient: l.patient, work: l.work, lab: l.lab, status: l.status, ...(l.sent ? { sent: l.sent } : {}), ...(l.due ? { due: l.due } : {}), ...(l.daysLate > 0 ? { daysLate: l.daysLate } : {}) })),
          moreInPdf: a.lines.length > maxLines,
        }),
    notes: [a.note, "This is the complete answer from the Lab page's own records. Do not look it up again with another tool; an empty list means there are none."],
  };
}

const money = (n: number) => Math.round(n).toLocaleString("en-US");

export function labPdfSections(a: LabAnswer, isAr: boolean, maxRows = 400): PdfSection[] {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const sections: PdfSection[] = [];
  if (a.filter === "owed") {
    sections.push({
      heading: t("Lab accounts", "حسابات المعامل"),
      columns: [t("Lab", "المعمل"), t("Delivered", "تم استلامه"), t("Paid", "المدفوع"), t("Owed", "المستحق"), t("Still at lab", "لسه في المعمل")],
      rows: a.accounts.map((x) => [x.labName, money(x.delivered), money(x.paid), money(x.outstanding), money(x.committed)]),
      note: a.note,
    });
    return sections;
  }
  if (a.filter === "by_lab" && a.perLab.length > 0) {
    sections.push({ heading: t("By lab", "حسب المعمل"), columns: [t("Lab", "المعمل"), t("Cases", "الحالات"), t("EGP", "ج.م")], rows: a.perLab.map((r) => [r.lab, String(r.cases), money(r.value)]) });
  }
  if (a.lines.length > 0) {
    sections.push({
      heading: t("Lab cases", "حالات المعمل"),
      columns: [t("Code", "الكود"), t("Patient", "المريض"), t("Work", "الشغل"), t("Lab", "المعمل"), t("Status", "الحالة"), t("Sent", "اتبعت"), t("Due", "الاستلام"), t("Days late", "أيام تأخير")],
      rows: a.lines.slice(0, maxRows).map((l) => [l.code, l.patient, l.work, l.lab, l.status, l.sent, l.due, l.daysLate > 0 ? String(l.daysLate) : ""]),
      note: a.note,
    });
  }
  return sections;
}
