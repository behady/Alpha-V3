/**
 * Who the owner hears about as late or absent, and when. Pure: no Firestore, no clock.
 *
 * Both alerts are measured from each person's OWN shift start. The absent alert used to fire at
 * one clinic-wide hour (11:00), which in clinics that open in the afternoon told the owner every
 * receptionist was "absent" three hours before her shift began — and, being past that hour, it
 * also silenced the late alert for the whole afternoon.
 *
 *   late   = shift start + grace minutes, still no clock-in
 *   absent = shift start + N hours, still no clock-in (and then late is no longer sent)
 */

export type RosterRow = { uid: string; name: string; start: string | null; end?: string | null };

export type AttendanceAlert = {
  event: "staffLate" | "staffAbsent";
  uid: string;
  title: string;
  body: string;
};

export type AttendanceAlertInput = {
  roster: RosterRow[];
  /** uids with any punch today. */
  punched: Set<string>;
  /** Minutes past midnight on the clinic's clock. */
  minutesNow: number;
  late: { on: boolean; graceMinutes: number };
  absent: { on: boolean; hours: number };
};

function hhmmToMinutes(v: string | null): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(v || "");
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function attendanceAlertsDue(input: AttendanceAlertInput): AttendanceAlert[] {
  const { roster, punched, minutesNow, late, absent } = input;
  const out: AttendanceAlert[] = [];
  for (const s of roster) {
    if (punched.has(s.uid)) continue;
    const startMin = hhmmToMinutes(s.start);
    if (startMin === null) continue;
    const absentAt = startMin + absent.hours * 60;

    if (absent.on && minutesNow >= absentAt) {
      out.push({
        event: "staffAbsent",
        uid: s.uid,
        title: `🚫 ${s.name}: غياب النهارده`,
        body: `الشيفت بدأ ${s.start} — عدّى ${absent.hours} ساعة ومفيش تسجيل حضور`,
      });
      continue;
    }
    if (late.on && minutesNow >= startMin + late.graceMinutes) {
      out.push({
        event: "staffLate",
        uid: s.uid,
        title: `⏰ ${s.name}: لسه مفيش تسجيل حضور`,
        body: `الشيفت بدأ ${s.start} — عدّى ${minutesNow - startMin} دقيقة`,
      });
    }
  }
  return out;
}

/* --- reminders to the person on shift -------------------------------------------------------- */

/**
 * The three reminders the person on shift gets on their own phone (the dentist app's "clock"
 * group). Pure, like the owner's alerts above, and measured from the same roster row.
 *
 *   not clocked in = shift start + 5 min, for the first hour only (later is the owner's alert)
 *   ending soon    = the last 10 minutes of the shift, while still clocked in
 *   forgot         = 30 minutes after the shift end, still clocked in
 *
 * A missing start or end skips that reminder; a shift that ends before it starts (past midnight)
 * gets no end reminders rather than a wrong one.
 */
export type ShiftReminder = {
  event: "shiftNotClockedIn" | "shiftEndingSoon" | "forgotClockOut";
  uid: string;
  title: string;
  body: string;
};

export type ShiftReminderInput = {
  roster: RosterRow[];
  /** uids with any punch today. */
  punched: Set<string>;
  /** uids with an attendance row still `active` (clocked in, not out). */
  open: Set<string>;
  minutesNow: number;
  on: { notClockedIn: boolean; endingSoon: boolean; forgot: boolean };
};

/** 600 → "10:00 AM", the 12-hour clock the app shows everywhere. */
function clock12(minutes: number): string {
  const h24 = Math.floor(minutes / 60) % 24;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(minutes % 60).padStart(2, "0")} ${h24 >= 12 ? "PM" : "AM"}`;
}

export function shiftRemindersDue(input: ShiftReminderInput): ShiftReminder[] {
  const { roster, punched, open, minutesNow, on } = input;
  const out: ShiftReminder[] = [];
  for (const s of roster) {
    const start = hhmmToMinutes(s.start);
    const end = hhmmToMinutes(s.end ?? null);

    if (on.notClockedIn && start !== null && !punched.has(s.uid) && minutesNow >= start + 5 && minutesNow < start + 60) {
      out.push({ event: "shiftNotClockedIn", uid: s.uid, title: `Your shift started at ${clock12(start)}`, body: "You haven't clocked in yet." });
    }

    if (end === null || (start !== null && end <= start) || !open.has(s.uid)) continue;
    if (on.endingSoon && minutesNow >= end - 10 && minutesNow < end) {
      out.push({ event: "shiftEndingSoon", uid: s.uid, title: `Your shift ends at ${clock12(end)}`, body: "Clock out before you leave." });
    }
    if (on.forgot && minutesNow >= end + 30) {
      out.push({
        event: "forgotClockOut",
        uid: s.uid,
        title: "You're still clocked in",
        body: `Your shift ended at ${clock12(end)}. Clock out now or tell the desk.`,
      });
    }
  }
  return out;
}
