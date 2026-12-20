/**
 * Media buying part 2: Claude's morning moves — the input, the request, reading the reply, and when
 * no call is made at all (no credits spent).
 *
 *   npx tsx tests/adsDecide.test.mts
 */
import assert from "node:assert/strict";
import { advisorInput, advisorRequest, advisorSkip, readAdvisorReply, ADS_ADVISOR_CREDITS } from "../src/lib/ads/decide";
import { cleanSettings } from "../src/lib/ads/settings";
import type { ClinicScores } from "../src/lib/ads/scoring";
import type { MetaCampaign } from "../src/lib/ads/metaAds";

let checks = 0;
const eq = (a: unknown, b: unknown, msg: string) => { assert.deepEqual(a, b, msg); checks += 1; };
const ok = (v: unknown, msg: string) => { assert.ok(v, msg); checks += 1; };

const settings = cleanSettings({ mode: "advisor", managedCampaignIds: ["100"], targetCpb: 150, dailyCap: 1000 });
const scores = { day: "2026-12-20", windowDays: 28, targetCpb: 150, totals: { spend: 1, booked: 1, came: 1, money: 1, costPerBooking: 1 }, ads: [{ adId: "a1", adName: "Ad", adsetId: "101", campaignId: "100", judgement: "winner" }], labels: [] } as unknown as ClinicScores;
const structure: MetaCampaign[] = [
  { id: "100", name: "Implants", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: null, objective: "", updatedTime: 0, adsets: [{ id: "101", name: "Broad", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: 300, updatedTime: 0, campaignId: "100" }] },
  { id: "900", name: "Other", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: 50, objective: "", updatedTime: 0, adsets: [] },
];

// No call, no credits.
eq(advisorSkip({ settings: cleanSettings({}), scores, hasKey: true }), "mode_off", "mode off");
eq(advisorSkip({ settings: cleanSettings({ mode: "advisor", targetCpb: 150 }), scores, hasKey: true }), "no_managed", "no campaigns given");
eq(advisorSkip({ settings: cleanSettings({ mode: "advisor", managedCampaignIds: ["100"] }), scores, hasKey: true }), "no_target", "no target");
eq(advisorSkip({ settings, scores: null, hasKey: true }), "no_scores", "no scores yet");
eq(advisorSkip({ settings, scores, hasKey: false }), "no_key", "no API key");
eq(advisorSkip({ settings, scores, hasKey: true }), null, "ready");
ok(ADS_ADVISOR_CREDITS > 0, "a morning run costs credits");

// Input: only the managed campaigns, the playbook and past actions.
const input = advisorInput({ settings, scores, structure, playbook: ["الفيديو بيكسب"], actions: [{ kind: "raise", objectName: "Broad", from: 250, to: 300, at: "2026-12-18" }] });
eq(input.campaigns.map((c) => c.id), ["100"], "unmanaged campaigns are not shown to the AI");
eq(input.rules.maxBudgetStep, 0.2, "the AI is told the 20% limit");
eq(input.playbook, ["الفيديو بيكسب"], "playbook passed");
const req = advisorRequest("claude-opus-5", input);
eq(req.model, "claude-opus-5", "model");
ok(JSON.stringify(req.output_config).includes("propose_idea"), "the schema lists the move kinds");

// Reading the reply.
const reply = JSON.stringify({ moves: [
  { kind: "raise", objectId: "101", to: 345, reason: "كسبان وتحت الهدف", evidence: "12 حجز بـ 100 ج" },
  { kind: "propose_idea", idea: "فيديو مريضة بتحكي", reason: "رأي المريض شغال", evidence: "" },
  { kind: "explode", objectId: "101" },
  { kind: "tune_value", key: "judgeAfterX", to: 2.4, reason: "الحجوزات بتيجي متأخر", evidence: "" },
  "junk",
], playbookNotes: ["  ثقة الدكتور أرخص حجز  ", ""] });
const r = readAdvisorReply(reply);
ok(r, "reply read");
eq(r!.moves.map((m) => m.kind), ["raise", "propose_idea", "explode", "tune_value"], "junk rows dropped, unknown kinds left for the guard");
eq([r!.moves[3].key, r!.moves[3].to], ["judgeAfterX", 2.4], "a tune keeps its key and number");
ok(JSON.stringify(req.output_config).includes("tune_value") && /tune_value/.test(req.system as string), "the AI is told about tuning");
ok(r!.moves.every((m) => /^m\d+$/.test(m.id)), "each move gets an id");
eq(r!.notes, ["ثقة الدكتور أرخص حجز"], "notes trimmed, blanks dropped");
eq(readAdvisorReply("not json"), null, "bad JSON → null");
eq(readAdvisorReply(JSON.stringify({ moves: "x" })), null, "wrong shape → null");

// The server: skip before any cost, guard before storing, charge only after the suggestions are stored.
const { readFileSync } = await import("node:fs");
const srv = readFileSync("src/lib/ads/advisorServer.ts", "utf8");
ok(srv.indexOf("advisorSkip(") < srv.indexOf("reserveAdviceCredits("), "skip is decided before credits are reserved");
ok(srv.indexOf("guardMoves(") < srv.indexOf(".doc(suggestionsDocId("), "moves are guarded before they are stored");
ok(srv.indexOf(".doc(suggestionsDocId(") < srv.indexOf("reserved.charge()"), "credits charged after the suggestions are stored");
ok(!/setDailyBudget|setStatus/.test(srv), "the morning run never changes anything on Meta");

// The morning cron.
const cron = readFileSync("src/app/api/automation/ads-advisor/route.ts", "utf8");
ok(/where\("mode", "in", \["advisor", "autopilot"\]\)/.test(cron) && /runMorning\(/.test(cron), "advisor and autopilot clinics, through the morning run");
ok(/isCronAuthorized\(request\)/.test(cron) && /requireSuperAdmin/.test(cron), "cron secret or super admin");
ok(/clinicHasFeature\(clinicId, "marketingText"\)/.test(cron), "only with the marketing add-on");
const vercel = JSON.parse(readFileSync("vercel.json", "utf8"));
ok(vercel.crons.some((c: { path: string; schedule: string }) => c.path === "/api/automation/ads-advisor" && c.schedule === "10 1 * * *"), "scheduled an hour after the scores");

// Part 3: autopilot.
const auto = readFileSync("src/lib/ads/autopilotServer.ts", "utf8");
ok(/if \(settings\.mode !== "autopilot"\) return runAdvisor\(/.test(auto), "advisor clinics only get suggestions");
ok(/m\.kind !== "propose_idea"/.test(auto) && /approveMoves\(clinicId, today, today, ids, AUTOPILOT/.test(auto), "autopilot applies the guarded moves through the approve path, never ideas");
ok(auto.indexOf("resumeCapStops(") < auto.indexOf("runAdvisor(clinicId, today, now, f);\n  if (outcome"), "yesterday's cap stops come back before the new moves");
ok(/event: "adsAutopilot"/.test(auto), "the owner gets a note");
ok(/settings\.mode !== "autopilot" \|\| settings\.dailyCap === null/.test(auto), "the cap check only in autopilot with a cap");
const capCron = readFileSync("src/app/api/automation/ads-cap/route.ts", "utf8");
ok(/where\("mode", "==", "autopilot"\)/.test(capCron) && /isCronAuthorized\(request\)/.test(capCron), "cap cron: autopilot clinics, cron secret");
ok(vercel.crons.some((c: { path: string; schedule: string }) => c.path === "/api/automation/ads-cap" && c.schedule === "*/30 * * * *"), "the cap check every 30 minutes");

console.log(`ads decide: ${checks} checks passed`);
