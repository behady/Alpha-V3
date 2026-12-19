/**
 * Media buying part 1: Marketing → Ads. Its small rules (tested here) and its wiring (pinned by
 * source: read-only, only the ads API, gated on marketing.ads). The look is checked in the browser.
 *
 *   npx tsx tests/adsTab.test.mts
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { bestAndWorst, judgementText, moneyEGP } from "../src/components/marketing/ads/adsText";
import type { LabelScore } from "../src/lib/ads/scoring";

let checks = 0;
const eq = (a: unknown, b: unknown, msg: string) => { assert.deepEqual(a, b, msg); checks += 1; };
const ok = (v: unknown, msg: string) => { assert.ok(v, msg); checks += 1; };

const pool = (value: string, spend: number, booked: number, field: LabelScore["field"] = "angle"): LabelScore =>
  ({ field, value, ads: 1, spend, booked, came: 0, money: 0, costPerBooking: booked ? spend / booked : null });
const bw = bestAndWorst([pool("patient_review", 300, 6), pool("offer_price", 400, 2), pool("fear_pain", 500, 0), pool("video", 100, 5, "format")], "angle");
eq(bw.best?.value, "patient_review", "best = cheapest booking");
eq(bw.worst?.value, "fear_pain", "worst = the most spend with no booking");
eq(bestAndWorst([pool("a", 100, 1)], "angle"), { best: null, worst: null }, "one idea alone is not a comparison");
eq(bestAndWorst([pool("a", 100, 2), pool("b", 300, 2)], "angle").worst?.value, "b", "worst = dearest booking when all booked");
eq(judgementText("winner", true), "كسبان", "Arabic chip");
eq(judgementText("too_early", false), "Too early", "English chip");
eq(moneyEGP(1234.6, true), "1,235 ج", "money rounded with the pound sign");
eq(moneyEGP(null, false), "—", "no number is a dash");

const dir = join(process.cwd(), "src/components/marketing/ads");
const all = readdirSync(dir).map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
ok(!/metaSpendServer|graph\.facebook\.com|firebase-admin/.test(all), "the tab never talks to Meta or the Admin SDK");
const paths = [...all.matchAll(/["'`](\/api\/[^"'`?$]+)/g)].map((m) => m[1]);
ok(paths.length > 0 && paths.every((p) => p.startsWith("/api/marketing/ads")), `only the ads API (${paths.join(", ")})`);
ok(/قريباً/.test(all), "the mode switch says coming soon");
const page = readFileSync(join(process.cwd(), "src/app/(dashboard)/marketing/page.tsx"), "utf8");
ok(/holdsPermission\(role, user\?\.permissions, "marketing\.ads"\)/.test(page), "the page checks marketing.ads");
ok(/tab === "ads" && clinicId && canSeeAds/.test(page), "the Ads tab shows only with the permission");

console.log(`ads tab: ${checks} checks passed`);
