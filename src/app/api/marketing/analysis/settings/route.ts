import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminClinicDoc } from "@/lib/adminClinicDb";
import { requireAdminUser } from "@/lib/apiStaffAuth";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { reportServerError } from "@/lib/server/reportError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PUT { clinicId, currencyRate } — the EGP rate for an ad account in another currency (1 USD = 50
 * EGP → 50), set by the Owner or an Admin from the warning on the Analysis tab. Stored in
 * `clinics/{id}/settings/marketing_analysis.currencyRate`; the next rebuild converts the spend with it.
 */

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
    return NextResponse.json({ ok: true, currencyRate: rate });
  } catch (error) {
    reportServerError("[MarketingAnalysis] currency rate save failed", error, { clinicId });
    return NextResponse.json({ ok: false, error: "Could not save the rate" }, { status: 500 });
  }
}
