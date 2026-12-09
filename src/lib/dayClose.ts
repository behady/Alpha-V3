/**
 * Close the day: the desk counts the cash drawer at night and locks the day, per branch.
 *
 * A per-clinic switch, off by default: a clinic that never turns it on keeps every ledger action
 * exactly as before. While it is on, each clinic's money day ends at its own closing time (default
 * "00:00", the plain calendar day), a row dated on a closed day moves to the next day, and only the
 * Owner may edit a row that sits on a closed day.
 *
 * "The drawer starts every day empty": what it should hold is that day's cash taken (patient
 * payments and manual income) minus that day's cash expenses. Card, InstaPay and Insurance money
 * never passes through it.
 *
 * Pure: the day-close route and the ledger route pass what they read, the test passes fixtures.
 */

import { isOwnerRole } from "@/lib/permissions";
import { normalizeMethod } from "@/lib/reports/ledgerStats";

export const DAY_CLOSED = "DAY_CLOSED";

export const DAY_CLOSED_MESSAGE =
  "This day has already been closed and its cash counted. Only the Owner can change, move or delete its records — ask the Owner, or record it on today. / اليوم ده اتقفل خلاص والدرج اتعد. تعديل أو نقل أو مسح حاجة فيه بيعمله المالك بس — اطلب منه، أو سجّلها بتاريخ النهارده.";

export type NoteCounts = Record<"200" | "100" | "50" | "20" | "10" | "5", number>;

/** `clinics/{clinicId}/day_closures/{closureId}`. Optional fields are omitted, never `undefined`. */
export type DayClosure = {
  date: string;
  branchId: string | null;
  status: "closed" | "reopened";
  expectedCash: number;
  countedCash: number;
  /** counted − expected, 2 decimals. */
  difference: number;
  /** Required when the difference is not zero. */
  reason?: string;
  notes?: NoteCounts;
  cashIn: number;
  cashOut: number;
  cardIn: number;
  instapayIn: number;
  closedByUid: string;
  closedByName: string;
  closedAtMs: number;
  reopenedByUid?: string;
  reopenedByName?: string;
  reopenedAtMs?: number;
};

export type LedgerRowLite = {
  type: string;
  amount?: number;
  paid?: number;
  cost?: number;
  method?: unknown;
  deleted?: boolean;
};

/** Money is stored to two decimals, as the ledger route's `money()`. */
function money(value: number): number {
  return Number((Number(value) || 0).toFixed(2));
}

/** One closure per day per branch; no branch is "main". */
export function closureId(date: string, branchId: string | null): string {
  return `${date}_${branchId || "main"}`;
}

/**
 * The day's money by way of paying, and what the drawer should hold. A payment's or income's
 * value is `paid`, else `amount` — as the daily sheet reads it; an expense's is `cost`, else
 * `amount` — as `ledgerCashValue` reads it. A method that folds to "Other" is in no bucket.
 */
export function cashSummary(rows: readonly LedgerRowLite[]): {
  cashIn: number;
  cashOut: number;
  cardIn: number;
  instapayIn: number;
  expectedCash: number;
} {
  let cashIn = 0;
  let cashOut = 0;
  let cardIn = 0;
  let instapayIn = 0;
  for (const row of rows) {
    if (!row || row.deleted) continue;
    const method = normalizeMethod(row.method);
    if (row.type === "payment" || row.type === "income") {
      const value = Number(row.paid ?? row.amount) || 0;
      if (method === "Cash") cashIn += value;
      else if (method === "Card") cardIn += value;
      else if (method === "InstaPay") instapayIn += value;
    } else if (row.type === "expense") {
      if (method === "Cash") cashOut += Number(row.cost) || Number(row.amount) || 0;
    }
  }
  return {
    cashIn: money(cashIn),
    cashOut: money(cashOut),
    cardIn: money(cardIn),
    instapayIn: money(instapayIn),
    expectedCash: money(cashIn - cashOut),
  };
}

/** A count the screen sent: a number (or numeric string) of zero or more. */
function parseCount(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.trim());
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  return null;
}

/**
 * May this count close the day: not already closed, counted against the should-be the server
 * works out now, a real count, and a reason for any difference. `shownExpectedCash` is the
 * should-be the counter screen showed; when it no longer matches, money came in or went out while
 * the drawer was being counted, and the count must be done again ("numbers-changed").
 */
export function checkClose(input: {
  expectedCash: number;
  countedCash: unknown;
  reason: unknown;
  already: DayClosure | null;
  shownExpectedCash?: unknown;
}):
  | { ok: true; countedCash: number; difference: number; reason?: string }
  | { ok: false; error: "already-closed" | "numbers-changed" | "bad-count" | "reason-needed" } {
  if (input.already && input.already.status === "closed") return { ok: false, error: "already-closed" };
  if (input.shownExpectedCash !== undefined && input.shownExpectedCash !== null) {
    const sent = input.shownExpectedCash;
    const shown = typeof sent === "number" ? sent : typeof sent === "string" && sent.trim() !== "" ? Number(sent.trim()) : Number.NaN;
    if (!Number.isFinite(shown) || money(shown) !== money(input.expectedCash)) return { ok: false, error: "numbers-changed" };
  }
  const parsed = parseCount(input.countedCash);
  if (parsed === null) return { ok: false, error: "bad-count" };
  const countedCash = money(parsed);
  const difference = money(countedCash - money(input.expectedCash));
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (difference !== 0 && !reason) return { ok: false, error: "reason-needed" };
  return reason ? { ok: true, countedCash, difference, reason } : { ok: true, countedCash, difference };
}

/** `date` (yyyy-mm-dd) moved by whole calendar days. */
function shiftDay(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const anchor = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  anchor.setUTCDate(anchor.getUTCDate() + days);
  return anchor.toISOString().slice(0, 10);
}

/** The calendar day before `date` (yyyy-mm-dd). */
export function previousDay(date: string): string {
  return shiftDay(date, -1);
}

/**
 * The day the Close button is for: the latest money day still open. When the money day before
 * today was never closed (the closing time passed, or the desk forgot), that day — the sheet stays
 * on it; once it is closed, today's money day.
 *
 * Only a day the switch was on for: `switchedOnAtMs` (settings `changedAtMs`) before the end of
 * the previous money day, i.e. it falls on a money day before today's. Missing = just turned on,
 * so the first day after the Owner turns it on opens on today, never on a day nobody meant to count.
 */
export function dayToOffer(args: {
  moneyToday: string;
  previousClosed: boolean;
  switchedOnAtMs: number | null | undefined;
  timeZone: string;
  closingTime: string;
}): string {
  const on = args.switchedOnAtMs;
  if (typeof on !== "number" || !Number.isFinite(on)) return args.moneyToday;
  if (moneyDay(new Date(on), args.timeZone, args.closingTime) >= args.moneyToday) return args.moneyToday;
  return args.previousClosed ? args.moneyToday : previousDay(args.moneyToday);
}

/**
 * The rows the drawer counts and a closed day protects from the side doors (the bin, a restore,
 * an appointment's delete, the assistant): payments, income and expenses. A treatment charge is
 * not money that moved.
 */
export function isDrawerRow(row: { type?: unknown } | null | undefined): boolean {
  const type = row?.type;
  return type === "payment" || type === "income" || type === "expense";
}

/**
 * Whose drawer a row's money is in. A row stamped with a branch: that branch. A row written with
 * none (an old row, a stock delivery, an assistant payment) in a clinic with branches: the first
 * branch, the one every automatic money row falls back to (branchForAutomaticRow). A clinic with
 * no branches: null, its one "main" drawer. The drawer count and the lock both ask this.
 */
export function drawerBranchOf(rowBranchId: unknown, branches: readonly { id: string }[]): string | null {
  if (typeof rowBranchId === "string" && rowBranchId) return rowBranchId;
  return branches[0]?.id ?? null;
}

/** A new row dated on a closed day goes to the next day, and says where it came from. */
export function dateForNewRow(date: string, closed: boolean): { date: string; movedFrom?: string } {
  return closed ? { date: shiftDay(date, 1), movedFrom: date } : { date };
}

/**
 * The date a NEW ledger row gets while the switch is on: no date, or today's calendar date, means
 * the money day; an explicit older date is kept — the closing time only moves "today".
 */
export function newRowDay(args: { sentDate: string | ""; calendarToday: string; moneyToday: string }): string {
  if (args.sentDate === "" || args.sentDate === args.calendarToday) return args.moneyToday;
  return args.sentDate;
}

/** Editing, moving or deleting a row on a closed day: only the Owner. */
export function refusesClosedDayEdit(args: { closed: boolean; role: string }): boolean {
  return args.closed && !isOwnerRole(args.role);
}

/**
 * "HH:MM", 24-hour, on a quarter hour, from 00:00 to 06:00 (a late-night clinic) or from 18:00 to
 * 23:45 (an evening close); anything else is null.
 */
export function validClosingTime(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = /^([01]\d|2[0-3]):(00|15|30|45)$/.exec(v);
  if (!m) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  return minutes <= 6 * 60 || minutes >= 18 * 60 ? v : null;
}

/** Local date and minutes past midnight of `now` in `timeZone`. */
function localDateAndMinutes(now: Date, timeZone: string): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  // `hour` comes back as 24 rather than 0 for midnight in some engines.
  const hour = Number(get("hour")) % 24;
  return { date: `${get("year")}-${get("month")}-${get("day")}`, minutes: hour * 60 + Number(get("minute")) };
}

/**
 * The money day `now` belongs to at a clinic closing at `closingTime`. A closing time after
 * midnight (before noon) keeps the small hours on yesterday; one in the evening (noon or later)
 * puts the late hours on tomorrow; "00:00" is the plain calendar day.
 */
export function moneyDay(now: Date, timeZone: string, closingTime: string): string {
  const { date, minutes } = localDateAndMinutes(now, timeZone);
  const valid = validClosingTime(closingTime) ?? "00:00";
  const [h, m] = valid.split(":").map(Number);
  const closing = h * 60 + m;
  if (closing === 0) return date;
  if (closing < 12 * 60) return minutes < closing ? shiftDay(date, -1) : date;
  return minutes >= closing ? shiftDay(date, 1) : date;
}
