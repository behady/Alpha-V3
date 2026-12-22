import { NextResponse } from "next/server";
import { requireStaffPermission } from "@/lib/apiStaffAuth";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { adminDb } from "@/lib/firebaseAdmin";
import { ADS_SETTINGS_COLLECTION } from "@/lib/ads/scoresServer";
import { readSettingsBody } from "@/lib/ads/requests";
import { cleanSettings, modeChange } from "@/lib/ads/settings";
import { actorOf, writeHistory } from "@/lib/server/history";
import { reportServerError } from "@/lib/server/reportError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { clinicId, settings } — mode, managed campaigns, target, money caps and tuned values.
 * Autopilot is refused until the clinic has been in advisor for a week (`modeChange`); the advisor
 * clock (`advisorSince`) is set here, never taken from the request.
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

  const now = Date.now();
  const ref = adminDb().collection(ADS_SETTINGS_COLLECTION).doc(clinicId);
  let before: unknown = null;
  let settings: typeof body.settings;
  try {
    before = (await ref.get()).data() ?? null;
    const change = modeChange(before ? cleanSettings(before) : null, body.settings.mode, now);
    if (!change.ok) {
      return NextResponse.json({ ok: false, error: `Autopilot opens after a week in Advisor (${change.daysLeft} days left).`, reason: change.reason, daysLeft: change.daysLeft }, { status: 409 });
    }
    const { advisorSince: _client, ...rest } = body.settings;
    void _client;
    settings = { ...rest, updatedAt: now, ...(change.advisorSince !== null ? { advisorSince: change.advisorSince } : {}) };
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
