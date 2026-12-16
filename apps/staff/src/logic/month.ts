/**
 * Me → "My month" — design/prototype/Me.dc.html: the days this person clocked in this month, the
 * hours, the minutes late, and (for a dentist the clinic lets see it) their own share of what their
 * patients paid. Late follows the website's rule: the day's FIRST clock-in, past a five-minute
 * grace, on a day the Team page gave hours to. With no hours set, nothing is called late.
 */
import { shareOf, isMine, type DentistIdentity, type Row } from "@/lib/dentistHome";

import { hm, shiftToday, type Punch } from "./clock";
import { money } from "./file";
import { dayShort, time12, type Lang } from "./format";

const LATE_GRACE_MIN = 5;
const MONTHS: Record<Lang, string[]> = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  ar: ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"],
};

/** Every day of this month up to today, oldest first. */
export function monthDays(today: string): string[] {
  const last = Number(today.slice(8, 10)) || 1;
  return Array.from({ length: last }, (_, i) => `${today.slice(0, 8)}${String(i + 1).padStart(2, "0")}`);
}

export function monthName(today: string, lang: Lang): string {
  return MONTHS[lang][(Number(today.slice(5, 7)) || 1) - 1] ?? "";
}

export type MonthDay = { ymd: string; day: string; times: string; hours: string; late: string };
export type MyMonth = { days: number; minutes: number; lateMinutes: number; lateDays: number; rows: MonthDay[] };

const minuteOfDay = (ms: number) => {
  const d = new Date(ms);
  return d.getHours() * 60 + d.getMinutes();
};
const clock = (ms: number, lang: Lang) => {
  const m = minuteOfDay(ms);
  return time12(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`, lang);
};
const weekdayOf = (ymd: string) => new Date(`${ymd}T12:00:00Z`).getUTCDay();

export function myMonth(punches: Punch[], schedule: unknown, today: string, now: number, lang: Lang): MyMonth {
  const ar = lang === "ar";
  const prefix = today.slice(0, 8);
  const byDay = new Map<string, Punch[]>();
  for (const p of punches) {
    if (!p.date.startsWith(prefix) || p.date > today || p.checkInMs === null) continue;
    byDay.set(p.date, (byDay.get(p.date) ?? []).concat([p]));
  }
  let minutes = 0;
  let lateMinutes = 0;
  let lateDays = 0;
  const rows: MonthDay[] = [];
  for (const ymd of [...byDay.keys()].sort().reverse()) {
    const list = byDay.get(ymd)!.sort((a, b) => (a.checkInMs ?? 0) - (b.checkInMs ?? 0));
    const stillIn = list.some((p) => p.checkOutMs === null && p.status === "active" && ymd === today);
    const worked = list.reduce((sum, p) => sum + (p.checkOutMs === null ? (p.status === "active" && ymd === today ? Math.max(0, Math.round((now - (p.checkInMs ?? now)) / 60000)) : 0) : p.durationMinutes), 0);
    const first = list[0].checkInMs ?? 0;
    const shift = shiftToday(schedule, weekdayOf(ymd));
    const over = shift ? minuteOfDay(first) - shift.start : 0;
    const late = over > LATE_GRACE_MIN ? over : 0;
    const lastOut = Math.max(...list.map((p) => p.checkOutMs ?? 0));
    minutes += worked;
    lateMinutes += late;
    if (late) lateDays += 1;
    rows.push({
      ymd,
      day: dayShort(ymd, lang),
      times: `${clock(first, lang)} – ${stillIn ? (ar ? "دلوقتي" : "now") : lastOut ? clock(lastOut, lang) : "?"}`,
      hours: hm(worked, lang),
      late: late ? (ar ? `متأخر ${late} د` : `${late} min late`) : "",
    });
  }
  return { days: rows.length, minutes, lateMinutes, lateDays, rows };
}

/** This month's share of what the dentist's patients paid — the website's own `shareOf`, payment by payment. */
export function myShare(ledger: Row[], me: DentistIdentity, today: string): number {
  const prefix = today.slice(0, 8);
  let share = 0;
  for (const row of ledger) {
    if (String(row.type) !== "payment" || !String(row.date || "").startsWith(prefix) || !isMine(row, me)) continue;
    share += shareOf(row, me);
  }
  return Math.round(share * 100) / 100;
}

export type MonthTile = { label: string; value: string; note: string; tone: "plain" | "warn" | "money" };

/** `amount` null = still being read. `show` is the clinic's own switch (Settings → Dentists). */
export function monthTiles(m: MyMonth, share: { show: boolean; amount: number | null; pct: number }, lang: Lang): MonthTile[] {
  const ar = lang === "ar";
  const tiles: MonthTile[] = [
    { label: ar ? "أيام الشغل" : "Days worked", value: String(m.days), note: ar ? "الشهر ده" : "this month", tone: "plain" },
    { label: ar ? "الساعات" : "Hours", value: hm(m.minutes, lang), note: ar ? "حضور مسجّل" : "clocked in", tone: "plain" },
    {
      label: ar ? "التأخير" : "Late",
      value: ar ? `${m.lateMinutes} د` : `${m.lateMinutes} min`,
      note: m.lateDays ? (ar ? `${m.lateDays} يوم` : `${m.lateDays} ${m.lateDays === 1 ? "day" : "days"}`) : ar ? "مفيش تأخير" : "never late",
      tone: m.lateDays ? "warn" : "plain",
    },
  ];
  if (!share.show) return tiles.concat([{ label: ar ? "الأرباح" : "Earnings", value: "—", note: ar ? "صاحب العيادة مخليها خاصة" : "owner keeps this private", tone: "plain" }]);
  const value = share.amount === null ? "…" : share.amount ? money(share.amount, true, lang) : `0 ${ar ? "ج.م" : "EGP"}`;
  const note = share.pct > 0 ? (ar ? `${share.pct}% من اللي مرضاك دفعوه` : `${share.pct}% of what your patients paid`) : ar ? "نصيبك من اللي المرضى دفعوه" : "your share of what patients paid";
  return tiles.concat([{ label: ar ? "أرباحي" : "My earnings", value, note, tone: "money" }]);
}
