import { NextResponse } from "next/server";
import { requireStaffPermission } from "@/lib/apiStaffAuth";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { fetchStructure } from "@/lib/ads/metaAdsServer";
import { reportServerError } from "@/lib/server/reportError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET ?clinicId= — the ad account's campaigns, for "which campaigns may the system manage". Read only. */
export async function GET(request: Request) {
  const clinicId = new URL(request.url).searchParams.get("clinicId")?.trim() || "";
  if (!clinicId) return NextResponse.json({ ok: false, error: "clinicId is required" }, { status: 400 });
  const authz = await requireStaffPermission(request, clinicId, "marketing.ads");
  if (!authz.ok) return authz.response;
  if (!(await clinicHasFeature(clinicId, "marketingText"))) {
    return NextResponse.json({ ok: false, error: "Marketing is not part of this clinic's subscription.", reason: "feature_locked" }, { status: 403 });
  }
  try {
    const campaigns = await fetchStructure(clinicId);
    return NextResponse.json({
      ok: true,
      campaigns: campaigns.map((c) => ({ id: c.id, name: c.name, status: c.effectiveStatus || c.status, objective: c.objective, adsets: c.adsets.length })),
    });
  } catch (error) {
    reportServerError("[Ads] structure read failed", error, { clinicId });
    return NextResponse.json({ ok: false, error: "Could not read the campaigns from Meta" }, { status: 502 });
  }
}
