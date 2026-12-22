/**
 * The status changes the phone apps make, through /api/appointments/status:
 *
 * - from the chair (Dentist app): Start seats the patient ("In Chair"), Done sends them to the desk
 *   ("Checking Out");
 * - from the desk (Desk app): Arrived checks the patient in ("Checked In"), Mark confirmed
 *   ("Confirmed"), Send in ("In Chair"), Done ("Checking Out") and Completed — the patient has
 *   paid and left (as the reception dashboards set it; it stamps `checkOutTime` once).
 *
 * Pure, so the route and its tests share one rule. The stages a Start may come from are the
 * dentist home's own (`SEATABLE` in DentistHome.tsx), and the fields are the ones both reception
 * dashboards write for a status change (`handleStatusChange` in DesktopDashboard.tsx), so a change
 * made from a phone leaves the same trail as one made on the website.
 *
 * Nothing here can set "Cancelled" or "No Show" (the booking route does) or move a visit backwards.
 */
import { normalizeAppointmentStatus } from "./appointmentStages";

export type PhoneStatus = "In Chair" | "Checking Out" | "Checked In" | "Confirmed" | "Completed";

export const PHONE_STATUSES: readonly PhoneStatus[] = ["In Chair", "Checking Out", "Checked In", "Confirmed", "Completed"];

export function isPhoneStatus(v: unknown): v is PhoneStatus {
  return typeof v === "string" && (PHONE_STATUSES as readonly string[]).includes(v);
}

/** Canonical stages a Start may come from ("Late" was only ever a label, kept for old rows). */
const SEATABLE: ReadonlySet<string> = new Set(["Scheduled", "Confirmed", "Delayed", "Checked In", "Late"]);
/** Not here yet: the patient may still arrive, or confirm. */
const NOT_HERE_YET: ReadonlySet<string> = new Set(["Scheduled", "Confirmed", "Delayed", "Late"]);

const FROM: Record<PhoneStatus, (stage: string) => boolean> = {
  "In Chair": (s) => SEATABLE.has(s),
  "Checking Out": (s) => s === "In Chair",
  "Checked In": (s) => NOT_HERE_YET.has(s),
  Confirmed: (s) => NOT_HERE_YET.has(s),
  // The patient leaves: from the chair or from checking out.
  Completed: (s) => s === "In Chair" || s === "Checking Out",
};

export type StatusVerdict =
  | { ok: true; noop: boolean; next: PhoneStatus }
  | { ok: false; reason: "badStatus" | "wrongStage"; current: string };

export function judgeStatusChange(current: unknown, next: unknown): StatusVerdict {
  const raw = typeof current === "string" && current.trim() ? current.trim() : "Scheduled";
  if (!isPhoneStatus(next)) return { ok: false, reason: "badStatus", current: raw };
  // Old rows say "Arrived" / "Seated" / "Pending": read them as the stage they mean.
  const stage = normalizeAppointmentStatus(raw);
  if (stage === next) return { ok: true, noop: true, next };
  return FROM[next](stage) ? { ok: true, noop: false, next } : { ok: false, reason: "wrongStage", current: raw };
}

export type StatusChangeFields = {
  status: PhoneStatus;
  modifiedBy: string;
  statusHistoryEntry: { status: PhoneStatus; timestamp: Date; modifiedBy: string };
  /** Done from the chair is the moment the dashboards stamp `checkOutTime`; an existing stamp is kept. */
  stampCheckOut: boolean;
  /** Arrived stamps `checkInTime` once and opens an `attendance` row, as the dashboards do. */
  stampCheckIn: boolean;
  /** A patient who just arrived starts the wait "neutral" unless the desk already set a mood. */
  setWaitingMood: boolean;
};

export function statusChangeFields(next: PhoneStatus, appointment: Record<string, unknown>, by: string, now: Date): StatusChangeFields {
  const modifiedBy = by.trim() || "System";
  return {
    status: next,
    modifiedBy,
    statusHistoryEntry: { status: next, timestamp: now, modifiedBy },
    stampCheckOut: (next === "Checking Out" || next === "Completed") && !appointment.checkOutTime,
    stampCheckIn: next === "Checked In" && !appointment.checkInTime,
    setWaitingMood: next === "Checked In" && !appointment.waitingMood,
  };
}

/** The name on the clinic's history row: which button made the change. */
export function statusVia(next: PhoneStatus): string {
  const word = next === "In Chair" ? "start" : next === "Checking Out" ? "done" : next === "Checked In" ? "arrived" : next === "Completed" ? "completed" : "confirmed";
  return `appointments/status:${word}`;
}
