import Anthropic from "@anthropic-ai/sdk";
import { FieldPath } from "firebase-admin/firestore";
import { logAiCreditUsage } from "@/lib/aiCreditLog";
import { adminDb } from "@/lib/firebaseAdmin";
import { replyText } from "@/lib/marketing/advice";
import { reserveAdviceCredits } from "@/lib/marketing/adviceCredits";
import { DEFAULT_MARKETING_AI_MODEL, NIGHTLY_ADVICE_CLIENT, pauseReasonOf, tokenUsage, withoutSecret } from "@/lib/marketing/adviceServer";
import { reportServerError } from "@/lib/server/reportError";
import { ADS_ADVISOR_CREDITS, advisorInput, advisorRequest, advisorSkip, readAdvisorReply, type PastAction } from "./decide";
import { guardMoves, type Dropped, type Move, type RecentAction } from "./guard";
import { fetchStructure, type MetaFetch, graphFetch } from "./metaAdsServer";
import { ADS_SETTINGS_COLLECTION, loadClinicScores } from "./scoresServer";
import { cleanSettings } from "./settings";

/**
 * The morning Advisor run for one clinic: scores + Meta structure + playbook + recent actions →
 * Claude → guard → today's suggestions (`ad_suggestions/{clinicId}__{day}`). Nothing changes on
 * Meta here: a person approves each move (applyServer.ts). Suggestions are for their day only;
 * yesterday's that nobody approved are simply not offered any more.
 */

export const AD_SUGGESTIONS_COLLECTION = "ad_suggestions";
export const AD_ACTIONS_COLLECTION = "ad_actions";
export const ADS_PLAYBOOK_COLLECTION = "ads_playbook";

export type SuggestionStatus = "pending" | "applied" | "rejected" | "failed";
export type Suggestion = Move & { status: SuggestionStatus; error?: string; actionId?: string; decidedBy?: string; decidedAt?: number };
export type SuggestionsDoc = { clinicId: string; day: string; moves: Suggestion[]; dropped: Dropped[]; model: string; builtAt: number };

/** One change the system made on Meta, with what it was before (for Undo). */
export type AdAction = {
  clinicId: string;
  at: number;
  kind: "raise" | "lower" | "pause" | "resume" | "tune_value" | "undo" | "stop_all" | "cap_stop" | "cap_resume";
  objectId: string;
  objectType: "campaign" | "adset" | "setting";
  objectName: string;
  before: { budget?: number; status?: string; value?: number };
  after: { budget?: number; status?: string; value?: number };
  reason: string;
  by: { uid: string; name: string | null };
  suggestion?: { day: string; moveId: string };
  undoneBy?: string;
};

export const suggestionsDocId = (clinicId: string, day: string) => `${clinicId}__${day}`;

/** An action id that sorts by time inside the clinic: the clinic's history is one id range. */
export function actionDocId(clinicId: string, at: number): string {
  return `${clinicId}__${String(at).padStart(15, "0")}_${Math.random().toString(36).slice(2, 8)}`;
}

/** The clinic's actions since `sinceMs`, newest first. */
export async function loadActions(clinicId: string, sinceMs: number, limit = 100): Promise<Array<AdAction & { id: string }>> {
  const prefix = `${clinicId}__`;
  const snap = await adminDb()
    .collection(AD_ACTIONS_COLLECTION)
    .where(FieldPath.documentId(), ">=", `${prefix}${String(sinceMs).padStart(15, "0")}`)
    .where(FieldPath.documentId(), "<", `${prefix}`)
    .orderBy(FieldPath.documentId(), "desc")
    .limit(limit)
    .get();
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as AdAction) }));
}

export type AdvisorOutcome = "written" | "paused" | ReturnType<typeof advisorSkip> | "no_credits" | "bad_reply";

export async function runAdvisor(clinicId: string, today: string, now: number, f: MetaFetch = graphFetch): Promise<AdvisorOutcome> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim() || "";
  try {
    return await advise(clinicId, today, now, apiKey, f);
  } catch (error) {
    reportServerError("Ads advisor failed:", withoutSecret(error, apiKey), { clinicId });
    throw withoutSecret(error, apiKey);
  }
}

async function advise(clinicId: string, today: string, now: number, apiKey: string, f: MetaFetch): Promise<AdvisorOutcome> {
  const db = adminDb();
  const [settingsSnap, scores, playbookSnap] = await Promise.all([
    db.collection(ADS_SETTINGS_COLLECTION).doc(clinicId).get(),
    loadClinicScores(clinicId),
    db.collection(ADS_PLAYBOOK_COLLECTION).doc(clinicId).get(),
  ]);
  const settings = cleanSettings(settingsSnap.data());
  const skip = advisorSkip({ settings, scores, hasKey: Boolean(apiKey) });
  if (skip || !scores) return skip;

  const [structure, actions] = await Promise.all([fetchStructure(clinicId, f), loadActions(clinicId, now - 14 * 86_400_000)]);
  const playbook: string[] = Array.isArray(playbookSnap.data()?.notes) ? playbookSnap.data()!.notes : [];
  const past: PastAction[] = actions.map((a) => ({
    kind: a.kind, objectName: a.objectName, from: a.before.budget ?? a.before.status, to: a.after.budget ?? a.after.status, at: new Date(a.at).toISOString().slice(0, 10),
  }));

  const reserved = await reserveAdviceCredits(clinicId, ADS_ADVISOR_CREDITS, now);
  if (!reserved.ok) return "no_credits";

  const model = process.env.MARKETING_AI_MODEL?.trim() || DEFAULT_MARKETING_AI_MODEL;
  let message: Anthropic.Beta.BetaMessage;
  try {
    message = await new Anthropic({ apiKey, ...NIGHTLY_ADVICE_CLIENT }).beta.messages.create(
      advisorRequest(model, advisorInput({ settings, scores, structure, playbook, actions: past })),
    );
  } catch (error) {
    if (pauseReasonOf(error)) {
      reportServerError("Ads advisor paused:", withoutSecret(error, apiKey), { clinicId });
      return "paused";
    }
    throw error;
  }
  const reply = readAdvisorReply(replyText(message));
  if (!reply) return "bad_reply";

  const recent: RecentAction[] = actions.filter((a) => a.kind !== "undo").map((a) => ({ objectId: a.objectId, kind: a.kind, at: a.at }));
  const { kept, dropped } = guardMoves(reply.moves, { structure, settings, scores, recentActions: recent, now });
  const doc: SuggestionsDoc = { clinicId, day: today, moves: kept.map((m) => ({ ...stripUndefined(m), status: "pending" })), dropped: dropped.map((d) => ({ why: d.why, move: stripUndefined(d.move) })), model: message.model, builtAt: now };
  await db.collection(AD_SUGGESTIONS_COLLECTION).doc(suggestionsDocId(clinicId, today)).set(doc);
  await db.collection(ADS_PLAYBOOK_COLLECTION).doc(clinicId).set({ clinicId, notes: reply.notes.length ? reply.notes : playbook, labels: scores.labels, updatedAt: now });
  await reserved.charge();
  await logAiCreditUsage({ clinicId, feature: "ads_advisor", credits: ADS_ADVISOR_CREDITS, detail: today, usage: tokenUsage(message) });
  return "written";
}

/** Firestore refuses `undefined` anywhere in a write. */
export function stripUndefined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}
