/**
 * The guard (media buying spec, section 6): code, not AI, has the final say. Every move Claude
 * proposes passes through here before a person can approve it, and again right before it is
 * applied. The `from` value is always read from Meta's current structure, never taken from the AI.
 * Pure.
 */
import type { MetaAdSet, MetaCampaign } from "./metaAds";
import type { ClinicScores } from "./scoring";
import { cleanSettings, LIMITS, type AdsSettings, type TunedValues } from "./settings";

export type MoveKind = "raise" | "lower" | "pause" | "resume" | "tune_value" | "propose_idea";
export const MOVE_KINDS: readonly MoveKind[] = ["raise", "lower", "pause", "resume", "tune_value", "propose_idea"];

export type Move = {
  id: string;
  kind: MoveKind;
  objectId?: string;
  objectType?: "campaign" | "adset" | "setting";
  objectName?: string;
  /** Budget moves: pounds a day now (from Meta) and after. */
  from?: number;
  to?: number;
  /** tune_value: which value. */
  key?: keyof TunedValues;
  /** propose_idea: the idea, in Arabic. */
  idea?: string;
  reason: string;
  evidence: string;
};

/** One change the system made on Meta (`ad_actions`). */
export type RecentAction = { objectId: string; kind: string; at: number };

export type GuardContext = {
  structure: MetaCampaign[];
  settings: AdsSettings;
  scores: ClinicScores | null;
  recentActions: RecentAction[];
  now: number;
};

export type Dropped = { move: Move; why: string };

/** Largest budget change one move may make. */
export const MAX_BUDGET_STEP = 0.2;
/** Largest change to a tuned value in one move. */
export const MAX_TUNE_STEP = 0.25;
export const tuneObjectId = (key: string) => `tune:${key}`;
const HOUR = 3_600_000;
/** Meta's `updated_time` lands a little after our own write. */
const OUR_WRITE_SLACK = 2 * 60_000;
const MAX_IDEAS = 3;

type Target = { type: "campaign"; c: MetaCampaign } | { type: "adset"; a: MetaAdSet; c: MetaCampaign };

function find(structure: MetaCampaign[], id: string): Target | null {
  for (const c of structure) {
    if (c.id === id) return { type: "campaign", c };
    const a = c.adsets.find((x) => x.id === id);
    if (a) return { type: "adset", a, c };
  }
  return null;
}

const isActive = (status: string) => status === "ACTIVE";

/** Pounds a day the managed, active objects may spend now. */
function activeDaily(structure: MetaCampaign[], managed: Set<string>, override: Map<string, { budget?: number; active?: boolean }>): number {
  let sum = 0;
  for (const c of structure) {
    if (!managed.has(c.id)) continue;
    const co = override.get(c.id);
    const campaignOn = co?.active ?? isActive(c.status);
    if (!campaignOn) continue;
    if (c.dailyBudget !== null) {
      sum += co?.budget ?? c.dailyBudget;
      continue;
    }
    for (const a of c.adsets) {
      const ao = override.get(a.id);
      if (ao?.active ?? isActive(a.status)) sum += ao?.budget ?? a.dailyBudget ?? 0;
    }
  }
  return sum;
}

function adsIn(scores: ClinicScores | null, t: Target) {
  const ads = scores?.ads ?? [];
  return t.type === "adset" ? ads.filter((x) => x.adsetId === t.a.id) : ads.filter((x) => x.campaignId === t.c.id);
}

export function guardMoves(moves: Move[], ctx: GuardContext): { kept: Move[]; dropped: Dropped[] } {
  const kept: Move[] = [];
  const dropped: Dropped[] = [];
  const managed = new Set(ctx.settings.managedCampaignIds);
  const touched = new Set<string>();
  const override = new Map<string, { budget?: number; active?: boolean }>();
  let ideas = 0;
  const drop = (move: Move, why: string) => dropped.push({ move, why });

  for (const move of moves) {
    if (ctx.settings.mode === "off") { drop(move, "mode_off"); continue; }
    if (!MOVE_KINDS.includes(move.kind)) { drop(move, "unknown_kind"); continue; }

    if (move.kind === "propose_idea") {
      const idea = (move.idea ?? "").trim();
      if (!idea) { drop(move, "empty_idea"); continue; }
      if (ideas >= MAX_IDEAS) { drop(move, "too_many_ideas"); continue; }
      ideas += 1;
      kept.push({ ...move, idea, objectId: undefined, from: undefined, to: undefined });
      continue;
    }

    if (move.kind === "tune_value") {
      const why = tuneWhy(move, ctx, touched);
      if (why) { drop(move, why); continue; }
      const key = move.key!;
      touched.add(tuneObjectId(key));
      kept.push({ ...move, objectId: tuneObjectId(key), objectType: "setting", objectName: key, from: ctx.settings.tuned[key], to: move.to });
      continue;
    }

    const t = move.objectId ? find(ctx.structure, move.objectId) : null;
    if (!t) { drop(move, "unknown_object"); continue; }
    if (!managed.has(t.c.id)) { drop(move, "not_managed"); continue; }
    const id = t.type === "adset" ? t.a.id : t.c.id;
    if (touched.has(id)) { drop(move, "duplicate_object"); continue; }

    const ours = ctx.recentActions.filter((r) => r.objectId === id);
    if (ours.some((r) => ctx.now - r.at < 24 * HOUR)) { drop(move, "same_day"); continue; }
    const updated = t.type === "adset" ? t.a.updatedTime : t.c.updatedTime;
    const byUs = (at: number) => updated !== null && at >= updated - OUR_WRITE_SLACK;
    if (updated !== null && ctx.now - updated < 48 * HOUR && !ours.some((r) => byUs(r.at))) { drop(move, "human_change"); continue; }

    const status = t.type === "adset" ? t.a.status : t.c.status;
    const budget = t.type === "adset" ? t.a.dailyBudget : t.c.dailyBudget;
    const name = t.type === "adset" ? t.a.name : t.c.name;
    const ads = adsIn(ctx.scores, t);
    const base: Move = { ...move, objectId: id, objectType: t.type, objectName: name };

    if (move.kind === "pause" || move.kind === "resume") {
      if (move.kind === "pause" && !isActive(status)) { drop(move, "already_paused"); continue; }
      if (move.kind === "resume" && isActive(status)) { drop(move, "already_active"); continue; }
      if (move.kind === "resume" && ads.length > 0 && ads.every((x) => x.judgement === "weak")) { drop(move, "weak_ads"); continue; }
      const next = new Map(override).set(id, { ...override.get(id), active: move.kind === "resume" });
      if (move.kind === "resume" && !capsFit(ctx, managed, next)) { drop(move, capWhy(ctx, managed, next)); continue; }
      override.set(id, next.get(id)!);
      touched.add(id);
      kept.push({ ...base, from: undefined, to: undefined });
      continue;
    }

    // raise / lower
    if (budget === null) { drop(move, "no_budget_here"); continue; }
    if (typeof move.to !== "number" || !Number.isFinite(move.to)) { drop(move, "no_amount"); continue; }
    const to = Math.round(move.to);
    if ((move.kind === "raise" && to <= budget) || (move.kind === "lower" && to >= budget)) { drop(move, "wrong_direction"); continue; }
    if (Math.abs(to - budget) / budget > MAX_BUDGET_STEP + 1e-9) { drop(move, "too_big_change"); continue; }
    if (to < 1) { drop(move, "too_small"); continue; }
    if (move.kind === "raise" && ads.length > 0 && ads.every((x) => x.judgement === "weak" || x.fatigue)) { drop(move, "weak_ads"); continue; }
    const next = new Map(override).set(id, { ...override.get(id), budget: to });
    if (move.kind === "raise" && !capsFit(ctx, managed, next)) { drop(move, capWhy(ctx, managed, next)); continue; }
    override.set(id, next.get(id)!);
    touched.add(id);
    kept.push({ ...base, from: budget, to });
  }
  return { kept, dropped };
}

function tuneWhy(move: Move, ctx: GuardContext, touched: Set<string>): string {
  const key = move.key;
  if (!key || !(key in LIMITS)) return "unknown_value";
  const id = tuneObjectId(key);
  if (touched.has(id)) return "duplicate_object";
  if (ctx.recentActions.some((r) => r.objectId === id && ctx.now - r.at < 24 * HOUR)) return "same_day";
  if (typeof move.to !== "number" || !Number.isFinite(move.to)) return "no_amount";
  const from = ctx.settings.tuned[key];
  if (move.to === from) return "wrong_direction";
  if (Math.abs(move.to - from) / from > MAX_TUNE_STEP + 1e-9) return "too_big_change";
  // Inside the hard limits, and still a valid set (weak above judge): cleaning must not change it.
  const cleaned = cleanSettings({ ...ctx.settings, tuned: { ...ctx.settings.tuned, [key]: move.to } }).tuned;
  const [min, max] = LIMITS[key];
  if (move.to < min || move.to > max || Object.keys(cleaned).some((k) => cleaned[k as keyof TunedValues] !== (k === key ? move.to : ctx.settings.tuned[k as keyof TunedValues]))) return "out_of_limits";
  return "";
}

function capsFit(ctx: GuardContext, managed: Set<string>, override: Map<string, { budget?: number; active?: boolean }>): boolean {
  return capWhy(ctx, managed, override) === "";
}

function capWhy(ctx: GuardContext, managed: Set<string>, override: Map<string, { budget?: number; active?: boolean }>): string {
  const daily = activeDaily(ctx.structure, managed, override);
  if (ctx.settings.dailyCap !== null && daily > ctx.settings.dailyCap + 1e-9) return "daily_cap";
  if (ctx.settings.monthlyCap !== null && daily * 30 > ctx.settings.monthlyCap + 1e-9) return "monthly_cap";
  return "";
}

/** Plain Arabic for a dropped move, shown under the suggestions. */
export const DROP_WHY_AR: Record<string, string> = {
  mode_off: "الإعلانات مقفولة",
  unknown_kind: "نوع خطوة مش مسموح",
  empty_idea: "فكرة فاضية",
  too_many_ideas: "كفاية ٣ أفكار في اليوم",
  unknown_object: "الحملة دي مش موجودة",
  not_managed: "الحملة دي مش من اللي سيبتها للسيستم",
  duplicate_object: "خطوة تانية على نفس الحملة",
  same_day: "اتغيرت النهارده بالفعل",
  human_change: "حد غيرها بإيده في آخر يومين",
  already_paused: "واقفة أصلاً",
  already_active: "شغالة أصلاً",
  weak_ads: "إعلاناتها ضعيفة",
  no_budget_here: "الميزانية مش على المستوى ده",
  no_amount: "مفيش رقم",
  wrong_direction: "الرقم عكس الخطوة",
  too_big_change: "التغيير أكبر من ٢٠٪",
  too_small: "الميزانية صغيرة جداً",
  daily_cap: "هتعدي أقصى صرف في اليوم",
  unknown_value: "رقم مش معروف",
  out_of_limits: "الرقم برّه الحدود المسموحة",
  monthly_cap: "هتعدي أقصى صرف في الشهر",
};
