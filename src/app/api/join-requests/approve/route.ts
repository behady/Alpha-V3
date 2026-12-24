import { reportServerError } from "@/lib/server/reportError";
import { NextResponse } from "next/server";
import { adminDb } from "@/lib/firebaseAdmin";
import { requireAdminUser } from "@/lib/apiStaffAuth";
import { ACCOUNTS_FULL, freeAccountsFull } from "@/lib/server/freePlanUsage";
import { actorOf, writeHistory } from "@/lib/server/history";
import { FieldValue } from "firebase-admin/firestore";
import { clinicPermissionsPatch, clinicPermissionsSeed, staffIdentityPatch } from "@/lib/server/clinicPermissions";
import { expandPermissions } from "@/lib/permissions";
import { ASSIGNABLE_ROLES } from "@/lib/permissions";

// Owner is deliberately absent: a clinic has one, it is bound to `clinic.ownerId`, and it
// changes hands through /api/admin/transfer-ownership rather than by approving a request.
const ALLOWED_ROLES = new Set(ASSIGNABLE_ROLES as readonly string[]);

/**
 * Approves a join request: adds the person to the clinic's staff and grants them a role.
 *
 * This has to be server-side. The screen used to do it from the browser, and it could not work:
 * firestore.rules forbid a user — including a Clinic Admin — from writing anyone's `clinicRoles`,
 * so the grant was always denied and approving only ever showed "Error processing request". Worse,
 * the client wrote the profile with a plain `set()` on the *root* users document (db-utils maps
 * "users" to the root collection, not a clinic subcollection), which would have erased the
 * person's roles in every other clinic had it been permitted.
 */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const requestId = typeof body?.requestId === "string" ? body.requestId.trim() : "";
    const clinicId = typeof body?.clinicId === "string" ? body.clinicId.trim() : "";
    const role = typeof body?.role === "string" && ALLOWED_ROLES.has(body.role) ? body.role : "Assistant";

    if (!requestId || !clinicId) {
      return NextResponse.json({ ok: false, error: "requestId and clinicId are required" }, { status: 400 });
    }

    // Admin of *this* clinic — not "an admin somewhere". The clinicId arrives in the body.
    const authCheck = await requireAdminUser(request, clinicId);
    if (!authCheck.ok) return authCheck.response;

    const db = adminDb();
    const reqRef = db.collection("join_requests").doc(requestId);
    const reqSnap = await reqRef.get();
    const reqData = reqSnap.data();

    if (!reqSnap.exists || !reqData) {
      return NextResponse.json({ ok: false, error: "Join request not found" }, { status: 404 });
    }
    // The caller proved they administer `clinicId`; the request must be for that same clinic,
    // otherwise an admin of one clinic could approve a request addressed to another.
    if (reqData.clinicId !== clinicId) {
      return NextResponse.json({ ok: false, error: "This request is for a different clinic" }, { status: 403 });
    }
    if (String(reqData.status || "").toLowerCase() !== "pending") {
      return NextResponse.json({ ok: false, error: "This request has already been handled" }, { status: 409 });
    }

    const targetUid = typeof reqData.userId === "string" ? reqData.userId : "";
    if (!targetUid) {
      return NextResponse.json({ ok: false, error: "Request has no user attached" }, { status: 400 });
    }
    if (await freeAccountsFull(clinicId, targetUid)) {
      return NextResponse.json({ ok: false, ...ACCOUNTS_FULL }, { status: 403 });
    }

    // Older requests carry userName/userEmail; newer ones carry name/email.
    const name = String(reqData.name || reqData.userName || "New Team Member");
    const email = String(reqData.email || reqData.userEmail || "").toLowerCase();

    // The role's floor, materialized into every copy — staff card, flat field, enforced map — so
    // the checkbox screen shows the person's true ticks from day one and whatever an admin unticks
    // later is stored verbatim. (An earlier seed granted "appointments.view" and "patients.view",
    // which are not permission ids — the catalogue spells them access.appointments and
    // access.patients — so two thirds of it matched nothing.)
    const seededPermissions = expandPermissions(role, ["dashboard.view"]);

    const staffRef = await db.collection(`clinics/${clinicId}/staff`).add({
      name,
      email,
      role,
      uid: targetUid,
      isDentist: role === "Dentist",
      permissions: seededPermissions,
      createdAt: FieldValue.serverTimestamp(),
    });

    const userRef = db.collection("users").doc(targetUid);
    const userSnap = await userRef.get();
    if (userSnap.exists) {
      // Dotted key with update(): the only form Firestore reads as a path into the nested map.
      await userRef.update({
        [`clinicRoles.${clinicId}`]: role,
        staffId: staffRef.id,
        // The field firestore.rules reads. Per-clinic, so approving someone into a second clinic
        // cannot disturb the access they hold at the first.
        ...clinicPermissionsPatch(clinicId, role, seededPermissions),
        // And the flat pair the browser reads, without which they are approved into a clinic
        // whose every page tells them they are not allowed in it.
        ...staffIdentityPatch(role, seededPermissions),
      });
    } else {
      await userRef.set(
        {
          uid: targetUid,
          name,
          email,
          clinicRoles: { [clinicId]: role },
          staffId: staffRef.id,
          clinicPermissions: clinicPermissionsSeed(clinicId, role, seededPermissions),
          ...staffIdentityPatch(role, seededPermissions),
        },
        { merge: true }
      );
    }

    await reqRef.set({ status: "approved", approvedAt: FieldValue.serverTimestamp() }, { merge: true });
    await writeHistory({
      clinicId, kind: "change", action: "approve", area: "join_request", collection: "join_requests", docId: requestId,
      label: name, by: actorOf(authCheck), via: "join-requests/approve", source: "server",
      changes: [{ field: "role", from: null, to: role }],
    });

    return NextResponse.json({ ok: true, staffId: staffRef.id, role });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to approve join request";
    reportServerError("Approve join request error:", error);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
