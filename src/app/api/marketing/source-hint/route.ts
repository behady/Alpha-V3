import { NextResponse } from "next/server";
import { reportServerError } from "@/lib/server/reportError";
import { adminClinicCollection } from "@/lib/adminClinicDb";
import { requireStaffUser } from "@/lib/apiStaffAuth";
import { phoneMatchKey } from "@/lib/patientPhone";
import { phoneVariants, sourceHint } from "@/lib/marketing/patientSource";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A Firestore Timestamp, a number or a date string → ms; anything else → 0 (never throws). */
function toMs(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (v && typeof v === "object" && "toMillis" in v && typeof (v as { toMillis: unknown }).toMillis === "function") {
    try {
      return (v as { toMillis: () => number }).toMillis();
    } catch {
      return 0;
    }
  }
  if (typeof v === "string") {
    const t = Date.parse(v);
    return Number.isNaN(t) ? 0 : t;
  }
  return 0;
}

/**
 * GET ?clinicId=&phone= — a best guess of where a new patient came from, from the WhatsApp chat
 * and the leads that carry this phone. Read-only; an unknown or short phone reads nothing.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const clinicId = (url.searchParams.get("clinicId") || "").trim();
  const phone = (url.searchParams.get("phone") || "").trim();
  if (!clinicId) {
    return NextResponse.json({ ok: false, error: "clinicId is required" }, { status: 400 });
  }
  const authz = await requireStaffUser(request, clinicId);
  if (!authz.ok) return authz.response;

  try {
    const variants = phoneVariants(phone);
    const key = phoneMatchKey(phone);
    if (!variants.length || key.length < 9) return NextResponse.json({ ok: true, hint: null });

    const [convSnap, leadsSnap] = await Promise.all([
      adminClinicCollection(clinicId, "whatsapp_conversations").doc(key).get(),
      adminClinicCollection(clinicId, "leads").where("phone", "in", variants).limit(20).get(),
    ]);
    const conv = convSnap.exists ? ((convSnap.data() || {}) as { ad?: { headline?: string; sourceId?: string } }) : null;
    const leads = leadsSnap.docs.map((d) => {
      const x = d.data() || {};
      return {
        source: typeof x.source === "string" ? x.source : "",
        meta: x.meta && typeof x.meta === "object" ? x.meta : null,
        createdAtMs: toMs(x.createdAt),
      };
    }).filter((l) => l.source);
    return NextResponse.json({ ok: true, hint: sourceHint(conv, leads) });
  } catch (e) {
    reportServerError("[MarketingSourceHint] failed", e);
    return NextResponse.json({ ok: false, error: "Could not look up the source" }, { status: 500 });
  }
}
