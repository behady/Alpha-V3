/**
 * Each clinic's media-buying settings (`ads_settings/{clinicId}`). The tuned values start at the
 * spec's section 4 numbers and are per clinic. Modes: "off" (measure only) and "advisor" (morning
 * suggestions, applied only when a person approves) and "autopilot" (the same moves, applied by
 * themselves behind the guard; only after a week in advisor).
 * Pure.
 */

export type TunedValues = {
  /** Judge an ad only after it spent this many times the target cost per booking. */
  judgeAfterX: number;
  /** Weak when it spent this many times the target with no booking. */
  weakAtX: number;
  /** A winner stays under target for at least this many active days… */
  winnerMinDays: number;
  /** …with at least this many bookings. */
  winnerMinBookings: number;
  /** Never judged before this many active days. */
  minAgeDays: number;
  /** Fatigue: 7-day frequency above this… */
  fatigueFrequency: number;
  /** …and clicks per view down by this share against the 7 days before. */
  fatigueCtrDrop: number;
  /** The days the scores look back over. */
  windowDays: number;
};

export type AdsMode = "off" | "advisor" | "autopilot";

export type AdsSettings = {
  mode: AdsMode;
  /** The campaigns the system may touch (Meta ids). Nothing else is ever changed. */
  managedCampaignIds: string[];
  /** Target cost per real booking, in the ad account's currency; null until the clinic sets it. */
  targetCpb: number | null;
  monthlyCap: number | null;
  dailyCap: number | null;
  tuned: TunedValues;
  updatedAt?: number;
  /** When advisor mode started (server-set). Autopilot opens AUTOPILOT_AFTER_DAYS later. */
  advisorSince?: number;
};

export const DEFAULT_TUNED: TunedValues = {
  judgeAfterX: 2,
  weakAtX: 3,
  winnerMinDays: 5,
  winnerMinBookings: 2,
  minAgeDays: 3,
  fatigueFrequency: 3,
  fatigueCtrDrop: 0.2,
  windowDays: 28,
};

/** The hard limits of each tuned value: no person or AI can set one outside them. */
export const LIMITS: Record<keyof TunedValues, [min: number, max: number]> = {
  judgeAfterX: [1, 5],
  weakAtX: [2, 8],
  winnerMinDays: [3, 14],
  winnerMinBookings: [1, 10],
  minAgeDays: [1, 7],
  fatigueFrequency: [1.5, 8],
  fatigueCtrDrop: [0.05, 0.6],
  windowDays: [7, 60],
};

function money(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v.trim()) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function cleanSettings(raw: unknown): AdsSettings {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const t = r.tuned && typeof r.tuned === "object" ? (r.tuned as Record<string, unknown>) : {};
  const tuned = { ...DEFAULT_TUNED };
  for (const key of Object.keys(LIMITS) as (keyof TunedValues)[]) {
    const n = Number(t[key]);
    if (t[key] === undefined || t[key] === null || t[key] === "" || !Number.isFinite(n)) continue;
    const [min, max] = LIMITS[key];
    tuned[key] = Math.min(max, Math.max(min, n));
  }
  // "Weak" must sit above "judge", or an ad is weak before it may be judged at all.
  tuned.weakAtX = Math.max(tuned.weakAtX, tuned.judgeAfterX + 0.5);
  const ids = Array.isArray(r.managedCampaignIds) ? r.managedCampaignIds : [];
  const managedCampaignIds = [...new Set(ids.filter((v): v is string => typeof v === "string").map((v) => v.trim()).filter((v) => /^\d{1,40}$/.test(v)))].slice(0, 50);
  const mode: AdsMode = r.mode === "advisor" || r.mode === "autopilot" ? r.mode : "off";
  const out: AdsSettings = { mode, managedCampaignIds, targetCpb: money(r.targetCpb), monthlyCap: money(r.monthlyCap), dailyCap: money(r.dailyCap), tuned };
  if (typeof r.updatedAt === "number") out.updatedAt = r.updatedAt;
  if (typeof r.advisorSince === "number" && Number.isFinite(r.advisorSince)) out.advisorSince = r.advisorSince;
  return out;
}

/** Days in advisor before autopilot may be chosen (spec section 11: a week in advisor first). */
export const AUTOPILOT_AFTER_DAYS = 7;
const DAY_MS = 86_400_000;

/**
 * Whether a clinic may move to `wanted`, and the advisor clock to store. Off resets the clock;
 * advisor starts it (or keeps it); autopilot needs it to be a week old.
 */
export function modeChange(
  before: AdsSettings | null,
  wanted: AdsMode,
  now: number,
): { ok: true; advisorSince: number | null } | { ok: false; reason: "autopilot_locked"; daysLeft: number } {
  if (wanted === "off") return { ok: true, advisorSince: null };
  const since = before && before.mode !== "off" && typeof before.advisorSince === "number" ? before.advisorSince : null;
  if (wanted === "advisor") return { ok: true, advisorSince: since ?? now };
  const days = since === null ? 0 : (now - since) / DAY_MS;
  if (days < AUTOPILOT_AFTER_DAYS) return { ok: false, reason: "autopilot_locked", daysLeft: Math.ceil(AUTOPILOT_AFTER_DAYS - days) };
  return { ok: true, advisorSince: since };
}
