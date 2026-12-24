import { NextResponse } from "next/server";
import { freePatientsFull } from "@/lib/server/freePlanUsage";
import { FREE_REFUSALS } from "@/lib/freePlan";
import { FieldValue } from "firebase-admin/firestore";
import { requireStaffUser } from "@/lib/apiStaffAuth";
import { actorOf, addHistoryToBatch } from "@/lib/server/history";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { adminDb } from "@/lib/firebaseAdmin";
import { holdsPermission } from "@/lib/permissions";
import { newPatientDoc, parseNewPatientBody } from "@/lib/deskPatient";
import { phoneIndexFields } from "@/lib/patientPhone";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";

/**
 * A new patient from the desk phone app (Patients → New patient).
 *
 *   POST { clinicId, name, phone, gender?, birthYear?, referral?, allergies?, payerId?, memberNumber?,
 *          allowDuplicate?, requestKey }
 *   → { ok: true, patientId, fileId, repeat }
 *   → 409 { ok: false, reason: "duplicate", patient: { id, name, fileId } } when the mobile is
 *     already on a file and the desk has not said it is shared (the website's own warning).
 *
 * Who: "patients.add" at this clinic (firestore.rules asks the same of the website's form), or an
 * Owner/Admin. The file number comes from the counter the website's form uses, in the same
 * transaction as the file, and one history row records it. The document id is derived from the
 * request key, so a repeated request is the file it made, never a second one.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function refuse(status: number, reason: string, error?: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ ok: false, reason, ...(error ? { error } : {}), ...extra }, { status });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const thisYear = Number(ymdInTimeZone(clinicTimeZone()).slice(0, 4));
    const parsed = parseNewPatientBody(body, thisYear);
    if (!parsed.ok) return refuse(400, parsed.reason, parsed.error);
    const input = parsed.input;

    const staff = await requireStaffUser(request, input.clinicId);
    if (!staff.ok) return staff.response;
    if (!holdsPermission(staff.role, staff.permissions, "patients.add")) {
      return refuse(403, "no_permission", "You do not have permission to do this (patients.add).");
    }

    const ref = adminClinicCollection(input.clinicId, "patients").doc(`desk_${input.requestKey}`);
    const already = await ref.get();
    if (already.exists) {
      return NextResponse.json({ ok: true, patientId: ref.id, fileId: str(already.data()?.fileId), repeat: true });
    }

    if (await freePatientsFull(input.clinicId)) return refuse(403, "plan-patients-full", FREE_REFUSALS["plan-patients-full"].en);

    if (!input.allowDuplicate) {
      const same = await adminClinicCollection(input.clinicId, "patients").where("phone", "==", input.phoneE164).limit(1).get();
      const hit = same.docs[0];
      if (hit) return refuse(409, "duplicate", "This mobile is already on a patient's file.", { patient: { id: hit.id, name: str(hit.data().name), fileId: str(hit.data().fileId) } });
    }

    const outcome = await adminDb().runTransaction(async (tx) => {
      const existing = await tx.get(ref);
      if (existing.exists) return { repeat: true, fileId: str(existing.data()?.fileId) };
      const counterRef = adminClinicDoc(input.clinicId, "settings", "counters");
      const counter = await tx.get(counterRef);
      const last = Number(counter.data()?.patientId);
      const next = Number.isFinite(last) && last > 0 ? last + 1 : 1000;
      const fileId = `PT-${next}`;
      tx.set(counterRef, { patientId: next }, { merge: true });
      tx.set(ref, {
        ...newPatientDoc(input, fileId, thisYear),
        ...phoneIndexFields({ phone: input.phoneE164 }),
        createdAt: FieldValue.serverTimestamp(),
      });
      addHistoryToBatch(tx, {
        clinicId: input.clinicId, kind: "change", action: "create", area: "patient", collection: "patients", docId: ref.id,
        patientId: ref.id, patientName: input.name, by: actorOf(staff), via: "patients/create", source: "server",
        changes: [{ field: "fileId", from: null, to: fileId }],
      });
      return { repeat: false, fileId };
    });

    return NextResponse.json({ ok: true, patientId: ref.id, fileId: outcome.fileId, repeat: outcome.repeat });
  } catch (error) {
    console.error("patients/create failed", error);
    return NextResponse.json({ ok: false, error: "Could not save." }, { status: 500 });
  }
}
