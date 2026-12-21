import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { requireStaffUser } from "@/lib/apiStaffAuth";
import { actorOf, addHistoryToBatch, writeHistory } from "@/lib/server/history";
import { deviceLabel } from "@/lib/history";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { adminDb } from "@/lib/firebaseAdmin";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";
import { isDeviceRefused, readAttendanceChecks } from "@/lib/attendanceChecks";
import { MAX_TRUSTED_ACCURACY_M } from "@/lib/attendanceLocation";
import { deviceKind, punchRefusalLog, type PunchRefusal } from "@/lib/attendanceRefusal";
import { judgeSites, punchBranchFields, readAttendanceSites } from "@/lib/attendanceSites";
import { LOCATIONS_DOC, parseClinicBranches } from "@/lib/clinicLocations";
import { logActivityServer } from "@/lib/server/systemLog";
import { myStaffRow } from "@/lib/server/myStaffRow";
import { POST as raisePunchAlert } from "@/app/api/attendance/punch-alert/route";

/**
 * Clock in or out from the dentist phone app, with the distance checked HERE rather than on the
 * phone.
 *
 * The same rules as the website's Attendance page (`handlePunch`), in the same order, reusing the
 * same pure helpers: the clinic's two switches (`readAttendanceChecks`), the registered phone
 * (`isDeviceRefused` — the first clock-in registers it), the clinic's or branch's location
 * (`readAttendanceSites` + `judgeSites`). A refusal is written to the activity log in the page's
 * words (`punchRefusalLog`). The row written is the page's row, and the owner's punch alert is
 * raised through the existing punch-alert route, so nothing downstream can tell the two apart.
 *
 * The website page itself still saves from the browser; it is not switched to this route yet.
 *
 *   POST { clinicId, type: "in" | "out", lat?, lng?, accuracy?, deviceId? }
 */

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

function toMs(v: unknown): number {
  if (v && typeof v === "object" && typeof (v as { toMillis?: () => number }).toMillis === "function") {
    return (v as { toMillis: () => number }).toMillis();
  }
  const t = Date.parse(String(v ?? ""));
  return Number.isFinite(t) ? t : 0;
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      clinicId?: unknown;
      type?: unknown;
      lat?: unknown;
      lng?: unknown;
      accuracy?: unknown;
      deviceId?: unknown;
    };
    const clinicId = str(body.clinicId);
    const type = body.type === "in" ? "in" : body.type === "out" ? "out" : null;
    if (!clinicId || clinicId.includes("/") || !type) {
      return NextResponse.json({ ok: false, error: "clinicId and type (in/out) are required" }, { status: 400 });
    }

    const staff = await requireStaffUser(request, clinicId);
    if (!staff.ok) return staff.response;

    const device = deviceKind(request.headers.get("user-agent"));
    const historyDevice = deviceLabel(request.headers.get("user-agent"));
    const refuse = async (refusal: PunchRefusal, status: number, answer: Record<string, unknown>) => {
      const { action, details } = punchRefusalLog(type, refusal, device);
      await logActivityServer({ clinicId, user: { uid: staff.uid, name: staff.name, role: staff.role }, action, details, severity: "LOW", module: "attendance" });
      await writeHistory({
        clinicId, kind: "change", action: "refused", area: "punch", collection: "attendance",
        label: "place" in refusal && typeof refusal.place === "string" ? refusal.place : null,
        by: actorOf(staff), via: `attendance/punch:${type}`, source: "server", device: historyDevice,
        changes: [{ field: "reason", from: null, to: refusal.kind }],
      });
      return NextResponse.json({ ok: false, ...answer }, { status });
    };

    // Found the way the website finds it: by uid, then doc id, then email (and linked).
    const profileDoc = await myStaffRow(clinicId, staff.uid);
    if (!profileDoc) return refuse({ kind: "noProfile" }, 403, { reason: "noProfile" });
    const profile = profileDoc.data() || {};

    const [infoSnap, branches] = await Promise.all([
      adminClinicDoc(clinicId, "settings", "clinic_info").get(),
      // As on the page: an unreadable branch list falls back to the single clinic location.
      adminClinicDoc(clinicId, "settings", LOCATIONS_DOC)
        .get()
        .then((snap) => parseClinicBranches(snap.exists ? snap.data() : null))
        .catch(() => []),
    ]);
    const info = (infoSnap.data() || {}) as Record<string, unknown>;
    const checks = readAttendanceChecks(info);
    const sites = readAttendanceSites(info, branches);
    const deviceId = str(body.deviceId);
    // With the phone lock on, a clock-in that names no phone would skip the lock entirely.
    if (type === "in" && checks.device && !deviceId) {
      return NextResponse.json({ ok: false, reason: "noDevice" }, { status: 400 });
    }

    const openQuery = adminClinicCollection(clinicId, "attendance").where("userId", "==", staff.uid).where("status", "==", "active").limit(1);
    const open = (await openQuery.get()).docs[0] ?? null;
    if (type === "in" && open) return NextResponse.json({ ok: false, reason: "alreadyIn" }, { status: 409 });
    // An open row with no usable clock-in time cannot be closed (its length would be counted from
    // 1970) — the website's button refuses it the same way.
    if (type === "out" && (!open || !toMs(open.data()?.checkIn))) {
      return NextResponse.json({ ok: false, reason: "notIn" }, { status: 409 });
    }

    if (type === "in" && isDeviceRefused({ checks, registeredDeviceId: profile.registeredDeviceId, currentDeviceId: deviceId })) {
      return refuse({ kind: "wrongDevice" }, 403, { reason: "wrongDevice" });
    }

    // With the location check off the phone is never asked where it is, and the row says so.
    let whereIn: Record<string, unknown> = { checkInLocationOff: true };
    let whereOut: Record<string, unknown> = { checkOutLocationOff: true };
    let place = "";
    // For the phone app's "32 m from the clinic · inside the 100 m circle"; null when the location is not checked.
    let distance: number | null = null;
    let radius: number | null = null;
    if (checks.location) {
      if (sites.length === 0) return refuse({ kind: "noLocationSet" }, 403, { reason: "noLocationSet" });
      const lat = num(body.lat);
      const lng = num(body.lng);
      const accuracy = num(body.accuracy);
      if (lat === null || lng === null || accuracy === null || accuracy < 0) {
        return refuse({ kind: "location", failure: { kind: "unavailable" } }, 400, { reason: "noLocation" });
      }
      // The same ceiling the page applies to a phone's reading before it judges it.
      if (accuracy > MAX_TRUSTED_ACCURACY_M) {
        return refuse({ kind: "location", failure: { kind: "inaccurate", accuracy: Math.round(accuracy) } }, 403, { reason: "inaccurate" });
      }
      const verdict = judgeSites({ latitude: lat, longitude: lng, accuracy }, sites)!;
      if (!verdict.inside) {
        return refuse(
          {
            kind: "outside",
            place: verdict.site.branchName,
            distance: verdict.distance,
            effectiveDistance: verdict.effectiveDistance,
            accuracy: verdict.accuracy,
            radius: verdict.site.radius,
          },
          403,
          { reason: "outside", distance: verdict.effectiveDistance, radius: verdict.site.radius },
        );
      }
      whereIn = { checkInDistanceM: verdict.distance, checkInAccuracyM: verdict.accuracy, ...punchBranchFields(verdict.site, "in") };
      whereOut = { checkOutDistanceM: verdict.distance, checkOutAccuracyM: verdict.accuracy, ...punchBranchFields(verdict.site, "out") };
      place = verdict.site.branchName;
      distance = verdict.distance;
      radius = verdict.site.radius;
    }

    let attendanceId: string;
    if (type === "out") {
      const diffMins = Math.max(0, Math.round((Date.now() - toMs(open!.data()?.checkIn)) / 60000));
      await open!.ref.update({ checkOut: FieldValue.serverTimestamp(), durationMinutes: diffMins, status: "completed", ...whereOut });
      attendanceId = open!.id;
      await writeHistory({
        clinicId, kind: "change", action: "update", area: "punch", collection: "attendance", docId: attendanceId,
        label: place || null, by: actorOf(staff), via: "attendance/punch:out", source: "server", device: historyDevice,
        changes: [{ field: "durationMinutes", from: null, to: diffMins }],
      });
    } else {
      // In a transaction, so two quick taps cannot open two shifts.
      const ref = adminClinicCollection(clinicId, "attendance").doc();
      const created = await adminDb().runTransaction(async (tx) => {
        if (!(await tx.get(openQuery)).empty) return false;
        // With the phone lock off no phone is tied to the person (as on the page).
        if (checks.device && !str(profile.registeredDeviceId) && deviceId) tx.update(profileDoc.ref, { registeredDeviceId: deviceId });
        tx.set(ref, {
          userId: staff.uid,
          userName: staff.name,
          staffId: profileDoc.id,
          // The clinic's day, not UTC: a shift punched after midnight in Egypt is that day's.
          date: ymdInTimeZone(clinicTimeZone()),
          checkIn: FieldValue.serverTimestamp(),
          checkOut: null,
          durationMinutes: 0,
          status: "active",
          ...whereIn,
        });
        addHistoryToBatch(tx, {
          clinicId, kind: "change", action: "create", area: "punch", collection: "attendance", docId: ref.id,
          label: place || null, by: actorOf(staff), via: "attendance/punch:in", source: "server", device: historyDevice,
        });
        return true;
      });
      if (!created) return NextResponse.json({ ok: false, reason: "alreadyIn" }, { status: 409 });
      attendanceId = ref.id;
    }

    // The owner's "someone clocked in or out" alert, through the same route the page calls.
    await raisePunchAlert(
      new Request(new URL("/api/attendance/punch-alert", request.url), {
        method: "POST",
        headers: { "content-type": "application/json", authorization: request.headers.get("authorization") || "" },
        body: JSON.stringify({ clinicId, attendanceId, direction: type }),
      }),
    ).catch((e) => console.warn("punch alert failed:", e));

    return NextResponse.json({ ok: true, type, attendanceId, place, distance, radius });
  } catch (e: unknown) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Failed" }, { status: 500 });
  }
}
