// Ortho money (part 1): the instalment engine. Pure maths, no Firebase.
// Spec: docs/superpowers/specs/2026-12-07-ortho-money-design.md §2 (table, money order, work done,
// late) and §6 (stopping a case).
//
// The table is never stored: it is drawn from the case, and every payment is re-applied in order
// each time, so a plan change or a corrected payment simply redraws everything.
import type { Allocation, Instalment, OrthoCase, OrthoPayment, OrthoState } from "./types";

const r2 = (x: number) => Math.round(x * 100) / 100;

/** Instalment n's due date: `dueDay` of the month n months after the start (or that month's last day). */
function dueDate(startDate: string, n: number, dueDay: number): string {
  const [y, m] = startDate.split("-").map(Number);
  const m0 = m - 1 + n;
  const year = y + Math.floor(m0 / 12);
  const month = (m0 % 12) + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(dueDay, lastDay);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** The agreed table: row 0 is the down payment (due on the start date), rows 1..months the instalments. */
export function orthoTable(c: OrthoCase): { n: number; due: string; amount: number }[] {
  const rows = [{ n: 0, due: c.startDate, amount: c.downPayment }];
  const months = Math.max(0, Math.floor(c.months));
  const each = months > 0 ? Math.round((c.total - c.downPayment) / months) : 0;
  for (let n = 1; n <= months; n++) {
    const amount = n === months ? c.total - c.downPayment - each * (months - 1) : each;
    rows.push({ n, due: dueDate(c.startDate, n, c.dueDay), amount });
  }
  return rows;
}

// A row while money is being applied: how much of it the opening figure paid, and how much was
// paid "ahead" (step 2: money left over after everything already due, taken off the last rows).
type Row = { n: number; due: string; amount: number; paid: number; opening: number; ahead: number };

const freshRows = (table: { n: number; due: string; amount: number }[]): Row[] =>
  table.map((t) => ({ ...t, paid: 0, opening: 0, ahead: 0 }));

const byOrder = (a: OrthoPayment, b: OrthoPayment) =>
  a.date < b.date ? -1 : a.date > b.date ? 1
    : a.createdAtMs !== b.createdAtMs ? a.createdAtMs - b.createdAtMs
      : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/** The order payments are applied in: date, then when they were taken, then id. */
export const orthoPaymentOrder = byOrder;

const sum = (xs: readonly { amount: number }[]) => r2(xs.reduce((a, x) => a + x.amount, 0));

/** The opening "already paid before" figure pays the oldest rows first. It is never work. */
function applyOpening(rows: Row[], openingPaid: number) {
  let left = r2(openingPaid);
  for (const row of rows) {
    if (left <= 0) break;
    const take = r2(Math.min(left, row.amount - row.paid));
    if (take <= 0) continue;
    row.paid = r2(row.paid + take);
    row.opening = r2(row.opening + take);
    left = r2(left - take);
  }
}

/** One payment: (a) what is due on its date, oldest first, then its own instalment if paid early;
 *  (b) the rest off the last rows. */
function applyPayment(rows: Row[], p: OrthoPayment): Allocation {
  const out: Allocation = { toDown: 0, toInstalments: 0, ahead: 0 };
  let left = r2(p.amount);
  const put = (row: Row, isAhead: boolean) => {
    const take = r2(Math.min(left, row.amount - row.paid));
    if (take <= 0) return;
    row.paid = r2(row.paid + take);
    left = r2(left - take);
    if (row.n === 0) out.toDown = r2(out.toDown + take);
    else out.toInstalments = r2(out.toInstalments + take);
    if (isAhead) {
      row.ahead = r2(row.ahead + take);
      out.ahead = r2(out.ahead + take);
    }
  };
  for (const row of rows) {
    if (left <= 0) break;
    if (row.due <= p.date) put(row, false);
  }
  // Ruling R8: paying a few days early pays this period's own instalment (the first one falling due
  // on or after the payment date), not the end of the plan. It is not "ahead": its work counts on
  // its own due date. When an instalment is due on the payment date itself, (a) already covered it.
  const own = rows.find((row) => row.due >= p.date);
  if (own && own.due > p.date && left > 0) put(own, false);
  for (let i = rows.length - 1; i >= 0 && left > 0; i--) put(rows[i], true);
  // Anything still left (the case is over-paid) is not applied to any row and counts as no work.
  return out;
}

/** Work done per day as the case stood without a stop, for dates up to `until`. */
function plainWork(rows: Row[], sorted: readonly OrthoPayment[], allocs: Allocation[], until: string, startDate: string) {
  const work: Record<string, number> = {};
  const add = (d: string, x: number) => { if (d <= until && x !== 0) work[d] = r2((work[d] ?? 0) + x); };
  // An instalment's work arrives on its due date, less what was already paid ahead (or by the opening figure).
  for (const row of rows) add(row.due, row.amount - row.opening - row.ahead);
  // Money paid ahead is work on the day it is paid, but never before the case starts: a case may
  // start on a later day and take money before it (owner, 2026-12-09), and no work is done until then.
  sorted.forEach((p, i) => add(p.date < startDate ? startDate : p.date, allocs[i].ahead));
  return work;
}

type Applied = {
  rows: Row[];                 // the rows money can go to now (a stopped case: only those kept, plus a closing one)
  dropped: Row[];              // rows the stop dropped (shown, owe nothing)
  allocs: Allocation[];        // per payment, in `sorted` order
};

/** Applies the opening figure and every payment to the case as it stands now (stopped or not). */
function applyAll(c: OrthoCase, sorted: readonly OrthoPayment[]): Applied {
  const table = orthoTable(c);
  const stop = c.status === "stopped" ? c.stop : undefined;
  if (!stop) {
    const rows = freshRows(table);
    applyOpening(rows, c.openingPaid);
    return { rows, dropped: [], allocs: sorted.map((p) => applyPayment(rows, p)) };
  }
  const S = stop.date;
  const rows = freshRows(table.filter((t) => t.due <= S));
  const dropped = freshRows(table.filter((t) => t.due > S));
  applyOpening(rows, c.openingPaid);

  if (stop.ending === "finalAmount") {
    // Money up to the stop goes to the kept rows; whatever they still lack is replaced by one closing
    // instalment on the stop date that carries the whole final amount still owed.
    const before = sorted.filter((p) => p.date <= S);
    const allocs = new Map<OrthoPayment, Allocation>();
    for (const p of before) allocs.set(p, applyPayment(rows, p));
    const paidByStop = r2(c.openingPaid + sum(before));
    const closing: Row = { n: Math.max(0, Math.floor(c.months)) + 1, due: S, amount: Math.max(0, r2((stop.finalAmount ?? 0) - paidByStop)), paid: 0, opening: 0, ahead: 0 };
    const unpaidKept = rows.filter((r) => r.paid < r.amount);
    const kept = rows.filter((r) => r.paid >= r.amount);
    for (const p of sorted) if (p.date > S) allocs.set(p, applyPayment([closing], p));
    return { rows: [...kept, closing], dropped: [...unpaidKept, ...dropped], allocs: sorted.map((p) => allocs.get(p)!) };
  }

  const allocs = sorted.map((p) => applyPayment(rows, p));
  if (stop.ending === "keepOwed") return { rows, dropped, allocs };
  // writeOff / refund: nothing more is owed, so whatever the kept rows still lack is dropped too.
  return {
    rows: rows.filter((r) => r.paid >= r.amount),
    dropped: [...rows.filter((r) => r.paid < r.amount), ...dropped],
    allocs,
  };
}

function statusOf(row: Row, today: string): Instalment["status"] {
  if (row.paid >= row.amount) return "paid";
  if (row.due < today) return "late";
  if (row.due === today) return "due";
  return row.paid > 0 ? "part" : "future";
}

/** Everything the screens and the server need about a case, as of `today`. */
export function orthoState(
  c: OrthoCase,
  payments: readonly OrthoPayment[],
  refunds: readonly OrthoPayment[],
  today: string,
): OrthoState {
  const sorted = [...payments].sort(byOrder);
  const paymentsSum = sum(sorted);
  const totalPaid = r2(c.openingPaid + paymentsSum);
  const { rows, dropped, allocs } = applyAll(c, sorted);
  const stop = c.status === "stopped" ? c.stop : undefined;

  let remaining: number;
  let work: Record<string, number>;
  if (!stop) {
    remaining = Math.max(0, r2(c.total - totalPaid));
    work = plainWork(rows, sorted, allocs, today, c.startDate);
  } else {
    const S = stop.date;
    if (stop.ending === "keepOwed") remaining = r2(rows.reduce((a, r) => a + (r.amount - r.paid), 0));
    else if (stop.ending === "finalAmount") remaining = Math.max(0, r2((stop.finalAmount ?? 0) - totalPaid));
    else remaining = 0;

    // History before the stop is kept as it was: the case without a stop, up to the stop date.
    // One adjustment on the stop date makes the lifetime work equal what the ending says.
    const plain = freshRows(orthoTable(c));
    applyOpening(plain, c.openingPaid);
    const upToStop = sorted.filter((p) => p.date <= S);
    work = plainWork(plain, upToStop, upToStop.map((p) => applyPayment(plain, p)), S, c.startDate);
    const refundAmount = stop.refundAmount ?? sum(refunds);
    const target =
      stop.ending === "keepOwed" ? r2(paymentsSum + remaining)       // money kept + still owed
        : stop.ending === "writeOff" ? paymentsSum
          : stop.ending === "finalAmount" ? r2((stop.finalAmount ?? 0) - c.openingPaid)
            : r2(paymentsSum - refundAmount);
    const sofar = r2(Object.values(work).reduce((a, x) => a + x, 0));
    const adjust = r2(target - sofar);
    if (adjust !== 0) work[S] = r2((work[S] ?? 0) + adjust);
    if (work[S] === 0) delete work[S];
  }

  // Work is done only when its day arrives: nothing after today.
  const workByDay: Record<string, number> = {};
  for (const [d, x] of Object.entries(work)) if (d <= today) workByDay[d] = x;

  const instalments: Instalment[] = [
    ...rows.map((r) => ({ n: r.n, due: r.due, amount: r.amount, paid: r.paid, status: statusOf(r, today) })),
    ...dropped.map((r) => ({ n: r.n, due: r.due, amount: r.amount, paid: r.paid, status: "dropped" as const })),
  ].sort((a, b) => a.n - b.n);

  const late = instalments.filter((i) => i.status === "late");
  const lateAmount = r2(late.reduce((a, i) => a + (i.amount - i.paid), 0));
  const next = instalments
    .filter((i) => (i.status === "due" || i.status === "future" || i.status === "part"))
    .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.n - b.n))[0];

  return {
    instalments,
    totalPaid,
    remaining,
    lateAmount,
    lateCount: late.length,
    flagged: late.length >= 1,
    nextDue: next ? { date: next.due, amount: r2(next.amount - next.paid) } : null,
    workByDay,
  };
}

/** How a new payment of `amount` on `date` would be applied, after the `prior` ones. */
export function allocateNext(c: OrthoCase, prior: readonly OrthoPayment[], amount: number, date: string): Allocation {
  const next: OrthoPayment = { id: "￿", date, amount, createdAtMs: Number.MAX_SAFE_INTEGER };
  const sorted = [...prior, next].sort(byOrder);
  const { allocs } = applyAll(c, sorted);
  return allocs[sorted.indexOf(next)];
}
