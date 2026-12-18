/**
 * The Follow-up dues list: every patient who still owes the clinic, with WHAT they owe for —
 * each unpaid treatment and what is left on it — so the desk can ring them and say it.
 *
 * Asked for by a clinic's desk (2026-12-17): no clinic-wide totals, just the patient, a dropdown
 * of what is owed per service, and the buttons to act. Separate from the Collect dues page
 * (`paymentRecovery`), which is left exactly as it was.
 *
 * What is left on a treatment:
 *   1. The patient's part of its price (`patientPortion`: an insurer's unpaid part is not theirs).
 *   2. Less every payment recorded against that treatment (`procedureId`).
 *   3. Money that settles no treatment — a payment on account, a payment whose treatment was
 *      deleted, or the overshoot of a payment larger than what was left — is spent on the
 *      patient's treatments oldest first.
 * So for private work the items add up to charged − paid, the same balance the Outstanding
 * Balances report shows. Insurance work (an approval's treatment, or one billed to a company)
 * is left out entirely, with the payments recorded on it (owner 2026-12-18).
 *
 * Ortho money is never mixed in (it belongs to the ortho case). When the clinic uses ortho cases,
 * each case adds ONE line: its late instalments — the only part owed now. Future months are not.
 *
 * Pure: no Firebase. The route loads the rows; the page filters and sorts.
 */

import { isApprovalRow, isCompanyRow, patientPortion } from "@/lib/ledgerInsurer";
import { isOrthoRow } from "@/lib/ortho/isOrthoRow";
import { groupOrthoPayments, safeOrthoState } from "@/lib/ortho/workRows";
import type { OrthoCase } from "@/lib/ortho/types";
import { ledgerCashValue } from "@/lib/reportHelpers";
import { serviceAndTeeth } from "@/lib/receiptShare";
import { patientMatchesSearch } from "@/lib/flexibleSearch";

type Row = Record<string, unknown>;

export const ORTHO_SERVICE = "__ortho__";

export type DueItem = {
  /** The treatment's ledger id, or `ortho:<caseId>`. */
  id: string;
  kind: "treatment" | "ortho";
  /** The service name as the clinic wrote it; `ORTHO_SERVICE` for an ortho case line. */
  service: string;
  teeth?: string;
  /** YYYY-MM-DD: the treatment's date, or the first late instalment's due date. */
  date: string;
  /** The patient's part of the price (ortho: the late amount). */
  price: number;
  /** What is still owed on it. Always > 0. */
  left: number;
};

export type DuePatient = {
  patientId: string;
  name: string;
  phone: string;
  /** Oldest first. */
  items: DueItem[];
};

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const money = (n: number) => Math.round(n * 100) / 100;

function rowDay(row: Row): string {
  const raw = String(row.normDate || row.date || "");
  return /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : "";
}

function isDeleted(row: Row) {
  return row.status === "deleted" || row.status === "cancelled";
}

/** A treatment's service name: its description's service part, else its category. */
export function serviceNameOf(row: Row): { service: string; teeth?: string } {
  const named = serviceAndTeeth(String(row.description || ""));
  // "EXAMINATION / ORAL EVALUATION | D8810001": the price-list code is dropped, so the same service
  // is one tick in the Services picker however many codes it was billed under.
  const raw = named.service || String(row.serviceName || row.category || "").trim();
  const service = raw.replace(/\s*\|\s*[A-Z]{0,3}\d{3,}\s*$/i, "").trim() || raw;
  return named.teeth ? { service, teeth: named.teeth } : { service };
}

/** What each unpaid treatment of ONE patient still owes. `rows` are that patient's ledger rows. */
export function unpaidTreatments(rows: readonly Row[]): DueItem[] {
  const live = rows.filter((r) => !isDeleted(r) && !isOrthoRow(r));
  const procedures = live
    .filter((r) => r.type === "procedure")
    .map((r) => ({
      row: r,
      id: String(r.id || ""),
      date: rowDay(r),
      owed: money(patientPortion({ ...r, cost: num(r.cost) || num(r.amount), amount: 0 })),
      insurance: isApprovalRow(r) || isCompanyRow(r),
    }))
    .sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date < b.date ? -1 : 1));
  const byId = new Map(procedures.map((p) => [p.id, p]));

  const linked = new Map<string, number>();
  let pool = 0;
  for (const r of live) {
    if (r.type !== "payment") continue;
    const cash = ledgerCashValue(r);
    const pid = typeof r.procedureId === "string" ? r.procedureId.trim() : "";
    if (pid && byId.has(pid)) linked.set(pid, (linked.get(pid) || 0) + cash);
    else pool += cash;
  }

  const lefts = procedures.map((p) => {
    // Insurance work is left off this list (owner 2026-12-18): an approval's or a company's
    // treatment is followed up on the Insurance page. Its payments stay with it, so they never
    // lower the patient's private treatments here.
    if (p.insurance) return 0;
    const left = p.owed - (linked.get(p.id) || 0);
    if (left < 0) pool += -left; // a payment bigger than what was left: the rest is still paid money
    return Math.max(0, left);
  });
  // Money on account settles the oldest treatment first.
  for (let i = 0; i < lefts.length && pool > 0.005; i++) {
    const take = Math.min(lefts[i], pool);
    lefts[i] -= take;
    pool -= take;
  }

  const out: DueItem[] = [];
  procedures.forEach((p, i) => {
    const left = money(lefts[i]);
    if (left <= 0.005) return;
    out.push({ id: p.id, kind: "treatment", ...serviceNameOf(p.row), date: p.date, price: p.owed, left });
  });
  return out;
}

/** One line per ortho case with late instalments. `rows` may be the patient's whole ledger. */
export function lateOrthoItems(cases: readonly OrthoCase[], rows: readonly Row[], today: string): DueItem[] {
  if (cases.length === 0) return [];
  const { paymentsByCase, refundsByCase } = groupOrthoPayments(rows.filter((r) => !isDeleted(r)));
  const out: DueItem[] = [];
  for (const c of cases) {
    const s = safeOrthoState(c, paymentsByCase[c.id] || [], refundsByCase[c.id] || [], today);
    if (!s || s.lateAmount <= 0.005) continue;
    const firstLate = s.instalments.filter((x) => x.status === "late").map((x) => x.due).sort()[0];
    const late = money(s.lateAmount);
    out.push({ id: `ortho:${c.id}`, kind: "ortho", service: ORTHO_SERVICE, date: firstLate || c.startDate, price: late, left: late });
  }
  return out;
}

/** Everyone who owes, from the clinic's whole ledger, patients and (when used) ortho cases. */
export function buildDuesFollowup(args: {
  ledger: readonly Row[];
  patients: readonly Row[];
  orthoCases?: readonly OrthoCase[];
  today: string;
}): DuePatient[] {
  const rowsByPatient = new Map<string, Row[]>();
  for (const r of args.ledger) {
    const pid = String(r.patientId || "").trim();
    if (!pid) continue;
    const t = String(r.type || "");
    // Ortho rows ride along whatever their type: the ortho line reads its payments and refunds.
    if (t !== "procedure" && t !== "payment" && !isOrthoRow(r)) continue;
    const list = rowsByPatient.get(pid);
    if (list) list.push(r);
    else rowsByPatient.set(pid, [r]);
  }
  const casesByPatient = new Map<string, OrthoCase[]>();
  for (const c of args.orthoCases || []) {
    if (!c.patientId) continue;
    casesByPatient.set(c.patientId, [...(casesByPatient.get(c.patientId) || []), c]);
  }
  const files = new Map(args.patients.map((p) => [String(p.id), p]));

  const out: DuePatient[] = [];
  const ids = new Set([...rowsByPatient.keys(), ...casesByPatient.keys()]);
  for (const patientId of ids) {
    const rows = rowsByPatient.get(patientId) || [];
    const items = [...unpaidTreatments(rows), ...lateOrthoItems(casesByPatient.get(patientId) || [], rows, args.today)].sort((a, b) =>
      a.date === b.date ? 0 : a.date < b.date ? -1 : 1,
    );
    if (items.length === 0) continue;
    const file = files.get(patientId);
    if (file && (file.deleted === true || file.status === "deleted")) continue;
    const ledgerName = String(rows.find((r) => r.patientName)?.patientName || "");
    const caseName = casesByPatient.get(patientId)?.[0]?.patientName || "";
    out.push({
      patientId,
      name: String(file?.name || ledgerName || caseName || "").trim(),
      phone: String(file?.phone || "").trim(),
      items,
    });
  }
  return out;
}

// ---- What the page does with the list: filters and sort. Pure, so it is tested with the math. ----

export type DuesSort = "name" | "newest" | "oldest";

export type DuesView = {
  search: string;
  /** YYYY-MM-DD or "": only treatments dated in this range count. */
  from: string;
  to: string;
  /** Service names to leave out (`ORTHO_SERVICE` for ortho cases). */
  hidden: ReadonlySet<string>;
  sort: DuesSort;
};

/** The patients the page shows, each with only the items that pass the filters. */
export function applyDuesView(list: readonly DuePatient[], view: DuesView): DuePatient[] {
  const out: DuePatient[] = [];
  for (const p of list) {
    if (view.search.trim() && !patientMatchesSearch(view.search, p.name, p.phone)) continue;
    const items = p.items.filter((it) => {
      if (view.hidden.has(it.service)) return false;
      if (view.from && it.date < view.from) return false;
      if (view.to && it.date > view.to) return false;
      return true;
    });
    if (items.length === 0) continue;
    out.push({ ...p, items });
  }
  const oldest = (p: DuePatient) => p.items[0]?.date || "";
  const newest = (p: DuePatient) => p.items[p.items.length - 1]?.date || "";
  const byName = (a: DuePatient, b: DuePatient) => a.name.localeCompare(b.name, "ar");
  if (view.sort === "name") out.sort(byName);
  // Newest: whoever's latest unpaid treatment is most recent. Oldest: whoever has waited longest.
  else if (view.sort === "newest") out.sort((a, b) => newest(b).localeCompare(newest(a)) || byName(a, b));
  else out.sort((a, b) => oldest(a).localeCompare(oldest(b)) || byName(a, b));
  return out;
}

/** The service names on the list, for the "Services" picker: most common first. */
export function servicesOnList(list: readonly DuePatient[]): string[] {
  const count = new Map<string, number>();
  for (const p of list) for (const it of p.items) count.set(it.service, (count.get(it.service) || 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ar")).map(([s]) => s);
}
