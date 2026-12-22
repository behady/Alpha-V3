import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/apiStaffAuth";
import { checkDailyCap } from "@/lib/ads/autopilotServer";
import { ADS_SETTINGS_COLLECTION } from "@/lib/ads/scoresServer";
import { adminDb } from "@/lib/firebaseAdmin";
import { reportServerError } from "@/lib/server/reportError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Every 30 minutes: the daily-cap safety for clinics in Autopilot. No AI — today's spend of the
 * managed campaigns against the daily cap; at or over it, they are paused until the next morning.
 * `?clinicId=` runs one clinic. One clinic's failure never stops the rest.
 */

function isCronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  return (request.headers.get("authorization") || "") === `Bearer ${secret}`;
}

export async function GET(request: Request) {
  try {
    if (!isCronAuthorized(request)) {
      const authz = await requireSuperAdmin(request);
      if (!authz.ok) return authz.response;
    }
    const now = Date.now();
    const only = new URL(request.url).searchParams.get("clinicId")?.trim();
    const ids = only
      ? [only]
      : (await adminDb().collection(ADS_SETTINGS_COLLECTION).where("mode", "==", "autopilot").select().get()).docs.map((d) => d.id);
    const clinics: Array<{ clinicId: string; result?: unknown; error?: string }> = [];
    for (const clinicId of ids) {
      try {
        clinics.push({ clinicId, result: await checkDailyCap(clinicId, now) });
      } catch (error) {
        reportServerError("[Ads] cap check failed", error, { clinicId });
        clinics.push({ clinicId, error: error instanceof Error ? error.message : "failed" });
      }
    }
    return NextResponse.json({ ok: true, clinics });
  } catch (error) {
    reportServerError("Ads cap cron failed:", error);
    return NextResponse.json({ ok: false, error: "Ads cap check failed" }, { status: 500 });
  }
}
