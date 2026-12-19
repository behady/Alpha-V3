import assert from "node:assert/strict";
import { deniedDay, dayOfferText } from "../src/lib/bot/dayDenial";

/**
 * Asnany, 19/12/2026: the patient asked for "بكرة", the bot was handed Sunday 6 PM and 7 PM, and
 * still wrote "بكره الأحد مفيش فيه مواعيد متاحة". The desk had to step in on the clinic phone.
 * deniedDay finds the day a reply says is full; respond.ts then checks the calendar and, when
 * that day has free times, sends them instead of the denial.
 */

function run(name: string, fn: () => void) {
  try {
    fn();
    console.log(`✓ ${name}`);
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
}

const SAT = "2026-12-19"; // a Saturday

run("the real Asnany reply: tomorrow (Sunday) is the denied day", () => {
  const reply = "للأسف بكره الأحد مفيش فيه مواعيد متاحة في السيستم دلوقتي.\n\nالمتاح عندنا بعد بكره الإثنين 21/12 الساعة 5:00 م، أو الساعة 8:00 م. تحب حضرتك نثبت ميعاد فيهم؟";
  assert.equal(deniedDay(reply, SAT), "2026-12-20");
});

run("tomorrow, after tomorrow, today and a day name", () => {
  assert.equal(deniedDay("بكرة مفيش مواعيد", SAT), "2026-12-20");
  assert.equal(deniedDay("بعد بكره مافيش اي مواعيد", SAT), "2026-12-21");
  assert.equal(deniedDay("النهارده كله محجوز", SAT), SAT);
  assert.equal(deniedDay("يوم التلات مفيش مواعيد خالص", SAT), "2026-12-22");
  assert.equal(deniedDay("الاثنين محجوز بالكامل", SAT), "2026-12-21");
  assert.equal(deniedDay("Tomorrow is fully booked, sorry.", SAT), "2026-12-20");
  assert.equal(deniedDay("There are no available slots on Tuesday.", SAT), "2026-12-22");
});

run("a written date wins, and a past date rolls to next year", () => {
  assert.equal(deniedDay("يوم 24/12 مفيش مواعيد", SAT), "2026-12-24");
  assert.equal(deniedDay("يوم 3/1 مفيش مواعيد", SAT), "2027-01-03");
});

run("an offer of another day is not a denial", () => {
  assert.equal(deniedDay("المتاح عندنا بعد بكره الإثنين 21/12 الساعة 5:00 م. تحب نثبته؟", SAT), null);
  assert.equal(deniedDay("بكره متاح الساعة 6:00 م", SAT), null);
});

run("a single hour, a part of the day or a named dentist is left to the model", () => {
  // "4 is taken" is about one hour, not the day — the next clause names Monday and must not flip.
  assert.equal(deniedDay("الساعة 4 مش متاحة، المتاح يوم الإثنين 21/12 الساعة 5:00 م", SAT), null);
  assert.equal(deniedDay("بكره مفيش مواعيد قبل الساعة 6", SAT), null);
  assert.equal(deniedDay("بكره الصبح مفيش مواعيد", SAT), null);
  assert.equal(deniedDay("بكره مفيش مواعيد مع الدكتور محمود", SAT), null);
});

run("number words are not day names", () => {
  const TUE = "2026-12-22";
  assert.equal(deniedDay("بكره مفيش مواعيد تكفي اتنين", TUE), "2026-12-23");
  assert.equal(deniedDay("بكره مفيش مواعيد مع حد", TUE), "2026-12-23");
});

run("a denial with no day named is left alone", () => {
  assert.equal(deniedDay("للأسف مفيش مواعيد متاحة دلوقتي", SAT), null);
});

run("the offer names the day and its times, in the patient's language", () => {
  assert.equal(
    dayOfferText({ dayKey: "2026-12-20", todayKey: SAT, times: ["06:00 PM", "07:00 PM"], english: false }),
    "بكره الأحد 20/12 متاح الساعة 6:00 م أو 7:00 م. تحب حضرتك نثبت ميعاد فيهم؟"
  );
  assert.equal(
    dayOfferText({ dayKey: "2026-12-22", todayKey: SAT, times: ["03:00 PM"], english: false }),
    "الثلاثاء 22/12 متاح الساعة 3:00 م. تحب حضرتك نثبت الميعاد ده؟"
  );
  assert.equal(
    dayOfferText({ dayKey: "2026-12-20", todayKey: SAT, times: ["06:00 PM", "07:00 PM"], english: true }),
    "Tomorrow (Sunday 20/12) we have 6:00 PM or 7:00 PM free. Shall I book one of them for you?"
  );
});

console.log("day denial: all passed");
