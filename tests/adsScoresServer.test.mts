/**
 * Media buying part 1: the nightly scores snapshot, from stored documents to `ClinicScores`.
 * Pure part only (like marketingAnalysisServer.test): the Firestore reads are thin and shared.
 *
 *   npx tsx tests/adsScoresServer.test.mts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { scoresFromDocs, scoresDocId, scoresLoadFrom } from "../src/lib/ads/scoresServer";
import type { LoadedAnalysis } from "../src/lib/marketing/analysisServer";

let checks = 0;
const eq = (a: unknown, b: unknown, msg: string) => { assert.deepEqual(a, b, msg); checks += 1; };
const ok = (v: unknown, msg: string) => { assert.ok(v, msg); checks += 1; };

const TODAY = "2026-12-20";
const loaded = (metaConnected: boolean): LoadedAnalysis => ({
  input: {
    leads: [],
    patients: [{ id: "p1", name: "Mona", phone: "+201000000001", createdAtMs: Date.parse("2026-12-15T10:00:00Z"), referral: "Meta ads", referralAd: { id: "A1", name: "Implant offer" }, adClickIds: [] }],
    appointments: [{ patientId: "p1", date: "2026-12-16", status: "completed" }],
    ledger: [{ patientId: "p1", type: "payment", date: "2026-12-16", amount: 1500, paid: 1500 }],
    conversations: [],
  },
  spend: [
    { day: "2026-12-18", adId: "A1", adName: "Implant offer", campaignId: "c", campaignName: "Implants", spend: 120, impressions: 900, clicks: 9, chats: 3 },
    { day: "2026-12-19", adId: "A1", adName: "Implant offer", campaignId: "c", campaignName: "Implants", spend: 80, impressions: 800, clicks: 8, chats: 2 },
  ],
  manualSpend: {},
  currency: { account: "EGP", rate: null },
  metaConnected,
});

const scores = scoresFromDocs({
  clinicId: "C1",
  today: TODAY,
  loaded: loaded(true),
  reachDoc: { rows: [{ adId: "A1", reach: 1200, frequency: 1.4, impressions: 1700, clicks: 17 }] },
  settingsDoc: { targetCpb: 100 },
  labelDocs: [{ id: "C1__A1", data: { angle: "offer_price", format: "offer_design", junk: "x" } }],
});
ok(scores, "scores built when an ad account is connected");
const a1 = scores!.ads.find((a) => a.adId === "A1")!;
eq([a1.spend, a1.booked, a1.came, a1.paid, a1.chats], [200, 1, 1, 1, 5], "the patient from ad A1 is counted");
eq(a1.labels, { angle: "offer_price", format: "offer_design" }, "labels cleaned and keyed by ad id");
eq(a1.frequency7, 1.4, "reach read");
eq(scores!.targetCpb, 100, "settings read");
eq(scoresFromDocs({ clinicId: "C1", today: TODAY, loaded: loaded(false), reachDoc: undefined, settingsDoc: undefined, labelDocs: [] }), null, "no ad account → null");
const bare = scoresFromDocs({ clinicId: "C1", today: TODAY, loaded: loaded(true), reachDoc: undefined, settingsDoc: undefined, labelDocs: [] })!;
eq(bare.targetCpb, null, "no settings doc → no target");
ok(bare.ads.every((a) => a.judgement === "too_early"), "no target → nothing judged");
eq(scoresDocId("C1", TODAY), "C1__2026-12-20", "doc id");
eq(scoresLoadFrom(TODAY, 28), "2026-11-23", "load from the window start");
eq(scoresLoadFrom(TODAY, 7), "2026-12-07", "at least 14 days for the week-on-week clicks");

const cron = readFileSync(join(process.cwd(), "src/app/api/automation/marketing-analysis/route.ts"), "utf8");
ok(/await writeClinicScores\(/.test(cron) && /buildClinicScores\(clinicId, today\)/.test(cron), "the nightly cron builds and writes the scores");
ok(cron.indexOf("buildClinicScores(") > cron.indexOf("pullAdReach("), "scores after the reach pull");

console.log(`ads scores server: ${checks} checks passed`);
