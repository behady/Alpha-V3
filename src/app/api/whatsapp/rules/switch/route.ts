import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { requireAdminUser } from "@/lib/apiStaffAuth";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { cleanBrief } from "@/lib/bot/brief";
import { recordThreadMessage } from "@/lib/bot/thread";
import { respondToPatientMessage } from "@/lib/bot/respond";
import { learningModel } from "@/lib/bot/learn/model";
import { missAudience } from "@/lib/bot/learn/notPatient";
import { cairoTodayKey } from "@/lib/bot/rules/activeOffers";
import { canUndoSwitch, draftFromOld, markReplay, type CoachingSplit } from "@/lib/bot/rules/migrateDraft";
import { draftRef, saveRules } from "@/lib/bot/rules/store";
import { cleanRules } from "@/lib/bot/rules/types";
import { loadClinicLayer } from "@/lib/botPro/proContext";
import type { BotFacts } from "@/types/whatsapp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * One clinic's switch to the Bot rules page, driven by the owner one step at a time:
 *   { clinicId, step: "draft" }               build the draft from the old five places
 *   { clinicId, step: "replay", offset? }     10 of 40 recent questions, old answer vs draft answer
 *   { clinicId, step: "approve" }             the draft becomes the rules; the clinic is switched
 *   { clinicId, step: "undo" }                back to the old settings, within 30 days
 * Nothing changes for patients until "approve"; the replay is a dry run that sends nothing.
 */

const REPLAY_CASES = 40;
const REPLAY_CHUNK = 10;
const SPLIT_SCHEMA = {
  type: "object",
  properties: {
    offers: { type: "array", items: { type: "object", properties: { text: { type: "string" }, price: { type: "string" } }, required: ["text"], additionalProperties: false } },
    alwaysDo: { type: "array", items: { type: "string" } },
    neverSay: { type: "array", items: { type: "string" } },
  },
  required: ["offers", "alwaysDo", "neverSay"],
  additionalProperties: false,
};

const clinicOf = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const whoOf = (a: { uid: string; name?: string | null }) => (a.name || "").trim() || a.uid;
const plainLines = (text: string) => text.split(/\n+/).map((s) => s.trim()).filter(Boolean);
const HANDOFF_KIND = /handoff|asked_for_human|gave_up|complaint|late_notice/;

/** The coaching box split into offers, always-do and never-say lines; without a model, all always-do. */
async function splitCoaching(text: string): Promise<CoachingSplit> {
  const model = learningModel();
  const fallback = { offers: [], alwaysDo: plainLines(text), neverSay: [] };
  if (!model) return fallback;
  try {
    const res = await model.generate(
      [
        "A dental clinic owner wrote these notes for the clinic's WhatsApp assistant. Sort every instruction into:",
        '"offers" (a running discount or package: its text, and its price if one is written),',
        '"neverSay" (an exact phrase the assistant must never say), and "alwaysDo" (every other instruction, one short line each).',
        "Keep the owner's own Egyptian Arabic words. Do not invent anything; drop greetings and notes to staff.",
        "",
        text.slice(0, 4000),
      ].join("\n"),
      SPLIT_SCHEMA
    );
    const j = (res.json || {}) as Partial<CoachingSplit>;
    return {
      offers: Array.isArray(j.offers) ? j.offers.filter((o) => o && typeof o.text === "string") : [],
      alwaysDo: Array.isArray(j.alwaysDo) ? j.alwaysDo.filter((s): s is string => typeof s === "string") : [],
      neverSay: Array.isArray(j.neverSay) ? j.neverSay.filter((s): s is string => typeof s === "string") : [],
    };
  } catch {
    return fallback;
  }
}

type ReplayCase = { question: string; oldReply: string; oldHandoff: boolean };

/** Recent real patient questions with the answer the bot actually gave. */
async function replayCases(clinicId: string): Promise<ReplayCase[]> {
  const convos = await adminClinicCollection(clinicId, "whatsapp_conversations").orderBy("lastMessageAt", "desc").limit(150).get();
  const cases: ReplayCase[] = [];
  for (const c of convos.docs) {
    if (cases.length >= REPLAY_CASES) break;
    if (c.id.startsWith("play_")) continue;
    const msgs = (await c.ref.collection("messages").orderBy("at", "asc").limit(20).get()).docs.map((m) => m.data() || {});
    for (let i = 0; i < msgs.length - 1; i++) {
      const q = String(msgs[i].text || "").trim();
      const next = msgs[i + 1];
      if (msgs[i].author !== "patient" || !q || msgs[i].media || next.author !== "bot") continue;
      if (missAudience(q)) break;
      cases.push({ question: q.slice(0, 500), oldReply: String(next.text || "").slice(0, 1000), oldHandoff: HANDOFF_KIND.test(String(next.kind || "")) });
      break;
    }
  }
  return cases;
}

async function dropPlayChat(clinicId: string, chatId: string) {
  const ref = adminClinicDoc(clinicId, "whatsapp_conversations", chatId);
  const msgs = await ref.collection("messages").get();
  await Promise.all(msgs.docs.map((d) => d.ref.delete()));
  await ref.delete().catch(() => {});
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { clinicId?: unknown; step?: unknown; offset?: unknown };
  const clinicId = clinicOf(body.clinicId);
  if (!clinicId) return NextResponse.json({ ok: false, error: "clinicId is required." }, { status: 400 });
  const authz = await requireAdminUser(request, clinicId);
  if (!authz.ok) return authz.response;
  const by = whoOf(authz);
  const settingsRef = adminClinicDoc(clinicId, "settings", "whatsapp");
  const nowMs = Date.now();

  if (body.step === "draft") {
    const s = (await settingsRef.get()).data() || {};
    const draft = await draftFromOld(
      {
        facts: (s.botFacts && typeof s.botFacts === "object" ? s.botFacts : {}) as BotFacts,
        brief: cleanBrief(s.botBrief),
        coaching: typeof s.botCoaching === "string" ? s.botCoaching : "",
        layer: await loadClinicLayer(clinicId, "live"),
      },
      splitCoaching,
      cairoTodayKey()
    );
    await draftRef(clinicId).set({ ...draft, by, createdAtMs: nowMs, replayCases: FieldValue.delete() }, { merge: true });
    return NextResponse.json({ ok: true, ...draft });
  }

  if (body.step === "replay") {
    const draftSnap = await draftRef(clinicId).get();
    if (!draftSnap.exists) return NextResponse.json({ ok: false, error: "Build the draft first." }, { status: 409 });
    const offset = typeof body.offset === "number" && body.offset > 0 ? Math.floor(body.offset) : 0;
    let cases = (draftSnap.data()?.replayCases as ReplayCase[] | undefined) ?? null;
    if (!cases || offset === 0) {
      cases = await replayCases(clinicId);
      await draftRef(clinicId).set({ replayCases: cases }, { merge: true });
    }
    const rows = [];
    for (const [i, c] of cases.slice(offset, offset + REPLAY_CHUNK).entries()) {
      const chatId = `play_switch_${nowMs}_${offset + i}`;
      try {
        await recordThreadMessage(clinicId, chatId, { direction: "in", author: "patient", text: c.question, channel: "meta" }).catch(() => {});
        const out = await respondToPatientMessage({ clinicId, chatId, phone: "+201000000000", text: c.question, dryRun: true, rulesDraft: true });
        const newReply = out.status === "replied" ? { text: out.text, handoff: out.handoff } : { text: "", handoff: out.status === "handoff_only" };
        rows.push({ question: c.question, oldReply: c.oldReply, newReply: newReply.text, newKind: out.status === "skipped" ? "none" : newReply.handoff ? "handoff" : "answer", mark: markReplay({ text: c.oldReply, handoff: c.oldHandoff }, newReply) });
      } catch {
        rows.push({ question: c.question, oldReply: c.oldReply, newReply: "", newKind: "none", mark: "check" as const });
      } finally {
        await dropPlayChat(clinicId, chatId).catch(() => {});
      }
    }
    const next = offset + REPLAY_CHUNK < cases.length ? offset + REPLAY_CHUNK : null;
    return NextResponse.json({ ok: true, rows, next, total: cases.length });
  }

  if (body.step === "approve") {
    const draftSnap = await draftRef(clinicId).get();
    const raw = draftSnap.data()?.rules;
    if (!draftSnap.exists || !raw) return NextResponse.json({ ok: false, error: "Build the draft first." }, { status: 409 });
    const saved = await saveRules(clinicId, cleanRules(raw).rules, by);
    await settingsRef.set({ botRulesLive: true, botRulesSwitchedAtMs: nowMs, botRulesSwitchedBy: by }, { merge: true });
    return NextResponse.json({ ok: true, live: true, version: saved.version });
  }

  if (body.step === "undo") {
    const s = (await settingsRef.get()).data() || {};
    if (!canUndoSwitch(typeof s.botRulesSwitchedAtMs === "number" ? s.botRulesSwitchedAtMs : undefined, nowMs)) {
      return NextResponse.json({ ok: false, error: "Going back is possible for 30 days after the switch." }, { status: 409 });
    }
    await settingsRef.set({ botRulesLive: false, botRulesUndoneAtMs: nowMs, botRulesUndoneBy: by }, { merge: true });
    return NextResponse.json({ ok: true, live: false });
  }

  return NextResponse.json({ ok: false, error: "step must be draft, replay, approve or undo." }, { status: 400 });
}
