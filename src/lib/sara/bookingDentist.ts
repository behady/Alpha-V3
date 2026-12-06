import { normalizeTimeKey } from "@/lib/appointmentTime";
import { isDentistStaff, type StaffRoleFields } from "@/lib/staffRoles";
import { sameDentist } from "./schedule";

/**
 * Which dentist a booking from the chat goes to, and who is free on a day. Pure, so the tests can
 * pin them; the route and `stageBooking` do the reading.
 *
 * "Any dentist" is the booking screen's General option (lib/generalDentist): the visit belongs to
 * the clinic, stored as an empty `doctor` and a null `doctorId`. Nothing here invents a dentist,
 * so a commission can never be posted against someone the patient never asked for.
 */

/** What the model passes as doctorName when the person does not mind which dentist. */
export const GENERAL_DENTIST_ARG = "General";

/** Lower case, Arabic letter variants folded, punctuation and extra spaces gone. */
function fold(s: string): string {
  return String(s || "")
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[.,!?؟،"'()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Every way of saying "no particular dentist", folded. Whole phrases only: "عامر" is a name. */
const ANY_DENTIST = new Set(
  [
    "general", "any", "any dentist", "any doctor", "any one", "anyone", "anybody", "no preference",
    "whoever", "whoever is free", "doesn't matter", "does not matter",
    "عام", "اي", "اي دكتور", "اي دكتوره", "اي طبيب", "اي حد", "اي واحد", "مش فارق", "مش فارقه",
    "اي دكتور فاضي", "اي حد فاضي", "اللي فاضي", "الي فاضي", "اي دكتور متاح", "اللي متاح",
  ].map(fold)
);

/** Does this doctorName mean "any dentist" — the clinic's General option? */
export function isAnyDentist(asked: string): boolean {
  const f = fold(asked);
  return f !== "" && ANY_DENTIST.has(f);
}

/**
 * An appointment the assistant writes directly (db_write / db_update — the WhatsApp staff line's
 * path) with "any dentist" as its dentist is stored as the booking screen's General: doctor ""
 * and doctorId null. Never the words "General", «عام» or «أي دكتور» as a dentist's name, which
 * no screen would recognise as General and which would group as a dentist of its own.
 * Appointments only, and only doctor/doctorId; everything else is returned as given.
 */
export function withGeneralDentist<T extends Record<string, unknown>>(collection: string, data: T): T & { doctorId?: unknown } {
  if (collection !== "appointments" || !data || typeof data !== "object") return data;
  const doctor = typeof data.doctor === "string" ? data.doctor : null;
  const doctorId = typeof data.doctorId === "string" ? data.doctorId : null;
  const general = (doctor !== null && isAnyDentist(doctor)) || (doctorId !== null && isAnyDentist(doctorId));
  return general ? { ...data, doctor: "", doctorId: null } : data;
}

/** The dentist named in the patient's template: nobody for "any dentist" (the template prints —). */
export function messageDoctor(doctor: unknown): string {
  const d = String(doctor ?? "").trim();
  return isAnyDentist(d) ? "" : d;
}

/**
 * The dentist part of a reschedule card. "Any dentist" stages General (doctor ""); a real name as
 * given; nothing asked → no dentist change at all (a move never clears the dentist).
 */
export function rescheduleDentist(doctorName: unknown): { doctor?: string } {
  const d = String(doctorName ?? "").trim();
  if (!d) return {};
  return { doctor: isAnyDentist(d) ? "" : d };
}

/**
 * The dentist a rescheduled appointment is stored with, on approval. A staged "" or any-dentist
 * phrase is General: doctor "" and doctorId null, so the old dentist is not paid for a visit that
 * is no longer theirs. A real name is applied as before (name changes, id kept); no dentist in
 * the move keeps the current dentist and id.
 */
export function rescheduledDentist(updates: Record<string, unknown>, current: { doctor?: unknown; doctorId?: unknown }): { doctor: string; doctorId: string | null } {
  const currentId = typeof current.doctorId === "string" && current.doctorId ? current.doctorId : null;
  if (updates.doctor === undefined || updates.doctor === null) return { doctor: String(current.doctor ?? ""), doctorId: currentId };
  const d = String(updates.doctor).trim();
  if (!d || isAnyDentist(d)) return { doctor: "", doctorId: null };
  return { doctor: d, doctorId: currentId };
}

/** How a stored dentist reads on a change card: an empty dentist is the General option. */
export function dentistDisplay(doctor: unknown): string {
  const d = String(doctor ?? "").trim();
  return d || GENERAL_DENTIST_ARG;
}

export type StaffLite = { id: string; name: string; role: string; isDentist?: boolean };

export type BookingDentist =
  | { ok: true; general: boolean; id: string | null; name: string }
  | { ok: false; error: string; dentists: string[] };

/**
 * The dentist a booking is stored under. General → no name and no id, exactly what the booking
 * screen writes when General is picked. A name must match one person on the team.
 */
export function pickBookingDentist(staff: readonly StaffLite[], asked: string): BookingDentist {
  if (isAnyDentist(asked)) return { ok: true, general: true, id: null, name: "" };
  const named = staff.filter((s) => s.name && sameDentist(s.name, asked));
  if (named.length === 1) return { ok: true, general: false, id: named[0].id, name: named[0].name };
  const dentists = staff.filter((s) => s.name && ["Dentist", "Owner", "Admin"].includes(s.role)).map((s) => s.name);
  return {
    ok: false,
    dentists,
    error:
      named.length === 0
        ? `No one on the team has that name. List the dentists and ask which one. If they do not mind which dentist, call again with doctorName "${GENERAL_DENTIST_ARG}".`
        : "More than one person matches that name. Ask which one.",
  };
}

/** At most this many dentists are checked for "who is free". */
export const FREE_DENTISTS_MAX = 12;
/** Free times listed per dentist. */
export const FREE_TIMES_SHOWN = 8;

/**
 * Does this person work in the branch on screen? The app's own rule (the dashboard's worksHere):
 * no branch list means every branch, and no branch on screen means everyone.
 */
export function worksInBranch(member: { branchIds?: unknown }, branchId: unknown): boolean {
  const here = typeof branchId === "string" ? branchId.trim() : "";
  if (!here) return true;
  const ids = member.branchIds;
  return !Array.isArray(ids) || ids.length === 0 || ids.includes(here);
}

/**
 * The dentists to check for "who is free": the app's dentists, with a name, who work in the branch
 * on screen, in staff order, capped (after the branch filter, so a busy other branch cannot crowd
 * this one out).
 */
export function dentistsToCheck<T extends StaffRoleFields & { id: string; name?: unknown }>(staff: readonly T[], branchId?: unknown): T[] {
  return staff
    .filter((s) => String(s.name || "").trim() && isDentistStaff(s) && worksInBranch(s, branchId))
    .slice(0, FREE_DENTISTS_MAX);
}

/**
 * The staff id a dentist's name in the slots tool means, or null. Blank names are skipped: an
 * empty name is contained in every name and used to match whoever was asked for. "General" / any
 * dentist is nobody in particular, so it resolves to null.
 */
export function resolveStaffByName(staff: readonly { id: string; name?: unknown }[], asked: string): string | null {
  const needle = String(asked || "").trim().toLowerCase();
  if (!needle || isAnyDentist(needle)) return null;
  const match = staff.find((s) => {
    const n = String(s.name || "").trim().toLowerCase();
    return !!n && (n === needle || n.includes(needle) || needle.includes(n));
  });
  return match ? match.id : null;
}

/** The minute of the day the clock reads in `timeZone` at `now` (0..1439). */
export function minutesInTimeZone(timeZone: string, now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hour12: false, hour: "2-digit", minute: "2-digit" }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return (get("hour") % 24) * 60 + get("minute");
}

type Slot = { time: string; startMinutes: number; endMinutes: number };

/** Today, a time that has already started cannot be offered: drop slots starting before now. */
export function slotsFromNow<S extends Slot>(slots: readonly S[], at: { date: string; today: string; nowMinutes: number }): S[] {
  return at.date === at.today ? slots.filter((s) => s.startMinutes >= at.nowMinutes) : [...slots];
}

/** "hh:mm AM/PM" or "HH:MM" → minutes from midnight; null when it is not a clock time. */
function clockMinutes(value: string): number | null {
  const m = normalizeTimeKey(String(value || "")).match(/^(\d{2}):(\d{2}) (AM|PM)$/);
  if (!m) return null;
  const h = (Number(m[1]) % 12) + (m[3] === "PM" ? 12 : 0);
  return h * 60 + Number(m[2]);
}

/**
 * Is [start, start + length) inside the dentist's free slots? Slots sit on the clinic's grid, so
 * an off-grid time counts when the free slots around it cover the whole visit. Conservative: a
 * gap the grid does not show is treated as busy.
 */
function freeAt(slots: readonly Slot[], start: number, length: number): boolean {
  const end = start + length;
  let cursor = start;
  let moved = true;
  while (cursor < end && moved) {
    moved = false;
    for (const s of slots) {
      if (s.startMinutes <= cursor && s.endMinutes > cursor) {
        cursor = s.endMinutes;
        moved = true;
      }
    }
  }
  return cursor >= end;
}

export type FreeDentists = { freeDentists: { name: string; freeTimes: string[]; hoursKnown?: boolean }[]; freeAtThatTime?: string[] };

/**
 * Who is free, from each dentist's own free slots (suggestSlots with that dentist). Dentists with
 * no free time are left out. With a clock time, also who can take a visit starting then.
 * `hoursKnown` false = no working hours on file for that dentist: their times are the clinic's.
 */
export function freeDentistsFrom(
  rows: readonly { name: string; slots: readonly Slot[]; durationMinutes: number; hoursKnown?: boolean }[],
  askedTime?: string,
): FreeDentists {
  const out: FreeDentists = {
    freeDentists: rows
      .filter((r) => r.slots.length > 0)
      .map((r) => ({
        name: r.name,
        freeTimes: r.slots.slice(0, FREE_TIMES_SHOWN).map((s) => s.time),
        ...(r.hoursKnown !== undefined ? { hoursKnown: r.hoursKnown } : {}),
      })),
  };
  const at = askedTime ? clockMinutes(askedTime) : null;
  if (at !== null) out.freeAtThatTime = rows.filter((r) => freeAt(r.slots, at, r.durationMinutes > 0 ? r.durationMinutes : 30)).map((r) => r.name);
  return out;
}
