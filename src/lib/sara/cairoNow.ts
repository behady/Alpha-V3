/**
 * The "current local time" line in Sara's prompt.
 *
 * It used to be `toLocaleString("en-US")`, which prints 3 December as "12/3/2026". Claude Haiku
 * read that as 12 March. The line now spells the day out in words, adds the ISO date, and says the
 * clinic week starts on Saturday (Egypt), so "this week" and "next week" land on the right days.
 *
 * Example: "Thursday, 3 December 2026 at 10:15 (today is 2026-12-03, Cairo time; the clinic week
 * starts on Saturday)".
 */
export function cairoNowLine(now: Date): string {
  const long = now.toLocaleString("en-GB", {
    timeZone: "Africa/Cairo",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const iso = now.toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
  return `${long} (today is ${iso}, Cairo time; the clinic week starts on Saturday)`;
}
