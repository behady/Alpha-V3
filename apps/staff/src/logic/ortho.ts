/**
 * The patient file's Ortho tab: each braces case as plain figures, exactly as the website answers
 * them (`GET /api/patients/money` → `ortho`). The rest of the plan is NOT a debt; only an
 * instalment past its day is owed now, and that is the one red line.
 */
import { grouped } from "./file";
import { dayMonth, type Lang } from "./format";

export type OrthoCaseAnswer = {
  status: "active" | "finished" | "stopped" | string;
  doctorName?: string;
  startDate: string;
  total: number;
  paid: number;
  remaining: number;
  nextDue?: { date: string; amount: number };
  late?: { amount: number; count: number };
  lastPayment?: { date: string; amount: number };
};

export type OrthoCard = { status: string; live: boolean; who: string; boxes: Array<{ label: string; value: string }>; pct: number; late: string; next: string; last: string };

const STATUS: Record<string, { en: string; ar: string }> = {
  active: { en: "Active", ar: "شغّالة" },
  finished: { en: "Finished", ar: "انتهت" },
  stopped: { en: "Stopped", ar: "متوقفة" },
};

const dayFull = (ymd: string, lang: Lang) => (/^\d{4}-\d{2}-\d{2}$/.test(ymd) ? `${dayMonth(ymd, lang)} ${ymd.slice(0, 4)}` : "");

export function orthoView(cases: OrthoCaseAnswer[] | undefined, today: string, lang: Lang): OrthoCard[] {
  const ar = lang === "ar";
  const egp = (n: number) => `${grouped(n)} ${ar ? "ج.م" : "EGP"}`;
  return (cases ?? []).map((c) => {
    const started = dayFull(c.startDate, lang);
    const startedLine = started ? (ar ? `بدأت ${started}` : `started ${started}`) : "";
    const who = [c.doctorName?.trim() || "", startedLine].filter(Boolean).join(" · ");
    const word = STATUS[c.status];
    return {
      status: word ? word[lang] : String(c.status),
      live: c.status === "active",
      who: c.doctorName?.trim() ? who : startedLine.replace(/^s/, "S"),
      boxes: [
        { label: ar ? "إجمالي الحالة" : "Case total", value: egp(c.total) },
        { label: ar ? "المدفوع" : "Paid", value: egp(c.paid) },
        { label: ar ? "الباقي على الخطة" : "Still to pay", value: egp(c.remaining) },
      ],
      pct: c.total > 0 ? Math.max(0, Math.min(100, Math.round((100 * c.paid) / c.total))) : 0,
      late: c.late ? (ar ? `متأخر · ${egp(c.late.amount)} · ${c.late.count} قسط` : `Late · ${egp(c.late.amount)} · ${c.late.count} ${c.late.count === 1 ? "instalment" : "instalments"}`) : "",
      next: c.nextDue ? `${ar ? "القسط الجاي" : "Next instalment"} · ${egp(c.nextDue.amount)} · ${dayFull(c.nextDue.date, lang)}` : "",
      last: c.lastPayment ? `${ar ? "آخر دفعة" : "Last payment"} · ${egp(c.lastPayment.amount)} · ${dayFull(c.lastPayment.date, lang)}` : "",
    };
  });
}
