import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { requireStaffUser } from "@/lib/apiStaffAuth";
import { adminDb, adminMessaging } from "@/lib/firebaseAdmin";
import { adminClinicDoc, resolveUserClinicId } from "@/lib/adminClinicDb";

/**
 * "Remind the dentist" (desk app): the reverse of the dentist's "Call the desk". The desk writes a
 * `dentist_nudges` row (a patient has waited too long) and this rings the dentist's phone.
 *
 * Its own collection and its own route on purpose: `staff_summons` and `/api/push/summon` stay
 * exactly as they are, and the website's summon overlay never reads a reminder as "the doctor is
 * calling you". Only the person who wrote the reminder may ring it, and only once it is pending.
 */
export async function POST(request: Request) {
  const payload = (await request.json().catch(() => ({}))) as { nudgeId?: string; clinicId?: string };
  const authz = await requireStaffUser(request, typeof payload.clinicId === "string" && payload.clinicId ? payload.clinicId : undefined);
  if (!authz.ok) return authz.response;

  try {
    const nudgeId = typeof payload.nudgeId === "string" ? payload.nudgeId.trim() : "";
    if (!nudgeId || nudgeId.includes("/")) return NextResponse.json({ ok: false, error: "nudgeId required" }, { status: 400 });

    const clinicId = await resolveUserClinicId(authz.uid, typeof payload.clinicId === "string" ? payload.clinicId : undefined);
    const snap = await adminClinicDoc(clinicId, "dentist_nudges", nudgeId).get();
    if (!snap.exists) return NextResponse.json({ ok: false, error: "Reminder not found" }, { status: 404 });
    const nudge = snap.data() || {};
    if (nudge.fromUid !== authz.uid) return NextResponse.json({ ok: false, error: "Not your reminder" }, { status: 403 });
    if (nudge.status !== "pending") return NextResponse.json({ ok: true, skipped: true, reason: "not_pending" });
    // One ring per reminder, however often this is called.
    if (nudge.pushedAt) return NextResponse.json({ ok: true, skipped: true, reason: "already_rung" });

    const targetUid = typeof nudge.targetUid === "string" ? nudge.targetUid : "";
    if (!targetUid) return NextResponse.json({ ok: false, error: "No dentist on the reminder" }, { status: 400 });
    await snap.ref.update({ pushedAt: FieldValue.serverTimestamp() });

    const userSnap = await adminDb().collection("users").doc(targetUid).get();
    const raw = userSnap.exists ? userSnap.data()?.fcmTokens : null;
    const tokens = Array.isArray(raw) ? raw.filter((t): t is string => typeof t === "string" && t.length > 0) : [];
    if (tokens.length === 0) return NextResponse.json({ ok: true, skipped: true, reason: "no_fcm_tokens" });

    const clip = (v: unknown, n: number) => String(v || "").trim().slice(0, n);
    const patient = clip(nudge.patientName, 60) || "A patient";
    const from = clip(nudge.fromName, 40) || "The desk";
    const minutes = Math.max(0, Math.min(600, Math.round(Number(nudge.waitedMin) || 0)));
    const title = "Patient waiting | مريض منتظر";
    const body = `${patient} has waited ${minutes} min · ${from} | ${patient} منتظر من ${minutes} دقيقة · ${from}`;

    const result = await adminMessaging().sendEachForMulticast({
      tokens,
      notification: { title, body },
      data: { type: "dentist_nudge", nudgeId },
      android: { priority: "high" },
    });

    const invalid = tokens.filter((_, i) => {
      const r = result.responses[i];
      return !r.success && r.error?.code === "messaging/registration-token-not-registered";
    });
    if (invalid.length > 0) {
      await adminDb()
        .collection("users")
        .doc(targetUid)
        .set({ fcmTokens: tokens.filter((t) => !invalid.includes(t)), fcmTokensUpdatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    return NextResponse.json({ ok: true, sent: result.successCount, failed: result.failureCount });
  } catch (e: unknown) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Push failed" }, { status: 500 });
  }
}
