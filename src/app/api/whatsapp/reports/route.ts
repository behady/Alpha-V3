import { NextResponse } from "next/server";
import { requireAdminUser } from "@/lib/apiStaffAuth";
import { adminClinicDoc } from "@/lib/adminClinicDb";
import { adminDb } from "@/lib/firebaseAdmin";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { learningModel, learningModelName } from "@/lib/bot/learn/model";
import { buildWeeklyReport } from "@/lib/whatsappReport/build.server";
import { INSIGHT_MAX_TOKENS } from "@/lib/whatsappReport/insights";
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
  const claimed = await adminDb().runTransaction(async (tx) => {
    const data = (await tx.get(stateRef)).data();
    if (data?.lastManualDay === today) return null;
    tx.set(stateRef, { lastManualDay: today, lastManualBy: staff.uid }, { merge: true });
    return { previousDay: (data?.lastManualDay as string | undefined) ?? null };
  });
  if (!claimed) return NextResponse.json({ ok: false, error: "اتعمل النهارده خلاص. جرّب بكرة." }, { status: 429 });
  // A press that built nothing (week already being built, or the build broke) gives the day back.
  const giveDayBack = () => stateRef.set({ lastManualDay: claimed.previousDay }, { merge: true }).catch(() => {});

  const week = weekOf(now);
  let result: Awaited<ReturnType<typeof buildWeeklyReport>>;
  try {
    result = await buildWeeklyReport(clinicId, week, learningModel(process.env, { maxTokens: INSIGHT_MAX_TOKENS }), learningModelName(), {
      nowMs: now,
      partial: true,
      scheduled: false,
      force: true,
    });
  } catch (e) {
    console.error("[whatsappReport] manual build failed", clinicId, e instanceof Error ? e.message : e);
    await giveDayBack();
    return NextResponse.json({ ok: false, error: "معرفناش نعمل التقرير دلوقتي. جرّب تاني." }, { status: 500 });
  }
  if (result.status === "locked") {
    await giveDayBack();
    return NextResponse.json({ ok: false, error: "التقرير بيتعمل دلوقتي. استنى دقايق." }, { status: 409 });
  }
  return NextResponse.json({ ok: true, status: result.status, weekId: week.weekId });
}
