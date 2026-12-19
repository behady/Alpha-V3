import { NextResponse } from "next/server";
import { requireStaffPermission } from "@/lib/apiStaffAuth";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { adminDb } from "@/lib/firebaseAdmin";
import { ADS_SETTINGS_COLLECTION } from "@/lib/ads/scoresServer";
import { readSettingsBody } from "@/lib/ads/requests";
import { actorOf, writeHistory } from "@/lib/server/history";
import { reportServerError } from "@/lib/server/reportError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { clinicId, settings } — target cost per booking, the money caps and the tuned values.
 * Part 1 only measures: the mode is always stored as "off" and the caps are kept for later.
 */
export async function POST(request: Request) {
  const body = readSettingsBody(await request.json().catch(() => null));
  if (!body.ok) return NextResponse.json(body, { status: 400 });
  const { clinicId } = body;

  const authz = await requireStaffPermission(request, clinicId, "marketing.ads");
  if (!authz.ok) return authz.response;
  if (!(await clinicHasFeature(clinicId, "marketingText"))) {
    return NextResponse.json({ ok: false, error: "Marketing is not part of this clinic's subscription.", reason: "feature_locked" }, { status: 403 });
  }

  const settings = { ...body.settings, updatedAt: Date.now() };
  const ref = adminDb().collection(ADS_SETTINGS_COLLECTION).doc(clinicId);
  let before: unknown = null;
  try {
    before = (await ref.get()).data() ?? null;
    await ref.set({ ...settings, updatedBy: authz.uid });
  } catch (error) {
    reportServerError("[Ads] settings save failed", error, { clinicId });
    return NextResponse.json({ ok: false, error: "Could not save the settings" }, { status: 500 });
  }
  await writeHistory({
    clinicId, kind: "change", action: "update", area: "ads_settings", collection: ADS_SETTINGS_COLLECTION, docId: clinicId,
    label: null, by: actorOf(authz), via: "marketing/ads/settings", source: "server",
    changes: [{ field: "settings", from: before, to: settings }],
  });
  return NextResponse.json({ ok: true, settings });
}
