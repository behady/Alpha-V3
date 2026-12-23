/**
 * The New Year look: a little snow in the black band and one greeting line on the home screen.
 *
 * It ends by itself. Nobody has to remember to take it down: after the last day below these
 * functions answer false and the app looks as it always did. The dates are Cairo days (UTC+2 in
 * winter), so the look runs through New Year and Egyptian Christmas on 7 January, and is gone on
 * the morning of the 9th.
 */
const STARTS_AT = Date.UTC(2026, 11, 19, 22, 0, 0); // 20 Dec 2026, 00:00 in Cairo
const ENDS_AT = Date.UTC(2027, 0, 8, 22, 0, 0); // 9 Jan 2027, 00:00 in Cairo

export function isNewYearSeason(now: number = Date.now()): boolean {
  return now >= STARTS_AT && now < ENDS_AT;
}

/** The year the greeting names. */
export const NEW_YEAR = 2027;
