import { NextResponse } from "next/server";
import { undoAction } from "@/lib/ads/applyServer";
import { adsGate, bodyOf, strOf } from "@/lib/ads/routeGate";
import { actorOf, writeHistory } from "@/lib/server/history";
import { reportServerError } from "@/lib/server/reportError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** POST { clinicId, actionId } — put one change back on Meta, while Meta still shows what we set. */
export async function POST(request: Request) {
  const b = await bodyOf(request);
  const clinicId = strOf(b.clinicId);
  const actionId = strOf(b.actionId);
  if (!clinicId || !actionId) return NextResponse.json({ ok: false, error: "clinicId and actionId are required" }, { status: 400 });
  const gate = await adsGate(request, clinicId);
  if (!gate.ok) return gate.response;
  try {
    const r = await undoAction(clinicId, actionId, { uid: gate.authz.uid, name: gate.authz.name ?? null }, Date.now());
    if (r.ok) {
      await writeHistory({
        clinicId, kind: "change", action: "update", area: "ads_actions", collection: "ad_actions", docId: actionId,
        label: "undo", by: actorOf(gate.authz), via: "marketing/ads/undo", source: "server", changes: [{ field: "undo", from: actionId, to: r.actionId ?? null }],
      });
    }
    return NextResponse.json(r, { status: r.ok ? 200 : 409 });
  } catch (error) {
    reportServerError("[Ads] undo failed", error, { clinicId });
    return NextResponse.json({ ok: false, error: "Could not undo" }, { status: 500 });
  }
}
