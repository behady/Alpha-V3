import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { requireAdminUser, requireStaffUser } from "@/lib/apiStaffAuth";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { applyCard, type CardDoc } from "@/lib/bot/rules/approve";
import { loadRules, saveRules } from "@/lib/bot/rules/store";
import { cleanRules } from "@/lib/bot/rules/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The learner's suggestion cards.
 *   GET  ?clinicId    the open cards, newest first
 *   POST { clinicId, id, decision: "approve" | "reject", text?, replaceLine?, answer? }
 * Approving writes through saveRules (so it is a version, and can be undone); a full box answers
 * 409 { full, box, lines } so the page can ask which line to replace. A rejected card's fingerprint
 * (its id) stays, so the learner never offers it again.
 */

const OPEN_SHOWN = 20;
const clinicOf = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const whoOf = (a: { uid: string; name?: string | null }) => (a.name || "").trim() || a.uid;

export async function GET(request: Request) {
  const clinicId = clinicOf(new URL(request.url).searchParams.get("clinicId"));
  if (!clinicId) return NextResponse.json({ ok: false, error: "clinicId is required." }, { status: 400 });
  const authz = await requireStaffUser(request, clinicId);
  if (!authz.ok) return authz.response;
  const snap = await adminClinicCollection(clinicId, "bot_suggestions").where("status", "==", "open").limit(100).get();
  const cards = snap.docs
    .map((d) => {
      const c: Record<string, unknown> = { id: d.id, ...d.data() };
      delete c.createdAt; // a server Timestamp; createdAtMs carries the time
      return c;
    })
    .sort((a, b) => (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0))
    .slice(0, OPEN_SHOWN);
  return NextResponse.json({ ok: true, cards });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const clinicId = clinicOf(body.clinicId);
  const id = clinicOf(body.id);
  if (!clinicId || !id) return NextResponse.json({ ok: false, error: "clinicId and id are required." }, { status: 400 });
  const authz = await requireAdminUser(request, clinicId);
  if (!authz.ok) return authz.response;
  const by = whoOf(authz);

  const ref = adminClinicDoc(clinicId, "bot_suggestions", id);
  const snap = await ref.get();
  if (!snap.exists) return NextResponse.json({ ok: false, error: "That suggestion is gone." }, { status: 404 });
  const card = snap.data() as CardDoc & { status?: string };
  if (card.status !== "open") return NextResponse.json({ ok: false, error: "That suggestion was already decided." }, { status: 409 });
  const decided = { decidedAtMs: Date.now(), decidedBy: by, decidedAt: FieldValue.serverTimestamp() };

  if (body.decision === "reject") {
    await ref.set({ status: "rejected", ...decided }, { merge: true });
    return NextResponse.json({ ok: true, status: "rejected" });
  }
  if (body.decision !== "approve") return NextResponse.json({ ok: false, error: "decision must be approve or reject." }, { status: 400 });

  const current = (await loadRules(clinicId)) ?? cleanRules({}).rules;
  const applied = applyCard(current, card, {
    text: typeof body.text === "string" ? body.text : undefined,
    replaceLine: typeof body.replaceLine === "string" ? body.replaceLine : undefined,
    answer: typeof body.answer === "string" ? body.answer : undefined,
  });
  if (!applied.ok) {
    return NextResponse.json({ ...applied, ok: false }, { status: applied.status });
  }
  let version: number | null = null;
  if (applied.rules) version = (await saveRules(clinicId, applied.rules, by)).version;
  if (applied.fact) {
    const settingsRef = adminClinicDoc(clinicId, "settings", "whatsapp");
    const facts = ((await settingsRef.get()).data()?.botFacts || {}) as Record<string, unknown>;
    const was = typeof facts[applied.fact.key] === "string" ? String(facts[applied.fact.key]).trim() : "";
    const now = was.includes(applied.fact.line) ? was : [was, applied.fact.line].filter(Boolean).join("\n");
    await settingsRef.set({ botFacts: { [applied.fact.key]: now } }, { merge: true });
  }
  const status = applied.edited ? "edited" : "approved";
  await ref.set({ status, ...decided, ...(applied.edited ? { finalText: String(body.text).trim() } : {}) }, { merge: true });
  return NextResponse.json({ ok: true, status, version });
}
