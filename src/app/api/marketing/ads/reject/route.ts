import { NextResponse } from "next/server";
import { rejectMoves } from "@/lib/ads/applyServer";
import { adsGate, bodyOf, idsOf, strOf } from "@/lib/ads/routeGate";
import { reportServerError } from "@/lib/server/reportError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST { clinicId, day, moveIds } — say no to suggestions. Nothing changes on Meta. */
export async function POST(request: Request) {
  const b = await bodyOf(request);
  const clinicId = strOf(b.clinicId);
  const day = strOf(b.day);
  const moveIds = idsOf(b.moveIds);
  if (!clinicId || !/^\d{4}-\d{2}-\d{2}$/.test(day) || moveIds.length === 0) {
    return NextResponse.json({ ok: false, error: "clinicId, day and moveIds are required" }, { status: 400 });
  }
  const gate = await adsGate(request, clinicId);
  if (!gate.ok) return gate.response;
  try {
    const rejected = await rejectMoves(clinicId, day, moveIds, { uid: gate.authz.uid, name: gate.authz.name ?? null }, Date.now());
    return NextResponse.json({ ok: true, rejected });
  } catch (error) {
    reportServerError("[Ads] reject failed", error, { clinicId });
    return NextResponse.json({ ok: false, error: "Could not save" }, { status: 500 });
  }
}
