import { NextResponse } from "next/server";
import { stopAll } from "@/lib/ads/applyServer";
import { adsGate, bodyOf, strOf } from "@/lib/ads/routeGate";
import { actorOf, writeHistory } from "@/lib/server/history";
import { reportServerError } from "@/lib/server/reportError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** POST { clinicId, confirm: "STOP" } — pause every managed campaign now and switch the ads mode off. */
export async function POST(request: Request) {
  const b = await bodyOf(request);
  const clinicId = strOf(b.clinicId);
  if (!clinicId || b.confirm !== "STOP") return NextResponse.json({ ok: false, error: "clinicId and confirm: \"STOP\" are required" }, { status: 400 });
  const gate = await adsGate(request, clinicId);
  if (!gate.ok) return gate.response;
  try {
    const results = await stopAll(clinicId, { uid: gate.authz.uid, name: gate.authz.name ?? null }, Date.now());
    await writeHistory({
      clinicId, kind: "change", action: "update", area: "ads_actions", collection: "ad_actions", docId: clinicId,
      label: "stop_all", by: actorOf(gate.authz), via: "marketing/ads/stop-all", source: "server",
      changes: results.map((r) => ({ field: r.op.objectName, from: "ACTIVE", to: r.ok ? "PAUSED" : `failed: ${r.error ?? ""}` })),
    });
    return NextResponse.json({ ok: true, paused: results.filter((r) => r.ok).map((r) => r.op.objectName), failed: results.filter((r) => !r.ok).map((r) => r.op.objectName) });
  } catch (error) {
    reportServerError("[Ads] stop all failed", error, { clinicId });
    return NextResponse.json({ ok: false, error: "Could not stop the ads" }, { status: 500 });
  }
}
