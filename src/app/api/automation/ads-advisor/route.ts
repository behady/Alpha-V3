import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/apiStaffAuth";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { runMorning } from "@/lib/ads/autopilotServer";
import { ADS_SETTINGS_COLLECTION } from "@/lib/ads/scoresServer";
import { adminDb } from "@/lib/firebaseAdmin";
import { reportServerError } from "@/lib/server/reportError";
import { usageDay } from "@/lib/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Morning (~03:10 Cairo, an hour after the scores): the morning run for every clinic in "advisor"
 * (suggestions only; nothing changes until a person approves) or "autopilot" (the guarded moves are
 * applied by themselves and the owner gets a note).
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
    const today = usageDay(new Date(now));
    const only = new URL(request.url).searchParams.get("clinicId")?.trim();
    const ids = only
      ? [only]
      : (await adminDb().collection(ADS_SETTINGS_COLLECTION).where("mode", "in", ["advisor", "autopilot"]).select().get()).docs.map((d) => d.id);
    const clinics: Array<{ clinicId: string; outcome?: string; error?: string }> = [];
    for (const clinicId of ids) {
      try {
        if (!(await clinicHasFeature(clinicId, "marketingText"))) {
          clinics.push({ clinicId, outcome: "feature_locked" });
          continue;
        }
        clinics.push({ clinicId, outcome: String(await runMorning(clinicId, today, now)) });
      } catch (error) {
        clinics.push({ clinicId, error: error instanceof Error ? error.message : "failed" });
      }
    }
    return NextResponse.json({ ok: true, clinics });
  } catch (error) {
    reportServerError("Ads advisor cron failed:", error);
    return NextResponse.json({ ok: false, error: "Ads advisor failed" }, { status: 500 });
  }
}
