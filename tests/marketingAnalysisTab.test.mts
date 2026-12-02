/**
 * The marketing Analysis tab: its words (every one in English and Arabic) and the small rules that
 * decide what a line says or whether it shows. The React parts are checked in the browser.
 *
 *   npx tsx tests/marketingAnalysisTab.test.mts
 */
import assert from "node:assert/strict";
import {
  ANALYSIS_TEXT,
  REFRESH_PROBLEMS,
  UNKNOWN_SOURCE_WARN_PCT,
  type RefreshNote,
  analysisBranch,
  analysisText,
  dayLabel,
  isEmptyMonth,
  lineName,
  monthLabel,
  moneyText,
  momentText,
  previousTotals,
  rateMissing,
  refreshButton,
  returnText,
  shiftMonth,
  sourceName,
  stepText,
  toothText,
  unknownSourcePct,
} from "../src/components/marketing/analysis/text";
import { readFileSync } from "node:fs";
import { UNKNOWN_AD_KEY, UNKNOWN_AD_NAME, emptySlice } from "../src/lib/marketing/analysis";
import type { Ladder, Slice } from "../src/lib/marketing/analysisTypes";

let checks = 0;
const eq = (a: unknown, b: unknown, msg: string) => { assert.deepEqual(a, b, msg); checks += 1; };
const ok = (v: unknown, msg: string) => { assert.ok(v, msg); checks += 1; };

const ladder = (over: Partial<Ladder> = {}): Ladder => ({ ...emptySlice().totals, ...over });
const slice = (over: Partial<Slice> = {}): Slice => ({ ...emptySlice(), ...over });

// --- 1. Every word in both languages -------------------------------------------------------------
{
  const en = ANALYSIS_TEXT.en as Record<string, unknown>;
  const ar = ANALYSIS_TEXT.ar as Record<string, unknown>;
  eq(Object.keys(ar).sort(), Object.keys(en).sort(), "Arabic and English have the same keys");
  const said = (v: unknown): string => (typeof v === "function" ? String((v as (...a: unknown[]) => unknown)(40, "USD", 3)) : String(v));
  for (const key of Object.keys(en)) {
    ok(said(en[key]).trim().length > 0, `English "${key}" is not empty`);
    ok(said(ar[key]).trim().length > 0, `Arabic "${key}" is not empty`);
    ok(/[؀-ۿ]/.test(said(ar[key])), `Arabic "${key}" is written in Arabic`);
    ok(!/[؀-ۿ]/.test(said(en[key])), `English "${key}" has no Arabic in it`);
  }
  eq(analysisText(true), ANALYSIS_TEXT.ar, "isAr picks Arabic");
  eq(analysisText(false), ANALYSIS_TEXT.en, "otherwise English");
  // The owner's own words, as given.
  eq(ANALYSIS_TEXT.ar.refreshedToday, "تم التحديث النهارده — حاول بكرة", "once a day, in Arabic");
  eq(ANALYSIS_TEXT.en.refreshedToday, "Already refreshed today — try tomorrow", "once a day, in English");
  eq(ANALYSIS_TEXT.en.metaMissing, "Meta not connected — cost missing", "Meta not connected");
  eq(ANALYSIS_TEXT.en.unknownSource(40), "40% of new patients have no source — the 'required' switch is in Settings", "the unknown-source line");
  eq(ANALYSIS_TEXT.en.rateMissing("USD"), "Ad account in USD — set the rate", "the rate line");
  // Ruling 37: a Refresh already used today says so in words, visible on a phone.
  eq(ANALYSIS_TEXT.ar.refreshUsed, "اتحدّث النهارده — التحديث الجاي بكرة", "used today, in Arabic");
  eq(ANALYSIS_TEXT.en.refreshUsed, "Refreshed today — next refresh tomorrow", "used today, in English");
  // Owner's decision, 2 Dec 2026: Refresh now costs 100 credits, and says so before it runs.
  eq(ANALYSIS_TEXT.en.refreshPrice, "100 credits", "the price sits on the button, in English");
  eq(ANALYSIS_TEXT.ar.refreshPrice, "100 رصيد", "and in Arabic");
  ok(ANALYSIS_TEXT.en.refreshConfirm.includes("100 AI credits") && ANALYSIS_TEXT.en.refreshConfirm.includes("every Saturday"), "the confirm names the price and the free weekly report");
  ok(ANALYSIS_TEXT.ar.refreshConfirm.includes("100") && ANALYSIS_TEXT.ar.refreshConfirm.includes("كل يوم سبت"), "the Arabic confirm too");
  eq(ANALYSIS_TEXT.en.adviceWeekly, "New advice every Saturday", "the advice box says when the next report comes");
  eq([...REFRESH_PROBLEMS].sort(), ["refreshFailed", "refreshNoCredits"], "a failed refresh and too few credits are the two problems");
}

// --- 2. Names: sources, the "Ad not known" line, teeth, steps ------------------------------------
{
  eq(sourceName("Unknown", true), "غير معروف", "the no-source group, in Arabic");
  eq(sourceName("Unknown", false), "No source", "the no-source group, in English");
  eq(sourceName("Meta ads", true), "إعلانات ميتا", "Meta ads, in Arabic");
  eq(sourceName("Meta ads", false), "Meta ads", "Meta ads, in English");
  eq(sourceName("Walk-in", true), "مرور عابر", "a seeded source uses the app's own Arabic");
  eq(sourceName("Dr. Hany's clinic", true), "Dr. Hany's clinic", "a source the clinic typed is shown as typed");
  // Every lead source the spend card always lists has Arabic. Read from the file's text: leads.ts
  // imports the browser Firestore SDK, which does not load here.
  const leadsFile = readFileSync(new URL("../src/lib/leads.ts", import.meta.url), "utf8");
  const listed = /DEFAULT_LEAD_SOURCES = \[([^\]]*)\]/.exec(leadsFile)?.[1] ?? "";
  const defaults = Array.from(listed.matchAll(/"([^"]+)"/g), (m) => m[1]);
  ok(defaults.length >= 8 && defaults.includes("Meta ads"), "the seeded lead sources were found in leads.ts");
  for (const s of defaults) ok(/[؀-ۿ]/.test(sourceName(s, true)), `"${s}" has Arabic`);
  eq(sourceName("WhatsApp", false), "WhatsApp", "and its English is the stored name");

  eq(UNKNOWN_AD_NAME, "Ad not known", "the stored name the page translates");
  eq(lineName(UNKNOWN_AD_KEY, UNKNOWN_AD_NAME, true), "إعلان غير معروف", "Ruling 14: «إعلان غير معروف»");
  eq(lineName(UNKNOWN_AD_KEY, UNKNOWN_AD_NAME, false), "Ad not known", "and in English");
  eq(lineName("120200001", "Implant offer", true), "Implant offer", "a real ad keeps its own name");
  eq(lineName("name:Ad …123456", "Ad …123456", true), "Ad …123456", "an ad known only by id keeps its 'Ad …' name");

  eq(toothText("", true), "—", "no tooth → a dash");
  eq(toothText("  ", false), "—", "blank → a dash");
  eq(toothText("Gen", true), "الفم كله", "Gen → «الفم كله»");
  eq(toothText("Gen", false), "Whole mouth", "Gen → Whole mouth");
  eq(toothText("gen", false), "Whole mouth", "any case");
  eq(toothText("16", true), "16", "a tooth is its number");
  eq(toothText("14, 15", false), "14, 15", "two teeth stay as they are");
  eq(toothText("16, Gen", false), "16, Whole mouth", "Gen beside a tooth is translated in place");

  eq(stepText("booked", true), "حجز", "booked, Arabic");
  eq(stepText("came", true), "حضر", "came, Arabic");
  eq(stepText("paid", true), "دفع", "paid, Arabic");
  eq(stepText("paid", false), "Paid", "paid, English");
}

// --- 3. Months, money and return -----------------------------------------------------------------
{
  eq(shiftMonth("2026-11", -1), "2026-10", "the month before");
  eq(shiftMonth("2026-01", -1), "2025-12", "across a year");
  eq(shiftMonth("2026-12", 1), "2027-01", "the month after, across a year");
  eq(shiftMonth("2026-11", -5), "2026-06", "five back");
  eq(monthLabel("2026-11", false), "November 2026", "a month in English");
  ok(monthLabel("2026-11", true).includes("نوفمبر"), "a month in Arabic");
  eq(monthLabel("2026-11", false, "short"), "Nov", "a short month for a chart axis");

  eq(moneyText(75600, "EGP"), `${(75600).toLocaleString()} EGP`, "money with its unit");
  eq(moneyText(1234.56, "ج.م"), `${(1235).toLocaleString()} ج.م`, "rounded to the pound");
  eq(moneyText(null, "EGP"), "—", "unknown money → a dash");
  eq(returnText(3.84), "×3.8", "return to one decimal");
  eq(returnText(null), "—", "no return → a dash");

  eq(dayLabel("2026-11-03", false), "3 Nov", "an arrival day");
  ok(dayLabel("2026-11-03", true).includes("نوفمبر"), "an arrival day in Arabic");
  eq(dayLabel("", false), "—", "no day → a dash");
  // 01:10 UTC on 1 Dec is 03:10 in Cairo, on the same Cairo day.
  const built = Date.UTC(2026, 11, 1, 1, 10);
  eq(momentText(built, false, new Date(Date.UTC(2026, 11, 1, 9))), "03:10", "built today (Cairo): the time alone");
  eq(momentText(built, false, new Date(Date.UTC(2026, 11, 2, 9))), "1 Dec, 03:10", "built another day: the day too");
  // 22:30 UTC on 30 Nov is already 1 Dec in Cairo.
  eq(momentText(Date.UTC(2026, 10, 30, 22, 30), false, new Date(Date.UTC(2026, 11, 1, 9))), "00:30", "the day is Cairo's, not UTC's");

  // Ruling 41: Arabic dates in Latin digits, like the money beside them — never ٣ next to 1,200.
  const arabicIndic = /[٠-٩۰-۹]/;
  const arMonth = monthLabel("2026-11", true);
  ok(arMonth.includes("نوفمبر") && arMonth.includes("2026") && !arabicIndic.test(arMonth), `the Arabic month has Latin digits: ${arMonth}`);
  const arDay = dayLabel("2026-11-03", true);
  ok(arDay.includes("نوفمبر") && arDay.includes("3") && !arabicIndic.test(arDay), `the Arabic arrival day has Latin digits: ${arDay}`);
  const arToday = momentText(built, true, new Date(Date.UTC(2026, 11, 1, 9)));
  ok(arToday.includes("03:10") && !arabicIndic.test(arToday), `the Arabic time has Latin digits: ${arToday}`);
  const arOtherDay = momentText(built, true, new Date(Date.UTC(2026, 11, 2, 9)));
  ok(arOtherDay.includes("1") && arOtherDay.includes("03:10") && !arabicIndic.test(arOtherDay), `the Arabic day and time have Latin digits: ${arOtherDay}`);
  ok(!arabicIndic.test(monthLabel("2026-11", true, "short")), "the Arabic chart axis has no Arabic-Indic digits");
}

// --- 4. Which warning lines show -----------------------------------------------------------------
{
  // Ruling 17: the account currency is known, it is not EGP, and no rate is set.
  eq(rateMissing({ account: "USD", rate: null }), true, "USD with no rate → warn");
  eq(rateMissing({ account: "USD", rate: 50 }), false, "USD with a rate → no warning");
  eq(rateMissing({ account: "EGP", rate: null }), false, "an EGP account needs no rate");
  eq(rateMissing({ account: null, rate: null }), false, "no account known → no warning");
  eq(rateMissing({ account: "", rate: null }), false, "a blank account is no account");

  eq(UNKNOWN_SOURCE_WARN_PCT, 30, "the threshold is 30%");
  eq(unknownSourcePct(slice({ newPatients: 10, unknownSource: 3 })), 30, "exactly 30% warns");
  eq(unknownSourcePct(slice({ newPatients: 10, unknownSource: 2 })), null, "20% does not");
  eq(unknownSourcePct(slice({ newPatients: 3, unknownSource: 2 })), 67, "rounded to a whole percent");
  eq(unknownSourcePct(slice({ newPatients: 0, unknownSource: 0 })), null, "no new patients → nothing to say");

  eq(isEmptyMonth(slice()), true, "nobody and no spend → the empty line");
  eq(isEmptyMonth(slice({ totals: ladder({ spend: 0 }) })), true, "a zero spend is no spend");
  eq(isEmptyMonth(slice({ totals: ladder({ spend: 2000 }) })), false, "spend with nobody yet is not empty: the money went somewhere");
  eq(isEmptyMonth(slice({ totals: ladder({ people: 1 }) })), false, "one person is not empty");
  eq(isEmptyMonth(slice({ returning: ladder({ people: 2, paid: 1, money: 900 }) })), false, "only returning patients is not empty: their line shows");
  eq(isEmptyMonth(slice({ returning: ladder({ people: 0 }) })), true, "an empty returning line changes nothing");
}

// --- 5. Last month, for the arrows ---------------------------------------------------------------
{
  const history = [
    { month: "2026-08", totals: ladder({ people: 4 }) },
    { month: "2026-10", totals: ladder({ people: 9 }) },
    { month: "2026-11", totals: ladder({ people: 12 }) },
  ];
  eq(previousTotals(history, "2026-11")?.people, 9, "November's arrow is against October");
  eq(previousTotals(history, "2026-10"), null, "October's month before (September) has no summary → no arrow");
  eq(previousTotals([], "2026-11"), null, "no history → no arrow");
}

// --- 6. Which branch is asked for (Ruling 39) ----------------------------------------------------
{
  eq(analysisBranch(0, ""), "", "no branches → the whole clinic");
  eq(analysisBranch(1, "B1"), "", "one branch, pinned as the active one → still the whole clinic");
  eq(analysisBranch(2, "B1"), "B1", "two branches, one chosen → that branch");
  eq(analysisBranch(2, ""), "", "two branches, All branches → the whole clinic");
  eq(analysisBranch(3, "B3"), "B3", "a branch-limited person in a three-branch clinic → their branch");
}

// --- 7. The Refresh button and the line under it (Rulings 37 and 40) ----------------------------
{
  const btn = (refreshAvailable: boolean | null, note: RefreshNote | null = null, refreshing = false) =>
    refreshButton({ refreshAvailable, refreshing, note });
  eq(btn(true), { disabled: false, usedTodayLine: false }, "available: tap it, nothing under it");
  eq(btn(null), { disabled: true, usedTodayLine: false }, "not loaded yet: wait");
  eq(btn(false), { disabled: true, usedTodayLine: true }, "used today: disabled, and said in words");
  eq(btn(false, "refreshFailed"), { disabled: true, usedTodayLine: true }, "a failed-refresh note does not hide the used-today line");
  eq(btn(false, "refreshedToday"), { disabled: true, usedTodayLine: false }, "a 429 note already says it: the line is not repeated");
  eq(btn(true, "refreshFailed"), { disabled: false, usedTodayLine: false }, "a failed refresh can be tried again");
  eq(btn(true, "subscriptionEnded"), { disabled: true, usedTodayLine: false }, "a lapsed clinic: disabled, its own note says why");
  eq(btn(false, null, true), { disabled: true, usedTodayLine: false }, "while it runs, the working line stands alone");
}

console.log(`marketingAnalysisTab: ${checks} checks passed`);
