import { reportServerError } from "@/lib/server/reportError";
/**
 * The only door into an ortho patient's clinical record: the diagnosis sheet (`ortho_files`, one
 * per patient, id = patient id) and the adjustment visits (`ortho_visits`).
 *
 * Plan: docs/superpowers/plans/2026-12-11-ortho-clinical.md, Task 3.
 *
 * Who may write: a member holding `clinical.edit` whose staff row is a dentist (`isDentistStaff`),
 * or the Owner / an Admin. Removing a visit is the Owner's or an Admin's alone, and it only marks
 * the visit removed. Everything is gated on the clinic's `orthoPlans` switch, like the money route.
 *
 * Photos are uploaded to Storage by the browser, under the record's own folder, and attached here
 * only when their path and download link both point into that folder (`acceptOrthoPhoto`).
 * Removing a photo drops it from the record; the stored object stays (storage rules deny deletes).
 *
 * A refusal writes nothing. Nothing written here is ever `undefined`: every field comes from the
 * Task 1 cleaners or is set explicitly.
 */

import { NextResponse } from "next/server";
import { FieldValue, type DocumentSnapshot } from "firebase-admin/firestore";
import { adminBucketName, adminDb } from "@/lib/firebaseAdmin";
import { adminClinicCollection, adminClinicDoc, resolveUserClinicId } from "@/lib/adminClinicDb";
import { requireStaffPermission } from "@/lib/apiStaffAuth";
import { hasFeature } from "@/lib/subscriptions";
import type { Clinic } from "@/types/saas";
import { isFullAccessRole } from "@/lib/permissions";
import { isDentistStaff } from "@/lib/staffRoles";
import { logActivityServer } from "@/lib/server/systemLog";
import { orthoFilePhotoFolder, orthoVisitPhotoFolder } from "@/lib/storagePaths";
import { acceptOrthoPhoto } from "@/lib/ortho/clinicalPhotos";
import {
  cleanOrthoFileInput,
  cleanOrthoVisitInput,
  ORTHO_FILE_MAX_PHOTOS,
  ORTHO_STAGES,
  ORTHO_VISIT_MAX_PHOTOS,
  type OrthoPhoto,
  type OrthoStage,
} from "@/lib/ortho/clinical";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FILES = "ortho_files";
const VISITS = "ortho_visits";
const PLANS = "ortho_plans";

type Actor = { uid: string; name: string; role: string };
type Body = Record<string, unknown>;
/** The caller's own staff row when it is a dentist's, else null (an Owner / Admin who is not one). */
type Writer = { dentist: { id: string; name: string } | null };

/** A refusal, answered by the dispatcher as `{ ok: false, reason, error }`. `error` is English / Arabic. */
class ClinicalRefusal extends Error {
  constructor(readonly status: number, readonly reason: string, readonly text: string) {
    super(reason);
    this.name = "ClinicalRefusal";
  }
}
const refuse = (status: number, reason: string, text: string) => new ClinicalRefusal(status, reason, text);
const badInput = (text: string) => refuse(400, "BAD_INPUT", text);

const idOf = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
/**
 * A document id from the body: blank when absent or blank (the callers that need one refuse a blank
 * one), a 400 when it could not be a Firestore id: a "/", "." or "..", a reserved `__x__` name, or
 * over 200 characters. Without this the Admin SDK throws and the caller would see a 500.
 */
function docId(v: unknown): string {
  const id = idOf(v);
  if (!id) return "";
  if (id.includes("/") || id === "." || id === ".." || /^__.*__$/.test(id) || id.length > 200) {
    throw badInput("That record id is not valid. / رقم السجل ده مش صحيح.");
  }
  return id;
}

const stamp = (actor: Actor) => ({ updatedAt: FieldValue.serverTimestamp(), updatedBy: actor.uid, updatedByName: actor.name });
const created = (actor: Actor) => ({ createdAt: FieldValue.serverTimestamp(), createdBy: actor.uid, createdByName: actor.name });

/** One line in the clinic's activity log (the same collection and shape the money route's audit writes to). */
function logLine(clinicId: string, actor: Actor, action: string, details: string) {
  return logActivityServer({ clinicId, user: actor, action, details, severity: "LOW", module: "clinical" });
}

// ---------------------------------------------------------------------------------------------
// Reads shared by the actions
// ---------------------------------------------------------------------------------------------

/**
 * The caller's own staff row, read-only: the row whose `uid` is theirs, else the row whose id is
 * their uid (unless it is linked to someone else). Never by email: the email on a users doc is
 * self-editable, so matching on it would let anyone claim an unlinked dentist's row. Nothing is
 * written here (unlike `myStaffRow`, which links rows for clock-in).
 */
async function linkedStaffRow(clinicId: string, uid: string): Promise<DocumentSnapshot | null> {
  const staff = adminClinicCollection(clinicId, "staff");
  const byUid = await staff.where("uid", "==", uid).limit(1).get();
  if (!byUid.empty) return byUid.docs[0];
  const byId = await staff.doc(uid).get();
  if (!byId.exists) return null;
  const linked = byId.data()?.uid;
  if (typeof linked === "string" && linked.trim() && linked !== uid) return null;
  return byId;
}

/**
 * Is the caller allowed to write here at all? Decided from server-side data only: the role from
 * `clinicRoles` (Owner / Admin / Dentist), or a staff row linked to them that is a dentist's.
 * `dentist` is that row when there is one, so a visit they record carries them as its doctor.
 */
async function writerFor(clinicId: string, actor: Actor): Promise<Writer> {
  const row = await linkedStaffRow(clinicId, actor.uid);
  const data = row?.data();
  if (row && data && isDentistStaff(data)) {
    const name = typeof data.name === "string" && data.name.trim() ? data.name.trim() : actor.name;
    return { dentist: { id: row.id, name } };
  }
  if (isFullAccessRole(actor.role) || isDentistStaff({ role: actor.role })) return { dentist: null };
  throw refuse(403, "NOT_A_DENTIST", "Only a dentist can write the ortho record. / الطبيب بس هو اللي يكتب في ملف التقويم.");
}

/** The patient, in THIS clinic, or a 404. */
async function readPatient(clinicId: string, patientId: string): Promise<{ id: string; name: string }> {
  if (!patientId) throw badInput("Choose the patient. / اختار المريض.");
  const snap = await adminClinicDoc(clinicId, "patients", patientId).get();
  if (!snap.exists) throw refuse(404, "NO_PATIENT", "That patient no longer exists. / المريض ده مش موجود.");
  const name = snap.data()?.name;
  return { id: patientId, name: typeof name === "string" ? name : "" };
}

/** A staff member who is a dentist, or a 400. */
async function readDentist(clinicId: string, doctorId: string): Promise<{ id: string; name: string }> {
  const snap = doctorId ? await adminClinicDoc(clinicId, "staff", doctorId).get() : null;
  const data = snap?.exists ? snap.data() : null;
  if (!data || !isDentistStaff(data)) throw badInput("Choose the dentist from the staff list. / اختار الطبيب من قائمة الفريق.");
  return { id: doctorId, name: typeof data.name === "string" ? data.name : "" };
}

/** The fields a diagnosis sheet is created with when an action other than save-file opens it. */
const fileStub = (patient: { id: string; name: string }, actor: Actor) => ({
  patientId: patient.id,
  patientName: patient.name,
  photos: [] as OrthoPhoto[],
  ...created(actor),
});

/** A visit that may still be changed: it exists, it is this patient's, and it is not removed. */
function assertVisitOpen(data: Record<string, unknown> | undefined, patientId: string): Record<string, unknown> {
  if (!data) throw refuse(404, "NOT_FOUND", "That visit no longer exists. Refresh and try again. / الزيارة دي مش موجودة. حدّث الصفحة وحاول تاني.");
  if (data.patientId !== patientId) throw badInput("That visit belongs to another patient. / الزيارة دي لمريض تاني.");
  if (data.removed === true) throw refuse(400, "VISIT_REMOVED", "That visit was removed, so it can't change. / الزيارة دي اتشالت، فمينفعش تتعدّل.");
  return data;
}

// ---------------------------------------------------------------------------------------------
// save-file / set-stage
// ---------------------------------------------------------------------------------------------

async function saveFile(clinicId: string, actor: Actor, patient: { id: string; name: string }, body: Body) {
  // The stage and tray belong to set-stage: a save never changes them, and a new sheet starts at
  // "records" with no tray, whatever the form sent.
  const { stage: _stage, currentTray: _tray, ...file } = cleanOrthoFileInput(body.file);
  void _stage;
  void _tray;
  const doctorId = docId(body.doctorId);
  const doctor = doctorId ? await readDentist(clinicId, doctorId) : null;
  const ref = adminClinicDoc(clinicId, FILES, patient.id);
  const fields = {
    patientId: patient.id,
    patientName: patient.name,
    ...file,
    ...(doctor ? { doctorId: doctor.id, doctorName: doctor.name } : {}),
    ...stamp(actor),
  };
  const isNew = await adminDb().runTransaction(async (txn) => {
    const snap = await txn.get(ref);
    // The photos are added and removed by their own actions; a save never touches them.
    if (snap.exists) txn.update(ref, fields);
    else txn.set(ref, { ...fields, stage: "records", currentTray: null, photos: [], ...created(actor) });
    return !snap.exists;
  });
  await logLine(clinicId, actor, "Ortho Diagnosis Saved", `${patient.name || patient.id}: diagnosis sheet ${isNew ? "started" : "updated"}`);
  return NextResponse.json({ ok: true, patientId: patient.id });
}

async function setStage(clinicId: string, actor: Actor, patient: { id: string; name: string }, body: Body) {
  const stage = body.stage as OrthoStage;
  if (!(ORTHO_STAGES as readonly string[]).includes(stage as string)) throw badInput("Choose the stage. / اختار المرحلة.");
  const change: { stage: OrthoStage; currentTray?: number | null } = { stage };
  if (body.currentTray !== undefined) {
    const raw = body.currentTray;
    if (raw === null || raw === "") change.currentTray = null;
    else {
      const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : NaN;
      if (!Number.isInteger(n) || n < 0 || n > 999) throw badInput("The tray number must be a whole number from 0 to 999. / رقم الطقم لازم يكون رقم صحيح من ٠ لـ ٩٩٩.");
      change.currentTray = n;
    }
  }
  const ref = adminClinicDoc(clinicId, FILES, patient.id);
  await adminDb().runTransaction(async (txn) => {
    const snap = await txn.get(ref);
    if (snap.exists) txn.update(ref, { ...change, ...stamp(actor) });
    else txn.set(ref, { ...fileStub(patient, actor), ...change, ...stamp(actor) });
  });
  await logLine(clinicId, actor, "Ortho Stage Changed", `${patient.name || patient.id}: stage ${stage}${change.currentTray != null ? `, tray ${change.currentTray}` : ""}`);
  return NextResponse.json({ ok: true, patientId: patient.id });
}

// ---------------------------------------------------------------------------------------------
// save-visit / remove-visit
// ---------------------------------------------------------------------------------------------

/** Is the appointment an ortho emergency? The appointment must be this patient's. */
async function appointmentIsEmergency(clinicId: string, appointmentId: string, patientId: string): Promise<boolean> {
  if (!appointmentId) return false;
  const snap = await adminClinicDoc(clinicId, "appointments", appointmentId).get();
  if (!snap.exists) throw badInput("That appointment no longer exists. / الميعاد ده مش موجود.");
  const data = snap.data() || {};
  if (data.patientId !== patientId) throw badInput("That appointment belongs to another patient. / الميعاد ده لمريض تاني.");
  return data.orthoEmergency === true;
}

async function saveVisit(clinicId: string, actor: Actor, writer: Writer, patient: { id: string; name: string }, body: Body) {
  const cleaned = cleanOrthoVisitInput(body.visit);
  if (!cleaned.ok) throw badInput(cleaned.error);
  const visit = cleaned.visit;
  const visitId = docId(body.visitId);
  const sentAppointmentId = docId(body.appointmentId);

  if (visitId) {
    // Update: the visit must exist, be this patient's and not be removed. Who made it, its doctor,
    // its case and its appointment stay as they were (a sent appointmentId is ignored, and the
    // stored one is never re-checked: the appointment may since have been deleted). `emergency`
    // is what the form says.
    const ref = adminClinicDoc(clinicId, VISITS, visitId);
    await adminDb().runTransaction(async (txn) => {
      assertVisitOpen((await txn.get(ref)).data(), patient.id);
      txn.update(ref, { ...visit, ...stamp(actor) });
    });
    await logLine(clinicId, actor, "Ortho Visit Edited", `${patient.name || patient.id}: visit of ${visit.date} edited`);
    return NextResponse.json({ ok: true, visitId });
  }

  // Create: the doctor is the caller when the caller is a dentist, else the dentist the body names.
  const doctor = writer.dentist ?? (await readDentist(clinicId, docId(body.doctorId)));
  // The appointment is always checked to be this patient's, also when the form already says
  // emergency (never short-circuited).
  const appointmentEmergency = await appointmentIsEmergency(clinicId, sentAppointmentId, patient.id);
  const emergency = visit.emergency || appointmentEmergency;
  const plans = await adminClinicCollection(clinicId, PLANS).where("patientId", "==", patient.id).get();
  const caseId = plans.docs.find((d) => d.data().status === "active")?.id ?? "";
  const fresh = adminClinicCollection(clinicId, VISITS).doc();
  // One record per appointment: when a live (not removed) visit already carries this appointment,
  // the save goes into that visit instead of making a second one (two quick saves from two screens).
  // Read and written in one transaction, so two saves at once cannot both create.
  const result = await adminDb().runTransaction(async (txn) => {
    if (sentAppointmentId) {
      const same = await txn.get(adminClinicCollection(clinicId, VISITS).where("appointmentId", "==", sentAppointmentId));
      const live = same.docs.find((d) => d.data().removed !== true);
      if (live) {
        if (live.data().patientId !== patient.id) {
          throw refuse(409, "APPOINTMENT_TAKEN", "That appointment already has a visit for another patient. / الميعاد ده عليه زيارة لمريض تاني.");
        }
        txn.update(live.ref, { ...visit, emergency, ...stamp(actor) });
        return { visitId: live.id, reused: true };
      }
    }
    txn.set(fresh, {
      patientId: patient.id,
      caseId,
      appointmentId: sentAppointmentId,
      ...visit,
      emergency,
      doctorId: doctor.id,
      doctorName: doctor.name,
      photos: [],
      removed: false,
      ...created(actor),
      ...stamp(actor),
    });
    return { visitId: fresh.id, reused: false };
  });
  if (result.reused) {
    await logLine(clinicId, actor, "Ortho Visit Edited", `${patient.name || patient.id}: visit of ${visit.date} edited (same appointment)`);
  } else {
    await logLine(clinicId, actor, "Ortho Visit Recorded", `${patient.name || patient.id}: visit of ${visit.date} with ${doctor.name || doctor.id}${emergency ? " (emergency)" : ""}`);
  }
  return NextResponse.json({ ok: true, visitId: result.visitId });
}

async function removeVisit(clinicId: string, actor: Actor, body: Body) {
  if (!isFullAccessRole(actor.role)) {
    throw refuse(403, "OWNER_OR_ADMIN_ONLY", "Only the owner or an admin can remove a visit. / المالك أو المدير بس هو اللي يشيل زيارة.");
  }
  const visitId = docId(body.visitId);
  if (!visitId) throw badInput("Which visit? / أنهي زيارة؟");
  const ref = adminClinicDoc(clinicId, VISITS, visitId);
  const result = await adminDb().runTransaction(async (txn) => {
    const snap = await txn.get(ref);
    if (!snap.exists) throw refuse(404, "NOT_FOUND", "That visit no longer exists. Refresh and try again. / الزيارة دي مش موجودة. حدّث الصفحة وحاول تاني.");
    const data = snap.data() || {};
    // Already removed: nothing to do, and who removed it first stays on the record.
    if (data.removed === true) return null;
    txn.update(ref, { removed: true, removedBy: actor.uid, removedAt: FieldValue.serverTimestamp(), ...stamp(actor) });
    return { patientId: idOf(data.patientId), date: idOf(data.date) };
  });
  if (!result) return NextResponse.json({ ok: true, visitId });
  await logLine(clinicId, actor, "Ortho Visit Removed", `Visit ${visitId} of ${result.date || "?"} for patient ${result.patientId || "?"} removed`);
  return NextResponse.json({ ok: true, visitId });
}

// ---------------------------------------------------------------------------------------------
// add-photos / remove-photo
// ---------------------------------------------------------------------------------------------

/** The record a photo action is about, its folder and its cap. */
function photoTarget(clinicId: string, patientId: string, body: Body) {
  const target = body.target;
  if (target === "file") {
    return { kind: "file" as const, ref: adminClinicDoc(clinicId, FILES, patientId), folder: orthoFilePhotoFolder(clinicId, patientId), max: ORTHO_FILE_MAX_PHOTOS };
  }
  if (target === "visit") {
    const visitId = docId(body.visitId);
    if (!visitId) throw badInput("Which visit? / أنهي زيارة؟");
    return { kind: "visit" as const, ref: adminClinicDoc(clinicId, VISITS, visitId), folder: orthoVisitPhotoFolder(clinicId, visitId), max: ORTHO_VISIT_MAX_PHOTOS };
  }
  throw badInput("Add the photo to the sheet or to a visit. / الصورة تتضاف على الملف أو على زيارة.");
}

const storedPhotos = (data: Record<string, unknown> | undefined): Record<string, unknown>[] =>
  Array.isArray(data?.photos) ? (data!.photos as unknown[]).filter((p): p is Record<string, unknown> => !!p && typeof p === "object") : [];

async function addPhotos(clinicId: string, actor: Actor, patient: { id: string; name: string }, body: Body) {
  const t = photoTarget(clinicId, patient.id, body);
  const raw = Array.isArray(body.photos) ? body.photos : [];
  if (raw.length === 0) throw badInput("Choose a photo. / اختار صورة.");
  const accepted: { url: string; path: string }[] = [];
  const bucket = adminBucketName();
  for (const r of raw) {
    const p = acceptOrthoPhoto(t.folder, r, bucket);
    if (!p) throw refuse(400, "BAD_PHOTO", "That photo was not uploaded for this record. Upload it again. / الصورة دي مش مرفوعة للملف ده. ارفعها تاني.");
    if (!accepted.some((a) => a.path === p.path)) accepted.push(p);
  }
  const addedAt = new Date().toISOString();

  const count = await adminDb().runTransaction(async (txn) => {
    const snap = await txn.get(t.ref);
    if (t.kind === "visit") assertVisitOpen(snap.data(), patient.id);
    const current = storedPhotos(snap.data());
    const fresh = accepted.filter((p) => !current.some((c) => c.path === p.path));
    if (current.length + fresh.length > t.max) {
      throw refuse(400, "TOO_MANY_PHOTOS", `Up to ${t.max} photos here. Remove one first. / الحد ${t.max} صور هنا. شيل صورة الأول.`);
    }
    const photos = [...current, ...fresh.map((p): OrthoPhoto => ({ url: p.url, path: p.path, addedAt, addedBy: actor.name }))];
    if (snap.exists) txn.update(t.ref, { photos, ...stamp(actor) });
    else txn.set(t.ref, { ...fileStub(patient, actor), photos, ...stamp(actor) });
    return fresh.length;
  });
  await logLine(clinicId, actor, "Ortho Photos Added", `${patient.name || patient.id}: ${count} photo(s) added to the ${t.kind === "file" ? "diagnosis sheet" : "visit"}`);
  return NextResponse.json({ ok: true, added: count });
}

async function removePhoto(clinicId: string, actor: Actor, patient: { id: string; name: string }, body: Body) {
  const t = photoTarget(clinicId, patient.id, body);
  const path = typeof body.path === "string" ? body.path : "";
  if (!path) throw badInput("Which photo? / أنهي صورة؟");
  await adminDb().runTransaction(async (txn) => {
    const snap = await txn.get(t.ref);
    if (t.kind === "visit") assertVisitOpen(snap.data(), patient.id);
    const current = storedPhotos(snap.data());
    const photos = current.filter((p) => p.path !== path);
    if (photos.length === current.length) throw refuse(404, "NO_PHOTO", "That photo is no longer there. / الصورة دي مش موجودة.");
    // The object in Storage is left where it is: storage rules deny deletes.
    txn.update(t.ref, { photos, ...stamp(actor) });
  });
  await logLine(clinicId, actor, "Ortho Photo Removed", `${patient.name || patient.id}: a photo removed from the ${t.kind === "file" ? "diagnosis sheet" : "visit"}`);
  return NextResponse.json({ ok: true });
}

// ---------------------------------------------------------------------------------------------

const ACTIONS = new Set(["save-file", "set-stage", "save-visit", "remove-visit", "add-photos", "remove-photo"]);

export async function POST(request: Request) {
  let body: Body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
  }
  if (!body || typeof body !== "object") return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });

  const action = String(body.action || "");
  if (!ACTIONS.has(action)) return NextResponse.json({ ok: false, error: "Unknown action." }, { status: 400 });

  const requestedClinicId = typeof body.clinicId === "string" ? body.clinicId : null;
  // Membership and the permission first, then the clinic from the authenticated user, exactly as
  // in the money route.
  const authz = await requireStaffPermission(request, requestedClinicId || undefined, "clinical.edit");
  if (!authz.ok) return authz.response;

  let clinicId: string;
  try {
    clinicId = await resolveUserClinicId(authz.uid, requestedClinicId);
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "No clinic for this account." }, { status: 403 });
  }

  const clinicSnap = await adminDb().collection("clinics").doc(clinicId).get();
  const clinic = clinicSnap.exists ? ({ id: clinicSnap.id, ...clinicSnap.data() } as Clinic) : null;
  if (!hasFeature(clinic, "orthoPlans")) {
    return NextResponse.json(
      { ok: false, reason: "MODULE_OFF", error: "Ortho plans are not switched on for this clinic. / خطط التقويم مش متفعّلة للعيادة دي." },
      { status: 403 },
    );
  }

  const actor: Actor = { uid: authz.uid, name: authz.name, role: authz.role };

  try {
    const writer = await writerFor(clinicId, actor);
    if (action === "remove-visit") return await removeVisit(clinicId, actor, body);
    const patient = await readPatient(clinicId, docId(body.patientId));
    switch (action) {
      case "save-file":
        return await saveFile(clinicId, actor, patient, body);
      case "set-stage":
        return await setStage(clinicId, actor, patient, body);
      case "save-visit":
        return await saveVisit(clinicId, actor, writer, patient, body);
      case "add-photos":
        return await addPhotos(clinicId, actor, patient, body);
      case "remove-photo":
        return await removePhoto(clinicId, actor, patient, body);
      default:
        return NextResponse.json({ ok: false, error: "Unknown action." }, { status: 400 });
    }
  } catch (e) {
    if (e instanceof ClinicalRefusal) {
      return NextResponse.json({ ok: false, reason: e.reason, error: e.text }, { status: e.status });
    }
    reportServerError("ortho clinical route failed", e, { action });
    return NextResponse.json({ ok: false, error: "Something went wrong saving that. Nothing was changed. / حصلت مشكلة ومفيش حاجة اتحفظت." }, { status: 500 });
  }
}
