/**
 * Fewer hand-offs: "I'm on my way" gets a warm line (and the desk a push) instead of a person;
 * a campaign chat opens with the running offer's own welcome bubbles.
 *
 * Run: npm run test:bot-arriving
 */
import assert from "node:assert/strict";
import { isArriving, quickIntent } from "../src/lib/bot/quickAnswers";
import { decideBotReply, type BotContext } from "../src/lib/bot/engine";
import { welcomeBubbles } from "../src/lib/bot/rules/welcome";
import { buildBotPrompt, FAR_AWAY_RULE } from "../src/lib/bot/botPrompt";

function test(name: string, fn: () => void) {
  fn();
  console.log(`ok - ${name}`);
}

const ARRIVING = ["بالطريق", "في الطريق", "انا جاى", "انا جايه", "ورا معادي علطول", "قربت اوصل", "on my way"];

test("each arriving phrase is read as arriving", () => {
  for (const p of ARRIVING) assert.equal(isArriving(p), true, p);
});

test("a day, a time or a question is not arriving", () => {
  assert.equal(isArriving("انا جاى بكره"), false);
  assert.equal(isArriving("جاي الساعة 7"), false);
  assert.equal(isArriving("انتو في الطريق ده فين؟"), false);
});

test("quickIntent: arriving, and booking stays booking", () => {
  assert.equal(quickIntent("بالطريق"), "arriving");
  assert.equal(quickIntent("انا جاى"), "arriving");
  assert.equal(quickIntent("عايز احجز"), "booking");
  assert.equal(quickIntent("هتأخر شويه"), "late");
});

const ctx: BotContext = { clinicName: "عيادة", addressText: "حدائق الأهرام", canOfferBooking: true, aiFirst: true, aiAvailable: true };

test("sales mode: arriving is answered in code, with no hand-off", () => {
  const d = decideBotReply({ state: "awaiting_choice", text: "بالطريق", ctx });
  assert.equal(d.reason, "arriving");
  assert.equal(d.handoff, false);
  assert.ok(d.reply.includes("في انتظار حضرتك"));
  assert.deepEqual(d.action, { type: "arriving" });
});

const WHITE = { text: "تبييض الاسنان بالليزر ب1000 جنيه بدلاً من 2500 جنيه", price: "1000 جنيه", welcome: ["عرض التبييض", "العنوان"] };
const IMPLANT = { text: "زرعة كورية ب 9000 جنيه", price: "9,000", welcome: ["عرض الزرعة", "العنوان"] };
const PLAIN = { text: "تقويم شفاف", welcome: [] };
const first = (adText: string, adService = "") => ({ isAdFirstMessage: true, adText, adService });

test("welcomeBubbles only on an ad's first message, from an offer with welcome lines", () => {
  assert.deepEqual(welcomeBubbles([WHITE], first("تبييض", "تبييض الأسنان")), ["عرض التبييض", "العنوان"]);
  assert.equal(welcomeBubbles([WHITE], { ...first("تبييض", "تبييض الأسنان"), isAdFirstMessage: false }), null);
  assert.equal(welcomeBubbles([], first("تبييض", "تبييض الأسنان")), null);
  assert.equal(welcomeBubbles([PLAIN], first("تقويم", "تقويم شفاف")), null);
});

test("several offers: each ad gets its own offer's welcome", () => {
  const offers = [WHITE, IMPLANT];
  assert.deepEqual(welcomeBubbles(offers, first("ابتسامة أجمل", "تبييض الأسنان")), ["عرض التبييض", "العنوان"]);
  assert.deepEqual(welcomeBubbles(offers, first("زراعة", "زرعة")), ["عرض الزرعة", "العنوان"]);
});

test("no service match: the offer's price in the ad picks it (Arabic digits and commas too)", () => {
  const offers = [WHITE, IMPLANT];
  assert.deepEqual(welcomeBubbles(offers, first("ابتسامة هوليود بـ ١٠٠٠ جنيه بس")), ["عرض التبييض", "العنوان"]);
  assert.deepEqual(welcomeBubbles(offers, first("بـ 9,000 بس")), ["عرض الزرعة", "العنوان"]);
  // The "was" price of one offer does not pick it.
  assert.equal(welcomeBubbles(offers, first("بدل 2500")), null);
});

test("an ad that matches no offer gets no welcome: the model answers it", () => {
  assert.equal(welcomeBubbles([WHITE, IMPLANT], first("احجز كشفك دلوقتي", "")), null);
  assert.equal(welcomeBubbles([WHITE, IMPLANT], first("", "")), null);
});

test("a campaign welcome goes out as separate bubbles before the model", () => {
  const d = decideBotReply({ state: "new", text: "Hello! Can I get more info on this?", ctx: { ...ctx, welcomeBubbles: ["أهلا بحضرتك", "العنوان"] } });
  assert.equal(d.reason, "campaign_welcome");
  assert.equal(d.reply, "أهلا بحضرتك\n---\nالعنوان");
  assert.equal(d.handoff, false);
});

test("the prompt tells the bot to answer far-away patients itself", () => {
  const p = buildBotPrompt({ clinicName: "عيادة", mode: "sales", clinical: false, priceLines: "", addressText: "حدائق الأهرام", history: [], knowledge: [], offeredSlots: [] } as never);
  assert.ok(p.includes(FAR_AWAY_RULE));
  const none = buildBotPrompt({ clinicName: "عيادة", mode: "sales", clinical: false, priceLines: "", history: [], knowledge: [], offeredSlots: [] } as never);
  assert.ok(!none.includes(FAR_AWAY_RULE));
});
