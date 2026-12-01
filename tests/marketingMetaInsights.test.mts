/**
 * Meta insights: the URL, the parse of a Graph page (string spends, cursor, rows without an ad id), grouping by day.
 *
 *   npx tsx tests/marketingMetaInsights.test.mts
 */
import assert from "node:assert/strict";
import { groupByDay, insightsUrl, parseInsights, stripToken } from "../src/lib/marketing/metaInsights";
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
eq(parsed.rows[1], { day: "2026-11-29", adId: "a1", adName: "Ad One", campaignId: "c1", campaignName: "Implants", spend: 12.5 }, "SpendRow shape");
eq(parsed.next, "CURSOR1", "next cursor read");
eq(parseInsights({ data: [], paging: { cursors: { after: "X" } } }).next, null, "no next link means last page");
eq(parseInsights(null), { rows: [], next: null }, "garbage is empty");

const grouped = groupByDay(parsed.rows);
eq(Object.keys(grouped), ["2026-11-29", "2026-11-30"], "keys sorted");
eq(grouped["2026-11-30"].length, 2, "two ads on the 30th");

const url = insightsUrl("123", "2026-10-28", "2026-12-01", "TOK");
ok(url.startsWith("https://graph.facebook.com/v23.0/act_123/insights?level=ad&time_increment=1&time_range="), "url head");
ok(url.includes(encodeURIComponent('{"since":"2026-10-28","until":"2026-12-01"}')), "time range");
ok(url.includes("fields=campaign_id,campaign_name,adset_name,ad_id,ad_name,spend,impressions,clicks,actions&limit=500"), "fields + limit");
ok(!url.includes("&after="), "no after on page one");
ok(!insightsUrl("act_123", "a", "b", "T").includes("act_act_"), "act_ exactly once");
ok(insightsUrl("123", "a", "b", "T", "CUR").endsWith("&after=CUR"), "after appended");
ok(!stripToken(url).includes("TOK") && stripToken(url).includes("access_token=***"), "token stripped from a url");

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
