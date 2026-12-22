/**
 * Media buying part 3: the daily-cap check (every 30 minutes) and turning cap-stopped campaigns
 * back on the next morning. Pure.
 *
 *   npx tsx tests/adsCap.test.mts
 */
import assert from "node:assert/strict";
import { capStopsToResume, parseTodaySpend, todaySpendUrl, managedSpend } from "../src/lib/ads/cap";

let checks = 0;
const eq = (a: unknown, b: unknown, msg: string) => { assert.deepEqual(a, b, msg); checks += 1; };
const ok = (v: unknown, msg: string) => { assert.ok(v, msg); checks += 1; };

const url = new URL(todaySpendUrl("123", "TOK"));
eq(url.pathname, "/v23.0/act_123/insights", "account insights");
eq([url.searchParams.get("level"), url.searchParams.get("date_preset"), url.searchParams.get("fields")], ["campaign", "today", "campaign_id,spend"], "today, per campaign");
ok(url.searchParams.get("limit") === "500", "one page is plenty");

const rows = parseTodaySpend({ data: [{ campaign_id: "100", spend: "250.5" }, { campaign_id: "900", spend: "999" }, { campaign_id: "200", spend: "x" }, "junk"] });
eq(rows, [{ campaignId: "100", spend: 250.5 }, { campaignId: "900", spend: 999 }, { campaignId: "200", spend: 0 }], "rows read, bad numbers are 0");
eq(managedSpend(rows, ["100", "200"]), 250.5, "only the managed campaigns count");
eq(parseTodaySpend(null), [], "nothing → nothing");

// Next morning: what the cap stopped yesterday comes back on — unless something happened since.
const T = Date.parse("2026-12-20T01:10:00Z");
const H = 3_600_000;
const a = (objectId: string, kind: string, hoursAgo: number, extra: object = {}) => ({ id: `${objectId}${kind}${hoursAgo}`, objectId, kind, at: T - hoursAgo * H, ...extra });
const actions = [ // newest first, as loadActions returns them
  a("100", "cap_stop", 6),
  a("200", "undo", 2),
  a("200", "cap_stop", 7),
  a("300", "cap_stop", 8, { undoneBy: "x" }),
  a("400", "cap_stop", 2),
  a("500", "raise", 30),
];
const dayOf = (at: number) => new Date(at + 2 * H).toISOString().slice(0, 10); // Cairo
eq(capStopsToResume(actions, "2026-12-20", dayOf).map((x) => x.objectId), ["100"], "yesterday's stop, nothing since: back on");

console.log(`ads cap: ${checks} checks passed`);
