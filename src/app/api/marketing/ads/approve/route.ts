import { NextResponse } from "next/server";
import { approveMoves } from "@/lib/ads/applyServer";
import { adsGate, bodyOf, idsOf, strOf } from "@/lib/ads/routeGate";
import { actorOf, writeHistory } from "@/lib/server/history";
import { reportServerError } from "@/lib/server/reportError";
import { usageDay } from "@/lib/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** POST { clinicId, day, moveIds } — apply today's approved suggestions on Meta (each re-checked first). */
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
  const now = Date.now();
  try {
    const results = await approveMoves(clinicId, day, usageDay(new Date(now)), moveIds, { uid: gate.authz.uid, name: gate.authz.name ?? null }, now);
    if (results === "expired") return NextResponse.json({ ok: false, error: "These suggestions were for another day.", reason: "expired" }, { status: 409 });
    if (results === "not_found") return NextResponse.json({ ok: false, error: "No suggestions for that day." }, { status: 404 });
    await writeHistory({
      clinicId, kind: "change", action: "update", area: "ads_actions", collection: "ad_suggestions", docId: `${clinicId}__${day}`,
      label: "approve", by: actorOf(gate.authz), via: "marketing/ads/approve", source: "server",
      changes: results.map((r) => ({ field: r.moveId, from: null, to: r.ok ? "applied" : `failed: ${r.why}` })),
    });
    return NextResponse.json({ ok: true, results });
  } catch (error) {
    reportServerError("[Ads] approve failed", error, { clinicId });
    return NextResponse.json({ ok: false, error: "Could not apply the moves" }, { status: 500 });
  }
}
