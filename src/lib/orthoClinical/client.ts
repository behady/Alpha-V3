/**
 * The browser's side of /api/ortho/clinical: one small function per thing the page can ask for.
 *
 * Components never call fetch themselves, so the token, the clinic and the error shape are handled
 * in one place. Every failure is an OrthoClinicalError carrying the route's `reason`.
 */
import { auth } from "@/lib/firebase";
import type {
  CephLandmarkId, CephLandmarks, OrthoCasePatch, OrthoClinicalCase, OrthoImageRef, OrthoNoteKind, OrthoNoteSection,
} from "./types";

export class OrthoClinicalError extends Error {
  status: number;
  reason: string;
  constructor(message: string, status: number, reason = "") {
    super(message);
    this.name = "OrthoClinicalError";
    this.status = status;
    this.reason = reason;
  }
}

/** Routes answer one bilingual sentence, "English / عربي". This picks the half to show. */
export function orthoErrorText(error: unknown, ar: boolean): string {
  const fallback = ar ? "حصلت مشكلة. جرّب تاني." : "Something went wrong. Please try again.";
  if (!(error instanceof Error) || !error.message) return fallback;
  const parts = error.message.split(" / ");
  if (parts.length < 2) return error.message;
  return (ar ? parts[parts.length - 1] : parts[0]).trim() || fallback;
}

async function call<T>(path: string, clinicId: string, body: Record<string, unknown>): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new OrthoClinicalError("You are signed out. Sign in and try again. / تم تسجيل خروجك. سجّل الدخول وجرّب تاني.", 401, "signed_out");
  const token = await user.getIdToken();
  let response: Response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...body, clinicId }),
    });
  } catch {
    throw new OrthoClinicalError("No connection. Check the internet and try again. / مفيش اتصال. اتأكد من النت وجرّب تاني.", 0, "offline");
  }
  let payload: Record<string, unknown> = {};
  try {
    payload = await response.json();
  } catch {
    // A route that died before writing JSON: the status is all there is.
  }
  if (!response.ok || payload.ok !== true) {
    const message = typeof payload.error === "string" && payload.error
      ? payload.error
      : "Something went wrong. Please try again. / حصلت مشكلة. جرّب تاني.";
    throw new OrthoClinicalError(message, response.status, typeof payload.reason === "string" ? payload.reason : "");
  }
  return payload as T;
}

const CASES = "/api/ortho/clinical";

export async function listOrthoCases(clinicId: string, patientId: string): Promise<OrthoClinicalCase[]> {
  const r = await call<{ cases: OrthoClinicalCase[] }>(CASES, clinicId, { action: "list", patientId });
  return r.cases;
}

export async function getOrthoCase(clinicId: string, caseId: string): Promise<OrthoClinicalCase> {
  const r = await call<{ case: OrthoClinicalCase }>(CASES, clinicId, { action: "get", caseId });
  return r.case;
}

export async function startOrthoCase(clinicId: string, patientId: string): Promise<OrthoClinicalCase> {
  const r = await call<{ case: OrthoClinicalCase }>(CASES, clinicId, { action: "start", patientId });
  return r.case;
}

export async function saveOrthoCase(clinicId: string, caseId: string, patch: OrthoCasePatch): Promise<OrthoClinicalCase> {
  const r = await call<{ case: OrthoClinicalCase }>(CASES, clinicId, { action: "save", caseId, patch });
  return r.case;
}

/** Sets (or, with null, removes) the ceph film. A new film clears the old points. */
export async function setOrthoCephImage(clinicId: string, caseId: string, image: OrthoImageRef | null): Promise<OrthoClinicalCase> {
  const r = await call<{ case: OrthoClinicalCase }>(CASES, clinicId, { action: "set-ceph-image", caseId, image });
  return r.case;
}

export async function setOrthoCaseStatus(clinicId: string, caseId: string, status: "open" | "done"): Promise<OrthoClinicalCase> {
  const r = await call<{ case: OrthoClinicalCase }>(CASES, clinicId, { action: "set-status", caseId, status });
  return r.case;
}

/**
 * Asks our own model to place the points on the case's film. `noticeAccepted` must be true: the
 * dentist has read that the tracing is made by AI and needs their review.
 * Fails with reason "tracer_off" or "tracer_down" when the model server cannot answer; the page then
 * offers placing the points by hand.
 */
export async function traceOrthoCeph(clinicId: string, caseId: string, noticeAccepted: boolean): Promise<OrthoClinicalCase> {
  const r = await call<{ case: OrthoClinicalCase }>(`${CASES}/trace`, clinicId, { caseId, noticeAccepted });
  return r.case;
}

export type OrthoComposeResult = {
  /** What was heard in the recording, in the language spoken; "" when there was no recording. */
  transcript: string;
  sections: OrthoNoteSection[];
  creditsUsed: number;
};

/**
 * Turns the dentist's words (typed, recorded, or both) into the organised English note.
 * Nothing is saved by this call: the page shows the result and saves it with saveOrthoCase.
 * Reasons: "feature_locked", "no_credits", "empty" (nothing understandable was said), "too_large".
 */
export async function composeOrthoNote(
  clinicId: string,
  caseId: string,
  kind: OrthoNoteKind,
  input: { text: string; audio?: { base64: string; mimeType: string } | null },
): Promise<OrthoComposeResult> {
  return call<OrthoComposeResult>(`${CASES}/compose`, clinicId, { caseId, kind, text: input.text, audio: input.audio || null });
}

export type { CephLandmarkId, CephLandmarks };
