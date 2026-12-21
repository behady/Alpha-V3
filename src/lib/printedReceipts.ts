/**
 * Printed receipts (إيصالات): every receipt printed from a patient's Finance tab is saved as a
 * record in `clinics/{cid}/printed_receipts/{id}` by /api/finance/receipts, and listed in the
 * patient's Receipts tab. This file is the pure part both sides share: which ledger rows a pick
 * covers, how many receipts that is (two or more = a combined receipt with its own new number),
 * the money on it, and which payments and services are already on some saved receipt.
 *
 * The owner's rules (Dec 2026):
 *   - staff tick ANY payments of one patient and print ONE receipt; a split payment is one tick;
 *   - one receipt ticked keeps its own number; two or more get a NEW number from the counter;
 *   - the date can be chosen (default today); the amount never: the server sums the rows;
 *   - a payment already on an earlier receipt may be ticked again, with a warning naming it.
 *
 * Pure: no React, no Firebase.
 */

/** A ledger row as these helpers read it (a payment row, or any row of the patient's account). */
export interface ReceiptLedgerRow {
  id: string;
  type?: string | null;
  status?: string | null;
  date?: string | null;
  paid?: number | null;
  amount?: number | null;
  procedureId?: string | null;
  receiptGroupId?: string | null;
  receiptNumber?: string | null;
  receiptSeq?: number | null;
  patientId?: string | null;
  branchId?: string | null;
}

/** A saved receipt, as stored (the fields the screens read). */
export interface PrintedReceipt {
  id: string;
  receiptNumber: string;
  receiptSeq?: number | null;
  /** True when this receipt combined two or more receipts and got its own new number. */
  mintedNew: boolean;
  /** YYYY-MM-DD, as chosen when printed. */
  date: string;
  /** The server's sum of the payment rows on it. */
  amount: number;
  /** Every ledger row on it, every part of a split payment included. */
  paymentIds: string[];
  procedureIds: string[];
  /** How many receipts it combined (a split payment counts once). */
  receiptCount?: number;
  patientId: string;
  branchId?: string | null;
  createdBy?: { uid?: string; name?: string } | null;
  /** Firestore Timestamp, millisecond number, or nothing. */
  createdAt?: unknown;
  reprints?: number;
  status?: string;
}

/** Money is stored to two decimals. */
const money2 = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};

/** The money on a payment row: `paid`, as receiptList and the receipt read it (`amount` on rows older than it). */
export function paymentRowMoney(r: Pick<ReceiptLedgerRow, "paid" | "amount">): number {
  return money2(Number(r.paid) || Number(r.amount) || 0);
}

/** A payment row that still counts: not deleted, not cancelled. */
export function isLivePayment(r: Pick<ReceiptLedgerRow, "type" | "status">): boolean {
  return r.type === "payment" && r.status !== "deleted" && r.status !== "cancelled";
}

/** The receipt a payment row belongs to: its split group, or the row itself. */
export function receiptKeyOf(r: Pick<ReceiptLedgerRow, "id" | "receiptGroupId">): string {
  const g = String(r.receiptGroupId || "").trim();
  return g ? `g:${g}` : `r:${r.id}`;
}

export type ReceiptPick =
  | {
      ok: true;
      /** Every row on the receipt, oldest first (date, then id). */
      rows: ReceiptLedgerRow[];
      paymentIds: string[];
      procedureIds: string[];
      /** How many receipts are combined (a split payment counts once). */
      receiptCount: number;
      amount: number;
    }
  | { ok: false; code: "EMPTY" | "NOT_A_PAYMENT" | "WRONG_PATIENT"; id?: string };

/**
 * What a pick covers: the picked rows, each split payment widened to ALL its live parts, checked to
 * be live payments of `patientId`. `rows` is the patient's account (or at least every row picked
 * and every row of their groups). An empty `patientId` skips the patient check (a screen that
 * already holds one patient's rows).
 */
export function expandReceiptPick(rows: readonly ReceiptLedgerRow[], pickedIds: readonly string[], patientId: string): ReceiptPick {
  const ids = [...new Set(pickedIds.map((x) => String(x || "").trim()).filter(Boolean))];
  if (ids.length === 0) return { ok: false, code: "EMPTY" };
  const byId = new Map(rows.map((r) => [r.id, r]));
  const keys = new Set<string>();
  const wanted = new Map<string, ReceiptLedgerRow>();
  for (const id of ids) {
    const r = byId.get(id);
    if (!r || !isLivePayment(r)) return { ok: false, code: "NOT_A_PAYMENT", id };
    if (patientId && String(r.patientId ?? patientId) !== patientId) return { ok: false, code: "WRONG_PATIENT", id };
    keys.add(receiptKeyOf(r));
    wanted.set(r.id, r);
  }
  // Every live part of each split payment picked: a split payment is one receipt, never half of one.
  for (const r of rows) {
    if (!isLivePayment(r) || wanted.has(r.id)) continue;
    if (!String(r.receiptGroupId || "").trim()) continue;
    if (!keys.has(receiptKeyOf(r))) continue;
    if (patientId && String(r.patientId ?? patientId) !== patientId) continue;
    wanted.set(r.id, r);
  }
  const ordered = [...wanted.values()].sort(
    (a, b) => String(a.date || "").localeCompare(String(b.date || "")) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const procedureIds: string[] = [];
  for (const r of ordered) {
    const p = String(r.procedureId || "").trim();
    if (p && !procedureIds.includes(p)) procedureIds.push(p);
  }
  return {
    ok: true,
    rows: ordered,
    paymentIds: ordered.map((r) => r.id),
    procedureIds,
    receiptCount: keys.size,
    amount: money2(ordered.reduce((s, r) => s + paymentRowMoney(r), 0)),
  };
}

/** Two or more receipts on one sheet: the sheet gets its own new number. */
export function needsNewNumber(receiptCount: number): boolean {
  return receiptCount >= 2;
}

/** The same set of rows, whatever the order. */
export function samePaymentSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const s = new Set(a);
  return b.every((x) => s.has(x));
}

/** A saved receipt that still counts (every one, until a future "void" exists). */
export function isActiveReceipt(r: Pick<PrintedReceipt, "status">): boolean {
  return !r.status || r.status === "active";
}

export type PrintedMark = { receiptNumber: string; receiptId: string; date: string };

/**
 * Payment row id → the saved receipts it is on (oldest first). A row on no receipt is absent.
 */
export function printedByPayment(records: readonly PrintedReceipt[]): Map<string, PrintedMark[]> {
  const out = new Map<string, PrintedMark[]>();
  const sorted = records
    .filter(isActiveReceipt)
    .slice()
    .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")) || createdMillis(a.createdAt) - createdMillis(b.createdAt));
  for (const rec of sorted) {
    for (const id of rec.paymentIds || []) {
      const list = out.get(id) ?? [];
      if (!list.some((m) => m.receiptId === rec.id)) list.push({ receiptNumber: rec.receiptNumber, receiptId: rec.id, date: rec.date });
      out.set(id, list);
    }
  }
  return out;
}

/** The distinct receipt numbers a payment row is printed on, oldest first. */
export function printedNumbersOf(marks: Map<string, PrintedMark[]>, paymentId: string): string[] {
  const out: string[] = [];
  for (const m of marks.get(paymentId) ?? []) if (!out.includes(m.receiptNumber)) out.push(m.receiptNumber);
  return out;
}

/**
 * The earlier receipts a pick would print again: every receipt number any picked row (or a part of
 * its split payment) is already on. Empty: nothing printed before. Not a refusal, a warning.
 */
export function earlierReceiptsForPick(
  rows: readonly ReceiptLedgerRow[],
  pickedIds: readonly string[],
  marks: Map<string, PrintedMark[]>,
  patientId = "",
): string[] {
  const pick = expandReceiptPick(rows, pickedIds, patientId);
  const ids = pick.ok ? pick.paymentIds : pickedIds;
  const out: string[] = [];
  for (const id of ids) for (const n of printedNumbersOf(marks, id)) if (!out.includes(n)) out.push(n);
  return out;
}

export type ServicePrintStatus = "printed" | "partly" | "none";

/**
 * A service (treatment) line's printed status: printed when every live payment row on it sits on
 * some saved receipt; partly when only some do; none when none do, or nothing was paid on it yet.
 */
export function servicePrintStatus(
  procedureId: string,
  rows: readonly ReceiptLedgerRow[],
  marks: Map<string, PrintedMark[]>,
): ServicePrintStatus {
  const paid = rows.filter((r) => isLivePayment(r) && r.procedureId === procedureId);
  if (paid.length === 0) return "none";
  const printed = paid.filter((r) => (marks.get(r.id)?.length ?? 0) > 0).length;
  if (printed === 0) return "none";
  return printed === paid.length ? "printed" : "partly";
}

/** Newest first: by date, then by when it was saved. */
export function sortReceiptsNewestFirst<T extends Pick<PrintedReceipt, "date" | "createdAt">>(records: readonly T[]): T[] {
  return records
    .slice()
    .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || createdMillis(b.createdAt) - createdMillis(a.createdAt));
}

/** A YYYY-MM-DD date, or "" for anything else. */
export function validReceiptDate(v: unknown): string {
  const s = String(v ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return "";
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? s : "";
}

export function createdMillis(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (v && typeof v === "object") {
    const t = v as { toMillis?: () => number; seconds?: number; _seconds?: number };
    if (typeof t.toMillis === "function") return Number(t.toMillis()) || 0;
    if (typeof t.seconds === "number") return t.seconds * 1000;
    if (typeof t._seconds === "number") return t._seconds * 1000;
  }
  if (typeof v === "string") {
    const n = Date.parse(v);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

/** A stored record read back into the shape above, defensively (older or partial documents). */
export function printedReceiptFromDoc(id: string, d: Record<string, unknown>): PrintedReceipt {
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const by = d.createdBy && typeof d.createdBy === "object" ? (d.createdBy as Record<string, unknown>) : null;
  return {
    id,
    receiptNumber: typeof d.receiptNumber === "string" ? d.receiptNumber : "",
    receiptSeq: typeof d.receiptSeq === "number" ? d.receiptSeq : null,
    mintedNew: d.mintedNew === true,
    date: typeof d.date === "string" ? d.date : "",
    amount: money2(d.amount),
    paymentIds: strings(d.paymentIds),
    procedureIds: strings(d.procedureIds),
    receiptCount: typeof d.receiptCount === "number" ? d.receiptCount : undefined,
    patientId: typeof d.patientId === "string" ? d.patientId : "",
    branchId: typeof d.branchId === "string" ? d.branchId : null,
    createdBy: by ? { uid: typeof by.uid === "string" ? by.uid : undefined, name: typeof by.name === "string" ? by.name : undefined } : null,
    createdAt: d.createdAt,
    reprints: typeof d.reprints === "number" ? d.reprints : 0,
    status: typeof d.status === "string" ? d.status : "active",
  };
}
