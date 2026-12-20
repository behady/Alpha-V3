/**
 * Media buying part 2: the Marketing API client. Reading the managed structure, and the only two
 * writes the system makes (a daily budget, a status). A fake fetch stands in for Meta.
 *
 *   npx tsx tests/adsMetaClient.test.mts
 */
import assert from "node:assert/strict";
import { parseStructure, structureUrl, toMajor, toMinor } from "../src/lib/ads/metaAds";
import { setDailyBudgetWith, setStatusWith, type MetaFetch } from "../src/lib/ads/metaAdsServer";

let checks = 0;
const eq = (a: unknown, b: unknown, msg: string) => { assert.deepEqual(a, b, msg); checks += 1; };
const ok = (v: unknown, msg: string) => { assert.ok(v, msg); checks += 1; };

eq(toMajor("50000"), 500, "piasters → pounds");
eq(toMajor(undefined), null, "no budget → null");
eq(toMinor(512.345), "51235", "pounds → piasters, rounded");

const url = structureUrl("act_123", "TOK");
ok(url.startsWith("https://graph.facebook.com/v23.0/act_123/campaigns?fields="), "campaigns of the account");
ok(url.includes("adsets%7Bid%2Cname%2Cstatus%2Ceffective_status%2Cdaily_budget%2Cupdated_time%2Ccampaign_id%7D") || url.includes("adsets{id,name,status,effective_status,daily_budget,updated_time,campaign_id}"), "nested ad sets");

const s = parseStructure({ data: [
  { id: "c1", name: "Implants", status: "ACTIVE", effective_status: "ACTIVE", objective: "OUTCOME_ENGAGEMENT", updated_time: "2026-12-18T10:00:00+0000",
    adsets: { data: [{ id: "s1", name: "Broad", status: "ACTIVE", effective_status: "ACTIVE", daily_budget: "30000", updated_time: "2026-12-19T09:00:00+0000", campaign_id: "c1" }] } },
  { id: "c2", name: "CBO", status: "PAUSED", effective_status: "PAUSED", daily_budget: "100000" },
  { name: "no id" },
] });
eq(s.length, 2, "rows without id dropped");
eq(s[0].adsets[0], { id: "s1", name: "Broad", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: 300, updatedTime: Date.parse("2026-12-19T09:00:00Z"), campaignId: "c1" }, "ad set read");
eq([s[1].dailyBudget, s[1].adsets], [1000, []], "campaign budget (CBO), no ad sets");
eq(s[0].dailyBudget, null, "ad-set budgets: campaign has none");

const calls: Array<{ url: string; init?: RequestInit }> = [];
const fake: MetaFetch = async (u, init) => { calls.push({ url: u, init }); return { success: true }; };
await setDailyBudgetWith("111", 345, "TOK", fake);
await setStatusWith("222", "PAUSED", "TOK", fake);
eq(calls[0].url, "https://graph.facebook.com/v23.0/111", "write goes to the object");
eq(calls[0].init?.method, "POST", "POST");
eq(new URLSearchParams(String(calls[0].init?.body)).get("daily_budget"), "34500", "budget in piasters");
eq(new URLSearchParams(String(calls[1].init?.body)).get("status"), "PAUSED", "status written");
ok(!calls[0].url.includes("TOK"), "token not in the URL");

const failing: MetaFetch = async () => { throw new Error("bad https://graph.facebook.com/x?access_token=TOK123"); };
await assert.rejects(setStatusWith("222", "ACTIVE", "TOK123", failing), (e: Error) => !e.message.includes("TOK123"));
checks += 1;
await assert.rejects(setStatusWith("222", "DELETED" as never, "T", fake), /status/);
checks += 1;
await assert.rejects(setDailyBudgetWith("111", 0, "T", fake), /budget/);
checks += 1;

console.log(`ads meta client: ${checks} checks passed`);
