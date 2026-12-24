/**
 * The marketing advice's share of the clinic's monthly AI credits — the same pool the WhatsApp bot
 * and the x-ray reading draw from (`clinics/{id}/ai_usage/{YYYY-MM}.creditsUsed`).
 *
 * Reserve first, charge only after the advice is stored: a clinic never pays for advice it did not
 * get. The rule is the x-ray route's: a clinic with a monthly limit is refused once the charge would
 * pass it; a clinic with no limit at all (0) is never refused, and its use is still counted.
 */
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "../firebaseAdmin";
import { getAiCreditLimit } from "../subscriptions";
import { creditPeriodKey } from "../freePlan";
import type { Clinic } from "@/types/saas";

/** Does `credits` more fit under `limit`, with `used` already gone? A limit of 0 is no limit. */
export function creditsFit(limit: number, used: number, credits: number): boolean {
  return limit <= 0 || used + credits <= limit;
}

export type AdviceCredits = { ok: true; charge: () => Promise<void> } | { ok: false };

/** Room for `credits` in the clinic's month (the UTC month of `now`, as every AI feature counts it). */
export async function reserveAdviceCredits(clinicId: string, credits: number, now: number): Promise<AdviceCredits> {
  const db = adminDb();
  const clinicRef = db.collection("clinics").doc(clinicId);
  const clinicSnap = await clinicRef.get();
  if (!clinicSnap.exists) return { ok: false };
  const clinic = { id: clinicSnap.id, ...clinicSnap.data() } as Clinic;
  const monthKey = creditPeriodKey(clinic, new Date(now));
  const usageRef = clinicRef.collection("ai_usage").doc(monthKey);
  const usageSnap = await usageRef.get();
  const used = Number(usageSnap.data()?.creditsUsed) || 0;
  if (!creditsFit(getAiCreditLimit(clinic), used, credits)) return { ok: false };
  return {
    ok: true,
    charge: async () => {
      await usageRef.set({ monthKey, creditsUsed: FieldValue.increment(credits), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    },
  };
}
