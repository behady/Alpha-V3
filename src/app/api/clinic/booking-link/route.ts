import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";
import { requireAdminUser } from "@/lib/apiStaffAuth";
import { reportServerError } from "@/lib/server/reportError";
import { bookingSlugProblem, normalizeBookingSlug } from "@/lib/bookingLink";

export const runtime = "nodejs";

/**
 * Give the clinic's online-booking link a readable name (lib/bookingLink), or take it away with
 * an empty name. Admins only. One transaction: the name is claimed in `booking_links/{name}`
 * (refused if another clinic holds it), the clinic's previous name is released, and the clinic
 * document records the new one. The old /book/<clinic id> link keeps working either way.
 */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const clinicId = typeof body?.clinicId === "string" ? body.clinicId.trim() : "";
    if (!clinicId) return NextResponse.json({ ok: false, code: "missing_clinic" }, { status: 400 });

    const auth = await requireAdminUser(request, clinicId);
    if (!auth.ok) return auth.response;

    const slug = normalizeBookingSlug(body?.slug);
    if (slug) {
      const problem = bookingSlugProblem(slug);
      if (problem) return NextResponse.json({ ok: false, code: problem }, { status: 400 });
    }

    const db = adminDb();
    const clinicRef = db.collection("clinics").doc(clinicId);
    const result = await db.runTransaction(async (tx) => {
      const clinicSnap = await tx.get(clinicRef);
      if (!clinicSnap.exists) return { status: 404 as const, code: "no_clinic" };
      const previous = String(clinicSnap.data()?.bookingSlug || "");
      if (slug === previous) return { status: 200 as const, slug };

      if (slug) {
        const linkRef = db.collection("booking_links").doc(slug);
        const taken = await tx.get(linkRef);
        if (taken.exists && taken.data()?.clinicId !== clinicId) return { status: 409 as const, code: "taken" };
        tx.set(linkRef, { clinicId, createdAt: FieldValue.serverTimestamp() });
      }
      if (previous) tx.delete(db.collection("booking_links").doc(previous));
      tx.update(clinicRef, { bookingSlug: slug || FieldValue.delete() });
      return { status: 200 as const, slug };
    });

    if (result.status !== 200) return NextResponse.json({ ok: false, code: result.code }, { status: result.status });
    return NextResponse.json({ ok: true, slug: result.slug });
  } catch (e) {
    reportServerError("clinic/booking-link error:", e);
    return NextResponse.json({ ok: false, code: "failed" }, { status: 500 });
  }
}
