/**
 * Close the day on Firestore: read a branch's day, close it in a transaction, reopen it, and the
 * per-clinic switch. The decisions live in lib/dayClose.ts; the only caller that writes is
 * /api/finance/day-close (firestore.rules denies the client both documents).
 *
 *   clinics/{clinicId}/day_closures/{<date>_<branch or main>}  — one per day per branch
 *   clinics/{clinicId}/settings/dayClose                       — { enabled, closingTime, changedBy… }
 *
 * A missing settings doc is "off": every clinic that never turns it on behaves exactly as before.
 */

import { NextResponse } from "next/server";
import { adminDb } from "@/lib/firebaseAdmin";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";
import { LOCATIONS_DOC, parseClinicBranches, type ClinicBranch } from "@/lib/clinicLocations";
import { deliverClinicNotification } from "@/lib/notificationDelivery";
import { logActivityServer } from "@/lib/server/systemLog";
import {
  cashSummary,
  checkClose,
  closureId,
  dateForNewRow,
  DAY_CLOSED,
  DAY_CLOSED_MESSAGE,
  drawerBranchOf,
  isDrawerRow,
  moneyDay,
  newRowDay,
  refusesClosedDayEdit,
  validClosingTime,
  type DayClosure,
  type LedgerRowLite,
  type NoteCounts,
} from "@/lib/dayClose";

export const DAY_CLOSE_SETTINGS_DOC = "dayClose";
export const DAY_CLOSURES = "day_closures";

export type DayCloseActor = { uid: string; name: string; role: string };
export type DayCloseOutcome<T> = ({ ok: true } & T) | { ok: false; status: number; error: string };

const NOTE_KEYS = ["200", "100", "50", "20", "10", "5"] as const;

/** The switch and the closing time. Missing doc = off; missing or bad closing time = "00:00". */
export async function readCloseDaySettings(clinicId: string): Promise<{ enabled: boolean; closingTime: string }> {
  const snap = await adminClinicDoc(clinicId, "settings", DAY_CLOSE_SETTINGS_DOC).get();
  const data = snap.exists ? snap.data() ?? {} : {};
  return { enabled: data.enabled === true, closingTime: validClosingTime(data.closingTime) ?? "00:00" };
}

/** Owner only (the route checks). A closing time not sent keeps the saved one. */
export async function saveCloseDaySettings(args: {
  clinicId: string;
  actor: DayCloseActor;
  enabled: unknown;
  closingTime?: unknown;
}): Promise<DayCloseOutcome<{ enabled: boolean; closingTime: string }>> {
  if (typeof args.enabled !== "boolean") return { ok: false, status: 400, error: "bad-settings" };
  let closingTime: string;
  if (args.closingTime === undefined || args.closingTime === null || args.closingTime === "") {
    closingTime = (await readCloseDaySettings(args.clinicId)).closingTime;
  } else {
    const valid = validClosingTime(args.closingTime);
    if (!valid) return { ok: false, status: 400, error: "bad-closing-time" };
    closingTime = valid;
  }
  await adminClinicDoc(args.clinicId, "settings", DAY_CLOSE_SETTINGS_DOC).set({
    enabled: args.enabled,
    closingTime,
    changedByUid: args.actor.uid,
    changedByName: args.actor.name,
    changedAtMs: Date.now(),
  });
  void logActivityServer({
    clinicId: args.clinicId,
    user: args.actor,
    action: args.enabled ? "Close the day switched on" : "Close the day switched off",
    details: `Closing time ${closingTime}`,
    severity: "MEDIUM",
    module: "finance",
  });
  return { ok: true, enabled: args.enabled, closingTime };
}

/** The clinic's branches, in their settings order (the first is where branchless money goes). */
async function readBranches(clinicId: string): Promise<ClinicBranch[]> {
  const locations = await adminClinicDoc(clinicId, "settings", LOCATIONS_DOC).get();
  return parseClinicBranches(locations.exists ? locations.data() : null);
}

/**
 * The drawer a row's money is in (drawerBranchOf): its own branch, else the clinic's first, else
 * none. Reads the branches only for a row written without one.
 */
export async function drawerBranch(clinicId: string, rowBranchId: unknown): Promise<string | null> {
  if (typeof rowBranchId === "string" && rowBranchId) return rowBranchId;
  return drawerBranchOf(rowBranchId, await readBranches(clinicId));
}

/**
 * That day's ledger rows in one branch's drawer — its own rows, and for the first branch the rows
 * written with no branch (drawerBranchOf) — or every row when no branch is asked for (a clinic
 * with no branches). `branches` saves the read when the caller has them.
 */
export async function readDayRows(
  clinicId: string,
  date: string,
  branchId: string | null,
  branches?: readonly ClinicBranch[],
): Promise<LedgerRowLite[]> {
  const [snap, list] = await Promise.all([
    adminClinicCollection(clinicId, "ledger").where("date", "==", date).get(),
    branchId === null ? Promise.resolve([] as ClinicBranch[]) : branches ? Promise.resolve(branches) : readBranches(clinicId),
  ]);
  return snap.docs
    .map((d) => d.data() as Record<string, unknown>)
    .filter((row) => branchId === null || drawerBranchOf(row.branchId, list) === branchId) as LedgerRowLite[];
}

export async function readClosure(clinicId: string, date: string, branchId: string | null): Promise<DayClosure | null> {
  const snap = await adminClinicDoc(clinicId, DAY_CLOSURES, closureId(date, branchId)).get();
  return snap.exists ? (snap.data() as DayClosure) : null;
}

/** Locked for the ledger: the switch is on and the day is closed for that branch (see closureLocksDay). */
export async function isDayClosed(clinicId: string, date: string, branchId: string | null): Promise<boolean> {
  if (!(await readCloseDaySettings(clinicId)).enabled) return false;
  return closureLocksDay(clinicId, date, branchId);
}

// ---------------------------------------------------------------------------------------------
// The rules every server writer of a dated ledger row shares while the switch is on: the ledger
// route, staff payouts, stock deliveries, the assistant's payments, the insurance patient share.
// Each caller reads the switch ONCE (readCloseDaySettings) and calls these only when it is on, so
// a clinic that never turned it on does no closure reads, moves no date and adds no field.
// ---------------------------------------------------------------------------------------------

export type CloseDaySettings = Awaited<ReturnType<typeof readCloseDaySettings>>;

/** "Today" for money: the money day while the switch is on, the clinic's calendar day while it is off. */
export function moneyTodayFor(settings: CloseDaySettings): string {
  const tz = clinicTimeZone();
  return settings.enabled ? moneyDay(new Date(), tz, settings.closingTime) : ymdInTimeZone(tz);
}

/** A `yyyy-mm-dd` the caller sent, or "" when it sent none (or anything else). */
export function sentDateOf(value: unknown): string {
  const s = String(value || "");
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
}

/**
 * Is this day closed for this branch? Its own closure, or a whole-clinic ("main") one, which was
 * counted over every row of that date. A reopened day is open. Does NOT read the switch: callers
 * have read it already. `txn` reads inside a transaction (reads come before writes).
 */
export async function closureLocksDay(
  clinicId: string,
  date: string,
  branchId: string | null,
  txn?: FirebaseFirestore.Transaction,
): Promise<boolean> {
  const refs = [adminClinicDoc(clinicId, DAY_CLOSURES, closureId(date, branchId))];
  if (branchId) refs.push(adminClinicDoc(clinicId, DAY_CLOSURES, closureId(date, null)));
  const snaps = txn ? await txn.getAll(...refs) : await adminDb().getAll(...refs);
  return snaps.some((s) => s.exists && s.data()?.status === "closed");
}

/**
 * Where a NEW row lands while the switch is on. No date, or today's calendar date, means the money
 * day (the closing time only moves "today"); then a closed day sends it on to the next open one,
 * and the row says where it came from. Days after the money day cannot be closed, so this ends.
 * A row written with no branch, in a clinic with branches, is judged by the first branch's drawer
 * (drawerBranchOf), the one that counts it.
 */
export async function placeNewRow(
  clinicId: string,
  settings: CloseDaySettings,
  sentDate: string,
  branchId: string | null,
): Promise<{ date: string; movedFromClosedDay?: string }> {
  const tz = clinicTimeZone();
  const start = newRowDay({ sentDate, calendarToday: ymdInTimeZone(tz), moneyToday: moneyDay(new Date(), tz, settings.closingTime) });
  const drawer = await drawerBranch(clinicId, branchId);
  let date = start;
  for (let i = 0; i < 400; i++) {
    const next = dateForNewRow(date, await closureLocksDay(clinicId, date, drawer));
    if (!next.movedFrom) break;
    date = next.date;
  }
  // Omitted, never undefined, when it did not move: Firestore refuses an undefined field.
  return date === start ? { date } : { date, movedFromClosedDay: start };
}

/**
 * Editing, moving or deleting a row on a closed day: only the Owner. Both the day the row sits on
 * and, for a move, the day it would go to, each with the row's drawer (its own branch, or the
 * first branch for a row written without one).
 */
export async function sitsOnClosedDay(args: {
  clinicId: string;
  actor: { role: string };
  row: Record<string, unknown>;
  newDate?: unknown;
  txn?: FirebaseFirestore.Transaction;
}): Promise<boolean> {
  // The Owner is never refused, so the Owner's edits do not pay for the closure reads.
  if (!refusesClosedDayEdit({ closed: true, role: args.actor.role })) return false;
  const dates = new Set<string>();
  for (const d of [args.row.date, args.newDate]) {
    const date = sentDateOf(d);
    if (date) dates.add(date);
  }
  if (dates.size === 0) return false;
  const drawer = await drawerBranch(args.clinicId, args.row.branchId);
  for (const date of dates) {
    const closed = await closureLocksDay(args.clinicId, date, drawer, args.txn);
    if (refusesClosedDayEdit({ closed, role: args.actor.role })) return true;
  }
  return false;
}

/**
 * The side doors — the bin (a patient's file), a restore from it, an appointment deleted with its
 * services, the assistant's edits and deletes: does this change touch a cash row (isDrawerRow) on
 * a closed day, by someone who is not the Owner? True = refuse with dayClosedRefusal().
 *
 * Reads the switch once, and only when it could matter: the Owner and a change with no cash row
 * read nothing, and with the switch off no closure is looked up. `newDate` is where a moved row
 * would go. Each (day, drawer) is looked up once, however many rows sit on it.
 */
export async function cashChangeOnClosedDay(args: {
  clinicId: string;
  actor: { role: string };
  rows: ReadonlyArray<{ row: Record<string, unknown>; newDate?: unknown }>;
  txn?: FirebaseFirestore.Transaction;
}): Promise<boolean> {
  if (!refusesClosedDayEdit({ closed: true, role: args.actor.role })) return false;
  const cash = args.rows.filter((r) => isDrawerRow(r.row));
  if (cash.length === 0) return false;
  if (!(await readCloseDaySettings(args.clinicId)).enabled) return false;
  const asked = new Set<string>();
  for (const r of cash) {
    const key = `${sentDateOf(r.row.date)}|${String(r.row.branchId ?? "")}|${sentDateOf(r.newDate)}`;
    if (asked.has(key)) continue;
    asked.add(key);
    if (await sitsOnClosedDay({ clinicId: args.clinicId, actor: args.actor, row: r.row, newDate: r.newDate, txn: args.txn })) return true;
  }
  return false;
}

/** The 403 every writer answers with for a closed day. */
export function dayClosedRefusal() {
  return NextResponse.json({ ok: false, error: DAY_CLOSED_MESSAGE, reason: DAY_CLOSED }, { status: 403 });
}

/** The optional note counts from the counter screen: whole numbers of zero or more, known notes only. */
function parseNotes(v: unknown): { ok: true; notes?: NoteCounts } | { ok: false } {
  if (v === undefined || v === null) return { ok: true };
  if (typeof v !== "object" || Array.isArray(v)) return { ok: false };
  const sent = v as Record<string, unknown>;
  if (Object.keys(sent).some((k) => !(NOTE_KEYS as readonly string[]).includes(k))) return { ok: false };
  const notes = {} as NoteCounts;
  for (const key of NOTE_KEYS) {
    const n = sent[key] === undefined ? 0 : Number(sent[key]);
    if (!Number.isInteger(n) || n < 0) return { ok: false };
    notes[key] = n;
  }
  return { ok: true, notes };
}

/**
 * Close one branch's day. The should-be is worked out from the rows first; the closure document
 * is then read and written in one transaction, so two people pressing Close together produce one
 * closure and one "already closed". `expectedCash` is the should-be the counter screen showed: a
 * different one now is a 409 "numbers-changed" (money moved while the drawer was counted).
 * `alertSent` says whether the Owner's summary actually went out (bell, push or WhatsApp).
 */
export async function closeDay(args: {
  clinicId: string;
  date: string;
  branchId: string | null;
  branchName: string | null;
  countedCash: unknown;
  reason: unknown;
  notes: unknown;
  expectedCash?: unknown;
  branches?: readonly ClinicBranch[];
  actor: DayCloseActor;
}): Promise<DayCloseOutcome<{ closure: DayClosure; alertSent: boolean }>> {
  const { clinicId, date, branchId, actor } = args;
  const notes = parseNotes(args.notes);
  if (!notes.ok) return { ok: false, status: 400, error: "bad-count" };

  // The should-be is a snapshot: the day's rows as read just before the close, outside the transaction.
  const summary = cashSummary(await readDayRows(clinicId, date, branchId, args.branches));
  const ref = adminClinicDoc(clinicId, DAY_CLOSURES, closureId(date, branchId));

  const result = await adminDb().runTransaction(async (txn): Promise<DayCloseOutcome<{ closure: DayClosure }>> => {
    const snap = await txn.get(ref);
    const already = snap.exists ? (snap.data() as DayClosure) : null;
    const verdict = checkClose({
      expectedCash: summary.expectedCash,
      countedCash: args.countedCash,
      reason: args.reason,
      already,
      shownExpectedCash: args.expectedCash,
    });
    if (!verdict.ok) {
      const conflict = verdict.error === "already-closed" || verdict.error === "numbers-changed";
      return { ok: false, status: conflict ? 409 : 400, error: verdict.error };
    }
    // Optional fields are left out rather than set to undefined, which Firestore refuses.
    const closure: DayClosure = {
      date,
      branchId,
      status: "closed",
      expectedCash: summary.expectedCash,
      countedCash: verdict.countedCash,
      difference: verdict.difference,
      ...(verdict.reason ? { reason: verdict.reason } : {}),
      ...(notes.notes ? { notes: notes.notes } : {}),
      cashIn: summary.cashIn,
      cashOut: summary.cashOut,
      cardIn: summary.cardIn,
      instapayIn: summary.instapayIn,
      closedByUid: actor.uid,
      closedByName: actor.name,
      closedAtMs: Date.now(),
    };
    txn.set(ref, closure);
    return { ok: true, closure };
  });
  if (!result.ok) return result;

  void logActivityServer({
    clinicId,
    user: actor,
    action: "Day Closed",
    details: `${date}${args.branchName ? ` ${args.branchName}` : ""}: counted ${result.closure.countedCash}, should be ${result.closure.expectedCash}, difference ${result.closure.difference}`,
    severity: "MEDIUM",
    module: "finance",
  });
  // The alert is a courtesy about a close that already happened: it never fails the close.
  let alertSent = false;
  try {
    alertSent = await notifyDayClosed(clinicId, result.closure, args.branchName);
  } catch (error) {
    console.error("dayClosed alert failed", error);
  }
  return { ...result, alertSent };
}

/** Owner only (the route checks). Keeps the numbers; adds who reopened and when. */
export async function reopenDay(args: {
  clinicId: string;
  date: string;
  branchId: string | null;
  actor: DayCloseActor;
}): Promise<DayCloseOutcome<Record<never, never>>> {
  const ref = adminClinicDoc(args.clinicId, DAY_CLOSURES, closureId(args.date, args.branchId));
  const result = await adminDb().runTransaction(async (txn): Promise<DayCloseOutcome<Record<never, never>>> => {
    const snap = await txn.get(ref);
    const closure = snap.exists ? (snap.data() as DayClosure) : null;
    if (!closure) return { ok: false, status: 404, error: "not-closed" };
    if (closure.status !== "closed") return { ok: false, status: 409, error: "not-closed" };
    txn.update(ref, {
      status: "reopened",
      reopenedByUid: args.actor.uid,
      reopenedByName: args.actor.name,
      reopenedAtMs: Date.now(),
    });
    return { ok: true };
  });
  if (result.ok) {
    void logActivityServer({
      clinicId: args.clinicId,
      user: args.actor,
      action: "Day Reopened",
      details: `${args.date}${args.branchId ? ` (${args.branchId})` : ""}`,
      severity: "HIGH",
      module: "finance",
    });
  }
  return result;
}

const egp = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

function clockAt(ms: number): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: clinicTimeZone(), hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));
}

/** The Owner's summary: branch, counted, should-be, difference + reason, Card and InstaPay, who and when. */
export function dayClosedText(closure: DayClosure, branchName: string | null): { title: string; body: string } {
  const where = branchName ? ` — ${branchName}` : "";
  const at = clockAt(closure.closedAtMs);
  const diff = closure.difference > 0 ? `+${egp(closure.difference)}` : egp(closure.difference);
  const en = [
    `${branchName ? `${branchName} · ` : ""}${closure.date}`,
    `Counted ${egp(closure.countedCash)} EGP · should be ${egp(closure.expectedCash)} EGP · difference ${diff}`,
    ...(closure.reason ? [`Reason: ${closure.reason}`] : []),
    `Card ${egp(closure.cardIn)} · InstaPay ${egp(closure.instapayIn)}`,
    `Closed by ${closure.closedByName} at ${at}`,
  ];
  const ar = [
    `${branchName ? `${branchName} · ` : ""}${closure.date}`,
    `اتعد في الدرج ${egp(closure.countedCash)} جنيه · المفروض ${egp(closure.expectedCash)} جنيه · الفرق ${diff}`,
    ...(closure.reason ? [`السبب: ${closure.reason}`] : []),
    `فيزا ${egp(closure.cardIn)} · إنستاباي ${egp(closure.instapayIn)}`,
    `قفله ${closure.closedByName} الساعة ${at}`,
  ];
  return { title: `Day closed${where} / اليوم اتقفل${where}`, body: `${en.join("\n")}\n\n${ar.join("\n")}` };
}

/** True when the summary reached someone: a bell row, a push or a WhatsApp message. */
async function notifyDayClosed(clinicId: string, closure: DayClosure, branchName: string | null): Promise<boolean> {
  const { title, body } = dayClosedText(closure, branchName);
  const sent = await deliverClinicNotification(clinicId, { title, body }, {
    event: "dayClosed",
    channel: "alpha_money",
    data: { screen: "money" },
    whatsappText: `*${title}*\n${body}`,
  });
  return sent.bellWritten || sent.pushed > 0 || sent.whatsapped > 0;
}
