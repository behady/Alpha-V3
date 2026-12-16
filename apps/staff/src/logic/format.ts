/**
 * Times, dates and counts as the prototype writes them.
 *
 * No `Intl` here on purpose: the phone's JavaScript engine and Node format dates differently, and a
 * test that passes on one would say nothing about the other. Names are fixed tables.
 */
import { normalizeTimeKey } from "@/lib/appointmentTime";

export type Lang = "en" | "ar";

const DAYS_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAYS_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];

/** "1:30" and "PM" (Arabic "م" / "ص") from any stored spelling; null when it is not a time. */
export function timeParts(time: unknown, lang: Lang): { t: string; ap: string } | null {
  if (typeof time !== "string") return null;
  const m = normalizeTimeKey(time).match(/^(\d{2}):(\d{2}) (AM|PM)$/);
  if (!m) return null;
  const ap = lang === "ar" ? (m[3] === "AM" ? "ص" : "م") : m[3];
  return { t: `${Number(m[1])}:${m[2]}`, ap };
}

export function time12(time: unknown, lang: Lang): string {
  const p = timeParts(time, lang);
  return p ? `${p.t} ${p.ap}` : "—";
}

/** Today's date on the phone's own clock, YYYY-MM-DD — the website's `localYmd`, without Intl. */
export function localYmd(date: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

function parseYmd(ymd: string): Date | null {
  const m = typeof ymd === "string" ? ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d, 12);
  // 2026-13-45 would roll over into another month: that is not the day that was asked for.
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  return date;
}

/** "Wednesday, 16 Dec" / "الأربعاء، 16 ديسمبر". Anything that is not a day comes back unchanged. */
export function dayHeader(ymd: string, lang: Lang): string {
  const date = parseYmd(ymd);
  if (!date) return String(ymd);
  return lang === "ar"
    ? `${DAYS_AR[date.getDay()]}، ${date.getDate()} ${MONTHS_AR[date.getMonth()]}`
    : `${DAYS_EN[date.getDay()]}, ${date.getDate()} ${MONTHS_EN[date.getMonth()]}`;
}

/** Short form for a tag: "Tue 15 Dec" / "الثلاثاء 15 ديسمبر". */
export function dayShort(ymd: string, lang: Lang): string {
  const date = parseYmd(ymd);
  if (!date) return String(ymd);
  return lang === "ar"
    ? `${DAYS_AR[date.getDay()]} ${date.getDate()} ${MONTHS_AR[date.getMonth()]}`
    : `${DAYS_EN[date.getDay()].slice(0, 3)} ${date.getDate()} ${MONTHS_EN[date.getMonth()]}`;
}

/** "25 Nov" / "25 نوفمبر": a past day in a line of text. */
export function dayMonth(ymd: string, lang: Lang): string {
  const date = parseYmd(ymd);
  if (!date) return String(ymd);
  return `${date.getDate()} ${(lang === "ar" ? MONTHS_AR : MONTHS_EN)[date.getMonth()]}`;
}

/** The line beside the progress bar: "1 of 4 done" today, "2 booked" tomorrow. */
export function countLabel(tab: "today" | "tomorrow", done: number, total: number, lang: Lang): string {
  if (tab === "tomorrow") return lang === "ar" ? `${total} محجوز` : `${total} booked`;
  return lang === "ar" ? `${done} من ${total} تم` : `${done} of ${total} done`;
}

/** The saved choice on the user document wins; else the phone's language; else English. */
export function langFor(userLanguage: unknown, deviceLocale: string): Lang {
  if (userLanguage === "ar" || userLanguage === "en") return userLanguage;
  return String(deviceLocale || "").toLowerCase().startsWith("ar") ? "ar" : "en";
}
