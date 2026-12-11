import { NextResponse, after } from "next/server";
import { randomUUID } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { requireStaffUser } from "@/lib/apiStaffAuth";
import { actorOf, addHistoryToBatch } from "@/lib/server/history";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { adminDb } from "@/lib/firebaseAdmin";
import { holdsPermission } from "@/lib/permissions";
import { dentistUidFor } from "@/lib/alerts/dentistOf";
import { deliverClinicNotification } from "@/lib/notificationDelivery";
import { assertRowBranchAllowed } from "@/lib/server/branchAccess";
import { applyLineChange, cleanLineText, noteFields, personLine, type LineChange, type NoteLine } from "@/lib/noteLines";

/**
 * Add, edit or delete one signed line of a booking's visit note (website and dentist app).
 *
 *   POST { clinicId, appointmentId, action: "add" | "edit" | "delete", lineId?, text? }
 *
 * - add: anyone at the clinic who may see appointments (`access.appointments`; admins pass).
 * - edit / delete: ONLY the line's own writer — nobody changes another person's words, the owner
 *   included (owner decision, spec §5.1). The old unsigned note and system text are locked.
 *
 * The name and role on a line are the server's: the caller's staff row at this clinic (by uid, then
 * by id), else their profile name; the role is their role at this clinic. The body never names them.
 *
 * One Firestore transaction reads the booking, applies the change (`applyLineChange`, which stores
 * an old booking's legacy note for real on the first change) and writes `noteLines` together with
 * the rebuilt `notes`, so every screen that reads `notes` stays right.
 *
 * A person whose branches are ticked may write only on bookings of those branches (the row's own
 * branch decides, as for every other row: `assertRowBranchAllowed`).
 *
 * `modifiedBy` is left alone: a line is not an edit of the whole booking, and the patient's Notes
 * tab reads `modifiedBy` as the note's writer. The lines carry their own stamp, `noteLinesUpdatedAt`.
 *
 * When someone other than the booking's own dentist adds a line, that dentist is told
 * (`noteLineAdded`, off by default), after the answer has gone. The alert never fails the write.
 */

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const ACTIONS = new Set(["add", "edit", "delete"]);

const REASON_STATUS: Record<string, number> = { notFound: 404, notYours: 403, locked: 403, badText: 400 };

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const clinicId = str(body.clinicId);
    const appointmentId = str(body.appointmentId);
    const action = str(body.action);
    const lineId = str(body.lineId);
    if (!clinicId || clinicId.includes("/") || !appointmentId || appointmentId.includes("/") || !ACTIONS.has(action)) {
      return NextResponse.json({ ok: false, error: "clinicId, appointmentId and action (add/edit/delete) are required" }, { status: 400 });
    }
    if (action !== "add" && (!lineId || lineId.includes("/"))) {
      return NextResponse.json({ ok: false, error: "lineId is required" }, { status: 400 });
    }
    const text = action === "delete" ? "" : cleanLineText(body.text);
    if (action !== "delete" && !text) {
      return NextResponse.json({ ok: false, reason: "badText", error: "The line must be 1 to 1000 characters." }, { status: 400 });
    }

    const staff = await requireStaffUser(request, clinicId);
    if (!staff.ok) return staff.response;
    if (action === "add" && !holdsPermission(staff.role, staff.permissions, "access.appointments")) {
      return NextResponse.json({ ok: false, error: "You do not have permission to do this (access.appointments)." }, { status: 403 });
    }

    // One read of the staff list serves both the signature and "who is this booking's dentist".
    const staffRows = (await adminClinicCollection(clinicId, "staff").get()).docs.map((d) => {
      const x = d.data() || {};
      return { id: d.id, uid: str(x.uid), name: str(x.name), role: str(x.role) };
    });
    const mine = staffRows.find((r) => r.uid === staff.uid) ?? staffRows.find((r) => r.id === staff.uid);
    const name = mine?.name || staff.name;
    const role = staff.role || mine?.role || "";

    const now = Date.now();
    const change: LineChange =
      action === "add"
        ? { action: "add", line: personLine({ id: randomUUID().replace(/-/g, "").slice(0, 20), text: text!, uid: staff.uid, name, role, at: now }) }
        : action === "edit"
          ? { action: "edit", lineId, uid: staff.uid, text: text!, at: now }
          : { action: "delete", lineId, uid: staff.uid };

    const ref = adminClinicDoc(clinicId, "appointments", appointmentId);
    // Another branch's booking is not this person's to write on. Read before the transaction: a
    // line write never changes the booking's branch.
    const before = await ref.get();
    if (!before.exists) return NextResponse.json({ ok: false, reason: "notFound" }, { status: 404 });
    const gate = await assertRowBranchAllowed({ clinicId, uid: staff.uid, role: staff.role, rowBranchId: before.data()?.branchId });
    if (!gate.ok) {
      return NextResponse.json({ ok: false, reason: "branch_forbidden", error: "This booking belongs to another branch." }, { status: 403 });
    }

    const outcome = await adminDb().runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return { ok: false as const, reason: "notFound" as const, appointment: null };
      const appointment = snap.data() || {};
      const result = applyLineChange(appointment, change);
      if (!result.ok) return { ...result, appointment };
      tx.update(ref, { ...noteFields(result.lines), noteLinesUpdatedAt: FieldValue.serverTimestamp() });
      addHistoryToBatch(tx, {
        clinicId, kind: "change", action: action === "add" ? "create" : action === "edit" ? "update" : "delete",
        area: "appointment_note", collection: "appointments", docId: appointmentId,
        patientId: str(appointment.patientId) || null, patientName: str(appointment.patientName) || null,
        by: actorOf(staff), via: `appointments/note-lines:${action}`, source: "server",
        changes: action === "delete" ? [] : [{ field: "note", from: null, to: text ?? null }],
      });
      return { ...result, appointment };
    });

    if (!outcome.ok) {
      return NextResponse.json({ ok: false, reason: outcome.reason }, { status: REASON_STATUS[outcome.reason] ?? 400 });
    }

    if (action === "add" && outcome.line && outcome.appointment) {
      const { line, appointment } = outcome;
      later(() => tellTheDentist(clinicId, appointmentId, appointment, line, staff.uid, staffRows).catch((e) => console.warn("noteLineAdded failed:", e)));
    }

    return NextResponse.json({ ok: true, ...(outcome.line ? { line: outcome.line } : {}), lines: noteFields(outcome.lines).noteLines });
  } catch (error) {
    console.error("note-lines failed", error);
    return NextResponse.json({ ok: false, error: "Could not save the note." }, { status: 500 });
  }
}

/** Run after the answer has gone (after()); outside a request (a script, a test) just start it. */
function later(task: () => Promise<void>) {
  try {
    after(task);
  } catch {
    void task();
  }
}

/** The booking's own dentist hears about a line somebody else added. Never a broadcast. */
async function tellTheDentist(
  clinicId: string,
  appointmentId: string,
  appointment: Record<string, unknown>,
  line: NoteLine,
  writerUid: string,
  staffRows: { id: string; uid: string; name: string; role: string }[]
) {
  const dentistUid = dentistUidFor(appointment, staffRows);
  if (!dentistUid || dentistUid === writerUid) return;
  const patient = str(appointment.patientName) || "A patient";
  const bodyText = `${line.name}: ${line.text}`.replace(/\s+/g, " ");
  await deliverClinicNotification(
    clinicId,
    { title: `New note · ${patient}`, body: bodyText.length > 140 ? `${bodyText.slice(0, 139)}…` : bodyText },
    {
      event: "noteLineAdded",
      uids: [dentistUid],
      data: { screen: "day", appointmentId, patientId: str(appointment.patientId) || undefined },
    }
  );
}
