/**
 * The two status changes a dentist makes from the chair: Start seats the patient ("In Chair"),
 * Done sends them to the desk ("Checking Out"). Pure, so the route (/api/appointments/status, used
 * by the dentist phone app) and its tests share one rule.
 *
 * The stages a Start may come from are the dentist home's own (`SEATABLE` in DentistHome.tsx), and
 * the fields are the ones both reception dashboards write for a status change, so a change made
 * from the phone leaves the same trail as one made on the website.
 *
 * Check-in stays the desk's: nothing here can set it, nor "Completed", "Cancelled" or "No Show".
 */
import { normalizeAppointmentStatus } from "./appointmentStages";

export type ChairStatus = "In Chair" | "Checking Out";

/** Canonical stages a Start may come from ("Late" was only ever a label, kept for old rows). */
const SEATABLE: ReadonlySet<string> = new Set(["Scheduled", "Confirmed", "Delayed", "Checked In", "Late"]);

export type StatusVerdict =
  | { ok: true; noop: boolean; next: ChairStatus }
  | { ok: false; reason: "badStatus" | "wrongStage"; current: string };

export function judgeStatusChange(current: unknown, next: unknown): StatusVerdict {
  const raw = typeof current === "string" && current.trim() ? current.trim() : "Scheduled";
  if (next !== "In Chair" && next !== "Checking Out") return { ok: false, reason: "badStatus", current: raw };
  // Old rows say "Arrived" / "Seated" / "Pending": read them as the stage they mean.
  const stage = normalizeAppointmentStatus(raw);
  if (stage === next) return { ok: true, noop: true, next };
  const allowed = next === "In Chair" ? SEATABLE.has(stage) : stage === "In Chair";
  return allowed ? { ok: true, noop: false, next } : { ok: false, reason: "wrongStage", current: raw };
}

export type StatusChangeFields = {
  status: ChairStatus;
  modifiedBy: string;
  statusHistoryEntry: { status: ChairStatus; timestamp: Date; modifiedBy: string };
  /** Done from the chair is the moment the dashboards stamp `checkOutTime`; an existing stamp is kept. */
  stampCheckOut: boolean;
};

export function statusChangeFields(next: ChairStatus, appointment: Record<string, unknown>, by: string, now: Date): StatusChangeFields {
  const modifiedBy = by.trim() || "System";
  return {
    status: next,
    modifiedBy,
    statusHistoryEntry: { status: next, timestamp: now, modifiedBy },
    stampCheckOut: next === "Checking Out" && !appointment.checkOutTime,
  };
}
