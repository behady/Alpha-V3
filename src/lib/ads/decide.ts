import type Anthropic from "@anthropic-ai/sdk";
import { MAX_BUDGET_STEP, MOVE_KINDS, type Move } from "./guard";
import type { MetaCampaign } from "./metaAds";
import type { ClinicScores } from "./scoring";
import type { AdsSettings } from "./settings";

/**
 * Claude's morning moves for one clinic (media buying spec, section 6). Pure: the input, the
 * request, and reading the reply. Whatever comes back still goes through `guardMoves`.
 */

/** What one morning run costs the clinic, from its monthly AI credits. */
export const ADS_ADVISOR_CREDITS = 30;

export type AdvisorSkip = "mode_off" | "no_managed" | "no_target" | "no_scores" | "no_key";

/** Why no call is made (and nothing is charged), or null when the run may go ahead. */
export function advisorSkip(a: { settings: AdsSettings; scores: ClinicScores | null; hasKey: boolean }): AdvisorSkip | null {
  if (a.settings.mode !== "advisor") return "mode_off";
  if (a.settings.managedCampaignIds.length === 0) return "no_managed";
  if (a.settings.targetCpb === null) return "no_target";
  if (!a.scores || a.scores.ads.length === 0) return "no_scores";
  if (!a.hasKey) return "no_key";
  return null;
}

export type PastAction = { kind: string; objectName: string; from?: number | string; to?: number | string; at: string };

export function advisorInput(a: { settings: AdsSettings; scores: ClinicScores; structure: MetaCampaign[]; playbook: string[]; actions: PastAction[] }) {
  const managed = new Set(a.settings.managedCampaignIds);
  return {
    day: a.scores.day,
    currency: "EGP",
    targetCostPerBooking: a.settings.targetCpb,
    caps: { daily: a.settings.dailyCap, monthly: a.settings.monthlyCap },
    rules: { maxBudgetStep: MAX_BUDGET_STEP, tuned: a.settings.tuned },
    campaigns: a.structure
      .filter((c) => managed.has(c.id))
      .map((c) => ({
        id: c.id, name: c.name, status: c.status, dailyBudget: c.dailyBudget,
        adsets: c.adsets.map((s) => ({ id: s.id, name: s.name, status: s.status, dailyBudget: s.dailyBudget })),
      })),
    totals: a.scores.totals,
    ads: a.scores.ads
      .filter((x) => !x.campaignId || managed.has(x.campaignId))
      .map((x) => ({
        adId: x.adId, name: x.adName, adsetId: x.adsetId, campaignId: x.campaignId, labels: x.labels, activeDays: x.activeDays,
        spend: x.spend, chats: x.chats, booked: x.booked, came: x.came, money: x.money, costPerBooking: x.costPerBooking,
        frequency7: x.frequency7, fatigue: x.fatigue, judgement: x.judgement,
      })),
    labelPools: a.scores.labels,
    playbook: a.playbook,
    lastActions: a.actions,
  };
}

export type AdvisorInput = ReturnType<typeof advisorInput>;

const MOVE_SCHEMA = {
  type: "object",
  properties: {
    kind: { type: "string", enum: [...MOVE_KINDS] },
    objectId: { type: "string" },
    key: { type: "string" },
    to: { type: "number" },
    idea: { type: "string" },
    reason: { type: "string" },
    evidence: { type: "string" },
  },
  required: ["kind", "reason", "evidence"],
  additionalProperties: false,
};

export const ADVISOR_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    moves: { type: "array", items: MOVE_SCHEMA },
    playbookNotes: { type: "array", items: { type: "string" } },
  },
  required: ["moves", "playbookNotes"],
  additionalProperties: false,
};

export const ADVISOR_SYSTEM_PROMPT = `You are the media buyer of one dental clinic in Egypt. Every morning you read the clinic's Meta ads, judged on the cost of a REAL booking (not clicks or chats), and propose today's moves. A person approves each move before it happens.

Moves (kind):
- raise / lower: change the daily budget of a campaign or ad set that has one ("dailyBudget" not null). "to" is the new daily budget in EGP. Never more than maxBudgetStep (20%) up or down.
- pause: stop a campaign or ad set that wastes money (judgement "weak", or tired: fatigue true and no booking lately).
- resume: restart a paused one only with a clear reason.
- tune_value: change one of the clinic's judging numbers ("key" = a name from rules.tuned, "to" = the new number), at most 25% at a time, only when the clinic's own results show the number is wrong (for example bookings arrive later than "judgeAfterX" allows). At most one a day.
- propose_idea: a new ad idea to test (no objectId). Say the angle, the format, who is on camera and the first 3 seconds, in Egyptian Arabic. At most 3.

Rules:
- Use only ids and numbers from the input. Never invent a number.
- An ad judged "too_early" is not judged: do not pause or raise because of it.
- Prefer few, well-founded moves. No move at all is a fine answer.
- Grow winners slowly (10–20%); cut weak spend; respect the daily and monthly caps.
- Read the playbook and the last actions: do not repeat a move that just happened or undo it without new evidence.
- "reason": one short line in Egyptian Arabic, the way a clinic owner talks. "evidence": the numbers behind it.
- playbookNotes: up to 12 short Egyptian Arabic lines that state what this clinic has learned so far (what wins, what loses, with numbers). They replace the old notes, so keep what is still true.`;

export function advisorRequest(model: string, input: AdvisorInput) {
  return {
    model,
    max_tokens: 12000,
    thinking: { type: "adaptive" },
    output_config: { effort: "high", format: { type: "json_schema", schema: ADVISOR_SCHEMA } },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: ADVISOR_SYSTEM_PROMPT,
    messages: [{ role: "user", content: JSON.stringify(input) }],
  } satisfies Anthropic.Beta.MessageCreateParamsNonStreaming;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** The reply's moves (each given an id) and playbook notes; null when it is not the agreed shape. */
export function readAdvisorReply(raw: string): { moves: Move[]; notes: string[] } | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const o = json && typeof json === "object" ? (json as Record<string, unknown>) : null;
  if (!o || !Array.isArray(o.moves)) return null;
  const moves: Move[] = [];
  for (const m of o.moves) {
    if (!m || typeof m !== "object") continue;
    const r = m as Record<string, unknown>;
    const kind = text(r.kind, 20);
    if (!kind) continue;
    moves.push({
      id: `m${moves.length + 1}`,
      kind: kind as Move["kind"],
      ...(text(r.objectId, 40) ? { objectId: text(r.objectId, 40) } : {}),
      ...(text(r.key, 40) ? { key: text(r.key, 40) as Move["key"] } : {}),
      ...(typeof r.to === "number" && Number.isFinite(r.to) ? { to: r.to } : {}),
      ...(text(r.idea, 400) ? { idea: text(r.idea, 400) } : {}),
      reason: text(r.reason, 300),
      evidence: text(r.evidence, 300),
    });
  }
  const notes = (Array.isArray(o.playbookNotes) ? o.playbookNotes : []).map((n) => text(n, 300)).filter(Boolean).slice(0, 12);
  return { moves, notes };
}
