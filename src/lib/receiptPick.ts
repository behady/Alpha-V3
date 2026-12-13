/**
 * Which receipts the «طباعة إيصال» (Print receipt) button on a patient's Finance tab — and the
 * receipts list in the booking pop-up — offer for printing again.
 *
 * One payment split over several services is several ledger rows sharing a `receiptGroupId`, and
 * it is listed ONCE (one tick). Staff tick any of these and print ONE receipt: one ticked keeps its
 * own number; two or more get a new number from the server (lib/printedReceipts). Pure: no React,
 * no Firebase.
 */

export interface ReceiptPickRow {
  id: string;
  type: string;
  date?: string | null;
  status?: string | null;
  /** A Firestore Timestamp (toMillis), a plain millisecond number, or nothing on older rows. */
  createdAt?: unknown;
}

function createdMillis(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (v && typeof v === "object") {
    const t = v as { toMillis?: () => number; seconds?: number };
    if (typeof t.toMillis === "function") return Number(t.toMillis()) || 0;
    if (typeof t.seconds === "number") return t.seconds * 1000;
  }
  return 0;
}

export function printablePayments<T extends ReceiptPickRow>(rows: readonly T[]): T[] {
  return rows
    .filter((r) => r.type === "payment" && r.status !== "deleted" && r.status !== "cancelled")
    .slice()
    .sort((a, b) => {
      const dA = a.date || "";
      const dB = b.date || "";
      if (dA !== dB) return dB.localeCompare(dA);
      return createdMillis(b.createdAt) - createdMillis(a.createdAt);
    });
}

export interface ReceiptListRow extends ReceiptPickRow {
  paid?: number | null;
  amount?: number | null;
  method?: string | null;
  description?: string | null;
  procedureId?: string | null;
  receiptNumber?: string | null;
  receiptGroupId?: string | null;
}

/** One receipt = one payment received: its rows (one, or the parts of a split payment). */
export type ReceiptListItem<T extends ReceiptListRow = ReceiptListRow> = {
  /** The group id, or the row id of a payment never split. */
  key: string;
  /** The row to print from (any row of the receipt prints the whole receipt). */
  paymentId: string;
  rows: T[];
  date: string;
  amount: number;
  /** The stored number; null on rows older than numbering (they print their P-… fallback). */
  receiptNumber: string | null;
  method: string;
};

const rowMoney = (r: ReceiptListRow) => Number(r.paid) || Number(r.amount) || 0;

/**
 * Every receipt on the account, newest first: payments in `printablePayments` order, the rows of
 * one split payment folded into one item where its first (newest) row stands.
 */
export function receiptList<T extends ReceiptListRow>(rows: readonly T[]): ReceiptListItem<T>[] {
  const out: ReceiptListItem<T>[] = [];
  const byGroup = new Map<string, ReceiptListItem<T>>();
  for (const r of printablePayments(rows)) {
    const group = String(r.receiptGroupId || "").trim();
    const existing = group ? byGroup.get(group) : undefined;
    if (existing) {
      existing.rows.push(r);
      existing.amount = Math.round((existing.amount + rowMoney(r)) * 100) / 100;
      if (!existing.receiptNumber && r.receiptNumber?.trim()) existing.receiptNumber = r.receiptNumber.trim();
      continue;
    }
    const item: ReceiptListItem<T> = {
      key: group || r.id,
      paymentId: r.id,
      rows: [r],
      date: r.date || "",
      amount: Math.round(rowMoney(r) * 100) / 100,
      receiptNumber: r.receiptNumber?.trim() || null,
      method: String(r.method || ""),
    };
    out.push(item);
    if (group) byGroup.set(group, item);
  }
  return out;
}

/**
 * Which receipts are ticked when the «طباعة إيصال» pop-up opens: every one dated `today` (the
 * clinic's local day, YYYY-MM-DD, passed in); if there is none today, the newest alone; none for
 * none. `choices` is newest first (`receiptList`'s order).
 */
export function preTickedPayments(choices: readonly { id: string; date?: string | null }[], today: string): string[] {
  const todays = choices.filter((r) => (r.date || "") === today).map((r) => r.id);
  if (todays.length) return todays;
  return choices.length ? [choices[0].id] : [];
}
