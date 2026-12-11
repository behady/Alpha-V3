import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminClinicDoc } from "@/lib/adminClinicDb";
import { requireAdminUser } from "@/lib/apiStaffAuth";
import { actorOf, writeHistory } from "@/lib/server/history";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { rebuildClinic } from "@/lib/marketing/analysisServer";
import { reportServerError } from "@/lib/server/reportError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** The save is instant; the 12-month rebuild after it is what can take a while. */
export const maxDuration = 300;

/**
 * PUT { clinicId, currencyRate } — the EGP rate for an ad account in another currency (1 USD = 50
 * EGP → 50), set by the Owner or an Admin from the warning on the Analysis tab. Stored in
 * `clinics/{id}/settings/marketing_analysis.currencyRate`.
 *
 * Then the clinic's last 12 month summaries are rebuilt with it before answering, so the page's
 * "set the rate" warning clears on the next read instead of tomorrow. Numbers only: the AI advice
 * is left for the nightly job (it costs money and has its own once-a-day button). A rebuild that
 * fails still leaves the rate saved — the nightly job applies it — and answers `rebuilt: false`.
 */

const MONTHS = 12;

export async function PUT(request: Request) {
  const body = (await request.json().catch(() => null)) as { clinicId?: unknown; currencyRate?: unknown } | null;
  const clinicId = typeof body?.clinicId === "string" ? body.clinicId.trim() : "";
  const rate = body?.currencyRate;
  if (!clinicId) {
    return NextResponse.json({ ok: false, error: "clinicId is required" }, { status: 400 });
  }
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
    return NextResponse.json({ ok: false, error: "currencyRate must be a number above 0" }, { status: 400 });
  }

  const authz = await requireAdminUser(request, clinicId);
  if (!authz.ok) return authz.response;
  if (!(await clinicHasFeature(clinicId, "marketingText"))) {
    return NextResponse.json(
      { ok: false, error: "Marketing analysis is not part of this clinic's subscription.", reason: "feature_locked" },
      { status: 403 },
    );
  }

  try {
    await adminClinicDoc(clinicId, "settings", "marketing_analysis").set(
      { currencyRate: rate, updatedAt: FieldValue.serverTimestamp(), updatedBy: authz.uid },
      { merge: true },
    );
  } catch (error) {
    reportServerError("[MarketingAnalysis] currency rate save failed", error, { clinicId });
    return NextResponse.json({ ok: false, error: "Could not save the rate" }, { status: 500 });
  }

  await writeHistory({
    clinicId, kind: "change", action: "update", area: "marketing_rate", collection: "settings", docId: "marketing_analysis",
    label: null, by: actorOf(authz), via: "marketing/analysis/settings", source: "server",
    changes: [{ field: "currencyRate", from: null, to: rate }],
  });

  let rebuilt = true;
  try {
    await rebuildClinic(clinicId, { months: MONTHS, now: Date.now(), write: true });
  } catch (error) {
    rebuilt = false;
    reportServerError("[MarketingAnalysis] rebuild after the currency rate failed", error, { clinicId });
  }
  return NextResponse.json({ ok: true, currencyRate: rate, rebuilt });
}
