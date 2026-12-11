import { hasAttended, normalizeAppointmentStatus } from "@/lib/appointmentStages";
import { pickPatientPhone } from "@/lib/patientPhone";
import { buildRecoveryList } from "@/lib/paymentRecovery";
import { isFinishedV2Plan } from "@/lib/planFinished";

/**
 * The Recalls work-list: the patients the desk should phone back, in four groups, and the answers
 * the desk gives on each call.
 *
 * Pure: every record is passed in, and "today" arrives as a date key already worked out in the
 * clinic's time zone, so the same input always gives the same list on any server in any zone.
 *
 * One note on imports: `buildRecoveryList` lives in `lib/paymentRecovery`, whose loader reads
 * Firestore, so this module is for server code (the recalls route) and tests. Client code may
 * import its types only.
 *
 * The rules (owner and Fable rulings, 2026-12-10):
 *   checkup — last attended visit (an attended appointment or a clinical note that is not
 *             "Planned") older than the clinic's months; never-visited patients are skipped.
 *   plan    — a treatment plan the patient agreed to (legacy "accepted" or v2 "active"), not
 *             finished, not deleted. One card per patient, the largest total.
 *   missed  — the latest No Show / Cancelled dated today or before is 7–90 days old and nothing after it is a real
 *             booking (only Rescheduled / No Show / Cancelled follow it).
 *   owes    — the Recover Payments balance, worked out from the whole clinic's ledger (a patient's
 *             balance is clinic-wide); a branch view lists only the patients who belong to that
 *             branch, the same membership as groups 1–3. Only built when the caller may see money.
 * Groups 1–3 skip a patient with an upcoming booking. A patient can be in several groups, and an
 * answer belongs to one group only.
 */

export type RecallGroup = "checkup" | "plan" | "missed" | "owes";
export type RecallOutcome = "booked" | "call_later" | "not_interested" | "no_answer";

export const RECALL_GROUPS: readonly RecallGroup[] = ["checkup", "plan", "missed", "owes"];
export const RECALL_OUTCOMES: readonly RecallOutcome[] = ["booked", "call_later", "not_interested", "no_answer"];

/** One stored answer: `clinics/{c}/recall_outcomes/{group}_{patientId}`. No field is ever undefined. */
export type OutcomeDoc = {
  outcome: RecallOutcome;
  /** How many calls went unanswered, kept across later answers; a new round starts after 30 days. */
  tries: number;
  atMs: number;
  by: { uid: string; name: string };
  branchId: string | null;
  /** call_later only. */
  laterUntilMs?: number;
  /** not_interested only, at most 200 characters. */
  reason?: string;
};

export type RecallDetail = {
  lastVisitDate?: string;
  daysOverdue?: number;
  planId?: string;
  planTitle?: string;
  planTotal?: number;
  missedDate?: string;
  missedStatus?: string;
  balance?: number;
};

export type RecallCard = {
  patientId: string;
  name: string;
  phone: string;
  whatsappOptOut: boolean;
  group: RecallGroup;
  detail: RecallDetail;
  answer?: { outcome: RecallOutcome; tries: number; atMs: number; byName: string };
};

export type RecallRecord = { id: string; [key: string]: unknown };

export type RecallListInput = {
  patients: readonly RecallRecord[];
  appointments: readonly RecallRecord[];
  notes: readonly RecallRecord[];
  plans: readonly RecallRecord[];
  ledger: readonly RecallRecord[];
  /** Stored answers keyed by document id (`outcomeDocId(group, patientId)`). */
  outcomes: Readonly<Record<string, OutcomeDoc>>;
  settings: { intervalMonths: number };
  /** Today in the clinic's time zone, "YYYY-MM-DD". */
  todayKey: string;
  nowMs: number;
  /** "" = every branch. */
  branchId: string;
  includeMoney: boolean;
  /** Passed through to `buildRecoveryList`; it does not change the numbers. */
  clinicId?: string;
};

export type RecallList = {
  groups: Record<RecallGroup, RecallCard[]>;
  counts: Record<RecallGroup, number>;
};

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
export const NOT_INTERESTED_HIDE_MS = 90 * DAY_MS;
export const NO_ANSWER_HIDE_MS = 2 * HOUR_MS;
/** An answer older than this belongs to an earlier round: its "No answer" count starts again. */
export const TRIES_ROUND_MS = 30 * DAY_MS;
export const REASON_MAX = 200;
export const DEFAULT_RECALL_MONTHS = 6;
/** An average month, as Reports → Recall counts it. */
const DAYS_PER_MONTH = 30.44;
const MISSED_MIN_DAYS = 7;
const MISSED_MAX_DAYS = 90;
/** Below this a balance is rounding noise (the same floor as Recover Payments). */
const MIN_BALANCE = 1;

/* ---------------------------------------------------------------- small helpers */

function positiveNumber(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** The recall months: `settings/recall.intervalMonths`, else `settings/whatsapp.recallAfterMonths`, else 6. */
export function recallMonths(recallSettings: unknown, whatsappSettings: unknown): number {
  const r = recallSettings && typeof recallSettings === "object" ? (recallSettings as Record<string, unknown>) : {};
  const w = whatsappSettings && typeof whatsappSettings === "object" ? (whatsappSettings as Record<string, unknown>) : {};
  return positiveNumber(r.intervalMonths) ?? positiveNumber(w.recallAfterMonths) ?? DEFAULT_RECALL_MONTHS;
}

export function outcomeDocId(group: RecallGroup, patientId: string): string {
  return `${group}_${patientId}`;
}

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** "YYYY-MM-DD" from a date key, an ISO string, a Date, a Firestore Timestamp or epoch ms. */
function dateKey(v: unknown): string {
  if (typeof v === "string") {
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(v.trim());
    if (m) return m[1];
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
  }
  if (typeof v === "number") return Number.isFinite(v) ? new Date(v).toISOString().slice(0, 10) : "";
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  if (v && typeof v === "object" && "toDate" in v && typeof (v as { toDate: unknown }).toDate === "function") {
    try {
      return dateKey((v as { toDate: () => Date }).toDate());
    } catch {
      return "";
    }
  }
  return "";
}

/** Whole days from `fromKey` to `toKey` (both "YYYY-MM-DD"). */
function daysBetween(fromKey: string, toKey: string): number {
  return Math.round((Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / DAY_MS);
}

/** A slot the patient is not coming to: never an upcoming visit, never a rebooking. */
function isDeadStatus(status: string): boolean {
  return status === "Cancelled" || status === "No Show" || status === "Rescheduled";
}

/** A clinical note for treatment not done yet (status "Planned"); Ongoing and Completed are visits. */
function isPlannedNote(n: RecallRecord): boolean {
  return typeof n.status === "string" && n.status.trim().toLowerCase() === "planned";
}

function isDeletedPlan(p: RecallRecord): boolean {
  return p.deleted === true || p.isDeleted === true || p.status === "deleted" || p.deletedAt != null;
}

function isAgreedPlan(p: RecallRecord): boolean {
  if (isDeletedPlan(p) || isFinishedV2Plan(p)) return false;
  return p.status === "accepted" || (p.planVersion === 2 && p.planStatus === "active");
}

/* ---------------------------------------------------------------- answers */

/**
 * The unanswered calls of the current round: the stored count, or 0 when the answer is more than
 * 30 days old (that was an earlier round of calls, not this one).
 */
export function currentTries(doc: OutcomeDoc | null | undefined, nowMs: number): number {
  if (!doc) return 0;
  const tries = Number(doc.tries);
  if (!Number.isFinite(tries) || tries <= 0) return 0;
  const at = Number(doc.atMs) || 0;
  return nowMs - at > TRIES_ROUND_MS ? 0 : Math.floor(tries);
}

/**
 * The document to store for an answer. `prev` is the stored doc (or null): `tries` carries over,
 * and only `no_answer` adds one; when `prev` is more than 30 days old a new round starts and the
 * count starts again from 0. Optional fields are left out, never set to undefined.
 */
export function outcomeWrite(
  prev: OutcomeDoc | null,
  outcome: RecallOutcome,
  opts: {
    nowMs: number;
    laterUntilMs?: number;
    reason?: string;
    by: { uid: string; name: string };
    branchId: string | null | undefined;
  },
): OutcomeDoc {
  const prevTries = currentTries(prev, opts.nowMs);
  const doc: OutcomeDoc = {
    outcome,
    tries: outcome === "no_answer" ? prevTries + 1 : prevTries,
    atMs: opts.nowMs,
    by: { uid: String(opts.by?.uid ?? ""), name: String(opts.by?.name ?? "") },
    branchId: opts.branchId ? opts.branchId : null,
  };
  if (outcome === "call_later") {
    const until = Number(opts.laterUntilMs);
    // The route always sends a time; a missing one falls back to "in an hour" rather than never.
    doc.laterUntilMs = Number.isFinite(until) && until > opts.nowMs ? until : opts.nowMs + HOUR_MS;
  }
  if (outcome === "not_interested") {
    const reason = typeof opts.reason === "string" ? opts.reason.trim().slice(0, REASON_MAX) : "";
    if (reason) doc.reason = reason;
  }
  return doc;
}

/** Is the card off the list right now because of this answer? */
export function isHidden(doc: OutcomeDoc | null | undefined, nowMs: number): boolean {
  if (!doc) return false;
  const at = Number(doc.atMs) || 0;
  switch (doc.outcome) {
    case "not_interested":
      return nowMs < at + NOT_INTERESTED_HIDE_MS;
    case "call_later":
      return nowMs < (Number(doc.laterUntilMs) || 0);
    case "no_answer":
      return nowMs < at + NO_ANSWER_HIDE_MS;
    default:
      // booked: stored for the record; the booking itself takes the card off groups 1–3.
      return false;
  }
}

/* ---------------------------------------------------------------- the list */

function byText(a: RecallCard, b: RecallCard): number {
  return a.name.localeCompare(b.name) || a.patientId.localeCompare(b.patientId);
}

export function buildRecallList(input: RecallListInput): RecallList {
  const { todayKey, nowMs, branchId } = input;
  const patientById = new Map<string, RecallRecord>();
  for (const p of input.patients) if (p && typeof p.id === "string" && p.id) patientById.set(p.id, p);

  // One pass over appointments: upcoming bookings, last attended visit, misses, branch.
  type ApptLite = { date: string; status: string };
  const upcoming = new Set<string>();
  const lastVisit = new Map<string, string>();
  const apptsByPatient = new Map<string, ApptLite[]>();
  const latestBranch = new Map<string, { date: string; branchId: string }>();

  for (const a of input.appointments) {
    const patientId = str(a.patientId);
    const date = dateKey(a.date);
    if (!patientId || !date) continue;
    const status = normalizeAppointmentStatus(typeof a.status === "string" ? a.status : "");

    if (date >= todayKey && !isDeadStatus(status)) upcoming.add(patientId);
    if (hasAttended(status) && date <= todayKey && date > (lastVisit.get(patientId) ?? "")) lastVisit.set(patientId, date);

    const list = apptsByPatient.get(patientId) ?? [];
    list.push({ date, status });
    apptsByPatient.set(patientId, list);

    const b = str(a.branchId);
    if (b) {
      const cur = latestBranch.get(patientId);
      if (!cur || date > cur.date) latestBranch.set(patientId, { date, branchId: b });
    }
  }

  for (const n of input.notes) {
    const patientId = str(n.patientId);
    const date = dateKey(n.date);
    if (!patientId || !date || date > todayKey) continue;
    // A Planned row is work still to do, not a day the patient came: an insurance approval files
    // its not-yet-done lines this way (dated the approval's day), and so does a plan line.
    if (isPlannedNote(n)) continue;
    if (date > (lastVisit.get(patientId) ?? "")) lastVisit.set(patientId, date);
  }

  /** Branch membership for groups 1–3: the latest appointment that names a branch, else the patient doc. */
  const inBranch = (patientId: string): boolean => {
    if (branchId === "") return true;
    const fromAppt = latestBranch.get(patientId)?.branchId;
    const own = fromAppt || str(patientById.get(patientId)?.branchId);
    return own === branchId;
  };

  const groups: Record<RecallGroup, RecallCard[]> = { checkup: [], plan: [], missed: [], owes: [] };

  const push = (group: RecallGroup, patientId: string, detail: RecallDetail) => {
    const p = patientById.get(patientId);
    if (!p) return;
    const doc = input.outcomes[outcomeDocId(group, patientId)];
    if (isHidden(doc, nowMs)) return;
    const card: RecallCard = {
      patientId,
      name: str(p.name),
      phone: pickPatientPhone(p),
      whatsappOptOut: p.whatsappOptOut === true,
      group,
      detail,
    };
    // `tries` is this round's count only: an answer over 30 days old shows no "No answer ×N".
    if (doc) card.answer = { outcome: doc.outcome, tries: currentTries(doc, nowMs), atMs: Number(doc.atMs) || 0, byName: str(doc.by?.name) };
    groups[group].push(card);
  };

  const callable = (patientId: string) => patientById.has(patientId) && !upcoming.has(patientId) && inBranch(patientId);

  // 1. Check-up due.
  const thresholdDays = Math.round(Math.max(0, input.settings.intervalMonths) * DAYS_PER_MONTH);
  for (const [patientId, last] of lastVisit) {
    if (!callable(patientId)) continue;
    const overdue = daysBetween(last, todayKey) - thresholdDays;
    if (overdue < 0) continue;
    push("checkup", patientId, { lastVisitDate: last, daysOverdue: overdue });
  }

  // 2. Unfinished plan: the largest agreed plan per patient.
  const bestPlan = new Map<string, { id: string; title: string; total: number }>();
  for (const plan of input.plans) {
    if (!isAgreedPlan(plan)) continue;
    const patientId = str(plan.patientId);
    if (!patientId) continue;
    const total = Number(plan.total);
    const t = Number.isFinite(total) ? total : 0;
    const cur = bestPlan.get(patientId);
    if (!cur || t > cur.total) bestPlan.set(patientId, { id: String(plan.id), title: str(plan.title), total: t });
  }
  for (const [patientId, plan] of bestPlan) {
    if (!callable(patientId)) continue;
    push("plan", patientId, { planId: plan.id, planTitle: plan.title, planTotal: plan.total });
  }

  // 3. Missed, not rebooked.
  for (const [patientId, list] of apptsByPatient) {
    if (!callable(patientId)) continue;
    let missed: ApptLite | null = null;
    for (const a of list) {
      if (a.status !== "No Show" && a.status !== "Cancelled") continue;
      // Only a miss that has happened: a future slot already marked Cancelled must not hide an
      // earlier real no-show (it would read as "too recent" and drop the patient off the list).
      if (a.date > todayKey) continue;
      if (!missed || a.date > missed.date) missed = a;
    }
    if (!missed) continue;
    const age = daysBetween(missed.date, todayKey);
    if (age < MISSED_MIN_DAYS || age > MISSED_MAX_DAYS) continue;
    // A real booking on the same day or later (attended or still to come) means they rebooked.
    const latest = missed;
    const rebooked = list.some((a) => a !== latest && a.date >= latest.date && !isDeadStatus(a.status));
    if (rebooked) continue;
    push("missed", patientId, { missedDate: missed.date, missedStatus: missed.status });
  }

  // 4. Owes money: the Recover Payments numbers from the whole clinic's ledger. A patient's balance
  // is clinic-wide (a charge at one branch may be paid at another, or before branches existed); a
  // branch view only chooses which patients are listed.
  if (input.includeMoney) {
    const recovery = buildRecoveryList(input.clinicId ?? "", [...input.ledger], [...input.notes], [...input.patients], nowMs);
    for (const row of recovery.rows) {
      // Unbilled work is invoiced first, not chased by phone: the card is for charged, unpaid money.
      if (row.balance < MIN_BALANCE) continue;
      if (!inBranch(row.patientId)) continue;
      push("owes", row.patientId, { balance: row.balance });
    }
  }

  groups.checkup.sort((a, b) => (b.detail.daysOverdue ?? 0) - (a.detail.daysOverdue ?? 0) || byText(a, b));
  groups.plan.sort((a, b) => (b.detail.planTotal ?? 0) - (a.detail.planTotal ?? 0) || byText(a, b));
  // The longest waiting first: a miss nearing 90 days is about to fall off the list.
  groups.missed.sort((a, b) => (a.detail.missedDate ?? "").localeCompare(b.detail.missedDate ?? "") || byText(a, b));
  groups.owes.sort((a, b) => (b.detail.balance ?? 0) - (a.detail.balance ?? 0) || byText(a, b));

  return {
    groups,
    counts: {
      checkup: groups.checkup.length,
      plan: groups.plan.length,
      missed: groups.missed.length,
      owes: groups.owes.length,
    },
  };
}
