// The Finance page's Ortho tab: its filters, its Payments and Cases lists, and the rows of its
// Excel file. Pure (no React, no Firestore): the tab hands over the cases and the ortho ledger rows
// it already holds, and draws what comes back.
//
// - A payment belongs to the orthodontist who held the case on the payment's date (`orthoDoctorOn`,
//   the same rule the work rows use), so a case moved between dentists splits its money correctly.
// - Refund rows ("Ortho Refund") are in the payments list, marked as refunds, and are never taken
//   off what was collected (the tab says so in its header).
// - Deleted / cancelled rows, rows with no case, and rows of a case not in `cases` (another branch)
//   are left out, as `groupOrthoPayments` leaves them out of the figures.
// - Paid / remaining / next instalment come from `patientOrthoSummaries`: the maths is not redone.
import { orthoFinanceSummary, type OrthoFinanceSummary } from "./financeSummary";
import { patientOrthoSummaries } from "./patientSummary";
import { groupOrthoPayments, orthoDoctorOn, orthoPaymentFromLedger, ORTHO_REFUND_CATEGORY } from "./workRows";
import type { OrthoCase } from "./types";

export type OrthoCaseStatusFilter = OrthoCase["status"] | "all";

export type OrthoFinanceFilters = {
  /** "yyyy-mm" or "all" (all time). */
  month: string;
  /** "" = every orthodontist. */
  doctorId: string;
  /** "" = every method. */
  method: string;
  /** Patient name, any part, any case. */
  search: string;
  /** The Cases list only. */
  status: OrthoCaseStatusFilter;
};

export const ALL_TIME = "all";

export function defaultOrthoFinanceFilters(today: string): OrthoFinanceFilters {
  return { month: today.slice(0, 7), doctorId: "", method: "", search: "", status: "active" };
}

/** The first and last day of "yyyy-mm". */
export function monthBounds(month: string): { start: string; end: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${month}-01`, end: `${month}-${String(last).padStart(2, "0")}` };
}

/** The months the month filter offers: the current one back to the earliest case or payment, newest first. */
export function orthoMonthOptions(cases: readonly OrthoCase[], rows: readonly Record<string, unknown>[], today: string): string[] {
  const current = today.slice(0, 7);
  let earliest = current;
  for (const c of cases) if (typeof c.startDate === "string" && /^\d{4}-\d{2}/.test(c.startDate) && c.startDate.slice(0, 7) < earliest) earliest = c.startDate.slice(0, 7);
  for (const r of rows) if (typeof r.date === "string" && /^\d{4}-\d{2}/.test(r.date) && r.date.slice(0, 7) < earliest) earliest = r.date.slice(0, 7);
  const out: string[] = [];
  let [y, m] = current.split("-").map(Number);
  // Capped at ten years, so one mistyped year cannot draw a thousand options.
  while (out.length < 120) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    out.push(key);
    if (key <= earliest) break;
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}

/** Every orthodontist on the cases, the ones they moved from included, by name. */
export function orthoDoctorOptions(cases: readonly OrthoCase[]): { id: string; name: string }[] {
  const names = new Map<string, string>();
  const add = (id: unknown, name: unknown) => {
    if (typeof id !== "string" || !id) return;
    const n = typeof name === "string" ? name.trim() : "";
    if (!names.has(id) || (!names.get(id) && n)) names.set(id, n);
  };
  for (const c of cases) {
    add(c.doctorId, c.doctorName);
    for (const h of c.doctorHistory || []) add(h.doctorId, h.doctorName);
  }
  return [...names.entries()].map(([id, name]) => ({ id, name: name || id })).sort((a, b) => a.name.localeCompare(b.name));
}

/** Folds the spellings a name is typed in: case, Arabic alef / ya / ta marbuta forms, diacritics, extra spaces. */
export function foldName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[ً-ْـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim();
}

/** Every word typed is somewhere in the name. */
export function nameMatches(name: string, search: string): boolean {
  const q = foldName(search);
  if (!q) return true;
  const hay = foldName(name);
  return q.split(" ").every((w) => hay.includes(w));
}

export type OrthoPaymentLine = {
  id: string;
  kind: "payment" | "refund";
  date: string;
  caseId: string;
  patientId: string;
  patientName: string;
  doctorId: string;
  doctorName: string;
  /** Always positive; a refund is shown with a minus sign. */
  amount: number;
  method: string;
  receivedBy: string;
  createdAtMs: number;
};

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const r2 = (x: number) => Math.round(x * 100) / 100;

/** The payments and refunds the filters keep, newest first. */
export function orthoPaymentLines(
  cases: readonly OrthoCase[],
  rows: readonly Record<string, unknown>[],
  filters: OrthoFinanceFilters,
): OrthoPaymentLine[] {
  const byId = new Map(cases.map((c) => [c.id, c]));
  const range = filters.month === ALL_TIME ? null : monthBounds(filters.month);
  const out: OrthoPaymentLine[] = [];
  for (const row of rows) {
    const c = byId.get(str(row.orthoCaseId));
    const p = c ? orthoPaymentFromLedger(row) : null;
    if (!c || !p) continue;
    if (range && (p.date < range.start || p.date > range.end)) continue;
    const doctor = orthoDoctorOn(c, p.date);
    if (filters.doctorId && doctor.doctorId !== filters.doctorId) continue;
    const method = str(row.method);
    if (filters.method && method !== filters.method) continue;
    const patientName = str(row.patientName) || c.patientName || "";
    if (!nameMatches(patientName, filters.search)) continue;
    const refund = row.category === ORTHO_REFUND_CATEGORY;
    out.push({
      id: p.id,
      kind: refund ? "refund" : "payment",
      date: p.date,
      caseId: c.id,
      patientId: str(row.patientId) || c.patientId,
      patientName,
      doctorId: doctor.doctorId,
      doctorName: doctor.doctorName,
      amount: r2(p.amount),
      method,
      receivedBy: str(row.receivedBy) || str(row.addedBy),
      createdAtMs: p.createdAtMs,
    });
  }
  return out.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : b.createdAtMs - a.createdAtMs));
}

export function orthoPaymentTotals(lines: readonly OrthoPaymentLine[]): { collected: number; refunds: number; payments: number; refundCount: number } {
  let collected = 0;
  let refunds = 0;
  let payments = 0;
  let refundCount = 0;
  for (const l of lines) {
    if (l.kind === "refund") {
      refunds += l.amount;
      refundCount++;
    } else {
      collected += l.amount;
      payments++;
    }
  }
  return { collected: r2(collected), refunds: r2(refunds), payments, refundCount };
}

export type OrthoCaseLine = {
  caseId: string;
  patientId: string;
  patientName: string;
  doctorId: string;
  doctorName: string;
  status: OrthoCase["status"];
  total: number;
  paid: number;
  remaining: number;
  nextDue: { date: string; amount: number } | null;
  lateAmount: number;
};

/**
 * The cases the filters keep, by patient name. The month and method filters do not apply (a case
 * is not a month's); the orthodontist filter keeps the cases that orthodontist holds now.
 * A case the engine cannot read is left out (the tab's header counts those).
 */
export function orthoCaseLines(
  cases: readonly OrthoCase[],
  rows: readonly Record<string, unknown>[],
  filters: OrthoFinanceFilters,
  today: string,
): OrthoCaseLine[] {
  const kept = cases.filter(
    (c) =>
      (filters.status === "all" || c.status === filters.status) &&
      (!filters.doctorId || c.doctorId === filters.doctorId) &&
      nameMatches(c.patientName || "", filters.search),
  );
  const byId = new Map(kept.map((c) => [c.id, c]));
  const out: OrthoCaseLine[] = [];
  for (const s of patientOrthoSummaries(kept, rows, today)) {
    const c = byId.get(s.caseId);
    if (!c) continue;
    out.push({
      caseId: c.id,
      patientId: c.patientId,
      patientName: c.patientName || "",
      doctorId: c.doctorId,
      doctorName: s.doctorName || "",
      status: s.status,
      total: r2(s.total),
      paid: r2(s.totalPaid),
      remaining: r2(s.remaining),
      nextDue: s.nextDue ? { date: s.nextDue.date, amount: r2(s.nextDue.amount) } : null,
      lateAmount: r2(s.lateAmount),
    });
  }
  return out.sort((a, b) => a.patientName.localeCompare(b.patientName) || (a.caseId < b.caseId ? -1 : a.caseId > b.caseId ? 1 : 0));
}

export function orthoCaseTotals(lines: readonly OrthoCaseLine[]): { total: number; paid: number; remaining: number } {
  return {
    total: r2(lines.reduce((a, l) => a + l.total, 0)),
    paid: r2(lines.reduce((a, l) => a + l.paid, 0)),
    remaining: r2(lines.reduce((a, l) => a + l.remaining, 0)),
  };
}

/**
 * The tab's three figures and late list for the chosen month and orthodontist. "All time": due is
 * everything fallen due up to today, collected is every payment. Still to come and the late list
 * are never month-bound; they follow the orthodontist filter.
 */
export function orthoFilteredSummary(
  cases: readonly OrthoCase[],
  rows: readonly Record<string, unknown>[],
  filters: Pick<OrthoFinanceFilters, "month" | "doctorId">,
  today: string,
): OrthoFinanceSummary {
  const { paymentsByCase, refundsByCase } = groupOrthoPayments(rows);
  const all = filters.month === ALL_TIME;
  const month = all ? { start: "0000-01-01", end: today } : monthBounds(filters.month);
  return orthoFinanceSummary(cases, paymentsByCase, refundsByCase, month, today, {
    ...(filters.doctorId ? { doctorId: filters.doctorId } : {}),
    ...(all ? { collectedRange: { start: "0000-01-01", end: "9999-12-31" } } : {}),
  });
}

/** The Excel file's name: ortho-2026-12.xlsx, or ortho-all.xlsx for all time. */
export function orthoExcelFileName(month: string): string {
  return `ortho-${month === ALL_TIME ? "all" : month}.xlsx`;
}

export type OrthoSheet = { name: string; rows: (string | number)[][] };

/**
 * The two sheets of the Excel file, exactly the lists on screen: a header row, one row per line,
 * then a total row. Refunds carry a negative amount so a SUM in Excel gives collected − refunds,
 * and the total rows show collected and refunds apart, as the screen does.
 */
export function orthoExcelSheets(
  payments: readonly OrthoPaymentLine[],
  caseLines: readonly OrthoCaseLine[],
  ar: boolean,
  methodLabel: (id: string, ar: boolean) => string,
): OrthoSheet[] {
  const t = (en: string, arText: string) => (ar ? arText : en);
  const status = (s: OrthoCase["status"]) =>
    s === "active" ? t("Active", "شغّالة") : s === "finished" ? t("Finished", "خلصت") : t("Stopped", "متوقفة");
  const pt = orthoPaymentTotals(payments);
  const paySheet: OrthoSheet = {
    name: t("Payments", "المدفوعات"),
    rows: [
      [t("Date", "التاريخ"), t("Patient", "المريض"), t("Orthodontist", "أخصائي التقويم"), t("Type", "النوع"), t("Amount", "المبلغ"), t("Method", "طريقة الدفع"), t("Received by", "استلمها")],
      ...payments.map((l) => [
        l.date,
        l.patientName,
        l.doctorName,
        l.kind === "refund" ? t("Refund", "مرتجع") : t("Payment", "دفعة"),
        l.kind === "refund" ? -l.amount : l.amount,
        l.method ? methodLabel(l.method, ar) : "",
        l.receivedBy,
      ]),
      [],
      [t("Collected", "المحصّل"), "", "", "", pt.collected, "", ""],
      [t("Refunds", "المرتجعات"), "", "", "", -pt.refunds, "", ""],
    ],
  };
  const ct = orthoCaseTotals(caseLines);
  const caseSheet: OrthoSheet = {
    name: t("Cases", "الحالات"),
    rows: [
      [t("Patient", "المريض"), t("Orthodontist", "أخصائي التقويم"), t("Total", "الإجمالي"), t("Paid", "المدفوع"), t("Remaining", "الباقي"), t("Next instalment date", "ميعاد القسط الجاي"), t("Next instalment", "القسط الجاي"), t("Status", "الحالة")],
      ...caseLines.map((l) => [l.patientName, l.doctorName, l.total, l.paid, l.remaining, l.nextDue?.date || "", l.nextDue ? l.nextDue.amount : "", status(l.status)]),
      [],
      [t("Total", "الإجمالي"), "", ct.total, ct.paid, ct.remaining, "", "", ""],
    ],
  };
  return [paySheet, caseSheet];
}
