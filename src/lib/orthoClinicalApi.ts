/**
 * Client-side calls to `/api/ortho/clinical`, the only writer of an ortho patient's clinical
 * record: the diagnosis sheet (`ortho_files`) and the adjustment visits (`ortho_visits`).
 *
 * Sent through moneyApi's `postMoney`, like lib/orthoApi, so the auth token and the clinic on
 * screen ride along. Unlike the money calls these never throw: a refusal (or a network failure)
 * comes back as `{ ok: false, error, reason? }`, where `error` is the server's own sentence
 * (English / Arabic) and `reason` its code (MODULE_OFF, NOT_A_DENTIST, OWNER_OR_ADMIN_ONLY,
 * NO_PATIENT, NOT_FOUND, VISIT_REMOVED, BAD_PHOTO, TOO_MANY_PHOTOS, NO_PHOTO, BAD_INPUT).
 * Reads stay on Firestore (usePatientOrthoClinical), so the screens stay live.
 */

import { MoneyApiError, postMoney } from "@/lib/moneyApi";
import type { OrthoStage } from "@/lib/ortho/clinical";

export type OrthoClinicalRefusal = { ok: false; error: string; reason?: string };
export type OrthoClinicalResult = { ok: true } | OrthoClinicalRefusal;

type ClinicalAction = "save-file" | "set-stage" | "save-visit" | "remove-visit" | "add-photos" | "remove-photo";

const FAILED = "Something went wrong saving that. Nothing was changed. / حصلت مشكلة ومفيش حاجة اتحفظت.";

function refusal(e: unknown): OrthoClinicalRefusal {
  if (e instanceof MoneyApiError) return { ok: false, error: e.message || FAILED, ...(e.reason ? { reason: e.reason } : {}) };
  if (e instanceof Error && e.message) return { ok: false, error: e.message };
  return { ok: false, error: FAILED };
}

/** One action. Optional fields are left out of the body when absent, never sent as `undefined`. */
async function call<T extends Record<string, unknown>>(clinicId: string, action: ClinicalAction, body: Record<string, unknown>): Promise<({ ok: true } & T) | OrthoClinicalRefusal> {
  try {
    const payload = await postMoney<Record<string, unknown>>("/api/ortho/clinical", { ...body, action, ...(clinicId ? { clinicId } : {}) });
    return { ...(payload as T), ok: true };
  } catch (e) {
    return refusal(e);
  }
}

const opt = (key: string, value: string | undefined) => (value ? { [key]: value } : {});

/** Save the diagnosis sheet (creates it on first save). `doctorId` names the treating dentist. */
export async function saveOrthoFile(args: { clinicId: string; patientId: string; file: unknown; doctorId?: string }): Promise<{ ok: true } | OrthoClinicalRefusal> {
  const r = await call(args.clinicId, "save-file", { patientId: args.patientId, file: args.file, ...opt("doctorId", args.doctorId) });
  return r.ok ? { ok: true } : r;
}

/** Move the patient to a stage; `currentTray` null clears it, absent leaves it as it is. */
export async function setOrthoStage(args: { clinicId: string; patientId: string; stage: OrthoStage; currentTray?: number | null }): Promise<{ ok: true } | OrthoClinicalRefusal> {
  const r = await call(args.clinicId, "set-stage", {
    patientId: args.patientId,
    stage: args.stage,
    ...(args.currentTray !== undefined ? { currentTray: args.currentTray } : {}),
  });
  return r.ok ? { ok: true } : r;
}

/** Record a visit (no `visitId`) or change one (`visitId`). Answers the visit's id. */
export async function saveOrthoVisit(args: {
  clinicId: string;
  patientId: string;
  visit: unknown;
  visitId?: string;
  appointmentId?: string;
  doctorId?: string;
}): Promise<{ ok: true; visitId: string } | OrthoClinicalRefusal> {
  const r = await call<{ visitId?: unknown }>(args.clinicId, "save-visit", {
    patientId: args.patientId,
    visit: args.visit,
    ...opt("visitId", args.visitId),
    ...opt("appointmentId", args.appointmentId),
    ...opt("doctorId", args.doctorId),
  });
  if (!r.ok) return r;
  const visitId = typeof r.visitId === "string" ? r.visitId : args.visitId ?? "";
  return { ok: true, visitId };
}

/** Mark a visit removed (Owner / Admin only). */
export async function removeOrthoVisit(args: { clinicId: string; visitId: string }): Promise<{ ok: true } | OrthoClinicalRefusal> {
  const r = await call(args.clinicId, "remove-visit", { visitId: args.visitId });
  return r.ok ? { ok: true } : r;
}

/** Attach photos already uploaded to the record's own Storage folder. */
export async function addOrthoPhotos(args: {
  clinicId: string;
  target: "file" | "visit";
  patientId: string;
  visitId?: string;
  photos: { url: string; path: string }[];
}): Promise<{ ok: true } | OrthoClinicalRefusal> {
  const r = await call(args.clinicId, "add-photos", {
    target: args.target,
    patientId: args.patientId,
    ...opt("visitId", args.visitId),
    photos: args.photos.map((p) => ({ url: p.url, path: p.path })),
  });
  return r.ok ? { ok: true } : r;
}

/** Drop a photo from the record (the stored object stays). */
export async function removeOrthoPhoto(args: {
  clinicId: string;
  target: "file" | "visit";
  patientId: string;
  visitId?: string;
  path: string;
}): Promise<{ ok: true } | OrthoClinicalRefusal> {
  const r = await call(args.clinicId, "remove-photo", { target: args.target, patientId: args.patientId, ...opt("visitId", args.visitId), path: args.path });
  return r.ok ? { ok: true } : r;
}
