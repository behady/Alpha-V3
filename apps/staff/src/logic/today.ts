/**
 * What Today shows: the dentist's own bookings, the one on the big card, and the stage each is at.
 *
 * The stages and their words are the approved prototype's (design/prototype/Main.dc.html). Whose
 * booking it is comes from the website's own `isMine`, so the phone and the website's dentist home
 * can never disagree about that.
 */
import { parseApptTimeToMinutes } from "@/lib/appointmentTime";
import { isMine, type DentistIdentity } from "@/lib/dentistHome";

import { dayShort, localYmd, time12, timeParts, type Lang } from "./format";
import { msOf } from "./plain";

export type Row = Record<string, unknown>;

/** `late` is `waiting` past the patience line; `noShow` is real data the prototype had no word for. */
export type Stage = "booked" | "waiting" | "late" | "chair" | "leaving" | "done" | "noShow";

/** Minutes in the waiting room after which the scene turns restless (prototype: 15). */
export const LATE_AFTER_MIN = 15;

const minutesSince = (ms: number | null, now: number): number | null =>
  ms === null ? null : Math.max(0, Math.round((now - ms) / 60000));

export function stageOf(row: Row, now: number): { stage: Stage; minutes: number | null } {
  const status = String(row.status || "");
  if (status === "In Chair") {
    // Seated at the LAST "In Chair" stamp: a patient can be seated, sent back and seated again.
    const history = Array.isArray(row.statusHistory) ? (row.statusHistory as Row[]) : [];
    let seated: number | null = null;
    for (const h of history) if (h && String(h.status) === "In Chair") seated = msOf(h.timestamp) ?? seated;
    return { stage: "chair", minutes: minutesSince(seated, now) };
  }
  if (status === "Checked In") {
    const minutes = minutesSince(msOf(row.checkInTime), now);
    return { stage: minutes !== null && minutes >= LATE_AFTER_MIN ? "late" : "waiting", minutes };
  }
  if (status === "Checking Out") return { stage: "leaving", minutes: null };
  if (status === "Completed") return { stage: "done", minutes: null };
  if (status === "No Show") return { stage: "noShow", minutes: null };
  return { stage: "booked", minutes: null };
}

/** Minutes from midnight; a time nobody can read sorts after every real one. */
function timeRank(row: Row): number {
  return timeParts(row.time, "en") ? parseApptTimeToMinutes(String(row.time)) : Number.POSITIVE_INFINITY;
}

export type DayView = {
  /** Bookings that count toward the day (cancelled, rescheduled and no-shows do not). */
  total: number;
  /** Completed, or sent to the desk. */
  done: number;
  /** The big card: who is in the chair, else who is waiting, else who is next. Null when nobody is left. */
  hero: Row | null;
  /** Everything else, in time order, finished ones in their place. */
  items: Row[];
  /** Ids in `items` that are another dentist's booking (only with "every dentist's bookings" on). */
  theirs: string[];
};

/** The dentist a booking is with, as the desk saved the name. */
export function dentistOf(row: Row): string {
  return String(row.doctor || row.doctorName || "").trim();
}

const HIDDEN = new Set(["Cancelled", "Rescheduled"]);
const HERO_ORDER: Stage[] = ["chair", "waiting", "booked"];

/**
 * `holdId`: the booking Done was just pressed on, kept on the big card for the walking-out moment
 * though its stage no longer earns the card. `all`: the other dentists' bookings join the list;
 * the day's count and the big card stay this dentist's own.
 */
export function dayView(appointments: Row[], me: DentistIdentity, withHero: boolean, holdId?: string | null, all = false): DayView {
  const shown = appointments
    .filter((r) => !HIDDEN.has(String(r.status || "")))
    .map((row, i) => ({ row, i, rank: timeRank(row), stage: stageOf(row, 0).stage, mine: isMine(row, me) }))
    .filter((m) => all || m.mine)
    // Stable: equal times keep the order they arrived in.
    .sort((x, y) => (x.rank === y.rank ? x.i - y.i : x.rank < y.rank ? -1 : 1));
  const mine = shown.filter((m) => m.mine);

  let hero: Row | null = (withHero && holdId ? mine.find((m) => String(m.row.id) === holdId)?.row : null) ?? null;
  if (withHero && !hero) {
    for (const want of HERO_ORDER) {
      const hit = mine.find((m) => (m.stage === "late" ? "waiting" : m.stage) === want);
      if (hit) {
        hero = hit.row;
        break;
      }
    }
  }
  return {
    total: mine.filter((m) => m.stage !== "noShow").length,
    done: mine.filter((m) => m.stage === "done" || m.stage === "leaving").length,
    hero,
    items: shown.filter((m) => m.row !== hero).map((m) => m.row),
    theirs: shown.filter((m) => !m.mine).map((m) => String(m.row.id)),
  };
}

/** The one yellow button on the big card: Start before the chair, Done in it, nothing once the visit is over. */
export function mainAction(stage: Stage): { next: "In Chair" | "Checking Out"; labelKey: "today.start" | "today.done" } | null {
  if (stage === "booked" || stage === "waiting" || stage === "late") return { next: "In Chair", labelKey: "today.start" };
  if (stage === "chair") return { next: "Checking Out", labelKey: "today.done" };
  return null;
}

/** Arabic counts minutes as "دقائق" from 3 to 10 and "دقيقة" otherwise. */
const arMin = (n: number) => (n >= 3 && n <= 10 ? "دقائق" : "دقيقة");

/** The chip on the big card. */
export function heroLabel(stage: Stage, minutes: number | null, lang: Lang): string {
  const ar = lang === "ar";
  switch (stage) {
    case "booked":
      return ar ? "لم يصل بعد" : "Not arrived yet";
    case "waiting":
      if (minutes === null) return ar ? "في الانتظار" : "Waiting";
      return ar ? `في الانتظار · ${minutes} ${arMin(minutes)}` : `Waiting · ${minutes} min`;
    case "late":
      return ar ? `في الانتظار ${minutes ?? 0} ${arMin(minutes ?? 0)} — بدأ يقلق` : `Waiting ${minutes ?? 0} min — getting restless`;
    case "chair":
      if (minutes === null) return ar ? "على الكرسي" : "In the chair";
      return ar ? `على الكرسي · ${minutes} ${arMin(minutes)}` : `In the chair · ${minutes} min`;
    case "leaving":
      return ar ? "انتهت الزيارة — إلى الاستقبال" : "Visit closed — to the desk";
    case "done":
      return ar ? "تم" : "Done";
    case "noShow":
      return ar ? "لم يحضر" : "No show";
  }
}

/** The small word under a name in the list. */
export function stageLabel(stage: Stage, lang: Lang): string {
  const ar = lang === "ar";
  switch (stage) {
    case "booked":
      return ar ? "لم يصل" : "Not arrived";
    case "waiting":
    case "late":
      return ar ? "في الانتظار" : "Waiting";
    case "chair":
      return ar ? "على الكرسي" : "In the chair";
    case "leaving":
      return ar ? "إلى الاستقبال" : "To the desk";
    case "done":
      return ar ? "تم" : "Done";
    case "noShow":
      return ar ? "لم يحضر" : "No show";
  }
}

/** The "Moved from 1:30 PM" tag; null when the booking was never moved (or the old time is unreadable). */
export function movedFrom(row: Row, lang: Lang): string | null {
  const prev = timeParts(row.previousTime, lang);
  if (!prev) return null;
  const prevDate = String(row.previousDate || row.date || "");
  const sameDay = prevDate === String(row.date || "");
  if (sameDay && time12(row.previousTime, "en") === time12(row.time, "en")) return null;
  const at = `${prev.t} ${prev.ap}`;
  const from = sameDay ? at : `${dayShort(prevDate, lang)} · ${at}`;
  return lang === "ar" ? `نُقل من ${from}` : `Moved from ${from}`;
}

/** Today and tomorrow on the phone's own clock (the clinic's clock, for someone standing in it). */
export function dayKeys(now: Date): { today: string; tomorrow: string } {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12);
  return { today: localYmd(now), tomorrow: localYmd(next) };
}

/** Where a day's list is kept for a day with no signal: never shared between logins or clinics. */
export function dayCacheKey(uid: string, clinicId: string, ymd: string): string {
  return `day:${uid}:${clinicId}:${ymd}`;
}

/**
 * What the Today screen is given: the live list, else the phone's saved copy, else nothing — and
 * whether it is still worth waiting. `saved` is undefined until the saved copy has been read.
 */
export function dayStatus(input: { live: Row[] | null; saved: Row[] | null | undefined; connected: boolean | null; failed: boolean }): { rows: Row[]; from: "live" | "saved" | "none"; loading: boolean } {
  if (input.live) return { rows: input.live, from: "live", loading: false };
  if (input.saved) return { rows: input.saved, from: "saved", loading: false };
  // Nothing to show: keep waiting unless the phone has no signal, or the list was refused or broke.
  const loading = input.saved === undefined || (input.connected !== false && !input.failed);
  return { rows: [], from: "none", loading };
}

/**
 * Saved day lists to delete: everything older than yesterday (and any key that is not a day key at
 * all). Patient names must not sit on a phone for days.
 */
export function staleDayKeys(keys: readonly string[], today: string): string[] {
  const [y, m, d] = today.split("-").map(Number);
  const yesterday = localYmd(new Date(y, m - 1, d - 1, 12));
  return keys.filter((k) => {
    if (!k.startsWith("day:")) return false;
    const ymd = k.slice(k.lastIndexOf(":") + 1);
    return !/^\d{4}-\d{2}-\d{2}$/.test(ymd) || ymd < yesterday;
  });
}
