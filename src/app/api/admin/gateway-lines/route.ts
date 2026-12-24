import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/apiStaffAuth";
import { adminDb } from "@/lib/firebaseAdmin";
import { FREE_USAGE_DOC, isFreePlan, type FreeUsage } from "@/lib/freePlan";
import { clinicIdOfLine, gatewayRows, ROOM_ALERT_AT, takesRoom } from "@/lib/gatewayLines";
import { gatewayConfigured, gatewayListInstances } from "@/lib/waGateway";
import type { Clinic } from "@/types/saas";

/** The numbers on Alpha's own WhatsApp server: who, since when, and when each is disconnected. Superadmin only. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const authz = await requireSuperAdmin(request);
  if (!authz.ok) return authz.response;
  if (!gatewayConfigured()) return NextResponse.json({ ok: true, available: false, rows: [], alertAt: ROOM_ALERT_AT });

  try {
    const lines = (await gatewayListInstances()).filter(takesRoom);
    const ids = lines.map((l) => clinicIdOfLine(l.instanceId)).filter((id): id is string => !!id);
    const clinics = await Promise.all(
      ids.map(async (id) => {
        const ref = adminDb().collection("clinics").doc(id);
        const clinic = (await ref.get()).data() as Clinic | undefined;
        if (!clinic) return null;
        const usage = isFreePlan(clinic) ? (((await ref.collection("ai_usage").doc(FREE_USAGE_DOC).get()).data() as FreeUsage) ?? null) : null;
        return [id, { clinic, usage }] as const;
      }),
    );
    const known = new Map(clinics.filter((c): c is NonNullable<typeof c> => !!c));
    return NextResponse.json({ ok: true, available: true, alertAt: ROOM_ALERT_AT, rows: gatewayRows(lines, known, Date.now()) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "The WhatsApp server did not answer" }, { status: 502 });
  }
}
