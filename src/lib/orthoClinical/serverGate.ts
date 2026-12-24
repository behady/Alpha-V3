/**
 * Who may open and who may change an ortho clinical case. One door for the three routes
 * (cases, tracing, organising the note), so they cannot drift apart.
 *
 * Reading: the people who see the clinical side of a patient's file. Changing: those people, when
 * they also hold `clinical.edit`. Both only in a clinic that has the Ortho add-on switched on.
 */

import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/apiStaffAuth";
import { resolveUserClinicId } from "@/lib/adminClinicDb";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { CLINIC_INACTIVE_CODE } from "@/lib/clinicStatus";
import { holdsPermission, isFullAccessRole } from "@/lib/permissions";

export type OrthoClinicalGate =
  | { ok: true; uid: string; name: string; role: string; clinicId: string }
  | { ok: false; response: Response };

function refusal(status: number, reason: string, error: string, extra: Record<string, unknown> = {}) {
  return { ok: false as const, response: NextResponse.json({ ok: false, reason, error, ...extra }, { status }) };
}

/**
 * The sign-in check answers in English only and without a `reason`. The page shows these sentences
 * to a dentist, so they are restated here in both languages, keeping the status and (for a lapsed
 * clinic) the machine code the rest of the app already knows.
 */
async function restate(response: Response) {
  if (response.status === 401) {
    return refusal(401, "signed_out", "You are signed out. Sign in and try again. / تم تسجيل خروجك. سجّل الدخول وجرّب تاني.");
  }
  let body: Record<string, unknown> = {};
  try {
    body = await response.clone().json();
  } catch {
    // No readable body: the status alone decides.
  }
  if (body.reason === CLINIC_INACTIVE_CODE) {
    return refusal(
      response.status,
      CLINIC_INACTIVE_CODE,
      body.clinicStatus === "suspended"
        ? "This clinic is suspended. Records stay readable, but changes are paused until it is reactivated. / العيادة موقوفة. تقدر تشوف البيانات، بس التعديل واقف لحد ما تتفعّل تاني."
        : "This clinic's subscription has ended. Records stay readable, but changes are paused until it is renewed. / اشتراك العيادة انتهى. تقدر تشوف البيانات، بس التعديل واقف لحد التجديد.",
      body.clinicStatus !== undefined ? { clinicStatus: body.clinicStatus } : {},
    );
  }
  return refusal(response.status, "forbidden", "You do not have access to this clinic. / مالكش صلاحية على العيادة دي.");
}

export async function requireOrthoClinical(
  request: Request,
  requestedClinicId: string,
  mode: "read" | "write",
): Promise<OrthoClinicalGate> {
  const requested = typeof requestedClinicId === "string" ? requestedClinicId.trim() : "";

  // A clinic that stopped paying keeps reading its own records (as the database rules allow), so
  // only a change is refused for a lapsed clinic.
  const authz = await requireStaffUser(request, requested || undefined, mode === "read" ? { allowInactive: true } : undefined);
  if (!authz.ok) return restate(authz.response);

  let clinicId: string;
  try {
    clinicId = await resolveUserClinicId(authz.uid, requested || null);
  } catch {
    return refusal(403, "forbidden", "You do not have access to this clinic. / مالكش صلاحية على العيادة دي.");
  }

  const mayRead = isFullAccessRole(authz.role) || authz.role === "Dentist" || authz.permissions.includes("access.clinical");
  if (!mayRead) {
    return refusal(403, "forbidden", "You do not have access to patients' clinical records. / مالكش صلاحية على السجل الطبي للمرضى.");
  }
  if (mode === "write" && !holdsPermission(authz.role, authz.permissions, "clinical.edit")) {
    return refusal(403, "no_permission", "You can view this case but not change it. / تقدر تشوف الحالة بس ماتقدرش تعدّل فيها.");
  }

  if (!(await clinicHasFeature(clinicId, "orthoPlans"))) {
    return refusal(403, "MODULE_OFF", "Ortho is not switched on for this clinic. / التقويم مش متفعّل للعيادة دي.");
  }

  return { ok: true, uid: authz.uid, name: authz.name, role: authz.role, clinicId };
}
