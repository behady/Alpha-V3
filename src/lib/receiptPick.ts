/**
 * Which payments the «طباعة إيصال» (Print receipt) button on a patient's Finance tab can print.
 *
 * The same set that carries a small printer icon in the history list: payment rows that are not
 * deleted or cancelled. Newest first by date; on the same date the later-created one first, the
 * order the Finance tab already lists rows in. Pure: no React, no Firebase.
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

/**
 * Which payments are ticked when the pop-up opens: every payment dated `today` (the clinic's local
 * day, YYYY-MM-DD, passed in); if there is none today, the newest payment alone; none for none.
 * `choices` is `printablePayments(...)`'s list (newest first).
 */
export function preTickedPayments(choices: readonly Pick<ReceiptPickRow, "id" | "date">[], today: string): string[] {
  const todays = choices.filter((r) => (r.date || "") === today).map((r) => r.id);
  if (todays.length) return todays;
  return choices.length ? [choices[0].id] : [];
}
