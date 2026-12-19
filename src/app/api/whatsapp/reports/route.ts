import { NextResponse } from "next/server";
import { requireAdminUser } from "@/lib/apiStaffAuth";
import { adminClinicDoc } from "@/lib/adminClinicDb";
import { adminDb } from "@/lib/firebaseAdmin";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { learningModel, learningModelName } from "@/lib/bot/learn/model";
import { buildWeeklyReport } from "@/lib/whatsappReport/build.server";
import { cairoDay, weekOf } from "@/lib/whatsappReport/week";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * "Make it now" on the WhatsApp Reports tab: builds this week so far, for an admin, once a day per
 * clinic. The Saturday run later replaces it with the full week.
 */
export async function POST(request: Request) {
  const clinicId = new URL(request.url).searchParams.get("clinicId")?.trim() || "";
  if (!clinicId) return NextResponse.json({ ok: false, error: "clinicId is required" }, { status: 400 });
  const staff = await requireAdminUser(request, clinicId);
  if (!staff.ok) return staff.response;
  if (!(await clinicHasFeature(clinicId, "whatsappIntegration"))) {
    return NextResponse.json({ ok: false, error: "WhatsApp is not part of this clinic's plan." }, { status: 403 });
  }

  const now = Date.now();
  const today = cairoDay(now);
  const stateRef = adminClinicDoc(clinicId, "whatsapp_reports", "state");
  const allowed = await adminDb().runTransaction(async (tx) => {
    const last = (await tx.get(stateRef)).data()?.lastManualDay;
    if (last === today) return false;
    tx.set(stateRef, { lastManualDay: today, lastManualBy: staff.uid }, { merge: true });
    return true;
  });
  if (!allowed) return NextResponse.json({ ok: false, error: "اتعمل النهارده خلاص. جرّب بكرة." }, { status: 429 });

  const week = weekOf(now);
  const result = await buildWeeklyReport(clinicId, week, learningModel(), learningModelName(), {
    nowMs: now,
    partial: true,
    scheduled: false,
    force: true,
  });
  if (result.status === "locked") return NextResponse.json({ ok: false, error: "التقرير بيتعمل دلوقتي. استنى دقايق." }, { status: 409 });
  return NextResponse.json({ ok: true, status: result.status, weekId: week.weekId });
}
