/**
 * Every word on the marketing Analysis tab, in English and Egyptian Arabic, and the few pure rules
 * that turn stored values into words or decide whether a line shows. No React, no I/O.
 *
 * The stored summary keeps names as they were recorded ("Meta ads", "Ad not known", "Gen"); only
 * this file turns them into the reader's language, so the nightly job never writes a translation.
 */
import { MARKETING_REFRESH_CREDITS } from "@/lib/marketing/advicePrices";
import { UNKNOWN_AD_KEY } from "@/lib/marketing/analysis";
import type { AdPatient, Ladder, Slice } from "@/lib/marketing/analysisTypes";
import { UNKNOWN_SOURCE } from "@/lib/marketing/people";
import { patientSourceLabel } from "@/lib/patientSourceLabel";
import { usageDay } from "@/lib/usage";

/** Days and months are Cairo's, as the nightly job counts them. */
const CAIRO = "Africa/Cairo";

const en = {
  // the month and the refresh
  prevMonth: "Previous month",
  nextMonth: "Next month",
  updated: (time: string) => `Updated ${time}`,
  notBuilt: "Not built yet — the numbers arrive tonight",
  refresh: "Refresh now",
  refreshing: "Updating the numbers — this can take a minute",
  refreshedToday: "Already refreshed today — try tomorrow",
  refreshUsed: "Refreshed today — next refresh tomorrow",
  subscriptionEnded: "The clinic's subscription has ended — refresh is off",
  refreshFailed: "Could not refresh — try again",
  refreshPrice: `${MARKETING_REFRESH_CREDITS} credits`,
  refreshConfirm: `Refresh now uses ${MARKETING_REFRESH_CREDITS} AI credits. The advice is rewritten every Saturday anyway. Continue?`,
  refreshNoCredits: `Not enough AI credits — Refresh now needs ${MARKETING_REFRESH_CREDITS}`,
  refreshCharged: `Done — ${MARKETING_REFRESH_CREDITS} AI credits used`,
  refreshNotCharged: "Numbers updated. The advice was not rewritten, so no credits were used.",
  loading: "Loading…",
  loadFailed: "The analysis could not be loaded.",
  retry: "Try again",
  empty: "Nobody arrived this month, and nothing was spent on ads.",
  branchCost: "Ad cost is for the whole clinic",

  // the five big numbers
  spent: "Spent",
  newPeople: "New people",
  payingPatients: "Paying patients",
  money: "Money",
  returnLabel: "Return",
  lastMonth: "last month",

  // the advice
  adviceTitle: "AI advice",
  happened: "What happened",
  actions: "What to do",
  warnings: "Warnings",
  advicePaused: "AI advice paused",
  adviceNoCredits: "Not enough AI credits for this week's advice",
  adviceNone: "No advice for this month yet — a new report is written every Saturday.",
  adviceWeekly: "New advice every Saturday",
  written: (when: string) => `Written ${when}`,

  // the charts
  ladderTitle: "How far people got",
  ladderNote: "Each step counts who reached it or went further.",
  stepPeople: "New people",
  stepTalked: "Talked back",
  stepBooked: "Booked",
  stepCame: "Came",
  stepPaid: "Paid",
  grades: (hot: number, warm: number, cold: number) => `Hot ${hot} · Warm ${warm} · Cold ${cold}`,
  spendMoneyTitle: "Spent and money, last 6 months",
  spendMoneyNote: "A month's money keeps growing while its patients keep paying.",
  wholeClinic: "Whole clinic",
  spendInAccount: (currency: string) => `Spend is in ${currency} until the rate is set`,
  moneyBySourceTitle: "Money by source",
  costPerAdTitle: "Cost per paying patient, by ad",
  costPerAdNote: "The costliest ad is marked.",
  costPerAdNone: "No ad has both a known cost and a paying patient yet.",
  noPayerAds: (n: number) => `${n} ${n === 1 ? "ad" : "ads"} spent money with nobody paying yet.`,
  moreAds: (n: number) => `and ${n} more`,

  // the table
  tableTitle: "Sources, campaigns and ads",
  tableNote: "Tap a source for its campaigns, a campaign for its ads, an ad for its patients.",
  colSource: "Source",
  colPeople: "People",
  colPerPaying: "Per paying patient",
  total: "Total",
  returning: "Already our patients",
  returningNote: "Patients who came back through an ad — not counted as new.",
  adNotKnown: "Ad not known",
  noSource: "No source",
  metaAds: "Meta ads",

  // the patients under an ad
  patientsTitle: "Patients this ad brought",
  patientsNone: "Nobody from this ad has booked yet.",
  arrived: "Arrived",
  openFile: "Open file",
  treatments: "Treatments",
  treatmentsNone: "No treatments yet.",
  treatmentsFailed: "Could not load the treatments.",
  colDate: "Date",
  colTreatment: "Treatment",
  colTooth: "Tooth",
  colDentist: "Dentist",
  colPrice: "Price",
  colPaid: "Paid",
  colRemaining: "Remaining",
  wholeMouth: "Whole mouth",
  stepBookedOne: "Booked",
  stepCameOne: "Came",
  stepPaidOne: "Paid",

  // the data warnings
  warningsTitle: "Data warnings",
  unknownSource: (pct: number) => `${pct}% of new patients have no source — the 'required' switch is in Settings`,
  openSettings: "Open Settings",
  metaMissing: "Meta not connected — cost missing",
  rateMissing: (currency: string) => `Ad account in ${currency} — set the rate`,
  rateAsk: (currency: string) => `1 ${currency} in EGP`,
  rateSaving: "Saving and updating the numbers…",
  rateFailed: "Could not save the rate — try again",
  rateAdminOnly: "The Owner or an Admin can set it.",
  save: "Save",

  // the typed-in spend
  spendTitle: "Spend you type in",
  spendNote: "What you spent on each source this month, in EGP.",
  spendMetaNote: "With Meta connected, Meta's own figure is used for Meta ads.",
  spendSaved: "Saved — the numbers update tonight, or after Refresh now.",
  spendFailed: "Could not save — try again",
  spendReadOnly: "Only the Owner or an Admin can change these.",

  egp: "EGP",
};

export type AnalysisText = typeof en;

const ar: AnalysisText = {
  prevMonth: "الشهر اللي قبله",
  nextMonth: "الشهر اللي بعده",
  updated: (time: string) => `اتحدّث ${time}`,
  notBuilt: "لسه ما اتحسبش — الأرقام بتوصل بالليل",
  refresh: "حدّث دلوقتي",
  refreshing: "بنحدّث الأرقام — ممكن تاخد دقيقة",
  refreshedToday: "تم التحديث النهارده — حاول بكرة",
  refreshUsed: "اتحدّث النهارده — التحديث الجاي بكرة",
  subscriptionEnded: "اشتراك العيادة انتهى — التحديث متوقف",
  refreshFailed: "التحديث ما نجحش — جرّب تاني",
  refreshPrice: `${MARKETING_REFRESH_CREDITS} رصيد`,
  refreshConfirm: `«حدّث دلوقتي» بيخصم ${MARKETING_REFRESH_CREDITS} من رصيد الذكاء الاصطناعي. النصايح بتتكتب من نفسها كل يوم سبت. تكمل؟`,
  refreshNoCredits: `الرصيد مش كفاية — «حدّث دلوقتي» محتاج ${MARKETING_REFRESH_CREDITS} رصيد`,
  refreshCharged: `تم — اتخصم ${MARKETING_REFRESH_CREDITS} رصيد`,
  refreshNotCharged: "الأرقام اتحدّثت. النصايح ما اتكتبتش من جديد، فمفيش رصيد اتخصم.",
  loading: "بنحمّل…",
  loadFailed: "مقدرناش نحمّل التحليل.",
  retry: "جرّب تاني",
  empty: "محدش جه الشهر ده، ومفيش فلوس اتصرفت على إعلانات.",
  branchCost: "تكلفة الإعلانات للعيادة كلها",

  spent: "المصروف",
  newPeople: "ناس جديدة",
  payingPatients: "مرضى دفعوا",
  money: "الفلوس",
  returnLabel: "العائد",
  lastMonth: "الشهر اللي فات",

  adviceTitle: "نصايح الذكاء الاصطناعي",
  happened: "اللي حصل",
  actions: "تعمل إيه",
  warnings: "تنبيهات",
  advicePaused: "نصايح الذكاء الاصطناعي متوقفة",
  adviceNoCredits: "رصيد الذكاء الاصطناعي مش كفاية لنصايح الأسبوع ده",
  adviceNone: "لسه مفيش نصايح للشهر ده — تقرير جديد بيتكتب كل يوم سبت.",
  adviceWeekly: "نصايح جديدة كل يوم سبت",
  written: (when: string) => `اتكتبت ${when}`,

  ladderTitle: "الناس وصلوا لحد فين",
  ladderNote: "كل خطوة بتعد اللي وصلها أو عدّاها.",
  stepPeople: "ناس جديدة",
  stepTalked: "ردّوا",
  stepBooked: "حجزوا",
  stepCame: "حضروا",
  stepPaid: "دفعوا",
  grades: (hot: number, warm: number, cold: number) => `ساخن ${hot} · دافي ${warm} · بارد ${cold}`,
  spendMoneyTitle: "المصروف والفلوس — آخر ٦ شهور",
  spendMoneyNote: "فلوس كل شهر بتزيد طول ما مرضاه بيكملوا دفع.",
  wholeClinic: "العيادة كلها",
  spendInAccount: (currency: string) => `المصروف بالـ ${currency} لحد ما سعر التحويل يتحط`,
  moneyBySourceTitle: "الفلوس حسب المصدر",
  costPerAdTitle: "تكلفة كل مريض دفع — لكل إعلان",
  costPerAdNote: "أغلى إعلان متعلّم عليه.",
  costPerAdNone: "لسه مفيش إعلان ليه تكلفة معروفة ومريض دفع.",
  noPayerAds: (n: number) => `${n} ${n === 1 ? "إعلان صرف" : "إعلانات صرفت"} فلوس ولسه محدش دفع.`,
  moreAds: (n: number) => `و${n} كمان`,

  tableTitle: "المصادر والحملات والإعلانات",
  tableNote: "دوس على مصدر تشوف حملاته، وعلى حملة تشوف إعلاناتها، وعلى إعلان تشوف مرضاه.",
  colSource: "المصدر",
  colPeople: "ناس",
  colPerPaying: "لكل مريض دفع",
  total: "الإجمالي",
  returning: "مرضى قدام رجعوا",
  returningNote: "مرضى رجعوا عن طريق إعلان — مش محسوبين جداد.",
  adNotKnown: "إعلان غير معروف",
  noSource: "غير معروف",
  metaAds: "إعلانات ميتا",

  patientsTitle: "المرضى اللي جابهم الإعلان ده",
  patientsNone: "لسه محدش من الإعلان ده حجز.",
  arrived: "وصل",
  openFile: "افتح الملف",
  treatments: "العلاجات",
  treatmentsNone: "لسه مفيش علاجات.",
  treatmentsFailed: "مقدرناش نحمّل العلاجات.",
  colDate: "التاريخ",
  colTreatment: "العلاج",
  colTooth: "السنة",
  colDentist: "الدكتور",
  colPrice: "السعر",
  colPaid: "المدفوع",
  colRemaining: "الباقي",
  wholeMouth: "الفم كله",
  stepBookedOne: "حجز",
  stepCameOne: "حضر",
  stepPaidOne: "دفع",

  warningsTitle: "تنبيهات على البيانات",
  unknownSource: (pct: number) => `${pct}% من المرضى الجداد مالهمش مصدر — زرار «إجباري» في الإعدادات`,
  openSettings: "افتح الإعدادات",
  metaMissing: "ميتا مش متوصلة — تكلفة الإعلانات ناقصة",
  rateMissing: (currency: string) => `حساب الإعلانات بالـ ${currency} — حط سعر التحويل`,
  rateAsk: (currency: string) => `الـ ${currency} بكام جنيه`,
  rateSaving: "بنحفظ ونحدّث الأرقام…",
  rateFailed: "مقدرناش نحفظ السعر — جرّب تاني",
  rateAdminOnly: "المالك أو المدير يقدر يحطه.",
  save: "حفظ",

  spendTitle: "المصروف اللي بتكتبه بإيدك",
  spendNote: "اكتب صرفت كام على كل مصدر الشهر ده، بالجنيه.",
  spendMetaNote: "لما ميتا تكون متوصلة، بناخد رقم ميتا نفسه لإعلانات ميتا.",
  spendSaved: "اتحفظ — الأرقام هتتحدّث بالليل، أو لما تدوس «حدّث دلوقتي».",
  spendFailed: "مقدرناش نحفظ — جرّب تاني",
  spendReadOnly: "المالك أو المدير بس يقدر يغيّرها.",

  egp: "ج.م",
};

export const ANALYSIS_TEXT = { en, ar } as const;

export function analysisText(isAr: boolean): AnalysisText {
  return isAr ? ar : en;
}

// --- names ---------------------------------------------------------------------------------------

/** Arabic for the lead sources the app seeds (`DEFAULT_LEAD_SOURCES`) that patientSourceLabel lacks. */
const LEAD_SOURCE_AR: Record<string, string> = {
  "Phone call": "مكالمة تليفون",
  WhatsApp: "واتساب",
  TikTok: "تيك توك",
  "Friend referral": "ترشيح من صديق",
};

/**
 * A source's name: the analysis's own "no source" group and the app's seeded sources in the
 * reader's language; a source the clinic typed itself as typed.
 */
export function sourceName(source: string, isAr: boolean): string {
  const t = analysisText(isAr);
  if (source === UNKNOWN_SOURCE) return t.noSource;
  if (source === "Meta ads") return t.metaAds;
  if (isAr && LEAD_SOURCE_AR[source]) return LEAD_SOURCE_AR[source];
  return patientSourceLabel(source, isAr);
}

/** A campaign's or an ad's name; the line of "Meta ads" people whose ad is not known is translated. */
export function lineName(key: string, name: string, isAr: boolean): string {
  return key === UNKNOWN_AD_KEY ? analysisText(isAr).adNotKnown : name;
}

/** "16", "14, 15"; "Gen" (no tooth picked) is the whole mouth; nothing → a dash. */
export function toothText(tooth: string, isAr: boolean): string {
  const tokens = tooth.split(",").map((s) => s.trim()).filter(Boolean);
  if (tokens.length === 0) return "—";
  const whole = analysisText(isAr).wholeMouth;
  return tokens.map((s) => (s.toLowerCase() === "gen" ? whole : s)).join(", ");
}

export function stepText(step: AdPatient["step"], isAr: boolean): string {
  const t = analysisText(isAr);
  return step === "paid" ? t.stepPaidOne : step === "came" ? t.stepCameOne : t.stepBookedOne;
}

// --- months, money, return -----------------------------------------------------------------------

/** "2026-11" moved by `by` months. */
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Arabic month names with Latin digits (Ruling 41): money on this tab is set in Latin digits, so a
 * date in ٣ beside 1,200 in the same row would mix two digit styles.
 */
const AR_DATES = "ar-EG-u-nu-latn";

/** "November 2026" / «نوفمبر 2026»; "short" is the month alone, for a chart axis. */
export function monthLabel(month: string, isAr: boolean, style: "long" | "short" = "long"): string {
  const [y, m] = month.split("-").map(Number);
  const opts: Intl.DateTimeFormatOptions =
    style === "long" ? { month: "long", year: "numeric", timeZone: "UTC" } : { month: "short", timeZone: "UTC" };
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(isAr ? AR_DATES : "en-US", opts);
}

/** "3 Nov" / «3 نوفمبر» for a YYYY-MM-DD day. */
export function dayLabel(day: string, isAr: boolean): string {
  const ms = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(ms)) return day || "—";
  return new Date(ms).toLocaleDateString(isAr ? AR_DATES : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

/** A moment in Cairo time: "03:10" when it is today there, else "30 Nov, 03:10". */
export function momentText(ms: number, isAr: boolean, now: Date = new Date()): string {
  const at = new Date(ms);
  const locale = isAr ? AR_DATES : "en-GB";
  const time = at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", timeZone: CAIRO });
  if (usageDay(at) === usageDay(now)) return time;
  const day = at.toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: CAIRO });
  return `${day}${isAr ? "،" : ","} ${time}`;
}

/** A whole-pound figure with its unit; unknown → a dash. Same digits as the Reports pages. */
export function moneyText(n: number | null, unit: string): string {
  return n === null ? "—" : `${Math.round(n).toLocaleString()} ${unit}`;
}

/** Money back per pound spent: "×3.8". */
export function returnText(r: number | null): string {
  return r === null ? "—" : `×${r.toFixed(1)}`;
}

// --- which lines show ----------------------------------------------------------------------------

/** Ruling 17: the ad account's currency is known, is not EGP, and no rate is set yet. */
export function rateMissing(currency: { account: string | null; rate: number | null }): boolean {
  const account = (currency.account ?? "").trim();
  return account !== "" && account.toUpperCase() !== "EGP" && currency.rate === null;
}

/** At or above this share of new patients with no source, the page says so. */
export const UNKNOWN_SOURCE_WARN_PCT = 30;

/** The whole percent of new patients with no source, when it is worth a warning; else null. */
export function unknownSourcePct(slice: Pick<Slice, "newPatients" | "unknownSource">): number | null {
  if (!(slice.newPatients > 0)) return null;
  const share = (slice.unknownSource / slice.newPatients) * 100;
  return share >= UNKNOWN_SOURCE_WARN_PCT ? Math.round(share) : null;
}

/** Nobody arrived (new or returning) and nothing was spent: one calm line instead of empty charts. */
export function isEmptyMonth(slice: Pick<Slice, "totals" | "returning">): boolean {
  return slice.totals.people === 0 && slice.returning.people === 0 && !(slice.totals.spend !== null && slice.totals.spend > 0);
}

// --- the branch asked for, and the Refresh button -------------------------------------------------

/**
 * The branch to ask the API for; "" = the whole clinic (Ruling 39). The app pins a clinic's only
 * branch as the "active" one, but asking for it would hide the ad spend (which is clinic-wide) and
 * everyone not stamped with that branch — so a clinic with one branch, or none, is the whole clinic.
 */
export function analysisBranch(branchCount: number, scopeBranchId: string): string {
  return branchCount <= 1 ? "" : scopeBranchId;
}

export type RefreshNote =
  | "refreshedToday"
  | "subscriptionEnded"
  | "refreshFailed"
  | "refreshNoCredits"
  | "refreshCharged"
  | "refreshNotCharged";

/** Refresh notes that report a problem (shown in the danger colour). */
export const REFRESH_PROBLEMS: ReadonlySet<RefreshNote> = new Set(["refreshFailed", "refreshNoCredits"]);

/**
 * Can Refresh be tapped, and does the "refreshed today" line show under it (Rulings 37 and 40)?
 * `refreshAvailable` is null until the month has loaded. The line shows whenever today's refresh
 * is used, except beside a 429's own note, which says the same thing.
 */
export function refreshButton(s: {
  refreshAvailable: boolean | null;
  refreshing: boolean;
  note: RefreshNote | null;
}): { disabled: boolean; usedTodayLine: boolean } {
  const used = s.refreshAvailable === false;
  return {
    disabled: s.refreshAvailable === null || s.refreshing || used || s.note === "subscriptionEnded" || s.note === "refreshedToday",
    usedTodayLine: !s.refreshing && used && s.note !== "refreshedToday",
  };
}

/** The month before `month` from the history, for the arrows; null when it has no summary. */
export function previousTotals(history: ReadonlyArray<{ month: string; totals: Ladder }>, month: string): Ladder | null {
  const before = shiftMonth(month, -1);
  return history.find((h) => h.month === before)?.totals ?? null;
}
