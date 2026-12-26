import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";
import { adminClinicDoc } from "@/lib/adminClinicDb";
import {
  FREE_LIMITS,
  FREE_SAMPLES,
  FREE_TIER,
  FREE_USAGE_DOC,
  FREE_WHATSAPP_DAYS,
  insuranceEnded,
  isFreePlan,
  sampleLeft,
  whatsappSample,
  type FreeSample,
  type FreeUsage,
} from "@/lib/freePlan";
import { isAnyUnlocked } from "@/lib/featureCatalog";
import { lineEnd } from "@/lib/gatewayLines";
import { paidPlan } from "@/lib/plans";
import { accountLimit } from "@/lib/subscriptions";
import { sendClinicPush } from "@/lib/push";
import { reportServerError } from "@/lib/server/reportError";
import { gatewayConfigured, gatewayDeleteInstance, gatewayInstanceIdForClinic, isAlphaGatewayCredentials } from "@/lib/waGateway";
import { clearWapilotConfigCache } from "@/lib/wapilotConfig";
import { CLINIC_SECRETS_COLLECTION, WAPILOT_SECRET_FIELD } from "@/types/wapilot";
import type { Clinic } from "@/types/saas";

/**
 * Counting the Free plan's one-time samples (rules: lib/freePlan.ts), the accounts a plan holds, and
 * ending the WhatsApp link of any plan (when: lib/gatewayLines.ts).
 *
 * A clinic whose plan has no such limit passes every check here, so callers need no plan check.
 */

/** Sara's credits are charged by the AI routes themselves; these three are counted here. */
export type CountedSample = Exclude<FreeSample, "saraCredits">;

const usageRef = (clinicId: string) => adminClinicDoc(clinicId, "ai_usage", FREE_USAGE_DOC);

async function clinicOf(clinicId: string): Promise<Clinic | undefined> {
  return (await adminDb().collection("clinics").doc(clinicId).get()).data() as Clinic | undefined;
}

const onFreePlan = async (clinicId: string): Promise<boolean> => isFreePlan(await clinicOf(clinicId));

export async function readFreeUsage(clinicId: string): Promise<FreeUsage> {
  return ((await usageRef(clinicId).get()).data() || {}) as FreeUsage;
}

/** `left` is what remains after this one; null on a plan that is not counted. */
export type SampleTake = { ok: true; left: number | null } | { ok: false };

/**
 * Takes one from a sample, or says there is none left. In a transaction, because the evening
 * reminders and a person at the desk can ask for the last one at the same moment. Take it before
 * the work and `giveBackSample` if the work failed.
 */
export async function takeSample(clinicId: string, sample: CountedSample): Promise<SampleTake> {
  if (!(await onFreePlan(clinicId))) return { ok: true, left: null };
  const ref = usageRef(clinicId);
  return adminDb().runTransaction(async (tx) => {
    const left = sampleLeft((await tx.get(ref)).data() as FreeUsage | undefined, sample);
    if (left <= 0) return { ok: false as const };
    tx.set(ref, { [sample]: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { ok: true as const, left: left - 1 };
  });
}

/** Is there one left? For work that is counted only once it has succeeded. */
export async function sampleAvailable(clinicId: string, sample: CountedSample): Promise<boolean> {
  return !(await onFreePlan(clinicId)) || sampleLeft(await readFreeUsage(clinicId), sample) > 0;
}

/** Whether this clinic's insurance has closed (lib/freePlan insuranceEnded). Only Free pays the second read. */
export async function clinicInsuranceEnded(clinicId: string): Promise<boolean> {
  const clinic = await clinicOf(clinicId);
  return isFreePlan(clinic) && insuranceEnded(clinic, await readFreeUsage(clinicId));
}

export async function giveBackSample(clinicId: string, sample: CountedSample): Promise<void> {
  if (!(await onFreePlan(clinicId))) return;
  const ref = usageRef(clinicId);
  await adminDb().runTransaction(async (tx) => {
    const used = Number((await tx.get(ref)).data()?.[sample]) || 0;
    if (used > 0) tx.set(ref, { [sample]: used - 1 }, { merge: true });
  });
}

/** Everyone who can sign in to this clinic. A team card with no login is not an account. */
export function clinicAccountsQuery(clinicId: string) {
  return adminDb().collection("users").where(`clinicRoles.${clinicId}`, ">", "");
}

export const ACCOUNTS_FULL = {
  code: "plan-accounts-full",
  error: "All the accounts in this clinic's plan are taken. Contact us to upgrade.",
} as const;

/** Is the clinic's plan out of accounts? Never true for `uid` when they already hold one. */
export async function accountsFull(clinicId: string, uid?: string): Promise<boolean> {
  const limit = accountLimit(await clinicOf(clinicId));
  if (!limit) return false;
  const accounts = await clinicAccountsQuery(clinicId).select().get();
  if (uid && accounts.docs.some((d) => d.id === uid)) return false;
  return accounts.size >= limit;
}

/**
 * Is a Free clinic at its hundred patients? Asked by the routes the desk opens a file from. A
 * patient who books themselves (the bot, the public page) is always let in.
 */
export async function freePatientsFull(clinicId: string): Promise<boolean> {
  if (!(await onFreePlan(clinicId))) return false;
  const patients = await adminDb().collection(`clinics/${clinicId}/patients`).count().get();
  return patients.data().count >= FREE_LIMITS.patients;
}

type Tell = (clinicId: string, message: { title: string; body: string }) => Promise<unknown>;

const tellOwner: Tell = (clinicId, message) =>
  sendClinicPush(clinicId, message, { roles: ["Owner", "Admin"], actionUrl: "/" });

/**
 * The desk relies on reminders going out, so the clinic hears before they stop, and again when
 * they have: from then on each one waits in the hand-sending list.
 */
export async function warnAboutReminders(clinicId: string, left: number | null, tell: Tell = tellOwner): Promise<void> {
  if (left !== 10 && left !== 0) return;
  const message =
    left === 10
      ? { title: "فاضل 10 تذكيرات واتساب مجانية", body: "بعدهم التذكيرات مش هتتبعت لوحدها، وهتلاقيها جاهزة تبعتوها بإيديكم. للترقية كلّمونا." }
      : { title: "تذكيرات واتساب المجانية خلصت", body: `الـ${FREE_SAMPLES.reminders} تذكير خلصوا. التذكيرات الجاية هتستناكم في قايمة الإرسال اليدوي. كلّموا المرضى أو رقّوا الباقة.` };
  await tell(clinicId, message).catch((e) => reportServerError("Free plan: reminder warning failed:", e));
}

/** The link's thirty days run from the first time the number is connected; connecting again never restarts them. */
export async function noteWhatsappLinked(clinicId: string, now: number = Date.now()): Promise<void> {
  if (!(await onFreePlan(clinicId))) return;
  const ref = usageRef(clinicId);
  await adminDb().runTransaction(async (tx) => {
    if (Number((await tx.get(ref)).data()?.whatsappLinkedAt) > 0) return;
    tx.set(ref, { whatsappLinkedAt: now }, { merge: true });
  });
}

/**
 * Why this clinic may not link a number to our server, or null when it may: a Free clinic whose
 * WhatsApp sample has ended, or a paid plan without the WhatsApp add-on.
 */
export async function whatsappLinkRefusal(clinicId: string, now: number = Date.now()): Promise<"free-whatsapp-ended" | "plan-no-whatsapp" | null> {
  const clinic = await clinicOf(clinicId);
  if (paidPlan(clinic)) return isAnyUnlocked(clinic!, ["whatsappIntegration", "whatsappBot"]) ? null : "plan-no-whatsapp";
  if (!isFreePlan(clinic)) return null;
  return whatsappSample(await readFreeUsage(clinicId), now).state === "ended" ? "free-whatsapp-ended" : null;
}

/** Days before the end at which the clinic is warned, once. */
const WARN_DAYS = 3;
const DAY_MS = 86_400_000;

/** What the clinic reads, in the Arabic of its phone notifications. */
const LINE_WORDS = {
  free: {
    soon: { title: "رقم الواتساب هيتفصل قريب", body: `تجربة الواتساب المجانية ${FREE_WHATSAPP_DAYS} يوم وقربت تخلص. محادثاتكم هتفضل محفوظة. عشان الرقم يفضل شغال كلّمونا للترقية.` },
    ended: { title: "تجربة الواتساب المجانية خلصت", body: "رقم العيادة اتفصل من ألفا، والرقم نفسه شغال عادي على موبايلكم ومحادثاتكم محفوظة هنا. للترقية كلّمونا." },
  },
  plan: {
    soon: { title: "رقم الواتساب هيتفصل قريب", body: "اشتراك العيادة قرب يخلص، ومعاه ربط الواتساب. محادثاتكم هتفضل محفوظة. كلّمونا للتجديد عشان الرقم يفضل شغال." },
    ended: { title: "رقم الواتساب اتفصل", body: "اشتراك العيادة خلص فاتفصل الرقم من ألفا. الرقم نفسه شغال عادي على موبايلكم ومحادثاتكم محفوظة هنا. كلّمونا للتجديد." },
  },
  addon: {
    soon: { title: "رقم الواتساب هيتفصل قريب", body: "إضافة الواتساب في باقتكم قربت تخلص. باقي السيستم شغال عادي ومحادثاتكم هتفضل محفوظة. كلّمونا عشان الرقم يفضل شغال." },
    ended: { title: "رقم الواتساب اتفصل", body: "إضافة الواتساب خلصت فاتفصل الرقم من ألفا. الرقم نفسه شغال عادي على موبايلكم ومحادثاتكم محفوظة. كلّمونا عشان نرجّعها." },
  },
} as const;

/** Free clinics, and every clinic whose plan or WhatsApp add-on has ended or ends in the next few days. */
async function clinicsToCheck(now: number): Promise<Map<string, Clinic>> {
  const clinics = adminDb().collection("clinics");
  const soon = Timestamp.fromMillis(now + WARN_DAYS * DAY_MS);
  const found = await Promise.all([
    clinics.where("subscriptionTier", "==", FREE_TIER).get(),
    clinics.where("expiresAt", "<=", soon).get(),
    clinics.where("whatsappEndsAt", "<=", soon).get(),
    clinics.where("status", "==", "Expired").get(),
  ]);
  return new Map(found.flatMap((s) => s.docs.map((d) => [d.id, d.data() as Clinic] as const)));
}

/**
 * Hourly: unlinks the WhatsApp number of every clinic whose plan or WhatsApp add-on has ended, and
 * of every Free clinic whose WhatsApp gift is over, so our small server keeps room (when: lib/gatewayLines.ts).
 *
 * Only a number on OUR gateway is touched, and only its link: the chats stay in the clinic. When
 * the gateway does not answer, the record is kept and the next run tries again.
 */
export async function sweepWhatsappLines(now: number = Date.now(), tell: Tell = tellOwner): Promise<{ checked: number; ended: number; warned: number }> {
  const result = { checked: 0, ended: 0, warned: 0 };
  if (!gatewayConfigured()) return result;

  for (const [clinicId, clinic] of await clinicsToCheck(now)) {
    try {
      const secretRef = adminDb().collection(CLINIC_SECRETS_COLLECTION).doc(clinicId);
      const stored = (await secretRef.get()).data()?.[WAPILOT_SECRET_FIELD] as Record<string, unknown> | undefined;
      if (!isAlphaGatewayCredentials(stored)) continue;
      result.checked += 1;

      const free = isFreePlan(clinic);
      const usage = free ? await readFreeUsage(clinicId) : null;
      const end = lineEnd(clinic, usage, now);
      // Free and never counted: linked before it moved down, so its thirty days start now.
      if (free && end.why !== "free") await noteWhatsappLinked(clinicId, now);
      if (end.at === null || end.why === "none") continue;
      const words = LINE_WORDS[end.why];

      if (end.at > now) {
        // The end it was warned about is kept with the line, so a renewed plan is warned about again.
        if (end.at - now > WARN_DAYS * DAY_MS || stored?.endWarned === end.at) continue;
        await secretRef.set({ [WAPILOT_SECRET_FIELD]: { endWarned: end.at } }, { merge: true });
        await tell(clinicId, words.soon);
        result.warned += 1;
        continue;
      }

      await gatewayDeleteInstance(gatewayInstanceIdForClinic(clinicId));
      await secretRef.set({ [WAPILOT_SECRET_FIELD]: FieldValue.delete() }, { merge: true });
      clearWapilotConfigCache(clinicId);
      if (free) await usageRef(clinicId).set({ whatsappEndedAt: now }, { merge: true });
      result.ended += 1;
      await tell(clinicId, words.ended);
    } catch (e) {
      // One clinic's failure must not keep the others linked.
      reportServerError(`WhatsApp plan end: failed for ${clinicId}:`, e);
    }
  }
  return result;
}
