/**
 * The words for a new ledger row that Close the day moved off a closed day.
 *
 * Built from the two dates the server answered with, never "today" and "tomorrow": a backdated
 * row can be moved off an older closed day, and a row can skip several closed days in a row.
 * Pure and import-free, so every money screen can use it and the test can pin it.
 */

/** "2026-12-09" → "Wed 9 Dec" / "الأربعاء ٩ ديسمبر"; anything else is returned as it came. */
export function closeDayLabel(ymd: string, ar: boolean): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;
  return new Intl.DateTimeFormat(ar ? "ar-EG" : "en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${ymd}T12:00:00Z`),
  );
}

/** "Wed 9 Dec was already closed — this was saved on Thu 10 Dec's sheet." and its Arabic. */
export function movedRowText(movedFrom: string, savedOn?: string): { en: string; ar: string } {
  const fromEn = closeDayLabel(movedFrom, false);
  const fromAr = closeDayLabel(movedFrom, true);
  if (!savedOn) {
    return {
      en: `${fromEn} was already closed — this was saved on the next open day's sheet.`,
      ar: `يوم ${fromAr} كان اتقفل خلاص — اتسجّلت على يومية أول يوم مفتوح بعده.`,
    };
  }
  return {
    en: `${fromEn} was already closed — this was saved on ${closeDayLabel(savedOn, false)}'s sheet.`,
    ar: `يوم ${fromAr} كان اتقفل خلاص — اتسجّلت على يومية ${closeDayLabel(savedOn, true)}.`,
  };
}
