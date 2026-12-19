import { NextResponse } from "next/server";
import { requireStaffPermission } from "@/lib/apiStaffAuth";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { adminDb } from "@/lib/firebaseAdmin";
import { AD_LABELS_COLLECTION } from "@/lib/ads/scoresServer";
import { readLabelsBody } from "@/lib/ads/requests";
import { actorOf, writeHistory } from "@/lib/server/history";
import { reportServerError } from "@/lib/server/reportError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST { clinicId, adId, labels } — what kind of ad this is (idea, format, who is on screen…). */
export async function POST(request: Request) {
  const body = readLabelsBody(await request.json().catch(() => null));
  if (!body.ok) return NextResponse.json(body, { status: 400 });
  const { clinicId, adId, labels } = body;

  const authz = await requireStaffPermission(request, clinicId, "marketing.ads");
  if (!authz.ok) return authz.response;
  if (!(await clinicHasFeature(clinicId, "marketingText"))) {
    return NextResponse.json({ ok: false, error: "Marketing is not part of this clinic's subscription.", reason: "feature_locked" }, { status: 403 });
  }

  const docId = `${clinicId}__${adId}`;
  try {
    // Replaced whole (not merged): a label the user cleared must go.
    await adminDb().collection(AD_LABELS_COLLECTION).doc(docId).set({ clinicId, adId, ...labels, updatedAt: Date.now(), updatedBy: authz.uid });
  } catch (error) {
    reportServerError("[Ads] labels save failed", error, { clinicId });
    return NextResponse.json({ ok: false, error: "Could not save the labels" }, { status: 500 });
  }
  await writeHistory({
    clinicId, kind: "change", action: "update", area: "ad_labels", collection: AD_LABELS_COLLECTION, docId,
    label: adId, by: actorOf(authz), via: "marketing/ads/labels", source: "server",
    changes: [{ field: "labels", from: null, to: labels }],
  });
  return NextResponse.json({ ok: true, labels });
}
