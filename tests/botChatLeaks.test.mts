/**
 * The three leaks found in Asnany's chats of 19-24/12/2026:
 *   1. the ad welcome sent instead of an answer to a real first question;
 *   2. "العرض ساري لحد امتى؟" handed to the desk though the end date is on the offer;
 *   3. "حجزت لحضرتك" on a turn that booked nothing.
 *
 * Run: npx tsx tests/botChatLeaks.test.mts
 */
import assert from "node:assert/strict";
import { isPlainAdOpener, welcomeBubbles } from "../src/lib/bot/rules/welcome";
import { activeOffersText, offerEndLabel } from "../src/lib/bot/rules/activeOffers";
import { namesAppointment, saysBookingDone } from "../src/lib/bot/falseBooked";
import { decideBotReply, spokenHourChoice, type BotContext } from "../src/lib/bot/engine";
import type { BotRules } from "../src/lib/bot/rules/types";

function test(name: string, fn: () => void) {
  fn();
  console.log(`ok - ${name}`);
}

/* ── 1. the welcome only for a first message that asks nothing of its own ── */

const OPENERS = [
  "Hello! Can I get more info on this?",
  "مرحبًا! هل يمكنني الحصول على مزيد من المعلومات حول هذا؟",
  "مكان العياده",
  "المكان فين",
  "ممكن العنوان",
  "السلام عليكم ورحمة الله وبركاته",
  "مساء الخير دكتور",
  "ممكن تفاصيل اكثر",
  "بكام من فضلك",
  "كم السعر",
  "الاسعار",
  "هاى",
  ".",
  "م",
  "Hello! Can I get more info on this? مكانكم فين",
  "العياده دي فين بظبت",
  "السلام عليكم لوسمحت",
];

const QUESTIONS = [
  "بكام زرع السنة لو سمحت",
  "بكام الكشف",
  "كام تكلفه زراعه الفك كامل",
  "بكام ضرس البورسالين",
  "بكام الفكين",
  "العرض سعر السنه الواحده ولا الفك العلوي",
  "٠١١٥٦٢٧٥٣٧٧ عيد رجب",
  "متاح التلات ٩",
  "عوز حجز",
  "وكاش ولا قسط",
  "ممكن العنوان وهل دا تبييض بالليزر ؟",
  "عنوان ومواعيد العياده",
  "انا ليس لي اسنان علوية نهائي",
  "عرض تفتيح الاسنان 999ج",
  "مرحبًا! هل يمكنني الحصول على مزيد من المعلومات حول هذا؟ فين وامتى",
  "مساء الخير يا دكتور، لو سمحت كنت حابة أستفسر هل متاح حاليًا فرص عمل لدكتور أسنان عند حضرتكم؟",
];

test("a greeting, 'details', 'where' and 'how much' are plain openers", () => {
  for (const t of OPENERS) assert.equal(isPlainAdOpener(t), true, t);
});

test("a real question, a name, a day or a figure is not a plain opener", () => {
  for (const t of QUESTIONS) assert.equal(isPlainAdOpener(t), false, t);
});

const WHITE = { text: "تبييض الأسنان بالليزر", price: "1000 جنيه", welcome: ["عرض التبييض", "العنوان"] };
const ad = (messageText?: string) => ({ isAdFirstMessage: true, adText: "تبييض", adService: "تبييض الأسنان", ...(messageText === undefined ? {} : { messageText }) });

test("the welcome goes out for a plain opener and steps aside for a question", () => {
  assert.deepEqual(welcomeBubbles([WHITE], ad("مكان العياده")), ["عرض التبييض", "العنوان"]);
  assert.equal(welcomeBubbles([WHITE], ad("بكام زرع السنة لو سمحت")), null);
  // No message text given (older callers): as before.
  assert.deepEqual(welcomeBubbles([WHITE], ad()), ["عرض التبييض", "العنوان"]);
});

/* ── 2. the offer's end date reaches the model ── */

const rules = (offers: BotRules["offers"]): BotRules => ({ offers, alwaysDo: [], neverSay: [], handoffWhen: [], tone: "warm", prices: "ranges" });

test("each running offer carries the day it ends, without a year", () => {
  const text = activeOffersText(rules([{ id: "o1", text: "تبييض بالليزر", price: "1000 جنيه", endsOn: "2026-12-31" }]), "2026-12-26");
  assert.equal(text, "تبييض بالليزر — 1000 جنيه (العرض ساري لحد 31 ديسمبر)");
  assert.ok(!text.includes("2026"));
  assert.equal(offerEndLabel("2027-01-09"), "9 يناير");
  assert.equal(offerEndLabel("bad"), "");
});

/* ── 3. "booked" only when something was booked ── */

test("the two real false claims are caught", () => {
  assert.equal(saysBookingDone("تمام، حجزت لحضرتك يوم الخميس 24/12 الساعة 5:00 م. في انتظارك إن شاء الله."), true);
  assert.equal(saysBookingDone("تمام يا أستاذة شيماء، تم تسجيل بيانات حضرتك وهنأكد مع حضرتك ميعاد يوم 9/1 الساعة 5:00 م."), true);
  assert.equal(saysBookingDone("تم الحجز ✅"), true);
  assert.equal(saysBookingDone("حجزتلك بكره الساعة 7"), true);
  assert.equal(saysBookingDone("Great, I've booked you for Thursday at 5."), true);
});

test("talk about booking is not a claim", () => {
  for (const t of [
    "حضرتك حجزت معانا قبل كده؟",
    "لو حجزت النهارده هتلحق العرض",
    "تحب نحجزلك ميعاد؟",
    "أول ما يتم الحجز هنبعتلك رسالة تأكيد",
    "تم تأكيد حضورك، مستنيينك 🙏",
    "تمام تم تسجيل الرقم",
    "متاح بكره الساعة 3:00 م أو 6:00 م، تحب نأكد أنهي فيهم؟",
    "Would you like to book a visit?",
  ]) {
    assert.equal(saysBookingDone(t), false, t);
  }
});

test("a recap of the real appointment stays; another time or day does not", () => {
  const thu7 = { dateKey: "2026-12-24", minutes: 19 * 60 };
  assert.equal(namesAppointment("تم تأكيد ميعادك يوم الخميس 24/12 الساعة 7:00 م", thu7), true);
  assert.equal(namesAppointment("تم تأكيد ميعادك يوم الخميس ٢٤/١٢", thu7), true);
  // Asnany 21/12: the real one was 7:00, the model said 5:00 on the same day.
  assert.equal(namesAppointment("حجزت لحضرتك يوم الخميس 24/12 الساعة 5:00 م", thu7), false);
  assert.equal(namesAppointment("تم الحجز يوم 9/1", thu7), false);
  assert.equal(namesAppointment("تم الحجز ✅", thu7), false);
  assert.equal(namesAppointment("تم تأكيد ميعادك الساعة 7:00", { dateKey: "2026-12-24", minutes: null }), false);
});

test("an hour said in words at the times list picks that time", () => {
  const times = ["15:00", "17:00", "21:00"];
  assert.equal(spokenHourChoice("خمسة ان شاءالله", times), 2);
  assert.equal(spokenHourChoice("الساعة ٩", times), 3);
  assert.equal(spokenHourChoice("5:00 م", times), 2);
  assert.equal(spokenHourChoice("تسعة بالليل تمام", times), 3);
  // Not on the list, a sentence, or no list: the model reads it.
  assert.equal(spokenHourChoice("سبعة", times), null);
  assert.equal(spokenHourChoice("ممكن اعرف السعر الاول قبل ما اختار", times), null);
  assert.equal(spokenHourChoice("خمسة", undefined), null);
  assert.equal(spokenHourChoice("5:30", times), null);
});

test("a number that is both a line of the list and an hour on it is left to the model", () => {
  const six = ["15:00", "16:00", "17:00", "18:00", "19:00", "21:00"];
  // "خمسة": the fifth line (7:00) or five o'clock (line 3).
  assert.equal(spokenHourChoice("خمسة", six), null);
  // "الساعة خمسة" says which.
  assert.equal(spokenHourChoice("الساعة خمسة", six), 3);
  // "تلاتة" is line 3 or 3:00 (line 1) — two readings.
  assert.equal(spokenHourChoice("تلاتة", ["15:00", "17:00", "21:00"]), null);
});

const ctx: BotContext = { clinicName: "عيادة", aiFirst: true, aiAvailable: true, canOfferBooking: true, optionCount: 3, optionTimes: ["15:00", "17:00", "21:00"] } as BotContext;

test("at the times list the spoken hour books that line, no model", () => {
  const d = decideBotReply({ state: "booking_time", text: "خمسة ان شاءالله", ctx });
  assert.deepEqual(d.action, { type: "book", index: 2 });
  assert.equal(d.reason, "booking_book");
  // A question mid-list still goes to the model.
  assert.equal(decideBotReply({ state: "booking_time", text: "هو الكشف بكام؟", ctx }).action?.type, "ai");
});

console.log("\nbot chat leaks: all passed");
