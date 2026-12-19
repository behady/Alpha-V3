import { NextResponse } from "next/server";
import { requireStaffPermission } from "@/lib/apiStaffAuth";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { adminDb } from "@/lib/firebaseAdmin";
import { cleanLabels, type AdLabels } from "@/lib/ads/labels";
import { cleanSettings } from "@/lib/ads/settings";
import { ADS_SETTINGS_COLLECTION, loadClinicScores, loadLabelDocs } from "@/lib/ads/scoresServer";
import { reportServerError } from "@/lib/server/reportError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET ?clinicId= — Marketing → Ads: the newest nightly scores, the clinic's ads settings and its
 * ad labels. Read-only; nothing here talks to Meta.
 */
export async function GET(request: Request) {
  const clinicId = new URL(request.url).searchParams.get("clinicId")?.trim() || "";
  if (!clinicId) return NextResponse.json({ ok: false, error: "clinicId is required" }, { status: 400 });

  const authz = await requireStaffPermission(request, clinicId, "marketing.ads");
  if (!authz.ok) return authz.response;
  if (!(await clinicHasFeature(clinicId, "marketingText"))) {
    return NextResponse.json({ ok: false, error: "Marketing is not part of this clinic's subscription.", reason: "feature_locked" }, { status: 403 });
  }

  try {
    const db = adminDb();
    const [accounts, settingsSnap, labelDocs, scores] = await Promise.all([
      db.collection("meta_ad_accounts").where("clinicId", "==", clinicId).select("enabled").get(),
      db.collection(ADS_SETTINGS_COLLECTION).doc(clinicId).get(),
      loadLabelDocs(clinicId),
      loadClinicScores(clinicId),
    ]);
    const prefix = `${clinicId}__`;
    const labels: Record<string, AdLabels> = {};
    for (const d of labelDocs) labels[d.id.slice(prefix.length)] = cleanLabels(d.data);
    return NextResponse.json({
      ok: true,
      connected: accounts.docs.some((d) => d.data().enabled === true),
      scores,
      settings: cleanSettings(settingsSnap.data()),
      labels,
    });
  } catch (error) {
    reportServerError("[Ads] read failed", error, { clinicId });
    return NextResponse.json({ ok: false, error: "Could not load the ads" }, { status: 500 });
  }
}
