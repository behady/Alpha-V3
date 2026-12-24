import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";
import { logAiCreditUsage, type AiTokenUsage } from "@/lib/aiCreditLog";
import { getAiCreditLimit, hasFeature } from "@/lib/subscriptions";
import { botReplyMeter, creditPeriodKey, isFreePlan } from "@/lib/freePlan";
import { paidPlan } from "@/lib/plans";
import type { Clinic } from "@/types/saas";

/**
 * The clinic's AI credit pool, as one gate every paid WhatsApp feature answers to.
 *
 * The AI answer path had this inline; voice-note transcription needs the same check and the same
 * bill-on-success rule, and two copies of a billing rule is how one of them drifts. Reserve first
 * (plan gate + pool check), charge only after the model actually produced something.
 *
 * `usage` is what the call cost US (model + tokens, from `createUsageMeter`). It rides along to the
 * usage log and never changes what the clinic is charged.
 */

export type CreditReservation =
  | { ok: true; charge: (feature: string, detail: string, credits?: number, usage?: AiTokenUsage) => Promise<void> }
  | { ok: false; reason: "plan" | "no_credits" | "no_clinic" };

/**
 * Whose behalf the credit is for. Where the bot has replies of its own (Free, and the WhatsApp
 * add-on), reading the voice note or photo before a reply is part of that reply and costs nothing
 * extra. Work nobody asked for never touches Sara's credits on Free or the paid plans, unless the
 * clinic's "AI Proactive Insights" switch is on.
 */
export type CreditFor = "sara" | "bot" | "background";

export async function reserveAiCredit(clinicId: string, credits = 1, opts: { for?: CreditFor } = {}): Promise<CreditReservation> {
  const db = adminDb();
  const clinicSnap = await db.collection("clinics").doc(clinicId).get();
  if (!clinicSnap.exists) return { ok: false, reason: "no_clinic" };
  const clinic = { id: clinicSnap.id, ...clinicSnap.data() } as Clinic;
  if (!hasFeature(clinic, "aiChat")) return { ok: false, reason: "plan" };

  if (opts.for === "background" && (isFreePlan(clinic) || paidPlan(clinic)) && !hasFeature(clinic, "aiProactive")) return { ok: false, reason: "plan" };

  const monthKey = creditPeriodKey(clinic);
  const usageRef = db.collection("clinics").doc(clinicId).collection("ai_usage").doc(monthKey);
  const usageSnap = await usageRef.get();
  const used = usageSnap.exists ? Number(usageSnap.data()?.creditsUsed) || 0 : 0;
  const limit = getAiCreditLimit(clinic);
  const replies = botReplyMeter(clinic, credits, limit);
  const ownReplies = opts.for === "bot" && replies.field === "botReplies";
  if (ownReplies ? (Number(usageSnap.data()?.botReplies) || 0) >= replies.limit : limit > 0 && used + credits > limit) return { ok: false, reason: "no_credits" };

  return {
    ok: true,
    charge: async (feature, detail, n = credits, usage) => {
      if (ownReplies) n = 0;
      await usageRef.set(
        { monthKey, creditsUsed: FieldValue.increment(n), updatedAt: FieldValue.serverTimestamp() },
        { merge: true }
      );
      await logAiCreditUsage({
        clinicId,
        feature,
        credits: n,
        userId: "whatsapp_bot",
        userName: "WhatsApp Bot",
        detail: detail.slice(0, 120),
        ...(usage ? { usage } : {}),
      }).catch(() => {});
    },
  };
}
