import { FieldPath, type DocumentData } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";
import { loadAnalysisInput, type LoadedAnalysis } from "@/lib/marketing/analysisServer";
import { buildPeople } from "@/lib/marketing/people";
import type { ReachRow } from "@/lib/marketing/analysisTypes";
import { cleanLabels, type AdLabels } from "./labels";
import { scoreAds, type ClinicScores } from "./scoring";
import { cleanSettings } from "./settings";

/**
 * The nightly ads scores snapshot (`ad_scores/{clinicId}__{day}`), built from what the marketing
 * analysis already loads plus the reach pull, the clinic's ads settings and its ad labels.
 * Read-only towards Meta: nothing here calls Graph.
 */

export const AD_SCORES_COLLECTION = "ad_scores";
export const AD_LABELS_COLLECTION = "ad_labels";
export const ADS_SETTINGS_COLLECTION = "ads_settings";
export const AD_REACH_COLLECTION = "ad_reach";

export const scoresDocId = (clinicId: string, day: string) => `${clinicId}__${day}`;

/** The first day to load: the scoring window, but never fewer than 14 days (this week against last week). */
export function scoresLoadFrom(today: string, windowDays: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (Math.max(windowDays, 14) - 1));
  return d.toISOString().slice(0, 10);
}

function reachRowsFrom(d: DocumentData | undefined): ReachRow[] {
  if (!d || !Array.isArray(d.rows)) return [];
  return d.rows
    .filter((r: unknown) => r && typeof r === "object" && typeof (r as ReachRow).adId === "string")
    .map((r: ReachRow) => ({ adId: r.adId, reach: Number(r.reach) || 0, frequency: Number(r.frequency) || 0, impressions: Number(r.impressions) || 0, clicks: Number(r.clicks) || 0 }));
}

/** Pure: stored documents → scores. `null` when the clinic has no connected ad account. */
export function scoresFromDocs(args: {
  clinicId: string;
  today: string;
  loaded: LoadedAnalysis;
  reachDoc: DocumentData | undefined;
  settingsDoc: DocumentData | undefined;
  labelDocs: Array<{ id: string; data: DocumentData }>;
}): ClinicScores | null {
  if (!args.loaded.metaConnected) return null;
  const prefix = `${args.clinicId}__`;
  const labels: Record<string, AdLabels> = {};
  for (const doc of args.labelDocs) if (doc.id.startsWith(prefix)) labels[doc.id.slice(prefix.length)] = cleanLabels(doc.data);
  return scoreAds({
    clinicId: args.clinicId,
    today: args.today,
    people: buildPeople(args.loaded.input),
    spend: args.loaded.spend,
    reach: reachRowsFrom(args.reachDoc),
    labels,
    settings: cleanSettings(args.settingsDoc),
  });
}

/** The clinic's labels, by document id range (no composite index needed). */
export async function loadLabelDocs(clinicId: string): Promise<Array<{ id: string; data: DocumentData }>> {
  const prefix = `${clinicId}__`;
  const snap = await adminDb()
    .collection(AD_LABELS_COLLECTION)
    .where(FieldPath.documentId(), ">=", prefix)
    .where(FieldPath.documentId(), "<", `${prefix}`)
    .get();
  return snap.docs.map((d) => ({ id: d.id, data: d.data() }));
}

export async function buildClinicScores(clinicId: string, today: string): Promise<ClinicScores | null> {
  const db = adminDb();
  // No connected ad account: skip the (large) analysis read entirely.
  const accounts = await db.collection("meta_ad_accounts").where("clinicId", "==", clinicId).select("enabled").get();
  if (!accounts.docs.some((d) => d.data().enabled === true)) return null;
  const [settingsSnap, reachSnap, labelDocs] = await Promise.all([
    db.collection(ADS_SETTINGS_COLLECTION).doc(clinicId).get(),
    db.collection(AD_REACH_COLLECTION).doc(scoresDocId(clinicId, today)).get(),
    loadLabelDocs(clinicId),
  ]);
  const windowDays = cleanSettings(settingsSnap.data()).tuned.windowDays;
  const loaded = await loadAnalysisInput(clinicId, scoresLoadFrom(today, windowDays));
  return scoresFromDocs({ clinicId, today, loaded, reachDoc: reachSnap.data(), settingsDoc: settingsSnap.data(), labelDocs });
}

export async function writeClinicScores(scores: ClinicScores): Promise<void> {
  await adminDb().collection(AD_SCORES_COLLECTION).doc(scoresDocId(scores.clinicId, scores.day)).set({ ...scores, builtAt: Date.now() });
}

/** The scores of `day`, or the newest stored when no day is given. */
export async function loadClinicScores(clinicId: string, day?: string): Promise<ClinicScores | null> {
  const col = adminDb().collection(AD_SCORES_COLLECTION);
  if (day) {
    const snap = await col.doc(scoresDocId(clinicId, day)).get();
    return snap.exists ? (snap.data() as ClinicScores) : null;
  }
  const prefix = `${clinicId}__`;
  const snap = await col
    .where(FieldPath.documentId(), ">=", prefix)
    .where(FieldPath.documentId(), "<", `${prefix}`)
    .orderBy(FieldPath.documentId(), "desc")
    .limit(1)
    .get();
  return snap.empty ? null : (snap.docs[0].data() as ClinicScores);
}
