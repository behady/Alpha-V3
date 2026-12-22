/**
 * Meta insights: the URL, the parse of a Graph page (string spends, cursor, rows without an ad id), grouping by day.
 *
 *   npx tsx tests/marketingMetaInsights.test.mts
 */
import assert from "node:assert/strict";
import { groupByDay, insightsUrl, parseInsights, parseReach, reachUrl, stripToken } from "../src/lib/marketing/metaInsights";
import { bareActId, isGraphPermissionError, parseAdAccounts, plainGraphMessage } from "../src/lib/marketing/metaAdAccounts";

let checks = 0;
const eq = (a: unknown, b: unknown, msg: string) => { assert.deepEqual(a, b, msg); checks += 1; };
const ok = (v: unknown, msg: string) => { assert.ok(v, msg); checks += 1; };

const fixture = {
  data: [
    { date_start: "2026-11-30", campaign_id: "c1", campaign_name: "Implants", ad_id: "a2", ad_name: "Ad Two", spend: "7.25" },
    { date_start: "2026-11-29", campaign_id: "c1", campaign_name: "Implants", ad_id: "a1", ad_name: "Ad One", spend: "12.50", actions: [{ action_type: "x", value: "1" }] },
    { date_start: "2026-11-29", campaign_id: "c1", campaign_name: "Implants", ad_name: "no id", spend: "99" },
    { date_start: "2026-11-30", campaign_id: "c1", campaign_name: "Implants", ad_id: "a1", ad_name: "Ad One", spend: "0" },
  ],
  paging: { cursors: { before: "B", after: "CURSOR1" }, next: "https://graph.facebook.com/next?access_token=SECRET" },
};
const parsed = parseInsights(fixture);
eq(parsed.rows.length, 3, "the row without ad_id is dropped");
eq(parsed.rows[1].spend, 12.5, "spend parsed from Meta's string");
eq(parsed.rows[1], { day: "2026-11-29", adId: "a1", adName: "Ad One", campaignId: "c1", campaignName: "Implants", spend: 12.5, impressions: 0, clicks: 0, chats: 0 }, "SpendRow shape");
eq(parsed.next, "CURSOR1", "next cursor read");
eq(parseInsights({ data: [], paging: { cursors: { after: "X" } } }).next, null, "no next link means last page");
eq(parseInsights(null), { rows: [], next: null }, "garbage is empty");

const grouped = groupByDay(parsed.rows);
eq(Object.keys(grouped), ["2026-11-29", "2026-11-30"], "keys sorted");
eq(grouped["2026-11-30"].length, 2, "two ads on the 30th");

const url = insightsUrl("123", "2026-10-28", "2026-12-01", "TOK");
ok(url.startsWith("https://graph.facebook.com/v23.0/act_123/insights?level=ad&time_increment=1&time_range="), "url head");
ok(url.includes(encodeURIComponent('{"since":"2026-10-28","until":"2026-12-01"}')), "time range");
ok(url.includes("fields=campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,impressions,clicks,actions&limit=500"), "fields + limit");
ok(!url.includes("&after="), "no after on page one");
ok(!insightsUrl("act_123", "a", "b", "T").includes("act_act_"), "act_ exactly once");
ok(insightsUrl("123", "a", "b", "T", "CUR").endsWith("&after=CUR"), "after appended");
ok(!stripToken(url).includes("TOK") && stripToken(url).includes("access_token=***"), "token stripped from a url");

// Ads measure (media buying part 1): ad set, impressions, clicks and chats on each row
const rich = parseInsights({ data: [
  { date_start: "2026-12-01", ad_id: "a9", adset_id: "9", adset_name: "Broad", impressions: "1200", clicks: "34", spend: "50",
    actions: [{ action_type: "link_click", value: "40" }, { action_type: "onsite_conversion.messaging_conversation_started_7d", value: "5" }] },
  { date_start: "2026-12-01", ad_id: "a8", spend: "1" },
] }).rows;
eq([rich[0].adsetId, rich[0].adsetName, rich[0].impressions, rich[0].clicks, rich[0].chats], ["9", "Broad", 1200, 34, 5], "ad set, impressions, clicks, chats read");
eq([rich[1].impressions, rich[1].clicks, rich[1].chats, "adsetId" in rich[1]], [0, 0, 0, false], "missing numbers are 0, no adsetId key");
ok(insightsUrl("1", "a", "b", "T").includes("adset_id,adset_name"), "ad set id + name requested");

// Ads measure: 7-day reach and frequency per ad
const reach = parseReach({ data: [
  { ad_id: "a1", reach: "900", frequency: "3.42", impressions: "3078", clicks: "40" },
  { reach: "5", frequency: "1" },
], paging: { cursors: { after: "R2" }, next: "https://graph.facebook.com/n" } });
eq(reach.rows, [{ adId: "a1", reach: 900, frequency: 3.42, impressions: 3078, clicks: 40 }], "reach row read, row without ad_id dropped");
eq(reach.next, "R2", "reach cursor read");
eq(parseReach({ data: [], paging: { cursors: { after: "X" } } }).next, null, "reach: no next link means last page");
const rUrl = reachUrl("123", "2026-12-20", "T");
ok(rUrl.startsWith("https://graph.facebook.com/v23.0/act_123/insights?level=ad"), "reach url head");
ok(rUrl.includes(encodeURIComponent('{"since":"2026-12-14","until":"2026-12-20"}')), "reach range is the 7 days ending today");
ok(!rUrl.includes("time_increment"), "reach is one total, not per day");
ok(rUrl.includes("fields=ad_id,reach,frequency,impressions,clicks"), "reach fields");

// Ad accounts listing (Task 12)
const listing = parseAdAccounts({
  data: [
    { account_id: "111", id: "act_111", name: "Clinic A", currency: "EGP", account_status: 1 },
    { id: "act_222", currency: "USD" },
    { name: "no id" },
    null,
  ],
  paging: { next: "https://graph.facebook.com/next?access_token=SECRET" },
});
eq(listing.accounts.length, 2, "rows without an id are dropped");
eq(listing.accounts[0], { id: "111", name: "Clinic A", currency: "EGP", status: 1 }, "account shape, id without act_");
eq(listing.accounts[1], { id: "222", name: "222", currency: "USD", status: null }, "id from act_ form; name falls back to the id");
ok(listing.next && listing.next.includes("next"), "next page url kept");
eq(parseAdAccounts(undefined), { accounts: [], next: null }, "garbage is empty");
eq(bareActId(" act_555 "), "555", "act_ prefix stripped");
ok(isGraphPermissionError({ code: 200 }) && isGraphPermissionError({ code: 10 }) && isGraphPermissionError({ code: 190 }), "permission codes");
ok(isGraphPermissionError({ code: 100, message: "Requires ads_read permission" }), "permission by message");
ok(!isGraphPermissionError({ code: 1, message: "Server busy" }), "other errors are not permission errors");
ok(!plainGraphMessage({ message: "bad access_token=ABC123 here" }, "x").includes("ABC123"), "token stripped from the message");
eq(plainGraphMessage(null, "fallback"), "fallback", "fallback used");

console.log(`marketing-meta: ${checks} checks passed`);
