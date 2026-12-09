import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { requireStaffUser } from "@/lib/apiStaffAuth";
import { holdsPermission, isFullAccessRole } from "@/lib/permissions";
import { deliverClinicNotification } from "@/lib/notificationDelivery";
import { notifyEvent } from "@/lib/notificationCatalog";
import { sendStaffReport } from "@/lib/reports/sendStaffReport";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { LAB_CASES_COLLECTION, statusFor, toLabCase, workTypeLabel } from "@/lib/labCases";
import { dentistUidFor } from "@/lib/alerts/dentistOf";

/**
 * Raise one catalogued alert, from the browser.
 *
 * Most alerts are raised by the server or by a Cloud Function, which is right — they are reactions
 * to things happening. Two cases genuinely start in somebody's hands, and both need this route:
 *
 *  - **A lab case marked received.** The event IS a person's click, so there is nothing to poll
 *    for. It used to write into `notifications` straight from the browser, which meant it wrote a
 *    row in a shape nothing else uses: no audience (so the bell could not tell who it was for) and
 *    a single shared `read` flag. Going through the same gate as everything else gives it proper
 *    targeting, the clinic's own on/off answer, and a push — which it never had.
 *  - **"Send me a test" on the settings page.** A notification centre where you cannot prove a
 *    switch works is a notification centre you have to trust. Admins only, and the title says so.
 *
 * Nothing else may raise alerts from a browser. `CLIENT_RAISABLE` is an allowlist, not a filter:
 * a route that accepted any event id would let any signed-in member of any clinic manufacture a
 * "paid lead abandoned" alert for their owner, or push arbitrary text to every phone in the
 * building.
 */

/** Alerts a non-admin member of the clinic may raise, because their own action is the trigger. */
const CLIENT_RAISABLE = new Set(["labCaseBack", "labCaseRequested", "labChangeRequested", "dentistLabChangeAnswered"]);

/**
 * W9 lab desk alerts. The browser names the case (and the request); the server reads the case,
 * refuses (409) unless it is really in that state, writes the words itself, and sends once per
 * case or request (an `alert_marks` key), however often it is called.
 */
const LAB_DESK_EVENTS = new Set(["labCaseRequested", "labChangeRequested", "dentistLabChangeAnswered"]);

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** "Lab case back" to the case's own dentist — skipped when there is none, or it is the person who marked it. */
async function tellCaseDentist(clinicId: string, labCaseId: string, markedBy: string) {
  const snap = await adminClinicDoc(clinicId, LAB_CASES_COLLECTION, labCaseId).get();
  if (!snap.exists) return;
  const c = snap.data() || {};
  // Only a case that really is back. The bell event is raised by the browser, so the server
  // checks the case itself rather than trusting the call.
  if (statusFor(str(c.status)).id !== "back") return;
  const staffSnap = await adminClinicCollection(clinicId, "staff").get();
  const staffRows = staffSnap.docs.map((d) => ({ id: d.id, uid: str(d.data()?.uid), name: str(d.data()?.name) }));
  const uid = dentistUidFor(c, staffRows);
  if (!uid || uid === markedBy) return;
  // Once per case, however often "back" is raised. A remake is a new case, so it tells again.
  try {
    await adminClinicDoc(clinicId, "alert_marks", `dentistLabCaseBack_${labCaseId}`).create({ at: FieldValue.serverTimestamp() });
  } catch {
    return;
  }
  const patient = str(c.patientName) || "A patient";
  const what = str(c.workDescription) || (str(c.workType) ? workTypeLabel(str(c.workType), "en") : "");
  await deliverClinicNotification(
    clinicId,
    { title: `Lab case back · ${patient}`, body: `${str(c.code)}${what ? ` · ${what}` : ""} is back from ${str(c.labName) || "the lab"}.` },
    {
      event: "dentistLabCaseBack",
      uids: [uid],
      actionUrl: "/lab",
      data: { screen: "lab", labCaseId, patientId: str(c.patientId) || undefined },
    },
  );
}

async function raiseLabDesk(clinicId: string, eventId: string, data: Record<string, string> | undefined, callerUid: string) {
  const labCaseId = str(data?.labCaseId);
  const requestId = str(data?.requestId);
  if (!labCaseId || labCaseId.includes("/") || requestId.includes("/")) {
    return NextResponse.json({ ok: false, error: "labCaseId is required" }, { status: 400 });
  }
  if (eventId !== "labCaseRequested" && !requestId) {
    return NextResponse.json({ ok: false, error: "requestId is required" }, { status: 400 });
  }
  const snap = await adminClinicDoc(clinicId, LAB_CASES_COLLECTION, labCaseId).get();
  if (!snap.exists) return NextResponse.json({ ok: false, error: "No such lab case" }, { status: 404 });
  const c = toLabCase(labCaseId, snap.data() || {});
  const mismatch = () => NextResponse.json({ ok: false, error: "stateMismatch" }, { status: 409 });
  const patient = c.patientName || "A patient";
  const what = c.workDescription || (c.workType ? workTypeLabel(c.workType, "en") : "");
  const request = requestId ? (c.changeRequests || []).find((r) => r.id === requestId) : undefined;

  let markKey = "";
  let message: { title: string; body: string } = { title: "", body: "" };
  let uids: string[] | null = null;
  if (eventId === "labCaseRequested") {
    if (c.status !== "requested") return mismatch();
    markKey = `labCaseRequested_${labCaseId}`;
    message = {
      title: `Lab order waiting for the desk · ${patient}`,
      body: `${c.code}${what ? ` · ${what}` : ""}${c.doctorName ? ` from ${c.doctorName}` : ""}. Add the lab, price and due date, then send it.`,
    };
  } else if (eventId === "labChangeRequested") {
    if (!request || request.status !== "pending") return mismatch();
    markKey = `labChangeRequested_${labCaseId}_${requestId}`;
    message = {
      title: `Lab change asked · ${c.code}`,
      body: `${request.byName || "A dentist"}: ${request.text}`.slice(0, 400),
    };
  } else {
    if (!request || (request.status !== "done" && request.status !== "declined")) return mismatch();
    // Nobody to tell: no asker on record, or the asker answered their own request.
    if (!request.byUid || request.byUid === callerUid) return NextResponse.json({ ok: true, raised: false });
    markKey = `dentistLabChangeAnswered_${labCaseId}_${requestId}`;
    uids = [request.byUid];
    message = {
      title: `Lab change ${request.status === "done" ? "done" : "declined"} · ${c.code}`,
      body: `${patient}: ${request.text}`.slice(0, 400),
    };
  }

  try {
    await adminClinicDoc(clinicId, "alert_marks", markKey).create({ at: FieldValue.serverTimestamp() });
  } catch {
    return NextResponse.json({ ok: true, raised: false, duplicate: true });
  }
  const route = { actionUrl: "/lab", data: { screen: "lab", labCaseId, ...(requestId ? { requestId } : {}), ...(c.patientId ? { patientId: c.patientId } : {}) } };
  const result =
    eventId === "labCaseRequested"
      ? await deliverClinicNotification(clinicId, message, { event: "labCaseRequested", ...route })
      : eventId === "labChangeRequested"
        ? await deliverClinicNotification(clinicId, message, { event: "labChangeRequested", ...route })
        : await deliverClinicNotification(clinicId, message, { event: "dentistLabChangeAnswered", uids: uids || [], ...route });
  return NextResponse.json({ ok: true, ...result, event: undefined, raised: result.raised });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      clinicId?: string;
      event?: string;
      title?: string;
      body?: string;
      actionUrl?: string;
      data?: Record<string, string>;
      test?: boolean;
    };

    const clinicId = String(body.clinicId || "").trim();
    const eventId = String(body.event || "").trim();
    if (!clinicId || !eventId) {
      return NextResponse.json({ ok: false, error: "clinicId and event are required" }, { status: 400 });
    }

    // Membership is proven against the clinic named in the body, so a member of one clinic cannot
    // raise an alert inside another.
    const staff = await requireStaffUser(request, clinicId);
    if (!staff.ok) return staff.response;

    const meta = notifyEvent(eventId);
    if (!meta) return NextResponse.json({ ok: false, error: "Unknown event" }, { status: 400 });

    const isAdmin = isFullAccessRole(staff.role) || staff.isSuperAdmin;
    if (!isAdmin && !CLIENT_RAISABLE.has(eventId)) {
      return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
    }

    const test = body.test === true;
    if (test && !isAdmin) {
      return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
    }

    if (LAB_DESK_EVENTS.has(eventId) && !test) {
      // The same door as writing the case: lab work needs access.lab at THIS clinic (Owner/Admin pass).
      if (!staff.isSuperAdmin && !holdsPermission(staff.role, staff.permissions, "access.lab")) {
        return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
      }
      return await raiseLabDesk(clinicId, eventId, body.data, staff.uid);
    }

    // A test of a scheduled report sends the real report — today's figures, to this person only —
    // because a placeholder proves the switch and nothing about the report.
    if (test && meta.report) {
      const result = await sendStaffReport({ clinicId, event: meta, uids: [staff.uid], test: true, allowOutsiders: staff.isSuperAdmin });
      return NextResponse.json({ ok: true, ...result, event: undefined, raised: result.raised });
    }

    // A test is addressed to the person who asked for it and nobody else. Sending the clinic's
    // whole staff a fake "a patient is waiting" to prove a switch works is how a team learns to
    // ignore the alert that matters.
    const title = test ? `🧪 ${String(body.title || meta.en).slice(0, 120)}` : String(body.title || meta.en).slice(0, 200);
    const text = test
      ? `This is a test, sent only to you. ${String(body.body || meta.whenEn)}`.slice(0, 400)
      : String(body.body || meta.whenEn).slice(0, 400);

    const result = await deliverClinicNotification(
      clinicId,
      { title, body: text },
      {
        event: eventId,
        ...(test ? { uids: [staff.uid], allowOutsiders: staff.isSuperAdmin } : {}),
        ...(body.actionUrl ? { actionUrl: String(body.actionUrl).slice(0, 300) } : {}),
        ...(body.data ? { data: body.data } : {}),
      },
    );

    // The case's own dentist hears too (their own switch, off by default). The server reads the case
    // and finds the dentist itself: the browser names the case, never the person to tell.
    const labCaseId = typeof body.data?.labCaseId === "string" ? body.data.labCaseId.trim() : "";
    if (eventId === "labCaseBack" && !test && labCaseId && !labCaseId.includes("/")) {
      await tellCaseDentist(clinicId, labCaseId, staff.uid).catch((e) => console.warn("dentistLabCaseBack failed:", e));
    }

    return NextResponse.json({ ok: true, ...result, event: undefined, raised: result.raised });
  } catch (e: unknown) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Failed" }, { status: 500 });
  }
}
