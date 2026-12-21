/**
 * Media buying part 2: applying an approved move, undoing an action, and Stop all — planned purely
 * from Meta's CURRENT state, run against a fake Meta.
 *
 *   npx tsx tests/adsApply.test.mts
 */
import assert from "node:assert/strict";
import { afterOp, planApply, planStopAll, planUndo, planUndoSetting, runOps, type MetaOp } from "../src/lib/ads/apply";
import type { MetaFetch } from "../src/lib/ads/metaAdsServer";
import { cleanSettings } from "../src/lib/ads/settings";
import type { MetaCampaign } from "../src/lib/ads/metaAds";

let checks = 0;
const eq = (a: unknown, b: unknown, msg: string) => { assert.deepEqual(a, b, msg); checks += 1; };

const NOW = Date.parse("2026-12-20T09:00:00Z");
const OLD = NOW - 10 * 86_400_000;
const structure = (budget = 300, status = "ACTIVE"): MetaCampaign[] => [
  { id: "100", name: "Implants", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: null, objective: "", updatedTime: OLD, adsets: [
    { id: "101", name: "Broad", status, effectiveStatus: status, dailyBudget: budget, updatedTime: OLD, campaignId: "100" },
  ] },
  { id: "200", name: "CBO", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: 500, objective: "", updatedTime: OLD, adsets: [] },
  { id: "300", name: "Paused", status: "PAUSED", effectiveStatus: "PAUSED", dailyBudget: 100, objective: "", updatedTime: OLD, adsets: [] },
  { id: "900", name: "Not managed", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: 100, objective: "", updatedTime: OLD, adsets: [] },
];
const settings = cleanSettings({ mode: "advisor", managedCampaignIds: ["100", "200", "300"], targetCpb: 150 });
const ctx = (s = structure()) => ({ structure: s, settings, scores: null, recentActions: [], now: NOW });
const raise = { id: "m1", kind: "raise" as const, objectId: "101", objectType: "adset" as const, objectName: "Broad", from: 300, to: 345, reason: "r", evidence: "" };

// Apply
eq(planApply(raise, ctx()), { ok: true, op: { objectId: "101", objectType: "adset", objectName: "Broad", set: { budget: 345 }, before: { budget: 300 } } }, "raise planned from Meta's current 300");
eq(planApply(raise, ctx(structure(320))), { ok: false, why: "changed_since" }, "someone changed the budget since the suggestion");
eq(planApply({ ...raise, kind: "pause", from: undefined, to: undefined }, ctx()).ok, true, "pause planned");
eq(planApply({ ...raise, kind: "pause", from: undefined, to: undefined }, ctx(structure(300, "PAUSED"))), { ok: false, why: "already_paused" }, "re-guarded on the fresh state");
eq(planApply({ ...raise, objectId: "900", objectType: "campaign" }, ctx()), { ok: false, why: "not_managed" }, "never an unmanaged campaign");
eq(planApply({ id: "m9", kind: "propose_idea", idea: "x", reason: "", evidence: "" }, ctx()), { ok: false, why: "nothing_to_apply" }, "an idea changes nothing on Meta");

// Undo
const action = { objectId: "101", objectType: "adset" as const, objectName: "Broad", before: { budget: 300 }, after: { budget: 345 } };
eq(planUndo(action, structure(345)), { ok: true, op: { objectId: "101", objectType: "adset", objectName: "Broad", set: { budget: 300 }, before: { budget: 345 } } }, "undo sets it back");
eq(planUndo(action, structure(400)), { ok: false, why: "changed_since" }, "changed again since: refuse");
eq(planUndo({ ...action, undoneBy: "x" }, structure(345)), { ok: false, why: "already_undone" }, "undo once");
eq(planUndo({ ...action, objectId: "555" }, structure(345)), { ok: false, why: "unknown_object" }, "object gone");
const statusAction = { objectId: "200", objectType: "campaign" as const, objectName: "CBO", before: { status: "ACTIVE" }, after: { status: "PAUSED" } };
const pausedCbo = structure(); pausedCbo[1].status = "PAUSED";
eq(planUndo(statusAction, pausedCbo).ok, true, "undo a pause");

// Stop all: every managed ACTIVE campaign, nothing else.
eq(planStopAll(structure(), settings).map((o) => o.objectId), ["100", "200"], "managed active campaigns only");

// Running ops: partial failure listed, the rest still applied.
const seen: string[] = [];
const fake: MetaFetch = async (url, init) => {
  const id = url.split("/").pop()!;
  if (id === "200") throw new Error("Meta said no");
  seen.push(`${id}:${new URLSearchParams(String(init?.body)).get("status") ?? new URLSearchParams(String(init?.body)).get("daily_budget")}`);
  return { success: true };
};
const results = await runOps(planStopAll(structure(), settings), "TOK", fake);
eq(seen, ["100:PAUSED"], "the first campaign paused");
eq(results.map((r) => [r.op.objectId, r.ok]), [["100", true], ["200", false]], "the failure is listed, not thrown");
const one: MetaOp = { objectId: "101", objectType: "adset", objectName: "Broad", set: { budget: 345 }, before: { budget: 300 } };
await runOps([one], "TOK", fake);
eq(seen[1], "101:34500", "budget written in piasters");

// Approving several at once: each next move is checked against the state after the last one.
const capped = { ...ctx(), settings: cleanSettings({ mode: "advisor", managedCampaignIds: ["100", "200"], dailyCap: 900 }) };
const p1 = planApply({ ...raise, to: 330 }, capped);
eq(p1.ok, true, "300 → 330 fits a 900 cap (830)");
const s2 = afterOp(capped.structure, (p1 as { op: MetaOp }).op);
eq(s2[0].adsets[0].dailyBudget, 330, "the structure now shows 330");
eq(capped.structure[0].adsets[0].dailyBudget, 300, "the original is not changed");
const cboRaise = { id: "m2", kind: "raise" as const, objectId: "200", objectType: "campaign" as const, objectName: "CBO", from: 500, to: 580, reason: "r", evidence: "" };
eq(planApply(cboRaise, capped).ok, true, "alone, 500 → 580 fits (880)");
eq(planApply(cboRaise, { ...capped, structure: s2 }), { ok: false, why: "daily_cap" }, "after the first raise it would be 910: refused");
eq(afterOp(structure(), { objectId: "200", objectType: "campaign", objectName: "CBO", set: { status: "PAUSED" }, before: { status: "ACTIVE" } })[1].status, "PAUSED", "a pause shows too");

// Part 3: a tuned value is a settings write, never a Meta call.
const tuneMove = { id: "m5", kind: "tune_value" as const, key: "judgeAfterX" as const, objectId: "tune:judgeAfterX", objectType: "setting" as const, objectName: "judgeAfterX", from: 2, to: 2.4, reason: "r", evidence: "" };
eq(planApply(tuneMove, ctx()), { ok: true, op: { objectId: "tune:judgeAfterX", objectType: "setting", objectName: "judgeAfterX", set: { value: 2.4 }, before: { value: 2 } } }, "tune planned");
eq(planApply({ ...tuneMove, from: 1.8 }, ctx()), { ok: false, why: "changed_since" }, "the value changed since the suggestion");
const tuneAction = { objectId: "tune:judgeAfterX", objectType: "setting" as const, objectName: "judgeAfterX", before: { value: 2 }, after: { value: 2.4 } };
eq(planUndoSetting(tuneAction, cleanSettings({ tuned: { judgeAfterX: 2.4 } })), { ok: true, op: { objectId: "tune:judgeAfterX", objectType: "setting", objectName: "judgeAfterX", set: { value: 2 }, before: { value: 2.4 } } }, "undo a tune");
eq(planUndoSetting(tuneAction, cleanSettings({ tuned: { judgeAfterX: 3 } })), { ok: false, why: "changed_since" }, "changed again: refuse");
const noMeta: MetaFetch = async () => { throw new Error("Meta must not be called"); };
eq((await runOps([{ objectId: "tune:judgeAfterX", objectType: "setting", objectName: "x", set: { value: 2 }, before: { value: 2.4 } }], "T", noMeta))[0].ok, false, "runOps refuses a setting op (it is not Meta's)");

console.log(`ads apply: ${checks} checks passed`);
