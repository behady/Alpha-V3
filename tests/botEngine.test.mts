// The WhatsApp assistant's decisions. Run with tsx.
//
// decideBotReply is pure, which is the whole reason it exists separately: every branch below can
// be checked here instead of by messaging a real phone and reading a real patient's record
// afterwards. The assertions that matter most are the ones about NOT speaking.
import assert from "node:assert/strict";
import { decideBotReply, needsHuman, type BotContext } from "../src/lib/bot/engine";

const ctx: BotContext = {
  clinicName: "Alpha Dental",
  patientName: "ahmed",
  hoursText: "السبت: 10:00 - 22:00",
  addressText: "المعادي",
  canOfferBooking: true,
};

const say = (state: any, text: string) => decideBotReply({ state, text, ctx });

// ================================================================================================
// Memory: the same message means different things depending on what came before. This is the
// difference between an assistant and an autoresponder, and the reason state is stored at all.
// ================================================================================================
const first = say("new", "السلام عليكم");
assert.equal(first.next, "awaiting_choice");
assert.ok(first.reply.includes("Alpha Dental"), "the greeting names the clinic");
assert.ok(first.reply.includes("ahmed"), "and the patient, when we know them");

const second = say("awaiting_choice", "2");
assert.equal(second.reason, "hours", "'2' after a menu means the menu's second option");
assert.ok(second.reply.includes("10:00"), "and answers from the clinic's real hours");

// The identical text with no menu behind it is just a first message.
assert.equal(say("new", "2").reason, "greeted", "'2' with nothing before it is not a menu choice");

// ================================================================================================
// THE ONE THAT MATTERS: a machine must not answer a clinical message.
// ================================================================================================
for (const msg of [
  "وشي وارم",
  "عندي الم شديد",
  "الضرس بينزف",
  "my face is swollen",
  "I have severe pain",
  "عندي حراره وورم",
]) {
  const d = say("awaiting_choice", msg);
  assert.equal(d.handoff, true, `must hand over: ${msg}`);
  assert.equal(d.next, "handed_off");
  assert.equal(d.reason, "clinical");
}

// Even when it looks like a menu choice, pain wins.
const painWithNumber = say("awaiting_choice", "2 وعندي وجع");
assert.equal(painWithNumber.reason, "clinical", "a patient in pain who types a number is still in pain");

// ================================================================================================
// Never talk over a human, and never answer someone who asked for silence.
// ================================================================================================
assert.equal(say("handed_off", "شكرا").reply, "", "a person owns this thread now");
assert.equal(say("handed_off", "1").reply, "", "including when they send a menu number");

const optOut = say("awaiting_choice", "إيقاف");
assert.equal(optOut.reply, "", "answering a stop request is the rudest possible reply");
assert.equal(optOut.next, "handed_off");

assert.equal(say("awaiting_choice", "   ").reply, "", "an empty message gets no reply");

// ================================================================================================
// Menu choices, in the shapes patients actually send them.
// ================================================================================================
for (const one of ["1", "١", "1.", " 1 "]) {
  const d = say("awaiting_choice", one);
  assert.equal(d.action?.type, "list_days", `"${one}" is choice 1 and starts real booking`);
  assert.equal(d.next, "booking_day");
  assert.equal(d.handoff, false);
}
assert.equal(say("awaiting_choice", "٣").reason, "asked_for_human");
assert.equal(say("awaiting_choice", "3").handoff, true);

// A clinic that cannot offer booking (no schedule, or unidentified sender) hands to a person —
// and the holding reply must never imply a slot is held.
const noBook = decideBotReply({
  state: "awaiting_choice",
  text: "1",
  ctx: { ...ctx, canOfferBooking: false },
});
assert.equal(noBook.handoff, true, "someone has to actually do the booking");
assert.ok(!/تم الحجز|confirmed|booked/i.test(noBook.reply), "must never claim a booking was made");

// ================================================================================================
// The booking sub-flow: numbered picks against stored option counts.
// ================================================================================================
const bctx: BotContext = { ...ctx, optionCount: 4 };
const pickDay = decideBotReply({ state: "booking_day", text: "٢", ctx: bctx });
assert.deepEqual(pickDay.action, { type: "list_times", index: 2 }, "an Arabic digit picks the day");
assert.equal(pickDay.next, "booking_time");

const pickTime = decideBotReply({ state: "booking_time", text: "3", ctx: bctx });
assert.deepEqual(pickTime.action, { type: "book", index: 3 }, "a digit in the time list books");

// A list line typed back ("2- 4:00", Asnany 19/12/2026) is the same pick — in sales mode too.
{
  const tctx: BotContext = { ...bctx, aiFirst: true, aiAvailable: true, optionTimes: ["15:00", "16:00", "17:00", "18:00"] };
  assert.deepEqual(decideBotReply({ state: "booking_time", text: "2- 4:00", ctx: tctx }).action, { type: "book", index: 2 }, '"2- 4:00" books option 2');
  assert.deepEqual(decideBotReply({ state: "booking_time", text: "*٢* — 4:00 م", ctx: tctx }).action, { type: "book", index: 2 }, "the list's own shape, Arabic digit");
  assert.deepEqual(decideBotReply({ state: "booking_time", text: "3) 5:00", ctx: tctx }).action, { type: "book", index: 3 });
  assert.equal(decideBotReply({ state: "booking_time", text: "2- 5:00", ctx: tctx }).reason, "ai", "number and time disagree: the model asks");
  assert.deepEqual(decideBotReply({ state: "booking_time", text: "4:00", ctx: tctx }).action, { type: "book", index: 2 }, "a bare time is that time on the list (option 2), not option 4");
  assert.equal(decideBotReply({ state: "booking_time", text: "4.30", ctx: tctx }).reason, "ai", "4.30 is a time too");
  assert.deepEqual(decideBotReply({ state: "booking_day", text: "2- الأحد 20/12", ctx: { ...tctx, optionTimes: undefined } }).action?.type, "list_times");
  console.log("✓ a typed-back list line is a pick");
}

// Out-of-range and junk re-list rather than fetching a human — mis-typing is not confusion.
assert.equal(decideBotReply({ state: "booking_day", text: "9", ctx: bctx }).action?.type, "relist");
assert.equal(decideBotReply({ state: "booking_day", text: "بكرة", ctx: bctx }).action?.type, "relist");

// Zero always walks back: to the day list from times, to the menu from days.
const backToDays = decideBotReply({ state: "booking_time", text: "0", ctx: bctx });
assert.equal(backToDays.action?.type, "list_days");
assert.equal(backToDays.next, "booking_day");
const backToMenu = decideBotReply({ state: "booking_day", text: "0", ctx: bctx });
assert.equal(backToMenu.next, "awaiting_choice");
assert.ok(backToMenu.reply.includes("Alpha Dental"), "back to the menu means the menu is shown");

// THE ONE THAT MATTERS, again: a patient in pain mid-booking is still a patient in pain.
const painMidBooking = decideBotReply({ state: "booking_time", text: "سناني بتوجعني", ctx: bctx });
assert.equal(painMidBooking.reason, "clinical");
assert.equal(painMidBooking.handoff, true);

// And a stop request mid-booking is silence, not a slot list.
assert.equal(decideBotReply({ state: "booking_day", text: "إيقاف", ctx: bctx }).reply, "");

// ================================================================================================
// It gives up rather than nagging. Three identical questions is what gets a number reported.
// ================================================================================================
const r1 = say("awaiting_choice", "بكام التنظيف");
assert.equal(r1.next, "reprompted", "one retry");
assert.equal(r1.handoff, false);

const r2 = say("reprompted", "بكام التنظيف");
assert.equal(r2.next, "handed_off", "and then a person, never a third ask");
assert.equal(r2.handoff, true);

// ================================================================================================
// A clinic with nothing configured says so rather than inventing hours.
// ================================================================================================
const bare = decideBotReply({
  state: "awaiting_choice",
  text: "2",
  ctx: { clinicName: "Alpha Dental" },
});
assert.ok(!bare.reply.includes("undefined") && bare.reply.trim().length > 0);
assert.ok(/الاستقبال/.test(bare.reply), "falls back to a person rather than empty hours");

// A clinic that cannot take bookings does not offer booking.
const noBooking = decideBotReply({
  state: "new",
  text: "hi",
  ctx: { clinicName: "Alpha Dental", canOfferBooking: false },
});
assert.ok(noBooking.reply.includes("الاستقبال"), "offers the receptionist instead");

// needsHuman on its own
assert.equal(needsHuman("عايز احجز"), false, "wanting an appointment is not a clinical emergency");
assert.equal(needsHuman("مواعيد العيادة ايه"), false);
assert.equal(needsHuman(""), false);
assert.equal(needsHuman("عندي خراج"), true);

console.log("✓ bot engine: remembers the turn before, hands clinical messages to a person, and stops rather than nags");

// ================================================================================================
// Reading which chat an outgoing echo landed in — the seam the lid mapping hangs on.
// ================================================================================================
import { lidChatFromEvent } from "../src/lib/whatsappLid";

// The chat id survives inside the whatsapp-web.js message id even when from/to are unhelpful.
assert.equal(
  lidChatFromEvent({ id: "true_172357054414966@lid_AC2E4E7F226C001BAD3B7EE15E23F70A", to: null, from: "me" }),
  "172357054414966@lid"
);
assert.equal(lidChatFromEvent({ id: "false_172357054414966@lid_HASH" }), "172357054414966@lid");
assert.equal(lidChatFromEvent({ to: "172357054414966@lid" }), "172357054414966@lid");
assert.equal(lidChatFromEvent({ from: "172357054414966@lid" }), "172357054414966@lid");
// A phone-identified chat is not a lid, and must not be mistaken for one.
assert.equal(lidChatFromEvent({ id: "true_201551552440@c.us_HASH", to: "201551552440@c.us" }), "");
assert.equal(lidChatFromEvent({}), "");
assert.equal(lidChatFromEvent(null), "");

console.log("✓ lid mapping: the chat id is read from the echo, and phones are never mistaken for lids");

// ================================================================================================
// Tap ids: a button carries its whole meaning, so stale taps are safe.
// The first live tap-through booked the WRONG DAY because ids were bare digits read against the
// current step; these pin the fix.
// ================================================================================================
import { parseTapId } from "../src/lib/bot/engine";

assert.deepEqual(parseTapId("d2026-08-30"), { kind: "day", dateKey: "2026-08-30", doctorName: "" });
assert.deepEqual(parseTapId("t2026-08-30|04:30 PM"), { kind: "time", dateKey: "2026-08-30", time: "04:30 PM", doctorName: "" });
assert.deepEqual(parseTapId("m1"), { kind: "menu", choice: "1" });
assert.equal(parseTapId("1"), null, "typed digits are NOT taps — they stay stateful");
assert.equal(parseTapId("d2026-13-99x"), null);

// A tapped day means that day from ANY state — even mid-times, even handed off.
for (const state of ["awaiting_choice", "booking_time", "handed_off", "reprompted"] as const) {
  const d = decideBotReply({ state, text: "d2026-08-30", ctx: bctx });
  assert.deepEqual(d.action, { type: "list_times_date", dateKey: "2026-08-30", doctorName: "" }, `day tap from ${state}`);
}
const slotTap = decideBotReply({ state: "awaiting_choice", text: "t2026-08-30|04:30 PM", ctx: bctx });
assert.deepEqual(slotTap.action, { type: "book_slot", dateKey: "2026-08-30", time: "04:30 PM", doctorName: "" });

// The old failure, replayed: menu tap while the conversation sits in booking_day must open the
// booking flow fresh — never be read as "day number 1".
const staleMenuTap = decideBotReply({ state: "booking_day", text: "m1", ctx: bctx });
assert.deepEqual(staleMenuTap.action, { type: "list_days" }, "a stale menu tap restarts booking, not picks a day");

// Taps still lose to the absolute rules.
assert.equal(decideBotReply({ state: "awaiting_choice", text: "إيقاف", ctx: bctx }).reply, "");

console.log("✓ tap ids: buttons mean what they say, whenever and wherever they are tapped");

// ================================================================================================
// A new patient: real phone, nobody on file. The bot asks a name and registers — same contract as
// the public booking page — instead of bouncing every stranger to reception.
// ================================================================================================
const newPatientCtx: BotContext = { clinicName: "Alpha Dental", canOfferBooking: false, canRegister: true };
const askName = decideBotReply({ state: "awaiting_choice", text: "1", ctx: newPatientCtx });
assert.equal(askName.next, "booking_name");
assert.ok(askName.reply.includes("الاسم"), "asks for the name");
// Mid-conversation, right after the menu's own "أهلاً بحضرتك 👋": the name question does not greet again.
assert.ok(!/^\s*(أهلا|أهلاً|اهلا)/.test(askName.reply), "the name question does not greet again");
const tapAsk = decideBotReply({ state: "awaiting_choice", text: "m1", ctx: newPatientCtx });
assert.equal(tapAsk.reason, "ask_name");
assert.ok(!/^\s*(أهلا|أهلاً|اهلا)/.test(tapAsk.reply), "the book button's name question does not greet again");
assert.ok(tapAsk.reply.includes("اسمك الكامل"));
// …but a first message "عايز احجز" (menu and assisted clinics answer it without the model), or an
// old book button tapped after an hour of quiet, has had no welcome yet: that reply opens with one.
for (const [text, extra] of [["عايز احجز", {}], ["السلام عليكم عايزة احجز", { gender: "female" as const }], ["عايز احجز", { aiAvailable: true }], ["m1", {}]] as const) {
  const first = decideBotReply({ state: "new", text, ctx: { ...newPatientCtx, ...extra } });
  assert.equal(first.reason, "ask_name", text);
  assert.ok(first.reply.startsWith("أهلاً وسهلاً 👋\n\n"), `${text}: greeted on first contact: ${first.reply}`);
  assert.ok(first.reply.includes("الكامل"), text);
}
assert.ok(!decideBotReply({ state: "awaiting_choice", text: "عايز احجز", ctx: newPatientCtx }).reply.startsWith("أهلاً"), "not greeted again mid-conversation");

const named = decideBotReply({ state: "booking_name", text: "  محمد   صلاح ", ctx: newPatientCtx });
assert.deepEqual(named.action, { type: "register", name: "محمد صلاح", forRelative: false }, "whitespace folds, name registers");
assert.equal(named.next, "booking_day");

// Digits are not names — they are stray taps at old lists, and nobody gets registered as "3".
assert.equal(decideBotReply({ state: "booking_name", text: "3", ctx: newPatientCtx }).next, "booking_name");
assert.equal(decideBotReply({ state: "booking_name", text: "x", ctx: newPatientCtx }).next, "booking_name");

// Pain outranks the name question like everything else.
assert.equal(decideBotReply({ state: "booking_name", text: "عندي وجع شديد", ctx: newPatientCtx }).reason, "clinical");

// No phone at all (an unmapped lid): no registration offer — a person, as before.
const noPhone = decideBotReply({ state: "awaiting_choice", text: "1", ctx: { clinicName: "Alpha Dental" } });
assert.equal(noPhone.handoff, true);

console.log("✓ new patients: named, registered, and booked — with digits and pain refused as names");

// ================================================================================================
// The dentist step: offered only when there is a real choice, and carried inside every later id.
// ================================================================================================
const multiDocCtx: BotContext = { ...ctx, doctorCount: 3 };
assert.equal(decideBotReply({ state: "awaiting_choice", text: "1", ctx: multiDocCtx }).action?.type, "list_doctors");
assert.equal(decideBotReply({ state: "awaiting_choice", text: "1", ctx: { ...ctx, doctorCount: 1 } }).action?.type, "list_days", "one dentist means no question to ask");

assert.deepEqual(parseTapId("dr|Dr. Gamal"), { kind: "doctor", doctorName: "Dr. Gamal" });
assert.deepEqual(parseTapId("dr|"), { kind: "doctor", doctorName: "" }, "empty doctor is any-chair");
assert.deepEqual(parseTapId("d2026-09-01|Dr. Gamal"), { kind: "day", dateKey: "2026-09-01", doctorName: "Dr. Gamal" });
assert.deepEqual(parseTapId("t2026-09-01|04:30 PM|Dr. Gamal"), { kind: "time", dateKey: "2026-09-01", time: "04:30 PM", doctorName: "Dr. Gamal" });

const docTap = decideBotReply({ state: "awaiting_choice", text: "dr|Dr. Ehab", ctx: multiDocCtx });
assert.deepEqual(docTap.action, { type: "list_days", doctorName: "Dr. Ehab" });
const docDayTap = decideBotReply({ state: "handed_off", text: "d2026-09-01|Dr. Ehab", ctx: multiDocCtx });
assert.deepEqual(docDayTap.action, { type: "list_times_date", dateKey: "2026-09-01", doctorName: "Dr. Ehab" }, "stale doctor-day tap keeps its dentist");

const typedDoc = decideBotReply({ state: "booking_doctor", text: "2", ctx: { ...multiDocCtx, optionCount: 4 } });
assert.deepEqual(typedDoc.action, { type: "list_days_doctor_index", index: 2 });

console.log("✓ doctor step: dentists offered when real, and every tap remembers whose calendar it belongs to");

// ================================================================================================
// The AI fallback: runs ONLY when every free path failed, and never outranks the refusals.
// ================================================================================================
const aiCtx: BotContext = { ...ctx, aiAvailable: true };

const aiFires = decideBotReply({ state: "awaiting_choice", text: "بتركبوا تقويم؟", ctx: aiCtx });
assert.deepEqual(aiFires.action, { type: "ai", question: "بتركبوا تقويم؟" });
assert.equal(aiFires.next, "awaiting_choice");

// Everything cheap still wins first — a menu digit, a tap, the clinical rule, the stop word.
assert.equal(decideBotReply({ state: "awaiting_choice", text: "2", ctx: aiCtx }).reason, "hours", "digits never reach the AI");
assert.equal(decideBotReply({ state: "awaiting_choice", text: "m1", ctx: aiCtx }).action?.type, "list_days", "taps never reach the AI");
assert.equal(decideBotReply({ state: "awaiting_choice", text: "سناني بتوجعني", ctx: aiCtx }).reason, "clinical", "pain never reaches the AI");
assert.equal(decideBotReply({ state: "awaiting_choice", text: "إيقاف", ctx: aiCtx }).reply, "", "a stop request never reaches the AI");

// Budget spent (aiAvailable false): yesterday's ladder, unchanged.
assert.equal(decideBotReply({ state: "awaiting_choice", text: "بتركبوا تقويم؟", ctx }).reason, "reprompt");
assert.equal(decideBotReply({ state: "reprompted", text: "طب وبعدين", ctx }).reason, "gave_up");

// Mid-booking lists still relist rather than burning credits on a mistyped digit.
assert.equal(decideBotReply({ state: "booking_day", text: "33", ctx: { ...aiCtx, optionCount: 4 } }).action?.type, "relist");
// A day named in words at the day list is a pick, question mark or not.
assert.equal(decideBotReply({ state: "booking_day", text: "بكرة ينفع؟", ctx: { ...aiCtx, optionCount: 4, dayWord: "2026-09-06" } }).action?.type, "list_times_date");

console.log("✓ ai fallback: last in line, never above the refusals, and the old ladder stands when it cannot run");

// ================================================================================================
// Dentist mode: a symptom becomes a conversation with the AI, then a booking — unless it is the
// kind of message that must reach a person whatever the setting, or there is no AI to answer.
// ================================================================================================
const dentistCtx: BotContext = { ...ctx, aiAvailable: true, clinicalMode: "dentist" };
const pain = decideBotReply({ state: "awaiting_choice", text: "ضرسي بيوجعني من امبارح", ctx: dentistCtx });
assert.equal(pain.action?.type, "ai", "an ordinary symptom goes to the AI in dentist mode");
assert.equal((pain.action as any).clinical, true, "and the AI is told it is a symptom");
assert.equal(pain.handoff, false, "with no hand-off promise made");

const diabetic = decideBotReply({ state: "awaiting_choice", text: "عندي سكر وضرسي وارم", ctx: dentistCtx });
assert.equal(diabetic.reason, "clinical", "a systemic condition still reaches a person in dentist mode");
assert.equal(diabetic.handoff, true);

const noAi = decideBotReply({ state: "awaiting_choice", text: "ضرسي بيوجعني", ctx: { ...ctx, clinicalMode: "dentist", aiAvailable: false } });
assert.equal(noAi.reason, "clinical", "without the AI there is no dentist to answer, so the person is promised");

const defaultMode = decideBotReply({ state: "awaiting_choice", text: "ضرسي بيوجعني", ctx: { ...ctx, aiAvailable: true } });
assert.equal(defaultMode.reason, "clinical", "the cautious default is unchanged");

console.log("✓ dentist mode: symptoms go to the AI, emergencies and systemic conditions still go to a person");

// ================================================================================================
// A question in the middle of a form is still a question: the form is set aside, not fed the
// question as its answer. One patient was registered under the name "how much is a filling".
// ================================================================================================
const priceAsName = decideBotReply({ state: "booking_name", text: "اسعار حشو العادى كام", ctx: aiCtx });
assert.notEqual(priceAsName.action?.type, "register", "a price question is not a name");
assert.equal(priceAsName.action?.type, "ai", "it is answered as the question it is");

const realName = decideBotReply({ state: "booking_name", text: "احمد محمد علي", ctx: aiCtx });
assert.equal(realName.action?.type, "register", "a real name still registers");

const priceMidDoctors = decideBotReply({ state: "booking_doctor", text: "يا عم قولى السعر الاول", ctx: { ...aiCtx, optionCount: 4 } });
assert.notEqual(priceMidDoctors.action?.type, "relist", "a price question at the dentist step is not a mis-typed digit");
assert.notEqual(priceMidDoctors.action?.type, "list_days_doctor_index", "and never picks a dentist");

const digitMidDoctors = decideBotReply({ state: "booking_doctor", text: "2", ctx: { ...aiCtx, optionCount: 4 } });
assert.equal(digitMidDoctors.action?.type, "list_days_doctor_index", "a digit at the dentist step still picks");

console.log("✓ questions mid-form: answered, never registered as a name or read as a pick");

// ================================================================================================
// Sales mode: a typed booking request is a conversation the model runs; only its open_booking,
// a tapped button or a digit opens the lists.
// ================================================================================================
const salesCtx: BotContext = { ...aiCtx, aiFirst: true };
assert.equal(decideBotReply({ state: "awaiting_choice", text: "عايز احجز", ctx: salesCtx }).action?.type, "ai", "typed booking words go to the model in sales mode");
assert.equal(decideBotReply({ state: "awaiting_choice", text: "m1", ctx: salesCtx }).action?.type, "list_days", "the book button still opens the lists");
assert.equal(decideBotReply({ state: "awaiting_choice", text: "1", ctx: { ...salesCtx, menuShown: true } }).action?.type, "list_days", "and so does its digit, while the menu is on the screen");
assert.equal(decideBotReply({ state: "awaiting_choice", text: "عايز الغي الميعاد", ctx: salesCtx }).action?.type, "ai", "cancelling is the model's too in sales mode — its cancel action still tells the desk, in the patient's language");
assert.equal(decideBotReply({ state: "awaiting_choice", text: "عايز الغي الميعاد", ctx: aiCtx }).reason, "cancel_request", "outside sales mode it stays deterministic");

console.log("✓ sales mode: booking opens only from the model, a button, or a digit");

// A hidden number (a lid sender who has not typed it): booking asks for the number, no hand-off.
// Everything else about such a sender is a stranger's conversation, unchanged.
const hiddenCtx: BotContext = { clinicName: "Alpha Dental", phoneHidden: true };
for (const text of ["1", "عايز احجز"]) {
  const d = decideBotReply({ state: "awaiting_choice", text, ctx: hiddenCtx });
  assert.equal(d.handoff, false, `${text}: no hand-off`);
  assert.equal(d.reason, "ask_phone");
  assert.ok(d.reply.includes("رقم موبايلك"), "asks for the number");
  assert.equal(d.next, "awaiting_choice");
}
assert.equal(decideBotReply({ state: "awaiting_choice", text: "2", ctx: hiddenCtx }).reason, "hours", "hours still answered");
console.log("✓ hidden number: booking asks for the number instead of handing off");

// ================================================================================================
// A bare digit in salesperson mode. The model asked "3:00 or 6:00?" and the patient wrote "٣": that
// is three o'clock, not menu key 3 ("talk to a person"). The menu keys still work while a menu is
// actually on the screen, and in the classic bot nothing changes.
// ================================================================================================
{
  const noMenu: BotContext = { ...ctx, aiAvailable: true, aiFirst: true, menuShown: false };
  for (const t of ["3", "٣", "1", "2 "]) {
    const d = decideBotReply({ state: "awaiting_choice", text: t, ctx: noMenu });
    assert.equal(d.reason, "ai", `"${t}" with no menu on the screen goes to the model`);
    assert.equal(d.handoff, false);
    assert.deepEqual(d.action, { type: "ai", question: t });
  }
  const menu: BotContext = { ...noMenu, menuShown: true };
  assert.equal(decideBotReply({ state: "awaiting_choice", text: "٣", ctx: menu }).reason, "asked_for_human", "menu on the screen: 3 still asks for a person");
  assert.equal(decideBotReply({ state: "awaiting_choice", text: "2", ctx: menu }).reason, "hours");
  // Classic bot (no salesperson mode): the digits are menu keys as always.
  assert.equal(decideBotReply({ state: "awaiting_choice", text: "3", ctx: { ...ctx, aiAvailable: true } }).reason, "asked_for_human");
  // Salesperson mode but the model is out of budget: the menu keys are the only door left.
  assert.equal(decideBotReply({ state: "awaiting_choice", text: "3", ctx: { ...noMenu, aiAvailable: false } }).reason, "asked_for_human");
  console.log("✓ salesperson mode: a bare digit answers the model's question unless a menu is on the screen");
}
