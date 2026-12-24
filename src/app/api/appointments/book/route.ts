import { NextResponse } from "next/server";
import { freePatientsFull } from "@/lib/server/freePlanUsage";
import { FREE_REFUSALS } from "@/lib/freePlan";
import { FieldValue } from "firebase-admin/firestore";
import { requireStaffUser } from "@/lib/apiStaffAuth";
import { actorOf, addHistoryToBatch } from "@/lib/server/history";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { adminDb } from "@/lib/firebaseAdmin";
import { holdsPermission } from "@/lib/permissions";
import { assertRowBranchAllowed } from "@/lib/server/branchAccess";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";
import { parseClinicBranches } from "@/lib/clinicLocations";
import { judgeEdit, newAppointmentFields, newPatientFields, ownerLine, parseBookBody, type CreateInput, type EditInput, type Place } from "@/lib/deskBooking";
import { movedFromFields } from "@/lib/movedFrom";
import { newBookingNoteFields } from "@/lib/noteLines";
import { phoneIndexFields } from "@/lib/patientPhone";
import { sendAppointmentPatientMessage } from "@/lib/patientNotifications";
import { deliverClinicNotification } from "@/lib/notificationDelivery";
import { CLAIMS_COLLECTION, isLineRemoved, parseClaim } from "@/lib/insurance/claims";
import type { ClaimLink } from "@/lib/insurance/appointments";

/**
 * Book, move and cancel from the desk phone app — the Appointment tab of the booking pop-up.
 *
 *   POST { action: "create", clinicId, patientId | newPatient: { name, phone }, doctorId | null,
 *          date "YYYY-MM-DD", time, duration, treatment?, patientKind?, workKind?, note?, branchId?, roomId?,
 *          tell?, requestKey? }
 *     200 { ok: true, appointmentId, patientId, repeat, whatsapp }
 *   POST { action: "edit", clinicId, appointmentId, date?, time?, doctorId?, duration?, treatment?,
 *          patientKind?, workKind?, status?: "Cancelled" | "No Show", claimLinks?, tell? }
 *   claimLinks: [{ claimId, claimLine }] — the insurance approval services the visit is for (create
 *   or edit; [] unlinks). Each must be this patient's, on an approval not cancelled.
 *     200 { ok: true, changed: true, whatsapp }   409 { reason: "closed" | "nothing", current }
 *
 * The website's booking pop-up does all of this in the browser (lib/bookingService saveBooking);
 * this writes the same shape on the server (lib/deskBooking), with the same side effects:
 *
 * - Who: `appointments.add` to book, `appointments.edit` to change; a new patient also needs
 *   `patients.add`. Admins pass. A branch-scoped person books and changes only their branches.
 * - The booking and the clinic's history row are written in one transaction. A `requestKey` makes a
 *   repeated create (a double tap, a retry after a lost answer) come back as the booking it made.
 * - A move writes "Moved from" (`movedFromFields`) and, when the patient is to be told, marks the
 *   booking for the clinic's own delayed "your visit moved" message (/api/automation/
 *   appointment-notices), exactly as the pop-up does: one message after the dust settles.
 * - New booking and cancellation tell the patient at once through the clinic's own gates
 *   (`sendAppointmentPatientMessage`: automation switch, template, opt-out, phone on file), unless
 *   the desk turned "Tell on WhatsApp" off. A no-show tells the patient nothing.
 * - The owner's alerts (booked, walk-in, changed, no-show, same-day cancel) go through the
 *   notification centre, as the website's /api/whatsapp/owner-alert sends them.
 */

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
type Staff = Extract<Awaited<ReturnType<typeof requireStaffUser>>, { ok: true }>;

function refuse(status: number, reason: string, error?: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ ok: false, reason, ...(error ? { error } : {}), ...extra }, { status });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const parsed = parseBookBody(body);
    if (!parsed.ok) return refuse(400, parsed.reason, parsed.error);
    const input = parsed.input;

    const staff = await requireStaffUser(request, input.clinicId);
    if (!staff.ok) return staff.response;
    const need = input.action === "create" ? "appointments.add" : "appointments.edit";
    if (!holdsPermission(staff.role, staff.permissions, need)) {
      return refuse(403, "no_permission", `You do not have permission to do this (${need}).`);
    }
    // The clinic's own name for this person, as the visit-note lines and the status route sign.
    const mine = await adminClinicCollection(input.clinicId, "staff").where("uid", "==", staff.uid).limit(1).get();
    const by = str(mine.docs[0]?.data()?.name) || staff.name || "System";
    const profile = await adminDb().doc(`users/${staff.uid}`).get();
    const lang: "en" | "ar" = profile.data()?.language === "ar" ? "ar" : "en";

    return input.action === "create" ? await create(input, staff, by, lang) : await edit(input, staff, by, lang);
  } catch (error) {
    console.error("appointments/book failed", error);
    return NextResponse.json({ ok: false, error: "Could not save." }, { status: 500 });
  }
}

/** The dentist's name on the booking, from the clinic's staff row. null = General, "" = unknown. */
async function dentistName(clinicId: string, doctorId: string | null): Promise<string | null> {
  if (!doctorId) return "";
  const snap = await adminClinicDoc(clinicId, "staff", doctorId).get();
  return snap.exists ? str(snap.data()?.name) : null;
}

/** The branch's and room's names from settings/locations; a room counts only inside its branch. */
async function placeOf(clinicId: string, branchId: string | null | undefined, roomId: string | null | undefined): Promise<Place> {
  if (!branchId && !roomId) return { branchName: null, roomName: null };
  const snap = await adminClinicDoc(clinicId, "settings", "locations").get();
  const branches = parseClinicBranches(snap.data());
  const branch = branchId ? branches.find((b) => b.id === branchId) : undefined;
  const room = roomId ? (branch ? branch.rooms : branches.flatMap((b) => b.rooms)).find((r) => r.id === roomId) : undefined;
  return { branchName: branch?.name || null, roomName: room?.name || null };
}

/**
 * The approval services a visit is linked to must be this patient's, on an approval that is not
 * cancelled, and be services the approval still has. null = fine; otherwise the refusal to send.
 */
async function claimLinksRefusal(clinicId: string, patientId: string, links: readonly ClaimLink[]) {
  if (!links.length) return null;
  if (!patientId) return refuse(400, "badClaimLink", "Pick the patient before linking an insurance approval.");
  for (const claimId of new Set(links.map((l) => l.claimId))) {
    const snap = claimId.includes("/") ? null : await adminClinicDoc(clinicId, CLAIMS_COLLECTION, claimId).get();
    const claim = snap?.exists ? parseClaim(snap.id, snap.data()) : null;
    if (!claim || claim.patientId !== patientId) return refuse(400, "badClaimLink", "That insurance approval is not this patient's.");
    if (claim.status === "cancelled") return refuse(400, "badClaimLink", "That insurance approval is cancelled.");
    for (const l of links.filter((x) => x.claimId === claimId)) {
      if (l.claimLine >= claim.lines.length || isLineRemoved(claim, l.claimLine)) return refuse(400, "badClaimLink", "That service is no longer on the approval.");
    }
  }
  return null;
}

/** Sent after the save; a messaging problem never makes a saved booking look unsaved. */
async function tell(run: () => ReturnType<typeof sendAppointmentPatientMessage>): Promise<string> {
  try {
    const outcome = await run();
    return outcome.status;
  } catch (e) {
    console.warn("appointments/book: patient message failed", e);
    return "failed";
  }
}

async function ownerAlert(clinicId: string, event: string, title: string, text: string): Promise<void> {
  try {
    await deliverClinicNotification(clinicId, { title, body: text.slice(0, 400) }, { event, whatsappText: text.slice(0, 3000), data: { screen: "day" } });
  } catch (e) {
    console.warn("appointments/book: owner alert failed", event, e);
  }
}

async function create(input: CreateInput, staff: Staff, by: string, lang: "en" | "ar") {
  const { clinicId } = input;
  if (input.newPatient && !holdsPermission(staff.role, staff.permissions, "patients.add")) {
    return refuse(403, "no_permission", "You do not have permission to do this (patients.add).");
  }
  const gate = await assertRowBranchAllowed({ clinicId, uid: staff.uid, role: staff.role, rowBranchId: input.branchId });
  if (!gate.ok) return refuse(403, "branch_forbidden", "This branch is not yours.");

  const doctor = await dentistName(clinicId, input.doctorId);
  if (doctor === null) return refuse(400, "badDentist", "That dentist is not on this clinic's team.");
  const { branchName, roomName } = await placeOf(clinicId, input.branchId, input.roomId);

  // A repeat of the same request is the booking it made, never a second one.
  const ref = input.requestKey ? adminClinicCollection(clinicId, "appointments").doc(`desk_${input.requestKey}`) : adminClinicCollection(clinicId, "appointments").doc();
  let patientRow: Record<string, unknown> | null = null;
  if (input.patientId) {
    const p = await adminClinicDoc(clinicId, "patients", input.patientId).get();
    if (!p.exists) return refuse(404, "patientNotFound", "That patient is not in this clinic.");
    patientRow = p.data() || {};
  }
  const linkRefusal = await claimLinksRefusal(clinicId, input.patientId, input.claimLinks);
  if (linkRefusal) return linkRefusal;

  if (input.newPatient && !(await ref.get()).exists && (await freePatientsFull(clinicId))) {
    return refuse(403, "plan-patients-full", FREE_REFUSALS["plan-patients-full"].en);
  }

  const now = new Date();
  const outcome = await adminDb().runTransaction(async (tx) => {
    const existing = await tx.get(ref);
    if (existing.exists) return { repeat: true as const, patientId: str(existing.data()?.patientId), patientName: str(existing.data()?.patientName) };
    let patientId = input.patientId;
    let patientName = str(patientRow?.name);
    if (input.newPatient) {
      // The clinic's file number, from the same counter the website's new-patient forms use.
      const counterRef = adminClinicDoc(clinicId, "settings", "counters");
      const counter = await tx.get(counterRef);
      const last = Number(counter.data()?.patientId);
      const next = Number.isFinite(last) && last > 0 ? last + 1 : 1000;
      tx.set(counterRef, { patientId: next }, { merge: true });
      const pRef = adminClinicCollection(clinicId, "patients").doc();
      tx.set(pRef, {
        ...newPatientFields(input.newPatient, `PT-${next}`),
        ...phoneIndexFields({ phone: input.newPatient.phone }),
        ...(input.branchId ? { branchId: input.branchId } : {}),
        createdAt: FieldValue.serverTimestamp(),
      });
      patientId = pRef.id;
      patientName = input.newPatient.name;
    }
    const fields = newAppointmentFields(input, { patientId, patientName, doctor, branchName, roomName, by, now });
    tx.set(ref, {
      ...fields,
      ...newBookingNoteFields(input.note, { uid: staff.uid, name: by, role: staff.role || "" }, now.getTime()),
      createdAt: FieldValue.serverTimestamp(),
    });
    addHistoryToBatch(tx, {
      clinicId, kind: "change", action: "create", area: "appointment", collection: "appointments", docId: ref.id,
      patientId, patientName, by: actorOf(staff), via: "appointments/book:create", source: "server",
      changes: [{ field: "date", from: null, to: `${input.date} ${input.time}` }],
    });
    return { repeat: false as const, patientId, patientName };
  });

  let whatsapp = "none";
  if (!outcome.repeat) {
    const a = { patientName: outcome.patientName, date: input.date, time: input.time, doctor };
    await ownerAlert(clinicId, "appointmentAdded", "Appointment booked", ownerLine("add", a, lang));
    if (input.date === ymdInTimeZone(clinicTimeZone(), now)) await ownerAlert(clinicId, "walkInBooked", "Walk-in booked", ownerLine("walkIn", a, lang));
    if (input.tell && outcome.patientId) {
      whatsapp = await tell(() =>
        sendAppointmentPatientMessage({ clinicId, patientId: outcome.patientId, template: "new", date: input.date, time: input.time, doctor, ...(patientRow ? { patient: patientRow } : {}) }),
      );
    }
  }
  return NextResponse.json({ ok: true, appointmentId: ref.id, patientId: outcome.patientId, repeat: outcome.repeat, whatsapp });
}

/** A history line's value: plain values as they are, a list (the plan jobs) as how many. */
function logValue(v: unknown): string | number | null {
  if (Array.isArray(v)) return `${v.length} plan job${v.length === 1 ? "" : "s"}`;
  return (v as string | number | null | undefined) ?? null;
}

async function edit(input: EditInput, staff: Staff, by: string, lang: "en" | "ar") {
  const { clinicId, appointmentId } = input;
  const ref = adminClinicDoc(clinicId, "appointments", appointmentId);
  const before = await ref.get();
  if (!before.exists) return refuse(404, "notFound");
  const gate = await assertRowBranchAllowed({ clinicId, uid: staff.uid, role: staff.role, rowBranchId: before.data()?.branchId });
  if (!gate.ok) return refuse(403, "branch_forbidden", "This booking belongs to another branch.");
  if (input.branchId) {
    const to = await assertRowBranchAllowed({ clinicId, uid: staff.uid, role: staff.role, rowBranchId: input.branchId });
    if (!to.ok) return refuse(403, "branch_forbidden", "This branch is not yours.");
  }
  if (input.claimLinks?.length) {
    const linkRefusal = await claimLinksRefusal(clinicId, str(before.data()?.patientId), input.claimLinks);
    if (linkRefusal) return linkRefusal;
  }
  const place = await placeOf(clinicId, input.branchId !== undefined ? input.branchId : str(before.data()?.branchId) || null, input.roomId);
  const doctor = input.doctorId !== undefined ? await dentistName(clinicId, input.doctorId) : "";
  if (doctor === null) return refuse(400, "badDentist", "That dentist is not on this clinic's team.");

  const now = new Date();
  const outcome = await adminDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { kind: "notFound" as const };
    const prev = snap.data() || {};
    const verdict = judgeEdit(prev, input, doctor, place);
    if (!verdict.ok) return { kind: "refused" as const, reason: verdict.reason, current: verdict.current };
    const status = verdict.fields.status as string | undefined;
    tx.update(ref, {
      ...verdict.fields,
      ...("date" in verdict.fields || "time" in verdict.fields ? movedFromFields(prev, verdict.next.date, verdict.next.time, "desk") : {}),
      ...(verdict.scheduleChanged && input.tell && !status ? { changeNoticePendingAt: Date.now() } : {}),
      ...(status ? { statusHistory: FieldValue.arrayUnion({ status, timestamp: now, modifiedBy: by }) } : {}),
      modifiedBy: by,
      updatedAt: FieldValue.serverTimestamp(),
    });
    addHistoryToBatch(tx, {
      clinicId, kind: "change", action: "update", area: "appointment", collection: "appointments", docId: appointmentId,
      patientId: str(prev.patientId) || null, patientName: str(prev.patientName) || null,
      by: actorOf(staff), via: `appointments/book:${status === "Cancelled" ? "cancel" : status === "No Show" ? "noShow" : "edit"}`, source: "server",
      changes: Object.keys(verdict.fields).map((field) => ({ field, from: logValue(prev[field]), to: logValue(verdict.fields[field]) })),
    });
    return { kind: "changed" as const, prev, verdict };
  });

  if (outcome.kind === "notFound") return refuse(404, "notFound");
  if (outcome.kind === "refused") return refuse(409, outcome.reason, undefined, { current: outcome.current });

  const { prev, verdict } = outcome;
  const nowDoctor = "doctor" in verdict.fields ? String(verdict.fields.doctor) : str(prev.doctor);
  const a = { patientName: str(prev.patientName), date: verdict.next.date, time: verdict.next.time, doctor: nowDoctor };
  if (verdict.ownerSees) await ownerAlert(clinicId, "appointmentEdited", "Appointment changed", ownerLine("edit", a, lang));
  if (verdict.becameNoShow) await ownerAlert(clinicId, "noShowMarked", "No-show", ownerLine("noShow", a, lang));
  if (verdict.becameCancelled && verdict.next.date === ymdInTimeZone(clinicTimeZone(), now)) {
    await ownerAlert(clinicId, "sameDayCancellation", "Same-day cancellation", ownerLine("sameDayCancel", a, lang));
  }
  let whatsapp = "none";
  if (verdict.becameCancelled && input.tell && str(prev.patientId)) {
    whatsapp = await tell(() =>
      sendAppointmentPatientMessage({ clinicId, patientId: str(prev.patientId), template: "cancel", date: verdict.next.date, time: verdict.next.time, doctor: nowDoctor }),
    );
  } else if (verdict.scheduleChanged && input.tell) {
    whatsapp = "later";
  }
  return NextResponse.json({ ok: true, changed: true, whatsapp });
}
