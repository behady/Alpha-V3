/**
 * /api/ortho/clinical/trace: asks our own model to place the landmarks on a case's ceph film.
 *
 * It takes no image from the browser. The film is the one already pinned to the case (and so
 * already proven to be this patient's), fetched from Storage by the server and handed to the
 * tracing server (ceph-service/). What comes back is saved twice: once as "what the AI answered",
 * which is never edited again, and once as the working points the dentist then corrects.
 *
 * No AI credits are charged: this is our own model on our own server, not a paid AI call.
 */

import { NextResponse } from "next/server";
import { adminDb } from "@/lib/firebaseAdmin";
import { adminClinicDoc } from "@/lib/adminClinicDb";
import { writeHistory } from "@/lib/server/history";
import { reportServerError } from "@/lib/server/reportError";
import { cephSectionAfter, orthoCaseFromDoc } from "@/lib/orthoClinical/caseDoc";
import { checkCephTracing } from "@/lib/orthoClinical/cephCheck";
import { withCephSection } from "@/lib/orthoClinical/compose";
import { requireOrthoClinical } from "@/lib/orthoClinical/serverGate";
import { downloadCaseImage } from "@/lib/orthoClinical/serverMedia";
import { TracerError, traceFilm, tracerAnswerToCeph, tracerConfigured, type TracedCeph } from "@/lib/orthoClinical/tracer";
import { CEPH_LANDMARK_IDS, ORTHO_CLINICAL_COLLECTION, type CephLandmarks } from "@/lib/orthoClinical/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// A sleeping tracing server needs time to wake and load its weights before the first film.
export const maxDuration = 60;

/** Thrown from anywhere below (inside the transaction too) and answered as `{ ok: false, reason, error }`. */
class Refusal extends Error {
  constructor(readonly status: number, readonly reason: string, readonly text: string) {
    super(reason);
    this.name = "OrthoTraceRefusal";
  }
}
const refuse = (status: number, reason: string, text: string) => new Refusal(status, reason, text);

const BAD_REQUEST = () => refuse(400, "bad_request", "Something is missing from that request. Refresh the page and try again. / الطلب ناقص. حدّث الصفحة وجرّب تاني.");
const NOT_FOUND = () => refuse(404, "not_found", "This case no longer exists. Go back to the patient's file and open it again. / الحالة دي مش موجودة. ارجع لملف المريض وافتحها تاني.");
const CASE_DONE = () => refuse(409, "case_done", "This case is finished. Reopen it to change it. / الحالة دي اتقفلت. افتحها تاني عشان تعدّل فيها.");
const NO_FILM = () => refuse(400, "no_film", "Add the lateral ceph first, then trace it. / ضيف أشعة الـ ceph الأول وبعدين اعمل الـ tracing.");
const NOTICE = () => refuse(400, "notice", "Please read and accept the note about AI tracing first. / اقرا ملاحظة الـ tracing بالـ AI ووافق عليها الأول.");
const FILM_GONE = () => refuse(400, "no_film", "The film's file could not be found. Add the ceph again. / ملف الأشعة مش موجود. ضيف الـ ceph تاني.");
const FILM_CHANGED = () => refuse(409, "film_changed", "The film was changed while it was being traced. Trace the new one. / الأشعة اتغيّرت وإحنا بنعمل الـ tracing. اعمل tracing للأشعة الجديدة.");

/**
 * The ways the tracing server itself can fail. Each sentence ends the same way on purpose: whatever went wrong,
 * the dentist is never stuck, because the points can always be placed by hand.
 */
const TRACER_OFF = () => refuse(503, "tracer_off", "AI tracing is not available yet. Place the points by hand for now. / الـ tracing بالـ AI مش متاح دلوقتي. حط النقط بإيدك مؤقتاً.");
const TRACER_DOWN = () => refuse(503, "tracer_down", "AI tracing did not answer. Try again in a minute, or place the points by hand for now. / الـ tracing بالـ AI مردّش. جرّب تاني بعد دقيقة، أو حط النقط بإيدك مؤقتاً.");
// Not a 503: the tracing server is fine, it is this file it cannot read.
const BAD_FILM = () => refuse(422, "bad_film", "This film could not be read for tracing. Add it again as a JPG or PNG, or place the points by hand. / الأشعة دي مش مقروءة للـ tracing. ضيفها تاني JPG أو PNG، أو حط النقط بإيدك.");
// The model answers 29 points for any picture at all. This one is not a lateral ceph (or is one
// shown on its side, cut, or with a wide margin around it), so its points are not saved.
const NOT_A_CEPH = () => refuse(422, "not_ceph", "This does not look like a side skull x-ray (lateral ceph). Choose the ceph film, upright and cropped to its edges, or place the points by hand. / الصورة دي مش باينة إنها أشعة ceph جانبية. اختار أشعة الـ ceph وتكون معدولة ومقصوصة على حدودها، أو حط النقط بإيدك.");

/** A document id from a request, or "" when it could not be one (a slash would name another document). */
function idFrom(v: unknown): string {
  const id = typeof v === "string" ? v.trim() : "";
  if (!id || id.length > 200 || id.includes("/") || id === "." || id === "..") return "";
  return id;
}

/** `downloadCaseImage` says why it failed through a `reason`; read loosely so this file does not depend on its class. */
function imageFailure(error: unknown): string {
  const reason = (error as { name?: unknown; reason?: unknown } | null)?.name === "CaseImageError"
    ? (error as { reason?: unknown }).reason
    : null;
  return typeof reason === "string" ? reason : "";
}

/** The film's points, or one of the three tracing refusals. */
async function traceOrRefuse(bytes: Buffer): Promise<TracedCeph> {
  let traced: TracedCeph | null;
  try {
    traced = tracerAnswerToCeph(await traceFilm(bytes));
  } catch (error) {
    if (!(error instanceof TracerError)) throw error;
    if (error.reason === "tracer_off") throw TRACER_OFF();
    if (error.reason === "bad_film") throw BAD_FILM();
    if (error.reason === "tracer_no_model") {
      // The dentist is told it is not available yet (no "try again": it would not help), and we
      // are told the model files are missing.
      reportServerError("ortho ceph tracer has no model files", error, { detail: error.detail });
      throw TRACER_OFF();
    }
    // Reported, not just answered: a tracing server that stays down is ours to fix, and the
    // dentist quietly placing points by hand would otherwise be the only sign of it.
    reportServerError("ortho ceph tracer down", error, { detail: error.detail });
    throw TRACER_DOWN();
  }
  if (!traced) {
    reportServerError("ortho ceph tracer answered nothing usable", new Error("unusable tracer answer"));
    throw TRACER_DOWN();
  }
  return traced;
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, reason: "bad_request", error: "That request could not be read. / الطلب ده مش مقروء." }, { status: 400 });
  }

  try {
    const gate = await requireOrthoClinical(request, typeof body.clinicId === "string" ? body.clinicId : "", "write");
    if (!gate.ok) return gate.response;

    const caseId = idFrom(body.caseId);
    if (!caseId) throw BAD_REQUEST();
    const ref = adminClinicDoc(gate.clinicId, ORTHO_CLINICAL_COLLECTION, caseId);

    const snap = await ref.get();
    const current = snap.exists ? orthoCaseFromDoc(snap.id, snap.data()) : null;
    if (!current) throw NOT_FOUND();
    if (current.status === "done") throw CASE_DONE();
    const film = current.ceph.image;
    if (!film) throw NO_FILM();
    // The dentist has been told the tracing is made by AI and must be checked. Asked on every call,
    // so no client can skip the sheet by simply not sending the flag.
    if (body.noticeAccepted !== true) throw NOTICE();
    if (!tracerConfigured()) throw TRACER_OFF();

    let bytes: Buffer;
    try {
      bytes = await downloadCaseImage(film.path, { clinicId: gate.clinicId, patientId: current.patientId });
    } catch (error) {
      const why = imageFailure(error);
      if (why === "missing" || why === "bad_path") throw FILM_GONE();
      if (why === "too_large") throw BAD_FILM();
      throw error;
    }

    const traced = await traceOrRefuse(bytes);

    // Refused before anything is written: points placed on a picture that is not a ceph would turn
    // into angles that look like an analysis. Whatever the case held before stays as it was.
    const check = checkCephTracing(traced.landmarks, traced.confidence);
    if (!check.ok) {
      // Not an error of ours, so not reported as one; the numbers are logged to tune the rule later.
      console.warn(`ortho ceph tracing refused, not a ceph (${check.why}): unsure ${check.unsure}/${check.scored}, shape ${check.shape ?? "n/a"}, model ${traced.model || "unknown"}`);
      throw NOT_A_CEPH();
    }

    const nowMs = Date.now();
    // The working copy starts as the same points the model answered, as its own objects, so the
    // two stored maps never share a reference.
    const working: CephLandmarks = {};
    for (const id of CEPH_LANDMARK_IDS) {
      const p = traced.landmarks[id];
      if (p) working[id] = { x: p.x, y: p.y };
    }
    const movedByHand = await adminDb().runTransaction(async (txn) => {
      // Tracing took seconds. Read again before writing: the case may have been finished, or the
      // film replaced, in the meantime, and these points belong to the film that was traced.
      const fresh = await txn.get(ref);
      const latest = fresh.exists ? orthoCaseFromDoc(fresh.id, fresh.data()) : null;
      if (!latest) throw NOT_FOUND();
      if (latest.status === "done") throw CASE_DONE();
      if (!latest.ceph.image || latest.ceph.image.path !== film.path) throw FILM_CHANGED();

      const update: Record<string, unknown> = {
        // What the model answered, kept untouched from here on.
        "ceph.aiLandmarks": traced.landmarks,
        "ceph.landmarks": working,
        "ceph.aiConfidence": traced.confidence,
        // A fresh tracing replaces every point, so no point is "moved by hand" any more.
        "ceph.moved": [],
        "ceph.model": traced.model || "unknown",
        "ceph.tracedAtMs": nowMs,
        "ceph.skipped": false,
        "ceph.noticeAckBy": gate.uid,
        "ceph.noticeAckAtMs": nowMs,
        // The points are fractions of the frame the tracing server saw (it applies the file's own
        // rotation), so that frame is the film's true size.
        "ceph.image.width": traced.width,
        "ceph.image.height": traced.height,
        updatedAtMs: nowMs,
        updatedBy: gate.uid,
        updatedByName: gate.name,
      };
      // The ruler calibration is millimetres per pixel of the stored size. If that size just turned
      // out to be different, the calibration is wrong and millimetre figures would silently be too.
      if (latest.ceph.image.width !== traced.width || latest.ceph.image.height !== traced.height) {
        update["ceph.mmPerPx"] = null;
      }
      // The diagnosis may quote the numbers of the points that were there before. It is rewritten
      // from the new ones in the same write; a fault in the maths must never cost the tracing.
      try {
        const stale = cephSectionAfter(fresh.data(), update);
        if (stale) update["diagnosis.sections"] = withCephSection(stale.sections, stale.cephText);
      } catch (error) {
        reportServerError("ortho clinical trace: tracing section refresh failed", error);
      }
      txn.update(ref, update);
      return latest.ceph.moved.length;
    });

    const after = await ref.get();
    const saved = after.exists ? orthoCaseFromDoc(after.id, after.data()) : null;
    if (!saved) throw NOT_FOUND();
    // The server's own writes are not seen by the history watcher, so the tracing records itself,
    // with what a re-tracing threw away: the points the dentist had corrected by hand.
    await writeHistory({
      clinicId: gate.clinicId, kind: "change", action: "update", area: "ortho", collection: ORTHO_CLINICAL_COLLECTION, docId: saved.id,
      patientId: saved.patientId || null, patientName: saved.patientName || null, label: "Ceph tracing",
      by: { uid: gate.uid, name: gate.name, role: gate.role }, via: "ortho/clinical/trace", source: "server",
      changes: [
        { field: "cephTracedBy", from: null, to: traced.model || "unknown" },
        ...(movedByHand > 0 ? [{ field: "cephPointsCorrectedByHand", from: movedByHand, to: 0 }] : []),
      ],
    });
    return NextResponse.json({ ok: true, case: saved });
  } catch (e) {
    if (e instanceof Refusal) {
      return NextResponse.json({ ok: false, reason: e.reason, error: e.text }, { status: e.status });
    }
    reportServerError("ortho clinical trace route failed", e);
    return NextResponse.json(
      { ok: false, reason: "server_error", error: "Something went wrong. Nothing was changed. Please try again. / حصلت مشكلة ومفيش حاجة اتغيّرت. جرّب تاني." },
      { status: 500 },
    );
  }
}
