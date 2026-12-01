import { NextResponse } from "next/server";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { requireStaffPermission } from "@/lib/apiStaffAuth";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { adminDb } from "@/lib/firebaseAdmin";
import { patientTreatmentRows } from "@/lib/marketing/patientTreatments";
import { reportServerError } from "@/lib/server/reportError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET ?clinicId=&patientId= — the treatment drop-down under a patient an ad brought: every
 * treatment with its date, tooth, dentist, price, paid and remaining (patientTreatments.ts).
 * Same door as the analysis itself: the Owner, Admins and whoever holds `marketing.analysis`.
 */

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const clinicId = params.get("clinicId")?.trim() || "";
  const patientId = params.get("patientId")?.trim() || "";
  if (!clinicId || !patientId || patientId.includes("/")) {
    return NextResponse.json({ ok: false, error: "clinicId and patientId are required" }, { status: 400 });
  }

  // A read: a clinic whose subscription lapsed still sees its own numbers.
  const authz = await requireStaffPermission(request, clinicId, "marketing.analysis", { allowInactive: true });
  if (!authz.ok) return authz.response;
  if (!(await clinicHasFeature(clinicId, "marketingText"))) {
    return NextResponse.json(
      { ok: false, error: "Marketing analysis is not part of this clinic's subscription.", reason: "feature_locked" },
      { status: 403 },
    );
  }

  try {
    // Existence only: none of the patient's fields are read.
    const [patient] = await adminDb().getAll(adminClinicDoc(clinicId, "patients", patientId), { fieldMask: [] });
    if (!patient.exists) return NextResponse.json({ ok: false, error: "Patient not found" }, { status: 404 });

    const ledger = await adminClinicCollection(clinicId, "ledger")
      .where("patientId", "==", patientId)
      .select("type", "status", "date", "description", "cost", "amount", "paid", "procedureId", "serviceName", "doctorName")
      .get();
    const rows = patientTreatmentRows(ledger.docs.map((doc) => ({ ...doc.data(), id: doc.id })));
    return NextResponse.json({ ok: true, rows });
  } catch (error) {
    reportServerError("[MarketingAnalysis] treatments failed", error, { clinicId });
    return NextResponse.json({ ok: false, error: "Could not load the treatments" }, { status: 500 });
  }
}
