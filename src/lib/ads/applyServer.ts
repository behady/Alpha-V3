import { adminDb } from "@/lib/firebaseAdmin";
import { systemUserToken } from "@/lib/marketing/metaSpendServer";
import {
  AD_ACTIONS_COLLECTION,
  AD_SUGGESTIONS_COLLECTION,
  actionDocId,
  loadActions,
  stripUndefined,
  suggestionsDocId,
  type AdAction,
  type SuggestionsDoc,
} from "./advisorServer";
import { afterOp, planApply, planStopAll, planUndo, planUndoSetting, runOps, type MetaOp, type OpResult } from "./apply";
import type { RecentAction } from "./guard";
import { fetchStructure, graphFetch, type MetaFetch } from "./metaAdsServer";
import { ADS_SETTINGS_COLLECTION, loadClinicScores } from "./scoresServer";
import { cleanSettings } from "./settings";

/** Approve / Reject / Undo / Stop all, server side. Every write to Meta leaves an `ad_actions` row. */

export type Actor = { uid: string; name: string | null };
export type MoveResult = { moveId: string; ok: boolean; why?: string; actionId?: string };

export function actionFrom(clinicId: string, kind: AdAction["kind"], op: MetaOp, reason: string, by: Actor, at: number, extra: Partial<AdAction> = {}): AdAction {
  return stripUndefined({
    clinicId, at, kind, objectId: op.objectId, objectType: op.objectType, objectName: op.objectName,
    before: stripUndefined(op.before), after: stripUndefined(op.set), reason, by, ...extra,
  });
}

export async function approveMoves(clinicId: string, day: string, today: string, moveIds: string[], by: Actor, now: number, f: MetaFetch = graphFetch): Promise<MoveResult[] | "expired" | "not_found"> {
  if (day !== today) return "expired";
  const db = adminDb();
  const ref = db.collection(AD_SUGGESTIONS_COLLECTION).doc(suggestionsDocId(clinicId, day));
  const snap = await ref.get();
  if (!snap.exists) return "not_found";
  const doc = snap.data() as SuggestionsDoc;
  const settingsRef = db.collection(ADS_SETTINGS_COLLECTION).doc(clinicId);
  const [settingsSnap, scores, fetched, actions] = await Promise.all([
    settingsRef.get(),
    loadClinicScores(clinicId),
    fetchStructure(clinicId, f),
    loadActions(clinicId, now - 2 * 86_400_000),
  ]);
  const settings = cleanSettings(settingsSnap.data());
  // Updated after each write, so every next move is checked (caps, status) against the state it lands on.
  let structure = fetched;
  const recent: RecentAction[] = actions.filter((a) => a.kind !== "undo").map((a) => ({ objectId: a.objectId, kind: a.kind, at: a.at }));
  const token = await systemUserToken();
  const results: MoveResult[] = [];
  const wanted = new Set(moveIds);

  for (const move of doc.moves) {
    if (!wanted.has(move.id) || move.status !== "pending") continue;
    if (move.kind === "propose_idea") {
      Object.assign(move, { status: "applied", decidedBy: by.uid, decidedAt: now });
      results.push({ moveId: move.id, ok: true });
      continue;
    }
    const plan = planApply(move, { structure, settings, scores, recentActions: recent, now });
    if (!plan.ok) {
      Object.assign(move, { status: "failed", error: plan.why, decidedBy: by.uid, decidedAt: now });
      results.push({ moveId: move.id, ok: false, why: plan.why });
      continue;
    }
    if (plan.op.objectType === "setting") {
      // A tuned value lives in the clinic's settings, not on Meta.
      await settingsRef.set({ tuned: { [plan.op.objectName]: plan.op.set.value }, updatedAt: now }, { merge: true });
      settings.tuned = { ...settings.tuned, [plan.op.objectName]: plan.op.set.value! };
    } else {
      const [r] = await runOps([plan.op], token, f);
      if (!r.ok) {
        Object.assign(move, { status: "failed", error: "meta_refused", decidedBy: by.uid, decidedAt: now });
        results.push({ moveId: move.id, ok: false, why: "meta_refused" });
        continue;
      }
    }
    const actionId = actionDocId(clinicId, now);
    await db.collection(AD_ACTIONS_COLLECTION).doc(actionId).set(actionFrom(clinicId, move.kind as AdAction["kind"], plan.op, move.reason, by, now, { suggestion: { day, moveId: move.id } }));
    recent.push({ objectId: plan.op.objectId, kind: move.kind, at: now });
    structure = afterOp(structure, plan.op);
    Object.assign(move, { status: "applied", actionId, decidedBy: by.uid, decidedAt: now });
    results.push({ moveId: move.id, ok: true, actionId });
  }
  await ref.set({ moves: doc.moves.map((m) => stripUndefined(m)) }, { merge: true });
  return results;
}

export async function rejectMoves(clinicId: string, day: string, moveIds: string[], by: Actor, now: number): Promise<number> {
  const ref = adminDb().collection(AD_SUGGESTIONS_COLLECTION).doc(suggestionsDocId(clinicId, day));
  const snap = await ref.get();
  if (!snap.exists) return 0;
  const doc = snap.data() as SuggestionsDoc;
  let n = 0;
  for (const m of doc.moves) {
    if (moveIds.includes(m.id) && m.status === "pending") { Object.assign(m, { status: "rejected", decidedBy: by.uid, decidedAt: now }); n += 1; }
  }
  await ref.set({ moves: doc.moves.map((m) => stripUndefined(m)) }, { merge: true });
  return n;
}

export async function undoAction(clinicId: string, actionId: string, by: Actor, now: number, f: MetaFetch = graphFetch): Promise<{ ok: boolean; why?: string; actionId?: string }> {
  if (!actionId.startsWith(`${clinicId}__`)) return { ok: false, why: "not_found" };
  const db = adminDb();
  const ref = db.collection(AD_ACTIONS_COLLECTION).doc(actionId);
  const snap = await ref.get();
  if (!snap.exists) return { ok: false, why: "not_found" };
  const action = snap.data() as AdAction;
  if (action.kind === "undo") return { ok: false, why: "cannot_undo_undo" };
  if (action.objectType === "setting") {
    const settingsRef = db.collection(ADS_SETTINGS_COLLECTION).doc(clinicId);
    const plan = planUndoSetting(action, cleanSettings((await settingsRef.get()).data()));
    if (!plan.ok) return { ok: false, why: plan.why };
    await settingsRef.set({ tuned: { [plan.op.objectName]: plan.op.set.value }, updatedAt: now }, { merge: true });
    const id = actionDocId(clinicId, now);
    await db.collection(AD_ACTIONS_COLLECTION).doc(id).set(actionFrom(clinicId, "undo", plan.op, `رجوع عن: ${action.reason}`, by, now));
    await ref.set({ undoneBy: id }, { merge: true });
    return { ok: true, actionId: id };
  }
  const plan = planUndo({ ...action, objectType: action.objectType }, await fetchStructure(clinicId, f));
  if (!plan.ok) return { ok: false, why: plan.why };
  const [r] = await runOps([plan.op], await systemUserToken(), f);
  if (!r.ok) return { ok: false, why: "meta_refused" };
  const id = actionDocId(clinicId, now);
  await db.collection(AD_ACTIONS_COLLECTION).doc(id).set(actionFrom(clinicId, "undo", plan.op, `رجوع عن: ${action.reason}`, by, now));
  await ref.set({ undoneBy: id }, { merge: true });
  return { ok: true, actionId: id };
}

/** Pause every managed running campaign and switch the clinic's ads mode off. */
export async function stopAll(clinicId: string, by: Actor, now: number, f: MetaFetch = graphFetch): Promise<OpResult[]> {
  const db = adminDb();
  const settingsRef = db.collection(ADS_SETTINGS_COLLECTION).doc(clinicId);
  const settings = cleanSettings((await settingsRef.get()).data());
  // Off first: whatever Meta says next, no morning run proposes anything more.
  await settingsRef.set({ mode: "off", updatedAt: now, updatedBy: by.uid }, { merge: true });
  const ops = planStopAll(await fetchStructure(clinicId, f), settings);
  const results = await runOps(ops, await systemUserToken(), f);
  let i = 0;
  for (const r of results) {
    if (!r.ok) continue;
    await db.collection(AD_ACTIONS_COLLECTION).doc(actionDocId(clinicId, now + i++)).set(actionFrom(clinicId, "stop_all", r.op, "إيقاف كل الإعلانات", by, now));
  }
  return results;
}
