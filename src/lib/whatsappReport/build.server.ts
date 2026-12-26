import { Timestamp } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { logAiCreditUsage } from "@/lib/aiCreditLog";
import { sendClinicPush } from "@/lib/push";
import type { JsonModel } from "@/lib/botPro/onboarding/jsonModel";
import { countWeek, type Booking, type ReportChat, type ReportLine, type WeekCounts } from "@/lib/whatsappReport/counts";
import { followUpFor } from "@/lib/whatsappReport/followUp.server";
import { INSIGHT_SCHEMA, MERGE_SCHEMA, insightPrompt, mergeInsights, mergePrompt, vetInsights, type Insights } from "@/lib/whatsappReport/insights";
import { previousPeriod, toMs, type ReportWeek } from "@/lib/whatsappReport/week";

/**
 * Builds one clinic's WhatsApp report for one week and saves it at
 * `clinics/{id}/whatsapp_reports/{weekId}`. The daily cron and the owner's "Make it now" both come
 * through here.
 *
 * Never charges twice: a finished (non-partial) week is left alone unless forced, and a build in
 * progress holds a 10-minute lock. A model failure still saves the numbers.
 */

/** Model calls a week may get before it stays numbers-only. */
export const AI_TRIES_MAX = 3;

export const LOCK_MS = 10 * 60_000;
const MAX_CONVERSATIONS = 300;
const MAX_CHATS = 200;
const MAX_MESSAGES = 40;
/** A month reads up to this many chats, in parts of MONTH_PART_CHATS (one model call each). */
const MONTH_MAX_CONVERSATIONS = 1200;
const MONTH_MAX_CHATS = 1000;
export const MONTH_PART_CHATS = 200;
/** Parts read at the same time: keeps a month inside the route's 300 s and under the token-rate limit. */
const PARTS_AT_ONCE = 2;
const READS_AT_ONCE = 10;

export type BuildStatus = "done" | "numbers_only" | "skipped" | "locked";
export type BuildOptions = {
  nowMs: number;
  partial: boolean;
  scheduled: boolean;
  force?: boolean;
  notify?: (counts: WeekCounts, weekId: string) => Promise<void>;
  /** Chats per model call for a month (tests make it small). */
  chunkSize?: number;
};

export const reportRef = (clinicId: string, weekId: string) => adminClinicDoc(clinicId, "whatsapp_reports", weekId);

const authorOf = (a: unknown): ReportLine["by"] | null => (a === "patient" ? "patient" : a === "staff" ? "staff" : a === "bot" ? "bot" : null);

/**
 * The last messages of one chat. `at` is a number on some lines and a Timestamp on others, and
 * Firestore orders the two types apart — so each type is read by its own range and merged in code.
 */
async function lastLines(ref: FirebaseFirestore.DocumentReference): Promise<ReportLine[]> {
  const col = ref.collection("messages");
  const [nums, stamps] = await Promise.all([
    col.where("at", ">=", 0).orderBy("at", "desc").limit(MAX_MESSAGES).get(),
    col.where("at", ">=", Timestamp.fromMillis(0)).orderBy("at", "desc").limit(MAX_MESSAGES).get(),
  ]);
  const lines: ReportLine[] = [];
  for (const m of [...nums.docs, ...stamps.docs]) {
    const d = m.data() || {};
    const by = authorOf(d.author);
    const text = String(d.text || "").replace(/\s+/g, " ").trim();
    const atMs = toMs(d.at);
    if (by && text && atMs) lines.push({ by, text, atMs });
  }
  return lines.sort((a, b) => a.atMs - b.atMs).slice(-MAX_MESSAGES);
}

/** Runs `fn` over `items`, `n` at a time, keeping their order. */
async function inBatches<T, R>(items: readonly T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += n) out.push(...(await Promise.all(items.slice(i, i + n).map(fn))));
  return out;
}

async function readChats(clinicId: string, week: ReportWeek): Promise<ReportChat[]> {
  const isMonth = week.kind === "month";
  const snap = await adminClinicCollection(clinicId, "whatsapp_conversations")
    .where("lastMessageAt", ">=", week.startMs)
    .orderBy("lastMessageAt", "desc")
    .limit(isMonth ? MONTH_MAX_CONVERSATIONS : MAX_CONVERSATIONS)
    .get();
  const rows = snap.docs.filter((d) => !d.id.startsWith("play_")).slice(0, isMonth ? MONTH_MAX_CHATS : MAX_CHATS);
  const read = await inBatches(rows, READS_AT_ONCE, async (d): Promise<ReportChat | null> => {
    const c = d.data() || {};
    const ad = c.ad && typeof c.ad === "object" ? (c.ad as Record<string, unknown>) : null;
    const adKey = ad ? String(ad.id || ad.headline || "").trim() : "";
    const lines = await lastLines(d.ref);
    if (!lines.some((l) => l.by === "patient" && l.atMs >= week.startMs && l.atMs < week.endMs)) return null;
    return {
      chatId: d.id,
      ...(typeof c.patientId === "string" && c.patientId ? { patientId: c.patientId } : {}),
      ...(Array.isArray(c.bookedPatientIds) && c.bookedPatientIds.length ? { bookedPatientIds: c.bookedPatientIds.map(String) } : {}),
      ...(adKey ? { ad: { key: adKey, label: String(ad!.headline || ad!.id || adKey).slice(0, 80) } } : {}),
      lines,
    };
  });
  return read.filter((c): c is ReportChat => c !== null);
}

/**
 * The AI part. A week is one read. A month is read in parts (each vetted against its own chats),
 * then one merge call groups the parts' items; counts, quotes and chats stay the parts' own. Any
 * part failing fails the whole AI part, so a month never shows half its chats as the whole.
 */
async function readInsights(
  model: JsonModel,
  chats: ReportChat[],
  clinicName: string,
  week: ReportWeek,
  chunkSize: number,
): Promise<{ insights: Insights | null; usage: { inTok: number; outTok: number }; calls: number; error?: string }> {
  const usage = { inTok: 0, outTok: 0 };
  let calls = 0;
  const add = (u: { inTok: number; outTok: number }) => { usage.inTok += u.inTok; usage.outTok += u.outTok; calls += 1; };
  try {
    if (week.kind !== "month") {
      const res = await model.generate(insightPrompt(chats, clinicName), INSIGHT_SCHEMA);
      add(res.usage);
      return { insights: vetInsights(res.json, chats), usage, calls };
    }
    const parts: ReportChat[][] = [];
    for (let i = 0; i < chats.length; i += chunkSize) parts.push(chats.slice(i, i + chunkSize));
    const read = await inBatches(parts.map((p, i) => ({ p, i })), PARTS_AT_ONCE, async ({ p, i }) => {
      const res = await model.generate(insightPrompt(p, clinicName, `part ${i + 1} of ${parts.length} of one month`), INSIGHT_SCHEMA);
      add(res.usage);
      return vetInsights(res.json, p);
    });
    if (read.length === 1) return { insights: read[0], usage, calls };
    let merged: unknown = null;
    try {
      const res = await model.generate(mergePrompt(read), MERGE_SCHEMA);
      add(res.usage);
      merged = res.json;
    } catch (e) {
      // The parts are good; without the merge answer, same labels are added up in code.
      console.warn("[whatsappReport] month merge failed", week.weekId, e instanceof Error ? e.message : e);
    }
    return { insights: mergeInsights(merged, read), usage, calls };
  } catch (e) {
    return { insights: null, usage, calls, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Patients among these chats who had an appointment created during the week. */
async function bookedPatients(clinicId: string, patientIds: string[], week: ReportWeek): Promise<Set<string>> {
  const out = new Set<string>();
  const ids = [...new Set(patientIds)];
  for (let i = 0; i < ids.length; i += 30) {
    const snap = await adminClinicCollection(clinicId, "appointments").where("patientId", "in", ids.slice(i, i + 30)).get();
    for (const a of snap.docs) {
      const d = a.data() || {};
      const created = toMs(d.createdAtMs) || toMs(d.createdAt);
      if (created >= week.startMs && created < week.endMs && typeof d.patientId === "string") out.add(d.patientId);
    }
  }
  return out;
}

/**
 * The WhatsApp bookings of a week, counted again from the chats (no AI). For weeks saved before
 * reports kept their bookings, so the morning refresh can show who came and what they paid.
 */
export async function weekBookings(clinicId: string, week: ReportWeek): Promise<Booking[]> {
  const chats = await readChats(clinicId, week);
  const booked = await bookedPatients(clinicId, chats.flatMap((c) => [c.patientId, ...(c.bookedPatientIds ?? [])]).filter((x): x is string => Boolean(x)), week);
  return countWeek(chats, booked, week, week.endMs).bookings;
}

const fmtAr = (n: number) => n.toLocaleString("ar-EG");

async function defaultNotify(clinicId: string, counts: WeekCounts, weekId: string): Promise<void> {
  const title = weekId.startsWith("month-") ? "شهر واتساب جاهز" : "أسبوع واتساب جاهز";
  await sendClinicPush(
    clinicId,
    {
      title,
      body: `${title}: ${fmtAr(counts.chats)} محادثة، ${fmtAr(counts.booked)} حجز، ${fmtAr(counts.notAnswered)} من غير رد`,
    },
    { event: "whatsappWeekReady", actionUrl: `/chats/reports?week=${weekId}`, data: { screen: "whatsapp_reports", week: weekId } },
  );
}

export async function buildWeeklyReport(
  clinicId: string,
  week: ReportWeek,
  model: JsonModel | null,
  modelName: string,
  opts: BuildOptions,
): Promise<{ status: BuildStatus; counts?: WeekCounts }> {
  const ref = reportRef(clinicId, week.weekId);

  // Claim the week, or step aside.
  let aiTriesBefore = 0;
  let isRetry = false;
  const claim = await adminDb().runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() as Record<string, unknown> | undefined;
    const status = cur?.status;
    const finished = cur && cur.partial !== true && !opts.force;
    if (finished && status === "done") return "skipped" as const;
    if (finished && status === "numbers_only") {
      // The AI part failed (or had no key): a later run tries again, up to AI_TRIES_MAX in all.
      // Docs saved before aiTries existed count as one try.
      const tries = typeof cur.aiTries === "number" ? cur.aiTries : 1;
      if (!model || Number(cur.chatsRead || 0) === 0 || tries >= AI_TRIES_MAX) return "skipped" as const;
      aiTriesBefore = tries;
      isRetry = true;
    }
    if (status === "building" && opts.nowMs - Number(cur?.lockAtMs || 0) < LOCK_MS) return "locked" as const;
    tx.set(ref, { status: "building", lockAtMs: opts.nowMs }, { merge: true });
    return "claimed" as const;
  });
  if (claim !== "claimed") return { status: claim };

  try {
    const chats = await readChats(clinicId, week);
    const booked = await bookedPatients(clinicId, chats.flatMap((c) => [c.patientId, ...(c.bookedPatientIds ?? [])]).filter((x): x is string => Boolean(x)), week);
    const counts = countWeek(chats, booked, week, opts.nowMs);

    const prevDoc = (await reportRef(clinicId, previousPeriod(week).weekId).get()).data() as Record<string, unknown> | undefined;
    const pc = prevDoc?.counts as WeekCounts | undefined;
    const prev = pc ? { chats: pc.chats, booked: pc.booked, answered: pc.answered, notAnswered: pc.notAnswered } : null;

    let insights: Insights | null = null;
    let usage = { inTok: 0, outTok: 0 };
    if (model && chats.length) {
      const clinicName = String(((await adminDb().doc(`clinics/${clinicId}`).get()).data() || {}).name || "");
      const ai = await readInsights(model, chats, clinicName, week, opts.chunkSize || MONTH_PART_CHATS);
      insights = ai.insights;
      usage = ai.usage;
      if (ai.error) console.warn("[whatsappReport] model failed", clinicId, week.weekId, ai.error);
      if (usage.inTok || usage.outTok) {
        await logAiCreditUsage({
          clinicId,
          feature: "whatsapp_report",
          credits: 0,
          detail: `${week.kind === "month" ? "month" : "week"} ${week.weekId}, ${chats.length} chats`,
          usage: { model: modelName, apiCalls: ai.calls, inputTokens: usage.inTok, outputTokens: usage.outTok, thoughtTokens: 0, cachedTokens: 0 },
        }).catch(() => {});
      }
    }

    // Who of those who booked came, and what they paid. Never blocks the report.
    const followUp = await followUpFor(clinicId, counts.bookings, week, opts.nowMs).catch((e) => {
      console.warn("[whatsappReport] follow-up failed", clinicId, week.weekId, e instanceof Error ? e.message : e);
      return null;
    });

    const status: "done" | "numbers_only" = insights ? "done" : "numbers_only";
    await ref.set({
      weekId: week.weekId,
      kind: week.kind === "month" ? "month" : "week",
      startMs: week.startMs,
      endMs: week.endMs,
      partial: opts.partial,
      status,
      counts,
      prev,
      insights,
      chatsRead: chats.length,
      model: insights ? modelName : "",
      usage,
      followUp,
      aiTries: aiTriesBefore + (model && chats.length ? 1 : 0),
      builtAtMs: opts.nowMs,
    });

    if (opts.scheduled && !isRetry) await (opts.notify ? opts.notify(counts, week.weekId) : defaultNotify(clinicId, counts, week.weekId)).catch(() => {});
    return { status, counts };
  } catch (e) {
    await ref.set({ status: "failed", lockAtMs: 0, failedAtMs: opts.nowMs }, { merge: true }).catch(() => {});
    throw e;
  }
}
