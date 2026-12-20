/**
 * Media buying part 1: Marketing → Ads. Its small rules (tested here) and its wiring (pinned by
 * source: read-only, only the ads API, gated on marketing.ads). The look is checked in the browser.
 *
 *   npx tsx tests/adsTab.test.mts
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { actionText, actorText, bestAndWorst, judgementText, moneyEGP, moveText } from "../src/components/marketing/ads/adsText";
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
ok(/الطيار الآلي/.test(all) && !/قريباً/.test(all), "autopilot is offered, no longer 'coming soon'");
ok(/modeChange\(/.test(all), "the card shows how many days until autopilot opens");

// Part 2: the Advisor's words.
eq(moveText({ id: "m1", kind: "raise", objectName: "Broad", from: 300, to: 345, reason: "", evidence: "" }, true), "زوّد ميزانية «Broad» من 300 ج لـ 345 ج في اليوم", "raise in Arabic");
eq(moveText({ id: "m1", kind: "lower", objectName: "Broad", from: 300, to: 250, reason: "", evidence: "" }, false), "Lower «Broad» from EGP 300 to EGP 250 a day", "lower in English");
eq(moveText({ id: "m1", kind: "pause", objectName: "Old offer", reason: "", evidence: "" }, true), "وقّف «Old offer»", "pause");
eq(moveText({ id: "m1", kind: "resume", objectName: "Old offer", reason: "", evidence: "" }, false), "Turn «Old offer» back on", "resume");
eq(moveText({ id: "m1", kind: "propose_idea", idea: "فيديو مريضة", reason: "", evidence: "" }, true), "فكرة إعلان جديدة: فيديو مريضة", "idea");
eq(actionText({ kind: "raise", objectName: "Broad", before: { budget: 300 }, after: { budget: 345 } }, true), "«Broad»: الميزانية من 300 ج لـ 345 ج", "a budget action");
eq(actionText({ kind: "stop_all", objectName: "Implants", before: { status: "ACTIVE" }, after: { status: "PAUSED" } }, false), "«Implants»: stopped", "a pause action");
eq(actionText({ kind: "undo", objectName: "Implants", before: { status: "PAUSED" }, after: { status: "ACTIVE" } }, true), "«Implants»: اشتغلت تاني (رجوع)", "an undo");
ok(/confirm: "STOP"/.test(all), "Stop all sends the explicit confirm");
ok(/متأكد/.test(all), "Stop all asks first");
const page = readFileSync(join(process.cwd(), "src/app/(dashboard)/marketing/page.tsx"), "utf8");
ok(/holdsPermission\(role, user\?\.permissions, "marketing\.ads"\)/.test(page), "the page checks marketing.ads");
ok(/tab === "ads" && clinicId && canSeeAds/.test(page), "the Ads tab shows only with the permission");

// Part 3 words.
eq(moveText({ kind: "tune_value", key: "judgeAfterX", objectName: "judgeAfterX", from: 2, to: 2.4 }, true), "غيّر «نحكم على الإعلان بعد ما يصرف (× الهدف)» من 2 لـ 2.4", "a tune in Arabic");
eq(moveText({ kind: "tune_value", key: "windowDays", objectName: "windowDays", from: 28, to: 21 }, false), "Change «Look back (days)» from 28 to 21", "a tune in English");
eq(actionText({ kind: "tune_value", objectName: "windowDays", before: { value: 28 }, after: { value: 21 } }, true), "«بنحسب آخر (يوم)»: من 28 لـ 21", "a tune in the history");
eq(actionText({ kind: "cap_stop", objectName: "Implants", before: { status: "ACTIVE" }, after: { status: "PAUSED" } }, true), "«Implants»: اتوقفت (أقصى صرف اليوم)", "a cap stop");
eq(actionText({ kind: "cap_resume", objectName: "Implants", before: { status: "PAUSED" }, after: { status: "ACTIVE" } }, false), "«Implants»: back on (new day)", "a cap resume");
eq(actorText("autopilot", "Autopilot", true), "الطيار الآلي", "the autopilot by name");
eq(actorText("u1", "Sara", true), "Sara", "a person by name");

console.log(`ads tab: ${checks} checks passed`);
