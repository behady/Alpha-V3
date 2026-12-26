/**
 * What Sara knows about the plans, for a clinic on Free: the difference between them, the prices for
 * the people who decide, and how little she may sell. Also the films on the locked screens.
 */
import assert from "node:assert/strict";
import { planGuide } from "../src/lib/planGuide";
import { PAID_PLANS, WHATSAPP_ADDON } from "../src/lib/plans";
import { FREE_FILMS } from "../src/lib/freePlan";
import { TIER_LIMITS } from "../src/lib/subscriptions";

// The confirmed list (owner, 2026-12-22). A change here is a price change: ask first.
assert.deepEqual(PAID_PLANS.map((p) => [p.en, p.month, p.year]), [["Starter", 399, 3990], ["Growth", 799, 7990], ["Center", 1499, 14990]]);
assert.deepEqual(WHATSAPP_ADDON.map((s) => [s.month, s.replies]), [[249, 300], [499, 800], [899, 1500]]);
for (const p of PAID_PLANS) assert.equal(p.year, p.month * 10, `${p.en}: a year is ten months`);

const usage = { creditsUsed: 43, reminders: 50, insuranceReads: 4, botReplies: 0 };
const owner = planGuide({ usage, seesPrices: true });
for (const word of ["Starter", "Growth", "Center", "399", "14,990", "249"]) assert.ok(owner.includes(word), `the owner's Sara knows ${word}`);
assert.ok(owner.includes("7 of 50") && owner.includes("0 of 50") && owner.includes("6 of 10") && owner.includes("100 of 100"), "and what is left");

const desk = planGuide({ usage, seesPrices: false });
assert.ok(desk.includes("Growth"), "the desk is told which plan has a thing");
for (const price of ["399", "799", "1,499", "249", "EGP"]) assert.ok(!desk.includes(price), `but never ${price}`);

for (const text of [owner, desk]) {
  assert.ok(/answer.*first/i.test(text) && /one short sentence/i.test(text) && /discount/i.test(text));
}

// Insurance closes when its readings are used, and she knows which of the two it is now.
assert.ok(/insurance pages? (is|are) open/i.test(owner), "readings left: open");
const closed = planGuide({ usage: { ...usage, insuranceReads: 10 }, seesPrices: false });
assert.ok(/insurance pages? (is|are) closed/i.test(closed) && /saved approvals are kept/i.test(closed), "used up: closed, nothing lost");

// Every page locked on Free that has a film is really locked there.
for (const feature of Object.keys(FREE_FILMS) as (keyof typeof FREE_FILMS)[]) {
  assert.equal(TIER_LIMITS.Free.features[feature], false, `${feature} is locked on Free`);
}
console.log("planGuide: ok");
