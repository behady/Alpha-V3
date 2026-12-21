/**
 * Media buying part 2: the guard. Whatever Claude proposes, only safe moves on managed objects survive.
 *
 *   npx tsx tests/adsGuard.test.mts
 */
import assert from "node:assert/strict";
import { guardMoves, type GuardContext, type Move } from "../src/lib/ads/guard";
import { cleanSettings } from "../src/lib/ads/settings";
import type { AdScore, ClinicScores } from "../src/lib/ads/scoring";
import type { MetaCampaign } from "../src/lib/ads/metaAds";

let checks = 0;
const eq = (a: unknown, b: unknown, msg: string) => { assert.deepEqual(a, b, msg); checks += 1; };

const NOW = Date.parse("2026-12-20T06:00:00Z");
const DAY = 86_400_000;
const structure: MetaCampaign[] = [
  { id: "100", name: "Implants", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: null, objective: "", updatedTime: NOW - 10 * DAY, adsets: [
    { id: "101", name: "Broad", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: 300, updatedTime: NOW - 10 * DAY, campaignId: "100" },
    { id: "102", name: "Women 30+", status: "PAUSED", effectiveStatus: "PAUSED", dailyBudget: 200, updatedTime: NOW - 10 * DAY, campaignId: "100" },
    { id: "103", name: "Touched", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: 100, updatedTime: NOW - 3_600_000, campaignId: "100" },
  ] },
  { id: "200", name: "CBO braces", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: 500, objective: "", updatedTime: NOW - 10 * DAY, adsets: [] },
  { id: "900", name: "Not managed", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: 1000, objective: "", updatedTime: NOW - 10 * DAY, adsets: [] },
];
const ad = (adsetId: string, judgement: AdScore["judgement"], fatigue = false) => ({ adId: `a${adsetId}${judgement}`, adsetId, campaignId: "100", judgement, fatigue } as AdScore);
const scores = { ads: [ad("101", "winner"), ad("102", "weak"), ad("103", "ok")] } as ClinicScores;
const ctx = (over: Partial<GuardContext> = {}): GuardContext => ({
  structure,
  settings: cleanSettings({ mode: "advisor", managedCampaignIds: ["100", "200"], targetCpb: 150, dailyCap: 1200, monthlyCap: 40000 }),
  scores,
  recentActions: [],
  now: NOW,
  ...over,
});
let n = 0;
const mv = (m: Partial<Move>): Move => ({ id: `m${++n}`, kind: "raise", reason: "سبب", evidence: "", ...m } as Move);
const one = (m: Partial<Move>, c?: Partial<GuardContext>) => guardMoves([mv(m)], ctx(c));
const why = (m: Partial<Move>, c?: Partial<GuardContext>) => one(m, c).dropped[0]?.why ?? "kept";

// Kept, with `from` read from Meta (never trusted from the AI).
const raise = one({ objectId: "101", to: 345, from: 1 });
eq([raise.kept.length, raise.kept[0]?.from, raise.kept[0]?.objectName, raise.kept[0]?.objectType], [1, 300, "Broad", "adset"], "raise 15% kept, from = Meta's 300");
eq(one({ kind: "lower", objectId: "200", to: 420 }).kept[0]?.objectType, "campaign", "lower a CBO campaign budget");
eq(one({ kind: "pause", objectId: "101" }).kept.length, 1, "pause an active ad set");
eq(one({ kind: "propose_idea", idea: "فيديو مريض بيحكي عن الزراعة" }).kept.length, 1, "an idea needs no object");

// Dropped.
eq(why({ objectId: "900", to: 1100 }), "not_managed", "a campaign the clinic did not give");
eq(why({ objectId: "555", to: 10 }), "unknown_object", "a made-up id");
eq(why({ objectId: "101", to: 400 }), "too_big_change", "+33% is more than 20%");
eq(why({ kind: "lower", objectId: "101", to: 200 }), "too_big_change", "-33% too");
eq(why({ objectId: "101", to: 290 }), "wrong_direction", "a raise must go up");
eq(why({ objectId: "101" }), "no_amount", "a raise needs an amount");
eq(why({ objectId: "100", to: 50 }), "no_budget_here", "the budget sits on the ad sets, not this campaign");
const capped = (o: object) => ({ settings: cleanSettings({ mode: "advisor", managedCampaignIds: ["100", "200"], ...o }) });
eq(why({ objectId: "101", to: 345 }, capped({ dailyCap: 940 })), "daily_cap", "active budgets 900 → 945 passes a 940 daily cap");
eq(why({ objectId: "101", to: 345 }, capped({ dailyCap: 945 })), "kept", "exactly at the cap is fine");
eq(why({ objectId: "101", to: 345 }, capped({ monthlyCap: 28000 })), "monthly_cap", "945 a day × 30 = 28,350 > 28,000");
eq(why({ kind: "resume", objectId: "102" }, { ...capped({ dailyCap: 1000 }), scores: null }), "daily_cap", "resuming 200 a day: 1,100 > 1,000");
eq(why({ kind: "resume", objectId: "102" }), "weak_ads", "never resume where every ad is weak");
eq(why({ kind: "pause", objectId: "102" }), "already_paused", "pause a paused ad set");
eq(why({ kind: "resume", objectId: "101" }), "already_active", "resume an active ad set");
eq(why({ objectId: "103", to: 110 }), "human_change", "changed on Meta an hour ago by a person");
eq(why({ objectId: "103", to: 110 }, { recentActions: [{ objectId: "103", kind: "lower", at: NOW - 3_700_000 }] }), "same_day", "our own change an hour ago: no second budget move the same day");
eq(why({ objectId: "103", to: 110 }, { recentActions: [{ objectId: "103", kind: "lower", at: NOW - 30 * 3_600_000 }] }), "human_change", "our change was before Meta's last change: a person changed it since");
eq(why({ objectId: "101", to: 345 }, { scores: { ads: [ad("101", "weak"), ad("101", "ok", true)] } as ClinicScores }), "weak_ads", "never raise where every ad is weak or tired");
eq(why({ kind: "delete" as never, objectId: "101" }), "unknown_kind", "only the five kinds");
eq(why({ kind: "propose_idea" }), "empty_idea", "an idea must say something");
const dup = guardMoves([mv({ objectId: "101", to: 330 }), mv({ kind: "pause", objectId: "101" })], ctx());
eq([dup.kept.length, dup.dropped[0]?.why], [1, "duplicate_object"], "one move per object");
const ideas = guardMoves([1, 2, 3, 4].map((i) => mv({ kind: "propose_idea", idea: `فكرة ${i}` })), ctx());
eq(ideas.kept.length, 3, "three ideas at most");
eq(why({ objectId: "101", to: 345 }, { settings: cleanSettings({ mode: "off", managedCampaignIds: ["100"] }) }), "mode_off", "nothing while the mode is off");

// Part 3: tuning a value, within its hard limits.
const tune = (m: Partial<Move>, c?: Partial<GuardContext>) => one({ kind: "tune_value", ...m }, c);
const tk = tune({ key: "judgeAfterX", to: 2.4 });
eq([tk.kept.length, tk.kept[0]?.from, tk.kept[0]?.objectId, tk.kept[0]?.objectType], [1, 2, "tune:judgeAfterX", "setting"], "2 → 2.4 kept, from = the clinic's value");
eq(why({ kind: "tune_value", key: "judgeAfterX", to: 2.6 }), "too_big_change", "+30% is more than 25%");
eq(why({ kind: "tune_value", key: "windowDays", to: 70 }, { settings: cleanSettings({ mode: "advisor", managedCampaignIds: ["100"], tuned: { windowDays: 60 } }) }), "out_of_limits", "60 is the most days");
eq(why({ kind: "tune_value", key: "weakAtX", to: 2.4 }), "out_of_limits", "weak must stay above judge + 0.5");
eq(why({ kind: "tune_value", key: "nonsense" as never, to: 1 }), "unknown_value", "only the tuned values");
eq(why({ kind: "tune_value", key: "judgeAfterX" }), "no_amount", "a number is needed");
eq(why({ kind: "tune_value", key: "judgeAfterX", to: 2 }), "wrong_direction", "no change is not a move");
eq(why({ kind: "tune_value", key: "judgeAfterX", to: 2.2 }, { recentActions: [{ objectId: "tune:judgeAfterX", kind: "tune_value", at: NOW - 3_600_000 }] }), "same_day", "one change per value per day");
eq(guardMoves([mv({ kind: "tune_value", key: "judgeAfterX", to: 2.2 }), mv({ kind: "tune_value", key: "judgeAfterX", to: 2.3 })], ctx()).dropped[0]?.why, "duplicate_object", "one move per value");

console.log(`ads guard: ${checks} checks passed`);
