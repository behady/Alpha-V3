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

import { adminDb } from "@/lib/firebaseAdmin";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { clinicTimeZone } from "@/lib/clinicDate";
import { deliverClinicNotification } from "@/lib/notificationDelivery";
import { logActivityServer } from "@/lib/server/systemLog";
import {
  cashSummary,
  checkClose,
  closureId,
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

/** That day's ledger rows for one branch (all rows in a clinic with no branches). */
export async function readDayRows(clinicId: string, date: string, branchId: string | null): Promise<LedgerRowLite[]> {
  const snap = await adminClinicCollection(clinicId, "ledger").where("date", "==", date).get();
  return snap.docs
    .map((d) => d.data() as Record<string, unknown>)
    .filter((row) => branchId === null || row.branchId === branchId) as LedgerRowLite[];
}

export async function readClosure(clinicId: string, date: string, branchId: string | null): Promise<DayClosure | null> {
  const snap = await adminClinicDoc(clinicId, DAY_CLOSURES, closureId(date, branchId)).get();
  return snap.exists ? (snap.data() as DayClosure) : null;
}

/** Locked for the ledger: the switch is on and the closure is "closed" (a reopened day is open). */
export async function isDayClosed(clinicId: string, date: string, branchId: string | null): Promise<boolean> {
  if (!(await readCloseDaySettings(clinicId)).enabled) return false;
  const closure = await readClosure(clinicId, date, branchId);
  return closure?.status === "closed";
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
 * closure and one "already closed".
 */
export async function closeDay(args: {
  clinicId: string;
  date: string;
  branchId: string | null;
  branchName: string | null;
  countedCash: unknown;
  reason: unknown;
  notes: unknown;
  actor: DayCloseActor;
}): Promise<DayCloseOutcome<{ closure: DayClosure }>> {
  const { clinicId, date, branchId, actor } = args;
  const notes = parseNotes(args.notes);
  if (!notes.ok) return { ok: false, status: 400, error: "bad-count" };

  // The should-be is a snapshot: the day's rows as read just before the close, outside the transaction.
  const summary = cashSummary(await readDayRows(clinicId, date, branchId));
  const ref = adminClinicDoc(clinicId, DAY_CLOSURES, closureId(date, branchId));

  const result = await adminDb().runTransaction(async (txn): Promise<DayCloseOutcome<{ closure: DayClosure }>> => {
    const snap = await txn.get(ref);
    const already = snap.exists ? (snap.data() as DayClosure) : null;
    const verdict = checkClose({ expectedCash: summary.expectedCash, countedCash: args.countedCash, reason: args.reason, already });
    if (!verdict.ok) return { ok: false, status: verdict.error === "already-closed" ? 409 : 400, error: verdict.error };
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
  try {
    await notifyDayClosed(clinicId, result.closure, args.branchName);
  } catch (error) {
    console.error("dayClosed alert failed", error);
  }
  return result;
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

async function notifyDayClosed(clinicId: string, closure: DayClosure, branchName: string | null): Promise<void> {
  const { title, body } = dayClosedText(closure, branchName);
  await deliverClinicNotification(clinicId, { title, body }, {
    event: "dayClosed",
    channel: "alpha_money",
    data: { screen: "money" },
    whatsappText: `*${title}*\n${body}`,
  });
}
