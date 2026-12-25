/**
 * /api/ortho/clinical: the ortho clinical case (ceph, photos, diagnosis, treatment plan).
 *
 * The only writer of these cases, with the tracing route beside it: the database rules refuse
 * every browser write to their collection, so who may change a case, and what a saved case may
 * contain, is decided here once. The page also reads them only through here.
 * The money side of ortho (/api/ortho, instalments) is a different route and is not touched.
 */

import { NextResponse } from "next/server";
import { adminDb } from "@/lib/firebaseAdmin";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { imageDimensions } from "@/lib/imageSize";
import { writeHistory } from "@/lib/server/history";
import { reportServerError } from "@/lib/server/reportError";
import { logActivityServer } from "@/lib/server/systemLog";
import {
  applyOrthoPatch, cephSectionAfter, keptOrthoPhoto, mergeOrthoUpdate, newOrthoCaseData, orthoCaseFromDoc, orthoNoteHistory,
  type OrthoHistoryChange, type OrthoPhotoRef,
} from "@/lib/orthoClinical/caseDoc";
import { withCephSection } from "@/lib/orthoClinical/compose";
import { requireOrthoClinical } from "@/lib/orthoClinical/serverGate";
import { CaseImageError, downloadCaseImage, resolveCaseImage } from "@/lib/orthoClinical/serverMedia";
import { ORTHO_CLINICAL_COLLECTION, type CephImage, type OrthoClinicalCase, type OrthoPhoto } from "@/lib/orthoClinical/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Actor = { uid: string; name: string; role: string };
type Body = Record<string, unknown>;

/**
 * A refusal, thrown from anywhere (inside a transaction too) and answered by the dispatcher as
 * `{ ok: false, reason, error }`. `error` is the one sentence a person reads, "English / عربي".
 */
class Refusal extends Error {
  constructor(readonly status: number, readonly reason: string, readonly text: string) {
    super(reason);
    this.name = "OrthoClinicalRefusal";
  }
}
const refuse = (status: number, reason: string, text: string) => new Refusal(status, reason, text);

const BAD_REQUEST = () => refuse(400, "bad_request", "Something is missing from that request. Refresh the page and try again. / الطلب ناقص. حدّث الصفحة وجرّب تاني.");
const NOT_FOUND = () => refuse(404, "not_found", "This case no longer exists. Go back to the patient's file and open it again. / الحالة دي مش موجودة. ارجع لملف المريض وافتحها تاني.");
const CASE_DONE = () => refuse(409, "case_done", "This case is finished. Reopen it to change it. / الحالة دي اتقفلت. افتحها تاني عشان تعدّل فيها.");
const BAD_IMAGE = () => refuse(400, "bad_image", "That image cannot be used from this patient's file. Upload it again. / الصورة دي مينفعش تتاخد من ملف المريض ده. ارفعها تاني.");
const UNREADABLE_IMAGE = () => refuse(400, "bad_image", "That file could not be read as an image. Use a JPG or PNG. / الملف ده مش مقروء كصورة. استخدم JPG أو PNG.");

/** A document id from a request, or "" when it could not be one (a slash would name another document). */
function idFrom(v: unknown): string {
  const id = typeof v === "string" ? v.trim() : "";
  if (!id || id.length > 200 || id.includes("/") || id === "." || id === "..") return "";
  return id;
}

const cases = (clinicId: string) => adminClinicCollection(clinicId, ORTHO_CLINICAL_COLLECTION);

function caseRef(clinicId: string, rawId: unknown) {
  const caseId = idFrom(rawId);
  if (!caseId) throw BAD_REQUEST();
  return adminClinicDoc(clinicId, ORTHO_CLINICAL_COLLECTION, caseId);
}

const stamp = (actor: Actor, nowMs: number) => ({ updatedAtMs: nowMs, updatedBy: actor.uid, updatedByName: actor.name });

const answer = (orthoCase: OrthoClinicalCase) => NextResponse.json({ ok: true, case: orthoCase });

/**
 * Keeps the code-written tracing section of the diagnosis saying what the tracing will say after
 * this write (see `cephSectionAfter`). A fault in the maths must never block a save: it is
 * reported, and the section stays as it was.
 */
function refreshCephSection(data: unknown, update: Record<string, unknown>) {
  try {
    const stale = cephSectionAfter(data, update);
    if (stale) update["diagnosis.sections"] = withCephSection(stale.sections, stale.cephText);
  } catch (error) {
    reportServerError("ortho clinical: tracing section refresh failed", error);
  }
}

/**
 * One row in the clinic's history (who changed what on the case). The server's own writes are not
 * seen by the history watcher, so the route records them itself. Never fails the request.
 */
function recordHistory(clinicId: string, actor: Actor, c: OrthoClinicalCase, via: string, label: string, changes: OrthoHistoryChange[]) {
  return writeHistory({
    clinicId, kind: "change", action: "update", area: "ortho", collection: ORTHO_CLINICAL_COLLECTION, docId: c.id,
    patientId: c.patientId || null, patientName: c.patientName || null, label, by: actor, via: `ortho/clinical:${via}`,
    source: "server", changes,
  });
}

/** This patient's cases of our shape. Older documents of another shape sit in the same collection and are skipped. */
function casesOf(docs: FirebaseFirestore.QueryDocumentSnapshot[]): OrthoClinicalCase[] {
  const out: OrthoClinicalCase[] = [];
  for (const d of docs) {
    const c = orthoCaseFromDoc(d.id, d.data());
    if (c) out.push(c);
  }
  return out.sort((a, b) => b.createdAtMs - a.createdAtMs);
}

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

async function listCases(clinicId: string, body: Body) {
  const patientId = idFrom(body.patientId);
  if (!patientId) throw BAD_REQUEST();
  // One equality filter and the shape check in code: no composite index to deploy, and a patient
  // has a handful of cases at most.
  const snap = await cases(clinicId).where("patientId", "==", patientId).get();
  return NextResponse.json({ ok: true, cases: casesOf(snap.docs) });
}

async function getCase(clinicId: string, body: Body) {
  const snap = await caseRef(clinicId, body.caseId).get();
  const found = snap.exists ? orthoCaseFromDoc(snap.id, snap.data()) : null;
  if (!found) throw NOT_FOUND();
  return answer(found);
}

// ---------------------------------------------------------------------------------------------
// Starting
// ---------------------------------------------------------------------------------------------

async function startCase(clinicId: string, actor: Actor, body: Body) {
  const patientId = idFrom(body.patientId);
  if (!patientId) throw BAD_REQUEST();
  const patientSnap = await adminClinicDoc(clinicId, "patients", patientId).get();
  if (!patientSnap.exists) throw refuse(404, "no_patient", "That patient no longer exists. / المريض ده مش موجود.");
  const patientName = typeof patientSnap.data()?.name === "string" ? (patientSnap.data()!.name as string) : "";

  const nowMs = Date.now();
  const result = await adminDb().runTransaction(async (txn) => {
    // One open case per patient. Read in the transaction, so two taps on Start (or two people)
    // end on the same case instead of two.
    const existing = await txn.get(cases(clinicId).where("patientId", "==", patientId));
    const open = casesOf(existing.docs).find((c) => c.status === "open");
    if (open) return { orthoCase: open, created: false };
    const ref = cases(clinicId).doc();
    const data = newOrthoCaseData(patientId, patientName, actor, nowMs);
    txn.set(ref, data);
    const orthoCase: OrthoClinicalCase = { id: ref.id, ...data };
    return { orthoCase, created: true };
  });

  if (result.created) {
    await logActivityServer({
      clinicId, user: actor, action: "Ortho Clinical Case Started",
      details: `Clinical ortho case opened for ${patientName || "patient"} (${patientId})`, severity: "LOW", module: "clinical",
    });
  }
  return answer(result.orthoCase);
}

// ---------------------------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------------------------

/**
 * The photo list the page asked for, each file proven to be this patient's. One photo that is not
 * refuses the whole save: dropping it quietly would leave the dentist believing it was attached.
 */
async function resolvePhotos(clinicId: string, current: OrthoClinicalCase, refs: OrthoPhotoRef[], nowMs: number): Promise<OrthoPhoto[]> {
  return Promise.all(
    refs.map(async (ref): Promise<OrthoPhoto> => {
      const kept = keptOrthoPhoto(current.photos, ref);
      if (kept) return { ...kept, slot: ref.slot };
      const image = await resolveCaseImage(clinicId, current.patientId, { mediaId: ref.mediaId, url: ref.url, path: ref.path });
      if (!image) {
        throw refuse(400, "bad_photo", "One of the photos cannot be used from this patient's file. Upload it again. / في صورة مينفعش تتاخد من ملف المريض ده. ارفعها تاني.");
      }
      return { id: ref.id, slot: ref.slot, url: image.url, path: image.path, mediaId: image.mediaId, addedAtMs: ref.addedAtMs ?? nowMs };
    }),
  );
}

async function saveCase(clinicId: string, actor: Actor, body: Body) {
  const ref = caseRef(clinicId, body.caseId);
  const nowMs = Date.now();
  const { before, saved } = await adminDb().runTransaction(async (txn) => {
    const snap = await txn.get(ref);
    const current = snap.exists ? orthoCaseFromDoc(snap.id, snap.data()) : null;
    if (!current) throw NOT_FOUND();
    if (current.status === "done") throw CASE_DONE();

    const applied = applyOrthoPatch(current, body.patch, nowMs);
    if (!applied.ok) throw refuse(400, "bad_patch", applied.error);
    const update: Record<string, unknown> = { ...applied.update };
    if (applied.photoRefs) update.photos = await resolvePhotos(clinicId, current, applied.photoRefs, nowMs);
    // A patch with nothing in it is not a change: no write, no new "last updated".
    if (Object.keys(update).length === 0) return { before: current, saved: current };

    refreshCephSection(snap.data(), update);
    Object.assign(update, stamp(actor, nowMs));
    txn.update(ref, update);
    return { before: current, saved: orthoCaseFromDoc(snap.id, mergeOrthoUpdate(snap.data(), update)) ?? current };
  });
  // Only a rewritten note or a changed photo list is history; a dragged point or a step is not.
  const noted = orthoNoteHistory(before, saved);
  if (noted) await recordHistory(clinicId, actor, saved, "save", noted.label, noted.changes);
  return answer(saved);
}

// ---------------------------------------------------------------------------------------------
// The ceph film
// ---------------------------------------------------------------------------------------------

const MAX_SIDE = 20000;
const isSide = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= MAX_SIDE;

/**
 * The film's size in pixels. The page measures the file it uploaded and says so; when it did not
 * (or sent nonsense), the size is read from the file itself. Every angle depends on the aspect
 * ratio, so a film whose size cannot be known is not accepted.
 */
async function filmSize(raw: unknown, path: string, owner: { clinicId: string; patientId: string }): Promise<{ width: number; height: number }> {
  const asked = (raw ?? {}) as Record<string, unknown>;
  if (isSide(asked.width) && isSide(asked.height)) return { width: asked.width, height: asked.height };
  let bytes: Buffer;
  try {
    bytes = await downloadCaseImage(path, owner);
  } catch (error) {
    if (error instanceof CaseImageError) throw UNREADABLE_IMAGE();
    throw error;
  }
  const size = imageDimensions(bytes);
  if (!size || !isSide(size.width) || !isSide(size.height)) throw UNREADABLE_IMAGE();
  return size;
}

/** A film as the history names it: its file name, which says nothing about where it is kept. */
const fileName = (film: CephImage | null) => (film ? film.path.split("/").pop() || "film" : null);

async function setCephImage(clinicId: string, actor: Actor, body: Body) {
  const ref = caseRef(clinicId, body.caseId);
  if (body.image === undefined) throw BAD_REQUEST();

  // Read once outside the transaction: the file check needs the case's patient, and a case never
  // changes patient. The status is checked again inside, at the moment of writing.
  const first = await ref.get();
  const before = first.exists ? orthoCaseFromDoc(first.id, first.data()) : null;
  if (!before) throw NOT_FOUND();
  if (before.status === "done") throw CASE_DONE();

  let image: CephImage | null = null;
  if (body.image !== null) {
    const found = await resolveCaseImage(clinicId, before.patientId, body.image);
    if (!found) throw BAD_IMAGE();
    image = { ...found, ...(await filmSize(body.image, found.path, { clinicId, patientId: before.patientId })) };
  }

  const nowMs = Date.now();
  const update: Record<string, unknown> = {
    "ceph.image": image,
    // The points belong to the old film. On a new one they would be confidently wrong, so they go.
    // (Who accepted the AI notice for this case stays: that is about the person, not the film.)
    "ceph.landmarks": {},
    "ceph.aiLandmarks": {},
    "ceph.aiConfidence": {},
    "ceph.moved": [],
    "ceph.model": "",
    "ceph.tracedAtMs": null,
    "ceph.mmPerPx": null,
    "ceph.skipped": false,
    ...stamp(actor, nowMs),
  };

  const { saved, oldFilm } = await adminDb().runTransaction(async (txn) => {
    const snap = await txn.get(ref);
    const current = snap.exists ? orthoCaseFromDoc(snap.id, snap.data()) : null;
    if (!current) throw NOT_FOUND();
    if (current.status === "done") throw CASE_DONE();
    // The points are gone, so the numbers the diagnosis quoted from them go too.
    const write = { ...update };
    refreshCephSection(snap.data(), write);
    txn.update(ref, write);
    return { saved: orthoCaseFromDoc(snap.id, mergeOrthoUpdate(snap.data(), write)) ?? current, oldFilm: current.ceph.image };
  });
  await recordHistory(clinicId, actor, saved, "set-ceph-image", "Ceph film", [
    { field: "cephFilm", from: fileName(oldFilm), to: fileName(image) },
  ]);
  return answer(saved);
}

// ---------------------------------------------------------------------------------------------
// Finishing and reopening
// ---------------------------------------------------------------------------------------------

async function setStatus(clinicId: string, actor: Actor, body: Body) {
  const ref = caseRef(clinicId, body.caseId);
  const status = body.status;
  if (status !== "open" && status !== "done") throw BAD_REQUEST();

  const nowMs = Date.now();
  const result = await adminDb().runTransaction(async (txn) => {
    const snap = await txn.get(ref);
    const current = snap.exists ? orthoCaseFromDoc(snap.id, snap.data()) : null;
    if (!current) throw NOT_FOUND();
    if (current.status === status) return { orthoCase: current, changed: false };

    if (status === "open") {
      // One open case per patient, the same promise Start keeps: reopening an old case while a
      // newer one is open would leave the Ortho tab with two cases to continue.
      const others = await txn.get(cases(clinicId).where("patientId", "==", current.patientId));
      if (casesOf(others.docs).some((c) => c.id !== current.id && c.status === "open")) {
        throw refuse(409, "open_exists", "This patient already has an open case. Finish that one first. / المريض ده عنده حالة مفتوحة. اقفلها الأول.");
      }
    }

    const update: Record<string, unknown> = { status, ...stamp(actor, nowMs) };
    txn.update(ref, update);
    return { orthoCase: orthoCaseFromDoc(snap.id, mergeOrthoUpdate(snap.data(), update)) ?? current, changed: true };
  });

  if (result.changed) {
    const c = result.orthoCase;
    await logActivityServer({
      clinicId, user: actor, action: status === "done" ? "Ortho Clinical Case Finished" : "Ortho Clinical Case Reopened",
      details: `Clinical ortho case for ${c.patientName || "patient"} (${c.patientId})`, severity: "LOW", module: "clinical",
    });
    await recordHistory(clinicId, actor, c, "set-status", status === "done" ? "Case finished" : "Case reopened", [
      { field: "status", from: status === "done" ? "open" : "done", to: status },
    ]);
  }
  return answer(result.orthoCase);
}

// ---------------------------------------------------------------------------------------------

const MODE_BY_ACTION: Record<string, "read" | "write"> = {
  list: "read",
  get: "read",
  start: "write",
  save: "write",
  "set-ceph-image": "write",
  "set-status": "write",
};

export async function POST(request: Request) {
  let body: Body;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    body = parsed as Body;
  } catch {
    return NextResponse.json({ ok: false, reason: "bad_request", error: "That request could not be read. / الطلب ده مش مقروء." }, { status: 400 });
  }

  const action = typeof body.action === "string" ? body.action : "";
  const mode = Object.prototype.hasOwnProperty.call(MODE_BY_ACTION, action) ? MODE_BY_ACTION[action] : null;
  if (!mode) {
    return NextResponse.json({ ok: false, reason: "bad_request", error: "Unknown action. / طلب مش معروف." }, { status: 400 });
  }

  try {
    const gate = await requireOrthoClinical(request, typeof body.clinicId === "string" ? body.clinicId : "", mode);
    if (!gate.ok) return gate.response;
    const { clinicId } = gate;
    const actor: Actor = { uid: gate.uid, name: gate.name, role: gate.role };

    switch (action) {
      case "list":
        return await listCases(clinicId, body);
      case "get":
        return await getCase(clinicId, body);
      case "start":
        return await startCase(clinicId, actor, body);
      case "save":
        return await saveCase(clinicId, actor, body);
      case "set-ceph-image":
        return await setCephImage(clinicId, actor, body);
      default:
        return await setStatus(clinicId, actor, body);
    }
  } catch (e) {
    if (e instanceof Refusal) {
      return NextResponse.json({ ok: false, reason: e.reason, error: e.text }, { status: e.status });
    }
    reportServerError("ortho clinical route failed", e, { action });
    return NextResponse.json(
      { ok: false, reason: "server_error", error: "Something went wrong. Nothing was changed. Please try again. / حصلت مشكلة ومفيش حاجة اتغيّرت. جرّب تاني." },
      { status: 500 },
    );
  }
}
