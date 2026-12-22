import { reportServerError } from "@/lib/server/reportError";
import { NextResponse } from "next/server";
import { loadPublicClinicProfile, PublicBookingError } from "@/lib/publicBooking";
import { adminDb } from "@/lib/firebaseAdmin";
import { scheduleForBranch } from "@/lib/clinicSchedule";
import { normalizeBookingSlug } from "@/lib/bookingLink";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * What a patient may see about a clinic before booking: its name, its hours, the reasons it
 * offers, and its dentists' display names.
 *
 * Unauthenticated on purpose — this is a public page. It is safe because it reads through a
 * fixed allow-list on the server rather than handing the browser a database connection: the
 * caller cannot ask for anything this route was not written to return. If online booking is
 * switched off, the clinic answers 404 and nothing at all is disclosed.
 */
export async function GET(request: Request) {
  const asked = new URL(request.url).searchParams.get("clinicId")?.trim();
  if (!asked) {
    return NextResponse.json({ ok: false, error: "Missing clinicId" }, { status: 400 });
  }

  try {
    // The link may carry the clinic's readable name (lib/bookingLink) instead of its id. A name
    // is looked up first; anything else is the id itself, so old links keep working.
    let clinicId = asked;
    const slug = normalizeBookingSlug(asked);
    if (slug && slug === asked) {
      const link = await adminDb().collection("booking_links").doc(slug).get();
      const linked = link.exists ? String(link.data()?.clinicId || "") : "";
      if (linked) clinicId = linked;
    }
    const profile = await loadPublicClinicProfile(clinicId);
    return NextResponse.json({
      ok: true,
      clinic: {
        // The real id, so the page books against it even when the link used the readable name.
        clinicId,
        clinicName: profile.clinicName,
        // The logo the clinic already prints on its own receipts — public by nature.
        logoUrl: profile.logoUrl,
        enableDoctorSelection: profile.enableDoctorSelection,
        defaultDurationMinutes: profile.defaultDurationMinutes,
        reasons: profile.reasons,
        doctors: profile.doctors,
        // Branch names and addresses only — a patient picking where to be seen needs no more.
        // Each branch's own days off, for the calendar to grey out once a branch is picked.
        branches: profile.branches.map((b) => ({ id: b.id, name: b.name, address: b.address || "", offDays: scheduleForBranch(profile.schedule, b.id).offDays })),
        // Only what the date picker needs. Never the raw settings document.
        offDays: profile.schedule.offDays,
        scheduleConfigured: profile.schedule.isConfigured,
      },
    });
  } catch (e) {
    if (e instanceof PublicBookingError) {
      return NextResponse.json({ ok: false, error: e.message }, { status: e.status });
    }
    reportServerError("public/clinic error:", e);
    return NextResponse.json({ ok: false, error: "Could not load clinic" }, { status: 500 });
  }
}
