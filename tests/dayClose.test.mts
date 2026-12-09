// Close the day: the pure decisions (lib/dayClose) the day-close route and the ledger route ask.
//
// The failures that matter: card, InstaPay or Insurance money counted into the drawer's should-be;
// a deleted row still counted; a short drawer closed with no reason; a second close of a day that is
// already closed; a payment taken after the close landing on the closed day; anyone but the Owner
// editing a closed day; and a late-night clinic's 01:10 payment filed on the wrong money day.
//
// Run with tsx: npm run test:day-close
import assert from "node:assert/strict";
import {
  DAY_CLOSED_MESSAGE,
  cashSummary,
  checkClose,
  closureId,
  dateForNewRow,
  dayToOffer,
  drawerBranchOf,
  isDrawerRow,
  moneyDay,
  previousDay,
  newRowDay,
  refusesClosedDayEdit,
  validClosingTime,
  type DayClosure,
} from "../src/lib/dayClose";
import { closeDayLabel, movedRowText } from "../src/lib/dayCloseText";

let checks = 0;
function eq<T>(actual: T, expected: T, message: string) {
  assert.deepEqual(actual, expected, message);
  checks++;
}

// --- 1. Closure id: one per day per branch ----------------------------------------------------------
{
  eq(closureId("2026-12-09", null), "2026-12-09_main", "no branch: main");
  eq(closureId("2026-12-09", "b2"), "2026-12-09_b2", "a branch: its id");
}

// --- 2. What the drawer should hold -----------------------------------------------------------------
{
  const rows = [
    { type: "payment", paid: 500, amount: 500, method: "Cash" },
    { type: "payment", paid: 1600, amount: 1600, method: "Card" },
    { type: "payment", paid: 1000, amount: 1000, method: "InstaPay" },
    { type: "payment", paid: 900, amount: 900, method: "Insurance" },
    { type: "expense", cost: 350, method: "Cash" },
    { type: "expense", cost: 1440, method: "Card" },
    { type: "payment", paid: 200, amount: 200, method: "Cash", deleted: true },
  ];
  eq(cashSummary(rows), { cashIn: 500, cashOut: 350, cardIn: 1600, instapayIn: 1000, expectedCash: 150 },
    "cash in − cash out; card, InstaPay, Insurance and deleted rows never in the drawer");

  eq(cashSummary([{ type: "payment", paid: 300, method: "Visa" }, { type: "payment", paid: 250, method: "Instapay" }]),
    { cashIn: 0, cashOut: 0, cardIn: 300, instapayIn: 250, expectedCash: 0 }, "\"Visa\" is card, \"Instapay\" is InstaPay");

  eq(cashSummary([{ type: "payment", amount: 400 }]).cashIn, 400, "an old payment with only `amount` and no method: cash, by amount");
  eq(cashSummary([{ type: "payment", paid: 120, amount: 999, method: "Cash" }]).cashIn, 120, "`paid` wins over `amount`, as the daily sheet reads it");
  eq(cashSummary([...rows, { type: "income", paid: 100, amount: 100, method: "Cash" }]),
    { cashIn: 600, cashOut: 350, cardIn: 1600, instapayIn: 1000, expectedCash: 250 }, "a cash income of 100: cash in and should-be up 100");
  eq(cashSummary([{ type: "income", amount: 80, method: "Card" }, { type: "income", amount: 60, method: "InstaPay" }]),
    { cashIn: 0, cashOut: 0, cardIn: 80, instapayIn: 60, expectedCash: 0 }, "card and InstaPay income: their own buckets");
  eq(cashSummary([{ type: "expense", amount: 50, method: "Cash" }]), { cashIn: 0, cashOut: 50, cardIn: 0, instapayIn: 0, expectedCash: -50 },
    "an expense with only `amount`: counted by amount");
  eq(cashSummary([{ type: "payment", paid: 700, method: "Vodafone Cash" }]), { cashIn: 0, cashOut: 0, cardIn: 0, instapayIn: 0, expectedCash: 0 },
    "\"Vodafone Cash\" folds to Other: in no bucket");
  eq(cashSummary([{ type: "procedure", paid: 700, method: "Cash" }]).cashIn, 0, "a treatment's mirrored paid is not money in the drawer");
  eq(cashSummary([{ type: "payment", paid: 0.1, method: "Cash" }, { type: "payment", paid: 0.2, method: "Cash" }]).cashIn, 0.3, "two decimals");
}

// --- 3. May this count close the day ----------------------------------------------------------------
{
  eq(checkClose({ expectedCash: 1620, countedCash: 1620, reason: "", already: null }), { ok: true, countedCash: 1620, difference: 0 },
    "exact count: closes, no reason needed");
  eq(checkClose({ expectedCash: 1620, countedCash: 1470, reason: "", already: null }), { ok: false, error: "reason-needed" },
    "short with no reason: refused");
  eq(checkClose({ expectedCash: 1620, countedCash: 1470, reason: "   ", already: null }), { ok: false, error: "reason-needed" },
    "a blank reason is no reason");
  eq(checkClose({ expectedCash: 1620, countedCash: 1470, reason: "Gave change to a patient", already: null }),
    { ok: true, countedCash: 1470, difference: -150, reason: "Gave change to a patient" }, "short with a reason: closes, −150");
  eq(checkClose({ expectedCash: 1620, countedCash: "abc", reason: "x", already: null }), { ok: false, error: "bad-count" }, "not a number");
  eq(checkClose({ expectedCash: 1620, countedCash: -5, reason: "x", already: null }), { ok: false, error: "bad-count" }, "negative");

  const base: DayClosure = {
    date: "2026-12-09", branchId: null, status: "closed", expectedCash: 1620, countedCash: 1620, difference: 0,
    cashIn: 1620, cashOut: 0, cardIn: 0, instapayIn: 0, closedByUid: "u1", closedByName: "Mona", closedAtMs: 1,
  };
  eq(checkClose({ expectedCash: 1620, countedCash: 1620, reason: "", already: base }), { ok: false, error: "already-closed" },
    "a closed day cannot be closed twice");
  eq(checkClose({ expectedCash: 1620, countedCash: 1620, reason: "", already: { ...base, status: "reopened" } }),
    { ok: true, countedCash: 1620, difference: 0 }, "a reopened day may be closed again");

  // The should-be the counter screen showed against the one worked out at the moment of closing.
  eq(checkClose({ expectedCash: 1620, countedCash: 1620, reason: "", already: null, shownExpectedCash: 1620 }),
    { ok: true, countedCash: 1620, difference: 0 }, "the screen showed the same should-be: closes");
  eq(checkClose({ expectedCash: 1820, countedCash: 1620, reason: "", already: null, shownExpectedCash: 1620 }),
    { ok: false, error: "numbers-changed" }, "a payment of 200 came in while counting: count again, not 'reason needed'");
  eq(checkClose({ expectedCash: 1820, countedCash: 1620, reason: "Gave change", already: null, shownExpectedCash: 1620 }),
    { ok: false, error: "numbers-changed" }, "a reason does not paper over money that moved");
  eq(checkClose({ expectedCash: 0.3, countedCash: 0.3, reason: "", already: null, shownExpectedCash: 0.1 + 0.2 }),
    { ok: true, countedCash: 0.3, difference: 0 }, "compared to two decimals");
  eq(checkClose({ expectedCash: -50, countedCash: 0, reason: "Paid from pocket", already: null, shownExpectedCash: "-50" }),
    { ok: true, countedCash: 0, difference: 50, reason: "Paid from pocket" }, "a negative should-be sent as text still matches");
  eq(checkClose({ expectedCash: 1620, countedCash: 1620, reason: "", already: null, shownExpectedCash: "abc" }),
    { ok: false, error: "numbers-changed" }, "a should-be that is not a number never matches");
  eq(checkClose({ expectedCash: 1620, countedCash: 1620, reason: "", already: base, shownExpectedCash: 1 }),
    { ok: false, error: "already-closed" }, "already closed is said first");
  eq(checkClose({ expectedCash: 1820, countedCash: 1620, reason: "", already: null }), { ok: false, error: "reason-needed" },
    "an older screen that sends no should-be: judged as before");
}

// --- 3b. Which day the Close button is for ---------------------------------------------------------
{
  eq(previousDay("2027-01-01"), "2026-12-31", "the day before, across the year");
  const tz = "Africa/Cairo";
  // Cairo is UTC+2 in December.
  const at = (y: number, mo: number, d: number, h: number, mi = 0) => Date.UTC(y, mo - 1, d, h - 2, mi);
  const offer = (moneyToday: string, previousClosed: boolean, switchedOnAtMs: number | null | undefined, closingTime = "00:00") =>
    dayToOffer({ moneyToday, previousClosed, switchedOnAtMs, timeZone: tz, closingTime });
  eq(offer("2026-12-10", false, at(2026, 12, 9, 15)), "2026-12-09",
    "on since yesterday afternoon, yesterday not closed: the sheet stays on Wed 9 Dec and offers its Close");
  eq(offer("2026-12-10", true, at(2026, 12, 9, 15)), "2026-12-10", "yesterday is closed: today's money day");
  eq(offer("2026-12-10", false, at(2026, 12, 10, 11)), "2026-12-10", "turned on mid-day today: today, never yesterday");
  eq(offer("2026-12-10", false, null), "2026-12-10", "no changedAtMs: treated as just turned on");
  eq(offer("2026-12-10", false, undefined), "2026-12-10", "missing: the same");
  eq(offer("2027-01-01", false, at(2026, 12, 20, 9)), "2026-12-31", "New Year: the old year's last day first");
  // Late-night clinic (closing 02:00): the previous money day 9 Dec ends at 02:00 on 10 Dec.
  eq(offer("2026-12-10", false, at(2026, 12, 10, 1, 30), "02:00"), "2026-12-09", "closing 02:00, turned on at 01:30 on the 10th: still on during the 9th");
  eq(offer("2026-12-10", false, at(2026, 12, 10, 2, 30), "02:00"), "2026-12-10", "closing 02:00, turned on at 02:30 on the 10th: after the 9th ended");
  // Evening clinic (closing 23:00): the previous money day 9 Dec ends at 23:00 on 9 Dec.
  eq(offer("2026-12-10", false, at(2026, 12, 9, 22, 30), "23:00"), "2026-12-09", "closing 23:00, turned on at 22:30 on the 9th: on during the 9th");
  eq(offer("2026-12-10", false, at(2026, 12, 9, 23, 30), "23:00"), "2026-12-10", "closing 23:00, turned on at 23:30 on the 9th: already the 10th");
}

// --- 3c. The drawer's rows, and whose drawer a row is in ------------------------------------------
{
  eq(["payment", "income", "expense"].every((type) => isDrawerRow({ type })), true, "payments, income and expenses are cash rows");
  eq(isDrawerRow({ type: "procedure" }) || isDrawerRow({}) || isDrawerRow(null), false, "a treatment charge, a row with no type, nothing: not");
  const branches = [{ id: "b1" }, { id: "b2" }];
  eq(drawerBranchOf("b2", branches), "b2", "a row stamped b2: b2's drawer");
  eq(drawerBranchOf(undefined, branches), "b1", "a row with no branch in a clinic with branches: the first branch's drawer");
  eq(drawerBranchOf("", branches), "b1", "an empty branch: the first branch's too");
  eq(drawerBranchOf(undefined, []), null, "a clinic with no branches: the one main drawer");
  eq(drawerBranchOf("gone", branches), "gone", "a branch id is kept as it is");
}

// --- 4. Where a new row goes when its day is closed -------------------------------------------------
{
  eq(dateForNewRow("2026-12-31", true), { date: "2027-01-01", movedFrom: "2026-12-31" }, "closed: the next day, across the year");
  eq(dateForNewRow("2026-12-31", false), { date: "2026-12-31" }, "not closed: as sent, no movedFrom");
}

// --- 5. The date a new row gets while the switch is on ----------------------------------------------
{
  eq(newRowDay({ sentDate: "", calendarToday: "2026-12-10", moneyToday: "2026-12-09" }), "2026-12-09", "no date sent: the money day");
  eq(newRowDay({ sentDate: "2026-12-10", calendarToday: "2026-12-10", moneyToday: "2026-12-09" }), "2026-12-09", "today sent: the money day");
  eq(newRowDay({ sentDate: "2026-12-05", calendarToday: "2026-12-10", moneyToday: "2026-12-09" }), "2026-12-05", "an older date: unchanged");
}

// --- 6. The money day: the clinic's closing time ----------------------------------------------------
{
  // Cairo is UTC+2 in December: a Cairo wall-clock time is that time minus two hours in UTC.
  const cairo = (y: number, mo: number, d: number, h: number, mi: number) => new Date(Date.UTC(y, mo - 1, d, h - 2, mi));
  const tz = "Africa/Cairo";
  eq(moneyDay(cairo(2026, 12, 10, 1, 10), tz, "02:00"), "2026-12-09", "closing 02:00, 01:10: yesterday");
  eq(moneyDay(cairo(2026, 12, 10, 2, 0), tz, "02:00"), "2026-12-10", "closing 02:00, 02:00: today");
  eq(moneyDay(cairo(2026, 12, 9, 23, 30), tz, "23:00"), "2026-12-10", "closing 23:00, 23:30: tomorrow");
  eq(moneyDay(cairo(2026, 12, 9, 22, 59), tz, "23:00"), "2026-12-09", "closing 23:00, 22:59: today");
  eq(moneyDay(cairo(2026, 12, 10, 0, 30), tz, "00:00"), "2026-12-10", "closing 00:00: calendar date, just after midnight");
  eq(moneyDay(cairo(2026, 12, 9, 23, 59), tz, "00:00"), "2026-12-09", "closing 00:00: calendar date, just before midnight");
  eq(moneyDay(cairo(2027, 1, 1, 0, 30), tz, "02:00"), "2026-12-31", "closing 02:00 on New Year's night: the old year");
  eq(moneyDay(cairo(2026, 12, 31, 23, 30), tz, "23:00"), "2027-01-01", "closing 23:00 on New Year's Eve: the new year");
  eq(moneyDay(cairo(2026, 12, 9, 13, 59), tz, "14:00"), "2026-12-09", "closing 14:00, 13:59: today");
  eq(moneyDay(cairo(2026, 12, 9, 14, 0), tz, "14:00"), "2026-12-10", "closing 14:00, 14:00: tomorrow");
  eq(moneyDay(cairo(2026, 12, 10, 10, 30), tz, "11:00"), "2026-12-09", "closing 11:00, 10:30: yesterday");
  eq(moneyDay(cairo(2026, 12, 10, 11, 0), tz, "11:00"), "2026-12-10", "closing 11:00, 11:00: today");
}

// --- 7. A closing time the owner may pick -----------------------------------------------------------
{
  eq(validClosingTime("02:00"), "02:00", "02:00");
  eq(validClosingTime("23:45"), "23:45", "23:45");
  eq(validClosingTime("00:00"), "00:00", "00:00");
  eq(validClosingTime("2:00"), null, "one-digit hour");
  eq(validClosingTime("24:00"), null, "24:00");
  eq(validClosingTime("02:10"), null, "not a quarter hour");
  eq(validClosingTime(5), null, "not a string");
  eq(validClosingTime("06:00"), "06:00", "06:00");
  eq(validClosingTime("06:15"), "06:15", "06:15: a morning close is allowed");
  eq(validClosingTime("12:00"), "12:00", "12:00: a noon close is allowed");
  eq(validClosingTime("17:45"), "17:45", "17:45: an afternoon close is allowed");
  eq(validClosingTime("18:00"), "18:00", "18:00");
}

// --- 8. Who may edit a closed day -------------------------------------------------------------------
{
  eq(refusesClosedDayEdit({ closed: true, role: "Receptionist" }), true, "the desk: refused");
  eq(refusesClosedDayEdit({ closed: true, role: "Admin" }), true, "an Admin: refused too");
  eq(refusesClosedDayEdit({ closed: true, role: "Owner" }), false, "the Owner may");
  eq(refusesClosedDayEdit({ closed: false, role: "Receptionist" }), false, "an open day: anyone");
}

// --- 9. The refusal reads in both languages ---------------------------------------------------------
{
  eq(DAY_CLOSED_MESSAGE.includes(" / ") && /[؀-ۿ]/.test(DAY_CLOSED_MESSAGE) && /Owner/.test(DAY_CLOSED_MESSAGE), true,
    "English / Arabic, names the Owner");
}

// --- 10. The moved message names the real days ---------------------------------------------------
{
  eq(closeDayLabel("2026-12-09", false), "Wed 9 Dec", "a day as the desk reads it");
  eq(closeDayLabel("not a day", false), "not a day", "anything else passes through");
  eq(movedRowText("2026-12-09", "2026-12-10").en, "Wed 9 Dec was already closed — this was saved on Thu 10 Dec's sheet.",
    "closed today, saved tomorrow");
  const skipped = movedRowText("2026-12-05", "2026-12-08");
  eq(skipped.en, "Sat 5 Dec was already closed — this was saved on Tue 8 Dec's sheet.", "a backdated row that skipped closed days");
  eq(/today|tomorrow/i.test(skipped.en), false, "never says today or tomorrow");
  eq(skipped.ar.includes("٥") && skipped.ar.includes("٨") && skipped.ar.includes("ديسمبر") && !skipped.ar.includes("بكرة"), true,
    "the Arabic names both days");
  eq(movedRowText("2026-12-09").en.includes("Wed 9 Dec") && !/tomorrow/i.test(movedRowText("2026-12-09").en), true,
    "no saved-on date: still no guess at tomorrow");
}

console.log(`day close: ${checks} checks passed`);
