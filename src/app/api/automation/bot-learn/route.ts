import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/apiStaffAuth";
import { adminClinicDoc } from "@/lib/adminClinicDb";
import { forEachActiveClinic } from "@/lib/automation/forEachActiveClinic";
import { learningModel, learningModelName } from "@/lib/bot/learn/model";
import { runLearningForClinic } from "@/lib/bot/learn/run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * The weekly learner (Saturdays 03:00 UTC) and the owner's "Read new chats" button.
 *
 * Cron: every active clinic that switched to the Bot rules page with its AI on. The button: one
 * clinic, by a staff member of it. Suggestions land as cards; nothing changes the bot until the
 * owner approves one — except slang, which he asked to be learned on its own.
 */

function isCronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  return (request.headers.get("authorization") || "") === `Bearer ${secret}`;
}

async function eligible(clinicId: string): Promise<boolean> {
  const d = ((await adminClinicDoc(clinicId, "settings", "whatsapp").get()).data() || {}) as Record<string, unknown>;
  return d.botRulesLive === true && (d.botAiEnabled === true || d.botMode === "ai_first");
}

export async function POST(request: Request) {
  const model = learningModel();
  const modelName = learningModelName();
  const clinicParam = new URL(request.url).searchParams.get("clinicId")?.trim() || "";

  if (isCronAuthorized(request)) {
    if (!model) return NextResponse.json({ ok: true, skipped: "no_api_key" });
    const clinics = await forEachActiveClinic(async (clinicId) => (
      (await eligible(clinicId)) ? runLearningForClinic(clinicId, model, modelName) : { ok: true as const, skipped: "not_switched" }
    ));
    return NextResponse.json({ ok: true, clinics: clinics.map((c) => ({ clinicId: c.clinicId, ran: c.ok, ...(c.result || {}) })) });
  }

  if (!clinicParam) return NextResponse.json({ ok: false, error: "clinicId is required" }, { status: 400 });
  const staff = await requireStaffUser(request, clinicParam);
  if (!staff.ok) return staff.response;
  if (!model) return NextResponse.json({ ok: false, error: "The learning model is not set up." }, { status: 503 });
  const result = await runLearningForClinic(clinicParam, model, modelName);
  if (!result.ok) return NextResponse.json({ ok: false, error: "Already reading chats. Try again in a few minutes." }, { status: 409 });
  return NextResponse.json(result);
}

/** Vercel cron calls GET. */
export const GET = POST;
