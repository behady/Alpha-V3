/**
 * The desk's Recalls page (desk part 8), pure: the four groups the website's Recalls tab shows
 * (components/calls/RecallsTab.tsx), each card's one line, the answers and their requests to
 * `/api/recalls/outcome`, and the WhatsApp words sent from the desk's own phone.
 *
 * The list itself is the website's: GET `/api/recalls` builds it on the server (lib/recalls). The
 * money group only comes for people who may see money; the server leaves it out for everyone else.
 */
import { cairoInstant } from "@/lib/callReminders";

type Lang = "en" | "ar";

export type RecallGroup = "checkup" | "plan" | "missed" | "owes";
export type RecallOutcome = "booked" | "call_later" | "not_interested" | "no_answer";

export type RecallCard = {
  patientId: string;
  name: string;
  phone: string;
  whatsappOptOut: boolean;
  group: RecallGroup;
  detail: { lastVisitDate?: string; daysOverdue?: number; planTitle?: string; planTotal?: number; missedDate?: string; missedStatus?: string; balance?: number };
  answer?: { outcome: RecallOutcome; tries: number; atMs: number; byName: string };
};

export const RECALL_GROUPS: Array<{ id: RecallGroup; en: string; ar: string; emptyEn: string; emptyAr: string }> = [
  { id: "checkup", en: "Check-up due", ar: "ميعاد كشف", emptyEn: "No one is due for a check-up.", emptyAr: "مفيش حد عليه ميعاد كشف." },
  { id: "plan", en: "Unfinished plan", ar: "خطة مكملتش", emptyEn: "No unfinished plans.", emptyAr: "مفيش خطط مكملتش." },
  { id: "missed", en: "Missed, not rebooked", ar: "فوّت ومحجزش", emptyEn: "No missed visits to follow up.", emptyAr: "مفيش حد فوّت ومحجزش." },
  { id: "owes", en: "Owes money", ar: "عليه فلوس", emptyEn: "No one owes money.", emptyAr: "مفيش حد عليه فلوس." },
];

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const isGroup = (v: unknown): v is RecallGroup => v === "checkup" || v === "plan" || v === "missed" || v === "owes";
const isOutcome = (v: unknown): v is RecallOutcome => v === "booked" || v === "call_later" || v === "not_interested" || v === "no_answer";

/** The route's answer, read defensively: a group missing from it is a group this person may not see. */
export function readRecalls(data: unknown): { groups: Partial<Record<RecallGroup, RecallCard[]>>; months: number; includesMoney: boolean } {
  const d = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const raw = d.groups && typeof d.groups === "object" ? (d.groups as Record<string, unknown>) : {};
  const groups: Partial<Record<RecallGroup, RecallCard[]>> = {};
  for (const g of RECALL_GROUPS) {
    const list = raw[g.id];
    if (!Array.isArray(list)) continue;
    groups[g.id] = list
      .filter((c): c is Record<string, unknown> => !!c && typeof c === "object" && !!str((c as Record<string, unknown>).patientId))
      .map((c) => {
        const det = c.detail && typeof c.detail === "object" ? (c.detail as Record<string, unknown>) : {};
        const ans = c.answer && typeof c.answer === "object" ? (c.answer as Record<string, unknown>) : null;
        return {
          patientId: str(c.patientId),
          name: str(c.name),
          phone: str(c.phone),
          whatsappOptOut: c.whatsappOptOut === true,
          group: isGroup(c.group) ? c.group : g.id,
          detail: {
            ...(str(det.lastVisitDate) ? { lastVisitDate: str(det.lastVisitDate) } : {}),
            ...(num(det.daysOverdue) ? { daysOverdue: num(det.daysOverdue) } : {}),
            ...(str(det.planTitle) ? { planTitle: str(det.planTitle) } : {}),
            ...(num(det.planTotal) ? { planTotal: num(det.planTotal) } : {}),
            ...(str(det.missedDate) ? { missedDate: str(det.missedDate) } : {}),
            ...(str(det.missedStatus) ? { missedStatus: str(det.missedStatus) } : {}),
            ...(num(det.balance) ? { balance: num(det.balance) } : {}),
          },
          ...(ans && isOutcome(ans.outcome) ? { answer: { outcome: ans.outcome, tries: num(ans.tries), atMs: num(ans.atMs), byName: str(ans.byName) } } : {}),
        };
      });
  }
  return { groups, months: num(d.months) || 6, includesMoney: d.includesMoney === true };
}

function daysWord(n: number, lang: Lang): string {
  if (lang !== "ar") return `${n} day${n === 1 ? "" : "s"}`;
  if (n === 1) return "يوم";
  if (n === 2) return "يومين";
  if (n >= 3 && n <= 10) return `${n} أيام`;
  return `${n} يوم`;
}

const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];

/** "4 Dec", with the year when it is not this year. */
export function dayText(ymd: string, today: string, lang: Lang): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  const month = (lang === "ar" ? MONTHS_AR : MONTHS_EN)[Number(m[2]) - 1];
  return `${Number(m[3])} ${month}${m[1] === today.slice(0, 4) ? "" : ` ${m[1]}`}`;
}

const money = (n: number, lang: Lang) => `${Math.round(n).toLocaleString("en-US")} ${lang === "ar" ? "ج.م" : "EGP"}`;

/** The card's one line, in the website's words. */
export function detailLine(c: RecallCard, today: string, lang: Lang, showMoney: boolean): string {
  const a = lang === "ar";
  const d = c.detail;
  switch (c.group) {
    case "checkup": {
      const last = d.lastVisitDate ? dayText(d.lastVisitDate, today, lang) : "";
      const over = d.daysOverdue ?? 0;
      const late = over > 0 ? (a ? `متأخر ${daysWord(over, lang)}` : `${daysWord(over, lang)} overdue`) : a ? "ميعاده النهارده" : "due today";
      return a ? `آخر زيارة ${last} · ${late}` : `Last visit ${last} · ${late}`;
    }
    case "plan": {
      const title = d.planTitle || (a ? "خطة علاج" : "Treatment plan");
      return showMoney && d.planTotal ? `${title} · ${money(d.planTotal, lang)}` : title;
    }
    case "missed": {
      const when = d.missedDate ? dayText(d.missedDate, today, lang) : "";
      if (d.missedStatus === "Cancelled") return a ? `لغى ميعاده يوم ${when}` : `Cancelled the visit on ${when}`;
      return a ? `ماجاش ميعاده يوم ${when}` : `Did not come on ${when}`;
    }
    case "owes":
      return a ? `عليه ${money(d.balance ?? 0, lang)}` : `Owes ${money(d.balance ?? 0, lang)}`;
  }
}

/** The small line under it when somebody already called. */
export function answerLine(c: RecallCard, lang: Lang): string {
  const ans = c.answer;
  if (!ans) return "";
  const a = lang === "ar";
  const by = ans.byName ? (a ? ` · ${ans.byName}` : ` · ${ans.byName}`) : "";
  if (ans.outcome === "no_answer") return (a ? `مردّش ×${ans.tries}` : `No answer ×${ans.tries}`) + by;
  if (ans.outcome === "call_later") return (a ? "طلب نكلمه بعدين" : "Asked to be called later") + by;
  if (ans.outcome === "booked") return (a ? "اتحجز" : "Booked") + by;
  return "";
}

export type LaterChoice = "hour" | "tomorrow" | "week";
export const LATER_CHOICES: Array<{ id: LaterChoice; en: string; ar: string }> = [
  { id: "hour", en: "In an hour", ar: "بعد ساعة" },
  { id: "tomorrow", en: "Tomorrow", ar: "بكرة" },
  { id: "week", en: "In a week", ar: "بعد أسبوع" },
];

function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** When "Call later" brings the card back: an hour from now, or 10 AM clinic time on the day. */
export function laterUntil(choice: LaterChoice, today: string, nowMs: number): number {
  if (choice === "hour") return nowMs + 60 * 60 * 1000;
  return cairoInstant(addDays(today, choice === "tomorrow" ? 1 : 7), "10:00").getTime();
}

export const REASON_CHOICES: Array<{ en: string; ar: string }> = [
  { en: "Feels fine now", ar: "حاسس إنه كويس" },
  { en: "Too expensive", ar: "غالي عليه" },
  { en: "Went to another clinic", ar: "راح عيادة تانية" },
  { en: "Travelling", ar: "مسافر" },
];

export function outcomeBody(clinicId: string, c: RecallCard, outcome: RecallOutcome, extra: { laterUntilMs?: number; reason?: string } = {}): Record<string, unknown> {
  const reason = (extra.reason ?? "").trim().slice(0, 200);
  return {
    clinicId,
    patientId: c.patientId,
    group: c.group,
    outcome,
    ...(outcome === "call_later" && extra.laterUntilMs ? { laterUntilMs: extra.laterUntilMs } : {}),
    ...(outcome === "not_interested" && reason ? { reason } : {}),
  };
}

export function undoBody(clinicId: string, c: RecallCard): Record<string, unknown> {
  return { clinicId, patientId: c.patientId, group: c.group, undo: true };
}

export function outcomeToast(outcome: RecallOutcome, lang: Lang): string {
  const a = lang === "ar";
  switch (outcome) {
    case "no_answer":
      return a ? "اتسجل إنه مردّش. هيرجع يظهر بعد ساعتين." : "Saved as no answer. They come back in 2 hours.";
    case "call_later":
      return a ? "تمام، هيرجع يظهر في الميعاد اللي اخترته." : "Done. They come back at the time you chose.";
    case "not_interested":
      return a ? "اتشال من القايمة ٣ شهور." : "Off the list for 3 months.";
    case "booked":
      return a ? "اتحجز ✓" : "Booked ✓";
  }
}

/** The ready WhatsApp words, sent from the desk's own phone (the clinic line's paid templates stay on the website). */
export function recallText(c: RecallCard, clinicName: string, lang: Lang): string {
  const first = c.name.split(/\s+/)[0] || "";
  const clinic = clinicName || (lang === "ar" ? "العيادة" : "the clinic");
  if (lang === "ar") {
    switch (c.group) {
      case "checkup":
        return `أهلاً ${first}، معاك ${clinic}. جه ميعاد الكشف الدوري. تحب نحجزلك امتى؟`;
      case "plan":
        return `أهلاً ${first}، معاك ${clinic}. فاضل خطوات في خطة علاجك. تحب نحجزلك الزيارة الجاية امتى؟`;
      case "missed":
        return `أهلاً ${first}، معاك ${clinic}. وحشتنا في ميعادك اللي فات. تحب نحجزلك ميعاد جديد؟`;
      case "owes":
        return `أهلاً ${first}، معاك ${clinic}. حبينا نفكرك بالمبلغ المتبقي. نستناك في أي وقت.`;
    }
  }
  switch (c.group) {
    case "checkup":
      return `Hello ${first}, this is ${clinic}. Your regular check-up is due. When would you like to come?`;
    case "plan":
      return `Hello ${first}, this is ${clinic}. Your treatment plan has steps left. When suits you for the next visit?`;
    case "missed":
      return `Hello ${first}, this is ${clinic}. We missed you at your last visit. Shall we book a new time?`;
    case "owes":
      return `Hello ${first}, this is ${clinic}. A friendly reminder of the amount left on your account. See you soon.`;
  }
}
