import { NextResponse } from "next/server";
import { requireStaffPermission } from "@/lib/apiStaffAuth";
import { adminClinicDoc } from "@/lib/adminClinicDb";
import { ALL_BRANCHES } from "@/lib/branchAccess";
import { LOCATIONS_DOC, parseClinicBranches } from "@/lib/clinicLocations";
import { listHoldsPermission } from "@/config/permissionsCatalog";
import { isFullAccessRole } from "@/lib/permissions";
import { allowedFor, assertBranchAllowed } from "@/lib/server/branchAccess";
import { loadRecallList } from "@/lib/recalls/recallList.server";
import { reportServerError } from "@/lib/server/reportError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Reads up to 4000 documents from each of six collections. */
export const maxDuration = 60;

/**
 * The Recalls work-list: GET `?clinicId&branchId`.
 *
 * Who: anyone in the clinic who may see patients (`access.patients`; Owner / Admin always). The
 * money group is built only for people who may see money (full-access roles or `access.finance`);
 * for everyone else the `owes` key is not in the answer at all, and `includesMoney` is false.
 *
 * Branch: a real branch id is checked like the money routes (assertBranchAllowed). No branch, or
 * "All branches" (`__all__`), is every branch, for those who may see every branch: admins, and a
 * person whose allowed branches are all of the clinic's. A clinic with no branches is all of it.
 *
 * Read-only, so a lapsed clinic may still read it, as the rules allow.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const clinicId = url.searchParams.get("clinicId")?.trim() || "";

  const authz = await requireStaffPermission(request, clinicId || undefined, "access.patients", { allowInactive: true });
  if (!authz.ok) return authz.response;
  if (!clinicId || clinicId.includes("/")) {
    return NextResponse.json({ ok: false, error: "clinicId is required" }, { status: 400 });
  }

  const wanted = url.searchParams.get("branchId")?.trim() || "";
  let branchId = "";
  if (wanted && wanted !== ALL_BRANCHES) {
    const branch = await assertBranchAllowed({ clinicId, uid: authz.uid, role: authz.role, branchId: wanted });
    if (!branch.ok) return branch.response;
    branchId = branch.branchId ?? "";
  } else if (!isFullAccessRole(authz.role)) {
    const locations = await adminClinicDoc(clinicId, "settings", LOCATIONS_DOC).get();
    const branches = parseClinicBranches(locations.exists ? locations.data() : null);
    if (branches.length > 0 && (await allowedFor(clinicId, authz.uid, branches)).length < branches.length) {
      return NextResponse.json(
        { ok: false, error: "Choose one of your branches. / اختار فرع من فروعك.", code: "branch_forbidden" },
        { status: 403 },
      );
    }
  }

  const includesMoney = isFullAccessRole(authz.role) || listHoldsPermission(authz.permissions, "access.finance");

  try {
    const list = await loadRecallList({ clinicId, branchId, includeMoney: includesMoney });
    // Without money access the group is not sent at all, not merely empty.
    const groups: Record<string, unknown> = { ...list.groups };
    const counts: Record<string, number> = { ...list.counts };
    if (!includesMoney) {
      delete groups.owes;
      delete counts.owes;
    }
    return NextResponse.json({
      ok: true,
      groups,
      counts,
      months: list.months,
      truncated: list.truncated,
      includesMoney,
      branchId,
    });
  } catch (e) {
    reportServerError("[Recalls] list failed", e);
    return NextResponse.json({ ok: false, error: "Could not load the recalls list" }, { status: 500 });
  }
}
