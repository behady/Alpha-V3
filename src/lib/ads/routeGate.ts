import { NextResponse } from "next/server";
import { requireStaffPermission } from "@/lib/apiStaffAuth";
import { clinicHasFeature } from "@/lib/clinicFeatures";

/** The ads API's door: `marketing.ads` (Owner/Admin always) and the marketing add-on. */
export async function adsGate(request: Request, clinicId: string) {
  const authz = await requireStaffPermission(request, clinicId, "marketing.ads");
  if (!authz.ok) return { ok: false as const, response: authz.response };
  if (!(await clinicHasFeature(clinicId, "marketingText"))) {
    return { ok: false as const, response: NextResponse.json({ ok: false, error: "Marketing is not part of this clinic's subscription.", reason: "feature_locked" }, { status: 403 }) };
  }
  return { ok: true as const, authz };
}

export const bodyOf = async (request: Request): Promise<Record<string, unknown>> => {
  const b = await request.json().catch(() => null);
  return b && typeof b === "object" ? (b as Record<string, unknown>) : {};
};
export const strOf = (v: unknown) => (typeof v === "string" ? v.trim() : "");
export const idsOf = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && /^m\d{1,3}$/.test(x)).slice(0, 50) : []);
