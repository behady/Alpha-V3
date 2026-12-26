/**
 * The browser's side of /api/ortho/clinical: one small function per thing the page can ask for.
 *
 * Components never call fetch themselves, so the token, the clinic and the error shape are handled
 * in one place. Every failure is an OrthoClinicalError carrying the route's `reason`.
 */
import { auth } from "@/lib/firebase";
import type {
  CephLandmarkId, CephLandmarks, OrthoCasePatch, OrthoClinicalCase, OrthoImageRef, OrthoNoteKind, OrthoNoteSection, OrthoStep,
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

const CASES = "/api/ortho/clinical";

const SIGNED_OUT = "You are signed out. Sign in and try again. / تم تسجيل خروجك. سجّل الدخول وجرّب تاني.";
const OFFLINE = "No connection. Check the internet and try again. / مفيش اتصال. اتأكد من النت وجرّب تاني.";
const TOO_SLOW = "This is taking too long. Check the internet and try again. / الموضوع أخد وقت طويل. اتأكد من النت وجرّب تاني.";

/** A sign-in token is normally answered from memory; a refresh over a dead line must not hang the page. */
const TOKEN_WAIT_MS = 15_000;

/**
 * How long the page waits for one answer before giving up. Without a limit, a phone that is
 * connected but passing nothing keeps one save hanging for minutes, and every later save, "Next"
 * and "Finish" waits behind it.
 *
 * Tracing and organising may run for 60 seconds on the server, so the page waits a little longer
 * than that and never gives up on a call the server is still answering.
 */
export function orthoRequestTimeoutMs(path: string): number {
  return path === CASES ? 30_000 : 70_000;
}

/**
 * Why the sign-in token could not be fetched, as a sentence a dentist can read. A phone that
 * slept past the token's hour refreshes it over the network: no network is "no connection",
 * anything else means the sign-in itself is gone.
 */
export function orthoTokenError(error: unknown): OrthoClinicalError {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "auth/network-request-failed" || code === "timeout") return new OrthoClinicalError(OFFLINE, 0, "offline");
  return new OrthoClinicalError(SIGNED_OUT, 401, "signed_out");
}

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "timeout" })), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function call<T>(path: string, clinicId: string, body: Record<string, unknown>): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new OrthoClinicalError(SIGNED_OUT, 401, "signed_out");
  let token: string;
  try {
    token = await within(user.getIdToken(), TOKEN_WAIT_MS);
  } catch (error) {
    throw orthoTokenError(error);
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, orthoRequestTimeoutMs(path));
  const tooSlow = () => new OrthoClinicalError(TOO_SLOW, 0, "timeout");

  let response: Response;
  let payload: Record<string, unknown> = {};
  try {
    try {
      response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ...body, clinicId }),
        signal: controller.signal,
      });
    } catch {
      throw timedOut ? tooSlow() : new OrthoClinicalError(OFFLINE, 0, "offline");
    }
    try {
      payload = await response.json();
    } catch {
      // The limit also covers reading the answer: one that stopped half-way never arrived.
      if (timedOut) throw tooSlow();
      // A route that died before writing JSON: the status is all there is.
    }
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok || payload.ok !== true) {
    const message = typeof payload.error === "string" && payload.error
      ? payload.error
      : "Something went wrong. Please try again. / حصلت مشكلة. جرّب تاني.";
    throw new OrthoClinicalError(message, response.status, typeof payload.reason === "string" ? payload.reason : "");
  }
  return payload as T;
}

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
 * Fails with reason "tracer_off" or "tracer_down" when the model server cannot answer, and with
 * "not_ceph" when it answered but the picture is not a lateral ceph; the page then offers another
 * film or placing the points by hand.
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
  /** Sections the dentist asked to take out. */
  removed?: string[];
  /** Words that belong to the other note (a plan sentence said in the diagnosis), left for him to move. */
  leftOut?: string;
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

// --- rules the page shares with the routes (pure) -------------------------------------------------

/**
 * May this person open ortho clinical cases in the clinic on screen? The routes' own test
 * (serverGate.ts), fed with the role and the permission list of THAT clinic: the flat copies on
 * the user are rewritten for whichever clinic was edited last, so someone who is a dentist in one
 * clinic and front desk in another would be judged by the wrong one.
 */
export function mayOpenOrthoClinical(who: {
  isAdmin: boolean;
  role: string | null | undefined;
  permissions: readonly string[] | null | undefined;
}): boolean {
  return who.isAdmin || who.role === "Dentist" || (who.permissions || []).includes("access.clinical");
}

/**
 * A step the dentist only moved to is not worth a write of its own: it would stamp "last updated
 * by" on a case that was merely looked at. It waits here and rides with the next real change.
 */
export function withPendingStep(patch: OrthoCasePatch, pending: OrthoStep | null): OrthoCasePatch {
  return pending && patch.step === undefined ? { ...patch, step: pending } : patch;
}

/**
 * A change that is still waiting to be sent, minus whatever no longer belongs to the case.
 *
 * Points are placed on one film and over one tracing. If the case has since been given another
 * film, or was traced again, sending the old points would lay them over the new picture and the
 * numbers would be confidently wrong. A new film takes every waiting ceph change with it (the
 * scale is that film's too); a new tracing takes only the points.
 */
export function dropOutdatedCephEdits(
  patch: OrthoCasePatch,
  was: Pick<OrthoClinicalCase, "ceph">,
  now: Pick<OrthoClinicalCase, "ceph">,
): OrthoCasePatch {
  if (!patch.ceph) return patch;
  const film = (c: Pick<OrthoClinicalCase, "ceph">) => (c.ceph?.image ? c.ceph.image.path || c.ceph.image.url : "");
  const rest = { ...patch };
  if (film(was) !== film(now)) {
    delete rest.ceph;
    return rest;
  }
  if ((was.ceph?.tracedAtMs ?? null) === (now.ceph?.tracedAtMs ?? null)) return patch;
  const ceph = { ...patch.ceph };
  delete ceph.landmarks;
  delete ceph.moved;
  if (Object.keys(ceph).length > 0) rest.ceph = ceph;
  else delete rest.ceph;
  return rest;
}

/**
 * How long to wait before sending again, by itself, a change the network dropped: a few tries with
 * a growing wait, then null (stop, and leave it to the Retry button or the connection coming back).
 */
export function orthoRetryWaitMs(attempt: number): number | null {
  const waits = [3_000, 8_000, 20_000, 45_000];
  return Number.isInteger(attempt) && attempt >= 0 && attempt < waits.length ? waits[attempt] : null;
}
