import type { PdfSection } from "./reportDigest";

/**
 * The leads nobody has dealt with.
 *
 * unanswered: still "new" and nobody on the team has contacted them (no first-contact stamp).
 * followup: a follow-up day that is today or already past, on a lead that is not booked or lost.
 *
 * Counts by source and how many booked come from the Marketing Funnel report (`run_report`); this
 * is only the list a person has to act on.
 */

export type LeadFilter = "unanswered" | "followup";
export const LEAD_FILTERS: LeadFilter[] = ["unanswered", "followup"];

type Row = Record<string, unknown>;

export type LeadLine = { name: string; phone: string; source: string; interest: string; stage: string; created: string; waitingDays: number; followUp: string; assignedTo: string };
export type LeadsAnswer = { filter: LeadFilter; lines: LeadLine[]; open: number; note: string };

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const seconds = (v: unknown): number => {
  if (v && typeof v === "object") {
    const o = v as { seconds?: unknown; _seconds?: unknown };
    const s = Number(o.seconds ?? o._seconds);
    if (Number.isFinite(s)) return s;
  }
  return 0;
};

export function buildLeadsAnswer(args: { leads: readonly Row[]; filter: LeadFilter; today: string; nowMs: number }): LeadsAnswer {
  const { today, nowMs } = args;
  const open = args.leads.filter((l) => !["booked", "won", "lost"].includes(text(l.stage)) && !text(l.duplicateOfLeadId));
  const toLine = (l: Row): LeadLine => {
    const created = seconds(l.createdAt);
    return {
      name: text(l.name) || "No name",
      phone: text(l.phone),
      source: text(l.source),
      interest: text(l.interest),
      stage: text(l.stage) || "new",
      created: created ? new Date(created * 1000).toISOString().slice(0, 10) : "",
      waitingDays: created ? Math.max(0, Math.floor((nowMs / 1000 - created) / 86400)) : 0,
      followUp: text(l.followUpDate).slice(0, 10),
      assignedTo: text(l.assignedToName),
    };
  };

  if (args.filter === "followup") {
    const due = open.filter((l) => text(l.followUpDate) && text(l.followUpDate).slice(0, 10) <= today).map(toLine).sort((a, b) => a.followUp.localeCompare(b.followUp));
    return { filter: "followup", lines: due, open: open.length, note: "Leads whose follow-up day is today or has passed, and who are not booked or lost." };
  }
  const waiting = open.filter((l) => (text(l.stage) || "new") === "new" && seconds(l.firstContactedAt) === 0).map(toLine).sort((a, b) => b.waitingDays - a.waitingDays);
  return { filter: "unanswered", lines: waiting, open: open.length, note: "Leads still marked new that nobody on the team has contacted yet. An automatic welcome message does not count as a reply." };
}

export function leadsDigest(a: LeadsAnswer, maxLines = 12) {
  return {
    filter: a.filter,
    matching: a.lines.length,
    openLeads: a.open,
    shown: Math.min(maxLines, a.lines.length),
    lines: a.lines.slice(0, maxLines).map((l) => ({ name: l.name, phone: l.phone, source: l.source, ...(l.interest ? { interest: l.interest } : {}), created: l.created, waitingDays: l.waitingDays, ...(l.followUp ? { followUp: l.followUp } : {}), ...(l.assignedTo ? { assignedTo: l.assignedTo } : {}) })),
    moreInPdf: a.lines.length > maxLines,
    notes: [a.note, "This is the complete answer. Do not look it up again with another tool; an empty list means there are none."],
  };
}

export function leadsPdfSections(a: LeadsAnswer, isAr: boolean, maxRows = 400): PdfSection[] {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  if (a.lines.length === 0) return [];
  return [
    {
      heading: a.filter === "followup" ? t("Follow-ups due", "متابعات مستحقة") : t("Leads nobody replied to", "عملاء محدش رد عليهم"),
      columns: [t("Name", "الاسم"), t("Phone", "الهاتف"), t("Source", "المصدر"), t("Interest", "الاهتمام"), t("Came in", "التاريخ"), t("Days waiting", "أيام انتظار"), t("Follow-up", "المتابعة")],
      rows: a.lines.slice(0, maxRows).map((l) => [l.name, l.phone, l.source, l.interest, l.created, String(l.waitingDays), l.followUp]),
      note: a.note,
    },
  ];
}
