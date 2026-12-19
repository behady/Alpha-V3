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

test("welcomeBubbles only on an ad's first message with welcome lines", () => {
  assert.deepEqual(welcomeBubbles(["أهلا", "العنوان"], true), ["أهلا", "العنوان"]);
  assert.equal(welcomeBubbles(["أهلا"], false), null);
  assert.equal(welcomeBubbles([], true), null);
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
