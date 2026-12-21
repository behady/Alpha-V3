import { arabicClock } from "@/lib/arabicDateTime";
import { WEEK_DAY_KEYS, clinicDayBoundsMinutes, openRangesOn, type ClinicScheduleConfig, type Shift } from "@/lib/clinicSchedule";

const ARABIC_DAYS = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

const clock = (min: number) => arabicClock(Math.floor(min / 60) % 24, min % 60);
const shiftText = (s: Shift) => `من ${clock(s.start)} إلى ${clock(s.end)}`;

/**
 * Opening hours as a patient reads them, in Arabic. Empty when the clinic never set its hours
 * (repeating the 9-to-9 fallback to a patient would be inventing hours).
 *
 * One range for every day reads as before ("من 3:00 م إلى 11:00 م" + "الإجازة: …"). Per-day
 * hours list each open day, days with the same hours grouped: "السبت والإثنين: من 10:00 ص إلى
 * 2:00 م و من 5:00 م إلى 9:00 م".
 */
export function arabicHoursText(schedule: ClinicScheduleConfig): string {
  if (!schedule.isConfigured) return "";
  if (!schedule.days) {
    const b = clinicDayBoundsMinutes(schedule);
    const lines = [shiftText({ start: b.start, end: b.end })];
    const off = schedule.offDays.map((d) => ARABIC_DAYS[WEEK_DAY_KEYS.indexOf(d as (typeof WEEK_DAY_KEYS)[number])]).filter(Boolean);
    if (off.length) lines.push(`الإجازة: ${off.join(" و")}`);
    return lines.join("\n");
  }
  const groups: Array<{ days: string[]; text: string }> = [];
  const off: string[] = [];
  WEEK_DAY_KEYS.forEach((day, i) => {
    const ranges = openRangesOn(schedule, day);
    if (!ranges.length) return void off.push(ARABIC_DAYS[i]);
    const text = ranges.map(shiftText).join(" و ");
    const same = groups.find((g) => g.text === text);
    if (same) same.days.push(ARABIC_DAYS[i]);
    else groups.push({ days: [ARABIC_DAYS[i]], text });
  });
  const lines = groups.map((g) => `${g.days.join(" و")}: ${g.text}`);
  if (off.length) lines.push(`الإجازة: ${off.join(" و")}`);
  return lines.join("\n");
}
