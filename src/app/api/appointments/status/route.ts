import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { requireStaffUser } from "@/lib/apiStaffAuth";
import { actorOf, addHistoryToBatch } from "@/lib/server/history";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { adminDb } from "@/lib/firebaseAdmin";
import { holdsPermission } from "@/lib/permissions";
import { assertRowBranchAllowed } from "@/lib/server/branchAccess";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";
import { isPhoneStatus, judgeStatusChange, statusChangeFields, statusVia } from "@/lib/appointmentStatusChange";
import { CLAIMS_COLLECTION, parseClaim } from "@/lib/insurance/claims";
import { lineSyncPatch, parseClaimLinks } from "@/lib/insurance/appointments";
import { PATCH as patchClaimRoute } from "@/app/api/insurance/claims/route";

/**
 * Status changes from the phone apps: Start and Done from the chair (Dentist app), Arrived and
 * Mark confirmed from the desk (Desk app).
 *
 *   POST { clinicId, appointmentId, status: "In Chair" | "Checking Out" | "Checked In" | "Confirmed" | "Completed" }
 *     200 { ok: true, status, changed, insurance: "none" | "ok" | "failed" }
 *     409 { ok: false, reason: "wrongStage", current }   the visit is no longer where the phone thought
 *
 * The website's own screens still make this change from the browser (the dentist home, both
 * reception dashboards) and are not switched to this route. It writes exactly what they write
 * (`statusChangeFields`), so the trail on a booking is the same whichever screen made it.
 *
 * - Only these four changes pass (`judgeStatusChange`): a visit is never moved backwards, and one
 *   the desk already closed, cancelled or marked no-show is not reopened. Asking for the stage a
 *   booking is already at succeeds without writing, so a double tap leaves one trail.
 * - Who: anyone at the clinic who may see appointments (`access.appointments`; admins pass), on a
 *   booking of a branch they work in (`assertRowBranchAllowed`). As on the website, a dentist may
 *   start a colleague's patient: the booking's dentist is not changed by this.
 * - The name on the trail is the server's: the caller's staff row at this clinic, else their profile.
 * - One transaction reads the booking again, judges, and writes the booking and the clinic's
 *   history together.
 *
 * Arrived writes what the dashboards write on check-in: `checkInTime` (kept if already stamped), a
 * "neutral" waiting mood when none is set, and a new `attendance` row, in the same transaction.
 *
 * Done on a visit booked for an approved insurance service marks that service done on its approval,
 * with this visit's dentist: what the browser does after its own write (lib/insurance/
 * appointmentSync.ts), done here with the same rule (`lineSyncPatch`) through the same approvals
 * route, under the caller's own sign-in. If the approval cannot follow (no permission, the
 * insurance add-on is off), the visit is still saved and the answer says `insurance: "failed"`.
 */

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const clinicId = str(body.clinicId);
    const appointmentId = str(body.appointmentId);
    if (!clinicId || clinicId.includes("/") || !appointmentId || appointmentId.includes("/")) {
      return NextResponse.json({ ok: false, error: "clinicId and appointmentId are required" }, { status: 400 });
    }
    if (!isPhoneStatus(body.status)) {
      return NextResponse.json({ ok: false, reason: "badStatus", error: 'status must be "In Chair", "Checking Out", "Checked In", "Confirmed" or "Completed"' }, { status: 400 });
    }
    const next = body.status;

    const staff = await requireStaffUser(request, clinicId);
    if (!staff.ok) return staff.response;
    if (!holdsPermission(staff.role, staff.permissions, "access.appointments")) {
      return NextResponse.json({ ok: false, reason: "no_permission", error: "You do not have permission to do this (access.appointments)." }, { status: 403 });
    }

    const ref = adminClinicDoc(clinicId, "appointments", appointmentId);
    // Another branch's booking is not this person's to change. Read before the transaction: a
    // status change never moves the booking to another branch.
    const before = await ref.get();
    if (!before.exists) return NextResponse.json({ ok: false, reason: "notFound" }, { status: 404 });
    const gate = await assertRowBranchAllowed({ clinicId, uid: staff.uid, role: staff.role, rowBranchId: before.data()?.branchId });
    if (!gate.ok) {
      return NextResponse.json({ ok: false, reason: "branch_forbidden", error: "This booking belongs to another branch." }, { status: 403 });
    }

    // Signed the way a visit-note line is: the clinic's own name for this person.
    const mine = await adminClinicCollection(clinicId, "staff").where("uid", "==", staff.uid).limit(1).get();
    const by = str(mine.docs[0]?.data()?.name) || staff.name || "";

    const outcome = await adminDb().runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return { kind: "notFound" as const };
      const appointment = snap.data() || {};
      const verdict = judgeStatusChange(appointment.status, next);
      if (!verdict.ok) return { kind: "refused" as const, reason: verdict.reason, current: verdict.current };
      if (verdict.noop) return { kind: "same" as const, appointment };
      const fields = statusChangeFields(next, appointment, by, new Date());
      tx.update(ref, {
        status: fields.status,
        modifiedBy: fields.modifiedBy,
        updatedAt: FieldValue.serverTimestamp(),
        statusHistory: FieldValue.arrayUnion(fields.statusHistoryEntry),
        ...(fields.stampCheckOut ? { checkOutTime: FieldValue.serverTimestamp() } : {}),
        ...(fields.stampCheckIn ? { checkInTime: FieldValue.serverTimestamp() } : {}),
        ...(fields.setWaitingMood ? { waitingMood: "neutral" } : {}),
      });
      if (next === "Checked In") {
        // The dashboards' attendance row for this arrival (read by the patient time tracker).
        tx.set(adminClinicCollection(clinicId, "attendance").doc(), {
          patientId: appointment.patientId ?? null,
          patientName: appointment.patientName ?? null,
          appointmentId,
          checkInTime: FieldValue.serverTimestamp(),
          doctor: appointment.doctor ?? null,
          status: "waiting",
        });
      }
      addHistoryToBatch(tx, {
        clinicId, kind: "change", action: "update", area: "appointment", collection: "appointments", docId: appointmentId,
        patientId: str(appointment.patientId) || null, patientName: str(appointment.patientName) || null,
        by: actorOf(staff), via: statusVia(next), source: "server",
        changes: [{ field: "status", from: str(appointment.status) || null, to: next }],
      });
      return { kind: "changed" as const, appointment };
    });

    if (outcome.kind === "notFound") return NextResponse.json({ ok: false, reason: "notFound" }, { status: 404 });
    if (outcome.kind === "refused") {
      return NextResponse.json({ ok: false, reason: outcome.reason, current: outcome.current }, { status: outcome.reason === "badStatus" ? 400 : 409 });
    }

    const insurance =
      outcome.kind === "changed" && next === "Checking Out"
        ? await tellTheApproval(request, clinicId, { ...outcome.appointment, id: appointmentId, status: next })
        : "none";
    return NextResponse.json({ ok: true, status: next, changed: outcome.kind === "changed", insurance });
  } catch (error) {
    console.error("appointments/status failed", error);
    return NextResponse.json({ ok: false, error: "Could not save." }, { status: 500 });
  }
}

/**
 * The visit is done: each approval it was booked against hears it. Never throws: the visit is
 * already saved and must not look unsaved because an approval could not follow.
 */
async function tellTheApproval(request: Request, clinicId: string, appointment: Record<string, unknown>): Promise<"none" | "ok" | "failed"> {
  const claimIds = [...new Set(parseClaimLinks(appointment).map((l) => l.claimId))].filter((id) => id && !id.includes("/"));
  if (claimIds.length === 0) return "none";
  let result: "none" | "ok" | "failed" = "none";
  for (const claimId of claimIds) {
    try {
      const snap = await adminClinicDoc(clinicId, CLAIMS_COLLECTION, claimId).get();
      const claim = snap.exists ? parseClaim(snap.id, snap.data()) : null;
      if (!claim) continue;
      const patch = lineSyncPatch(claim, appointment, ymdInTimeZone(clinicTimeZone()));
      if (!patch) continue;
      const res = await patchClaimRoute(
        new Request(new URL("/api/insurance/claims", request.url), {
          method: "PATCH",
          headers: { "content-type": "application/json", authorization: request.headers.get("authorization") || "" },
          body: JSON.stringify({ clinicId, claimId, patch }),
        }),
      );
      if (res.status === 200) {
        if (result === "none") result = "ok";
      } else {
        console.warn("appointments/status: the approval did not follow the visit", claimId, res.status);
        result = "failed";
      }
    } catch (error) {
      console.warn("appointments/status: the approval did not follow the visit", claimId, error);
      result = "failed";
    }
  }
  return result;
}
