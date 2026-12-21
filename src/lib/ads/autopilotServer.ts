import { adminDb } from "@/lib/firebaseAdmin";
import { systemUserToken } from "@/lib/marketing/metaSpendServer";
import { deliverClinicNotification } from "@/lib/notificationDelivery";
import { reportServerError } from "@/lib/server/reportError";
import { usageDay } from "@/lib/usage";
import { AD_ACTIONS_COLLECTION, AD_SUGGESTIONS_COLLECTION, actionDocId, loadActions, runAdvisor, suggestionsDocId, type AdvisorOutcome, type SuggestionsDoc } from "./advisorServer";
import { actionFrom, approveMoves, type Actor } from "./applyServer";
import { planApply, planStopAll, runOps } from "./apply";
import { capStopsToResume, managedSpend, parseTodaySpend, todaySpendUrl } from "./cap";
import { fetchStructure, graphFetch, type MetaFetch } from "./metaAdsServer";
import { ADS_SETTINGS_COLLECTION, loadClinicScores } from "./scoresServer";
import { cleanSettings } from "./settings";
import { moveText } from "@/components/marketing/ads/adsText";

/**
 * Autopilot (media buying spec, section 2 and 6). The morning run: turn back on what yesterday's
 * cap check stopped, run the Advisor, then apply every guarded move by itself (new ad ideas stay
 * for a person). Every 30 minutes: the daily-cap check. Each step that changes something sends
 * the owner a note (`adsAutopilot`: bell, push and WhatsApp).
 */

export const AUTOPILOT: Actor = { uid: "autopilot", name: "Autopilot" };

async function note(clinicId: string, lines: string[]): Promise<void> {
  if (lines.length === 0) return;
  const body = lines.join("\n");
  await deliverClinicNotification(clinicId, { title: "الطيار الآلي — الإعلانات", body }, {
    event: "adsAutopilot",
    actionUrl: "/marketing?tab=ads",
    whatsappText: `🤖 الطيار الآلي — الإعلانات\n${body}\n\nتقدر ترجّع أي تغيير من صفحة الإعلانات.`,
  }).catch((error) => reportServerError("[Ads] autopilot note failed", error, { clinicId }));
}

/** Campaigns the cap stopped on an earlier day, turned back on (guarded like any resume). */
export async function resumeCapStops(clinicId: string, today: string, now: number, f: MetaFetch = graphFetch): Promise<string[]> {
  const actions = await loadActions(clinicId, now - 3 * 86_400_000);
  const todo = capStopsToResume(actions, today, (at) => usageDay(new Date(at)));
  if (todo.length === 0) return [];
  const db = adminDb();
  const [settingsSnap, scores, structure] = await Promise.all([db.collection(ADS_SETTINGS_COLLECTION).doc(clinicId).get(), loadClinicScores(clinicId), fetchStructure(clinicId, f)]);
  const settings = cleanSettings(settingsSnap.data());
  // The cap's own stops are not "a change today" for the guard; everything else still counts.
  const recent = actions.filter((a) => a.kind !== "cap_stop" && a.kind !== "undo").map((a) => ({ objectId: a.objectId, kind: a.kind, at: a.at }));
  const token = await systemUserToken();
  const back: string[] = [];
  let i = 0;
  for (const stop of todo) {
    const plan = planApply({ id: "cap", kind: "resume", objectId: stop.objectId, reason: "", evidence: "" }, { structure, settings, scores, recentActions: recent, now });
    if (!plan.ok) continue;
    const [r] = await runOps([plan.op], token, f);
    if (!r.ok) continue;
    await db.collection(AD_ACTIONS_COLLECTION).doc(actionDocId(clinicId, now + i++)).set(actionFrom(clinicId, "cap_resume", plan.op, "يوم جديد بعد ما وقفنا عند أقصى صرف", AUTOPILOT, now));
    back.push(plan.op.objectName);
  }
  return back;
}

/** The morning run for one clinic, advisor or autopilot. */
export async function runMorning(clinicId: string, today: string, now: number, f: MetaFetch = graphFetch): Promise<AdvisorOutcome | string> {
  const db = adminDb();
  const settings = cleanSettings((await db.collection(ADS_SETTINGS_COLLECTION).doc(clinicId).get()).data());
  if (settings.mode !== "autopilot") return runAdvisor(clinicId, today, now, f);

  const lines: string[] = [];
  try {
    const back = await resumeCapStops(clinicId, today, now, f);
    for (const name of back) lines.push(`• «${name}» اشتغلت تاني (يوم جديد)`);
  } catch (error) {
    reportServerError("[Ads] cap resume failed", error, { clinicId });
  }
  const outcome = await runAdvisor(clinicId, today, now, f);
  if (outcome === "written") {
    const doc = (await db.collection(AD_SUGGESTIONS_COLLECTION).doc(suggestionsDocId(clinicId, today)).get()).data() as SuggestionsDoc | undefined;
    const ids = (doc?.moves ?? []).filter((m) => m.kind !== "propose_idea" && m.status === "pending").map((m) => m.id);
    if (doc && ids.length > 0) {
      const results = await approveMoves(clinicId, today, today, ids, AUTOPILOT, now, f);
      if (Array.isArray(results)) {
        for (const r of results) {
          const m = doc.moves.find((x) => x.id === r.moveId);
          if (m && r.ok) lines.push(`• ${moveText(m, true)} — ${m.reason}`);
        }
      }
    }
    const ideas = (doc?.moves ?? []).filter((m) => m.kind === "propose_idea").length;
    if (ideas > 0) lines.push(`• فيه ${ideas} فكرة إعلان جديدة مستنية رأيك`);
  }
  await note(clinicId, lines);
  return outcome;
}

export type CapResult = "skip" | "under" | { stopped: string[]; failed: string[]; spend: number };

/** The 30-minute check: at or over today's cap, every managed running campaign is paused. */
export async function checkDailyCap(clinicId: string, now: number, f: MetaFetch = graphFetch): Promise<CapResult> {
  const db = adminDb();
  const settings = cleanSettings((await db.collection(ADS_SETTINGS_COLLECTION).doc(clinicId).get()).data());
  if (settings.mode !== "autopilot" || settings.dailyCap === null || settings.managedCampaignIds.length === 0) return "skip";
  const accounts = (await db.collection("meta_ad_accounts").where("clinicId", "==", clinicId).get()).docs.filter((d) => d.data().enabled === true);
  if (accounts.length === 0) return "skip";
  const token = await systemUserToken();
  let spend = 0;
  for (const acc of accounts) spend += managedSpend(parseTodaySpend(await f(todaySpendUrl(acc.id, token))), settings.managedCampaignIds);
  if (spend < settings.dailyCap) return "under";

  const ops = planStopAll(await fetchStructure(clinicId, f), settings);
  if (ops.length === 0) return { stopped: [], failed: [], spend };
  const results = await runOps(ops, token, f);
  let i = 0;
  for (const r of results) {
    if (!r.ok) continue;
    await db.collection(AD_ACTIONS_COLLECTION).doc(actionDocId(clinicId, now + i++)).set(actionFrom(clinicId, "cap_stop", r.op, `وصلنا لأقصى صرف اليوم (${Math.round(spend)} من ${settings.dailyCap} ج)`, AUTOPILOT, now));
  }
  const stopped = results.filter((r) => r.ok).map((r) => r.op.objectName);
  const failed = results.filter((r) => !r.ok).map((r) => r.op.objectName);
  await note(clinicId, [
    `• صرفنا ${Math.round(spend)} ج النهارده ووصلنا لأقصى صرف (${settings.dailyCap} ج)، فوقّفنا: ${stopped.map((n) => `«${n}»`).join("، ") || "—"}`,
    ...(failed.length ? [`• ⚠️ ميتا مرضيتش توقّف: ${failed.map((n) => `«${n}»`).join("، ")} — وقّفها بإيدك`] : []),
    "• هترجع تشتغل بكرة الصبح لوحدها.",
  ]);
  return { stopped, failed, spend };
}
