/**
 * One payment, several services: how the money received is shared out, and what the server accepts.
 *
 * The owner's rule: a receipt (إيصال) is ONE payment received — one number, one date, one amount.
 * One payment may cover several services. So the desk ticks the services the patient is paying
 * for, types what was handed over, and the money fills the OLDEST service first:
 *
 *   endo 2000 (oldest), endo 2000, composite 1000 (newest) ticked = 5000; paid 4200
 *   → endo 2000 + endo 2000 + composite 200.
 *
 * Paid more than the ticked services owe: the rest is an unlinked part of the same payment (money
 * on account, the app's existing over-payment rule), never a second receipt.
 *
 * The server writes one ledger row per part (so every per-treatment balance, report and commission
 * keeps working on its own row) and stamps them all with one receipt number and one
 * `receiptGroupId`. Pure: no React, no Firebase.
 */

/** A service the patient still owes something on, as the pay pop-up lists it. */
export type OwedService = {
  id: string;
  /** YYYY-MM-DD. The fill order is by this, oldest first. */
  date?: string | null;
  /** What is still unpaid on it (the patient's part). */
  remaining: number;
};

export type SplitPart = { procedureId: string; amount: number };

export type PaymentSplit = {
  /** The linked shares, oldest service first; a service the money did not reach is left out. */
  parts: SplitPart[];
  /** Paid beyond everything ticked: an unlinked part of the same payment. 0 when none. */
  extra: number;
  /** What the ticked services owe together. */
  tickedTotal: number;
};

/** Money is stored to two decimals. */
export function money2(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

/**
 * Share `amount` over the ticked services, oldest date first (ties keep the order given), never
 * more than each one still owes. Whatever is left after all of them is `extra`.
 */
export function splitPaymentOldestFirst(services: readonly OwedService[], amount: number): PaymentSplit {
  const ordered = services
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => money2(s.remaining) > 0)
    .sort((a, b) => String(a.s.date || "").localeCompare(String(b.s.date || "")) || a.i - b.i)
    .map(({ s }) => s);
  const tickedTotal = money2(ordered.reduce((t, s) => t + money2(s.remaining), 0));
  let left = Math.max(0, money2(amount));
  const parts: SplitPart[] = [];
  for (const s of ordered) {
    if (left < 0.01) break;
    const take = money2(Math.min(left, money2(s.remaining)));
    if (take < 0.01) continue;
    parts.push({ procedureId: s.id, amount: take });
    left = money2(left - take);
  }
  return { parts, extra: left >= 0.01 ? left : 0, tickedTotal };
}

/** What the pay pop-up sends: one entry per part; `procedureId: null` is the unlinked extra. */
export type Allocation = { procedureId: string | null; amount: number };

export function allocationsOf(split: PaymentSplit): Allocation[] {
  return [
    ...split.parts.map((p) => ({ procedureId: p.procedureId, amount: p.amount })),
    ...(split.extra >= 0.01 ? [{ procedureId: null, amount: split.extra }] : []),
  ];
}

/** At most this many services on one receipt: the transaction reads each one and its payments. */
export const MAX_SPLIT_PARTS = 25;

export type AllocationCheck =
  | { ok: true; allocations: Allocation[] }
  | { ok: false; error: string };

/**
 * The server's first look at a split request, before anything is read: every share a real amount,
 * no service twice, at most one unlinked part, and the shares adding up to the amount received.
 * Whether each share fits its service (≤ what is still owed) is asked later, inside the
 * transaction, against the payments actually in the database.
 */
export function checkAllocations(amount: number, raw: unknown): AllocationCheck {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: "Choose what this payment is for." };
  if (raw.length > MAX_SPLIT_PARTS) return { ok: false, error: `One receipt can cover at most ${MAX_SPLIT_PARTS} services.` };
  const out: Allocation[] = [];
  const seen = new Set<string>();
  let unlinked = 0;
  for (const item of raw) {
    const o = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const share = money2(o.amount);
    if (!(share >= 0.01)) return { ok: false, error: "Every part of the payment needs an amount greater than zero." };
    const id = typeof o.procedureId === "string" ? o.procedureId.trim() : "";
    if (id) {
      if (seen.has(id)) return { ok: false, error: "The same treatment is listed twice in this payment." };
      seen.add(id);
      out.push({ procedureId: id, amount: share });
    } else {
      unlinked += 1;
      if (unlinked > 1) return { ok: false, error: "A payment can have only one part on account." };
      out.push({ procedureId: null, amount: share });
    }
  }
  const sum = money2(out.reduce((t, a) => t + a.amount, 0));
  if (Math.abs(sum - money2(amount)) > 0.005) return { ok: false, error: "The parts of this payment do not add up to the amount received." };
  return { ok: true, allocations: out };
}
