import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { logAiCreditUsage } from "@/lib/aiCreditLog";
import type { JsonModel } from "@/lib/botPro/onboarding/jsonModel";
import { loadRules } from "@/lib/bot/rules/store";
import { addLocalSlang, promoteShared } from "@/lib/bot/slang/store";
import type { ChatForProof } from "./cards";
import { runWeeklyLearning } from "./weekly";

/**
 * One clinic's learning run, on Firestore: a lock so two runs never overlap, the week since the
 * last run (or 7 days), cards to bot_suggestions, slang straight into the clinic's glossary (the
 * owner asked for slang to be learned without asking him), tags back onto bot_misses.
 */
export const LEARN_LOCK_MS = 10 * 60_000;
const WEEK_MS = 7 * 24 * 60 * 60_000;
const MAX_CONVERSATIONS = 300;
const MAX_CHATS = 60;
const MAX_MESSAGES = 40;

export const stateRef = (clinicId: string) => adminClinicDoc(clinicId, "bot_learning", "state");

export type LearnRunResult =
  | { ok: true; cards: number; slang: number; tagged: number }
  | { ok: false; reason: "locked" };

async function takeLock(clinicId: string, nowMs: number): Promise<{ sinceMs: number } | null> {
  const ref = stateRef(clinicId);
  return adminDb().runTransaction(async (tx) => {
    const d = (await tx.get(ref)).data() || {};
    if (typeof d.lockUntilMs === "number" && d.lockUntilMs > nowMs) return null;
    tx.set(ref, { lockUntilMs: nowMs + LEARN_LOCK_MS }, { merge: true });
    const last = typeof d.lastRunMs === "number" && d.lastRunMs > nowMs - WEEK_MS ? d.lastRunMs : nowMs - WEEK_MS;
    return { sinceMs: last };
  });
}

const authorOf = (a: unknown): "patient" | "staff" | "bot" | null => (a === "patient" ? "patient" : a === "staff" ? "staff" : a === "bot" ? "bot" : null);

async function readChats(clinicId: string, sinceMs: number): Promise<ChatForProof[]> {
  const snap = await adminClinicCollection(clinicId, "whatsapp_conversations").where("lastMessageAt", ">=", sinceMs).limit(MAX_CONVERSATIONS).get();
  const rows = snap.docs.filter((d) => !d.id.startsWith("play_")).slice(0, MAX_CHATS);
  const chats: ChatForProof[] = [];
  for (const d of rows) {
    const msgs = await d.ref.collection("messages").orderBy("at", "desc").limit(MAX_MESSAGES).get();
    const lines = msgs.docs
      .map((m) => m.data() || {})
      .reverse()
      .map((m) => ({ by: authorOf(m.author), text: String(m.text || "").replace(/\s+/g, " ").trim() }))
      .filter((l): l is { by: "patient" | "staff" | "bot"; text: string } => l.by !== null && l.text !== "");
    if (lines.some((l) => l.by === "patient")) chats.push({ chatId: d.id, lines });
  }
  return chats;
}

export async function runLearningForClinic(clinicId: string, model: JsonModel, modelName: string, nowMs = Date.now()): Promise<LearnRunResult> {
  const lock = await takeLock(clinicId, nowMs);
  if (!lock) return { ok: false, reason: "locked" };
  let calls = 0;
  const counted: JsonModel = {
    generate(prompt, schema) {
      calls += 1;
      return model.generate(prompt, schema);
    },
  };
  try {
    const suggestions = adminClinicCollection(clinicId, "bot_suggestions");
    const result = await runWeeklyLearning({
      model: counted,
      sinceMs: lock.sinceMs,
      read: {
        chats: (since) => readChats(clinicId, since),
        misses: async (since) => {
          const snap = await adminClinicCollection(clinicId, "bot_misses").where("atMs", ">=", since).limit(300).get();
          return snap.docs.map((d) => {
            const m = d.data() || {};
            return { id: d.id, text: String(m.text || ""), reason: String(m.reason || ""), ...(typeof m.audience === "string" ? { audience: m.audience } : {}) };
          });
        },
        // No owner thumbs-down store exists yet; the learner reads chats and misses.
        feedback: async () => [],
        rules: () => loadRules(clinicId),
        rejected: async () => new Set((await suggestions.where("status", "==", "rejected").limit(1000).get()).docs.map((d) => d.id)),
        open: async () => new Set((await suggestions.where("status", "==", "open").limit(200).get()).docs.map((d) => d.id)),
      },
      write: {
        cards: async (cards) => {
          const batch = adminDb().batch();
          for (const c of cards) batch.set(suggestions.doc(c.fingerprint), { ...c, status: "open", createdAtMs: nowMs, createdAt: FieldValue.serverTimestamp() });
          await batch.commit();
        },
        slang: async (entries) => {
          await addLocalSlang(clinicId, entries, nowMs);
          await promoteShared(entries.map((e) => ({ ...e, clinicId })), nowMs);
        },
        audience: async (tags) => {
          const batch = adminDb().batch();
          for (const t of tags) batch.set(adminClinicDoc(clinicId, "bot_misses", t.id), { audience: t.audience }, { merge: true });
          await batch.commit();
        },
      },
    });
    if (calls > 0) {
      await logAiCreditUsage({
        clinicId,
        feature: "bot_learning",
        credits: 0,
        detail: `${result.cards} cards, ${result.slang} words, ${result.tagged} tagged`,
        usage: { model: modelName, apiCalls: calls, inputTokens: result.usage.inTok, outputTokens: result.usage.outTok, thoughtTokens: 0, cachedTokens: 0 },
      }).catch(() => {});
    }
    await stateRef(clinicId).set({ lastRunMs: nowMs, lockUntilMs: 0, last: { cards: result.cards, slang: result.slang, tagged: result.tagged, atMs: nowMs } }, { merge: true });
    return { ok: true, cards: result.cards, slang: result.slang, tagged: result.tagged };
  } catch (e) {
    await stateRef(clinicId).set({ lockUntilMs: 0 }, { merge: true }).catch(() => {});
    throw e;
  }
}
