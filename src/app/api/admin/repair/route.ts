import { reportServerError } from "@/lib/server/reportError";
import { NextResponse } from "next/server";
import { adminDb } from "@/lib/firebaseAdmin";
import { requireAdminUser } from "@/lib/apiStaffAuth";
import { expandPermissions } from "@/lib/permissions";
import { FieldValue } from "firebase-admin/firestore";
import { loadStaffPay } from "@/lib/server/staffPay";
import { withPay } from "@/lib/staffPay";
import { clinicPermissionsPatch, staffIdentityPatch } from "@/lib/server/clinicPermissions";

export async function POST(request: Request) {
  const body = await request.json();
  const clinicId = typeof body?.clinicId === "string" ? body.clinicId.trim() : "";

  // clinicId first, then auth AGAINST that clinic. The old order authenticated with
  // `clinicId || undefined`, and undefined degrades requireAdminUser to "Admin anywhere" —
  // harmless here only because the 400 below fired before any write, which is one refactor away
  // from not being true.
  if (!clinicId) {
    return NextResponse.json({ ok: false, error: "clinicId is required" }, { status: 400 });
  }

  const authCheck = await requireAdminUser(request, clinicId);
  if (!authCheck.ok) return authCheck.response;

  try {
    const db = adminDb();
    const staffCollection = `clinics/${clinicId}/staff`;

    // 1. Fetch all data
    const usersSnap = await db.collection("users").get();
    const staffSnap = await db.collection(staffCollection).get();

    const users = usersSnap.docs.map(d => ({ id: d.id, ...d.data() })) as any[];
    const staffPay = await loadStaffPay(clinicId);
    const staff = staffSnap.docs.map(d => ({ id: d.id, ...withPay(d.data(), staffPay.get(d.id)) })) as any[];

    // Only process users that belong to this clinic
    const clinicUsers = users.filter(u => {
      const roles = u.clinicRoles || {};
      return clinicId in roles;
    });

    let fixesApplied = 0;
    const batch = db.batch();

    for (const u of clinicUsers) {
      // Look for a matching staff profile by staffId, UID, or Email
      const linkedStaff = staff.find((s: any) =>
        s.id === u.staffId ||
        s.uid === u.uid ||
        (s.email && u.email && s.email.toLowerCase() === u.email.toLowerCase())
      );

      if (linkedStaff) {
        // Scenario A: They exist, but the IDs are disconnected (Ghosting)
        const needsRelink = u.staffId !== linkedStaff.id || linkedStaff.uid !== (u.uid || u.id);
        if (needsRelink) {
          batch.update(db.collection("users").doc(u.id), { staffId: linkedStaff.id });
          batch.update(db.collection(staffCollection).doc(linkedStaff.id), { uid: u.uid || u.id });
          fixesApplied++;
        }

        /**
         * Scenario A2: in the clinic, on the staff list, and shut out of every screen.
         *
         * The browser reads users/{uid}.permissions, and the two routes that add a person to a
         * clinic used not to write it. Their staff card and their enforced map are both correct,
         * so nothing above notices them. Restore the pair from the staff card, which is where the
         * role's floor was recorded at the time they joined.
         */
        const flat = u.permissions;
        if (!Array.isArray(flat) || flat.length === 0) {
          const role = u.clinicRoles?.[clinicId] || linkedStaff.role || "Assistant";
          const held = Array.isArray(linkedStaff.permissions) ? linkedStaff.permissions : [];
          batch.update(db.collection("users").doc(u.id), staffIdentityPatch(role, expandPermissions(role, held)));
          fixesApplied++;
        }
      } else {
        // Scenario B: User exists but staff profile is missing — create it
        const role = u.clinicRoles?.[clinicId] || u.role || "Assistant";
        const newStaffRef = db.collection(staffCollection).doc();
        batch.set(newStaffRef, {
          name: u.name || "Recovered User",
          email: u.email || "",
          role: role,
          isDentist: u.isDentist || false,
          uid: u.uid || u.id,
          permissions: u.permissions || [],
          createdAt: FieldValue.serverTimestamp(),
        });

        // Link the user back to this newly generated staff profile, and make sure they carry the
        // permission map firestore.rules reads. This route exists to make broken users work again;
        // leaving that field absent would "repair" someone into being denied every write.
        batch.update(db.collection("users").doc(u.id), {
          staffId: newStaffRef.id,
          ...clinicPermissionsPatch(clinicId, role, u.permissions),
          ...staffIdentityPatch(role, expandPermissions(role, u.permissions)),
        });
        fixesApplied++;
      }
    }

    // Commit all fixes simultaneously
    if (fixesApplied > 0) {
      await batch.commit();
    }

    return NextResponse.json({
      ok: true,
      scanned: clinicUsers.length,
      fixed: fixesApplied,
    });
  } catch (error) {
    reportServerError("Repair Bot API Error:", error);
    const message = error instanceof Error ? error.message : "Repair failed";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
