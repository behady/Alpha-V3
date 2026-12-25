/**
 * The web app's line to the ceph tracing server (the `ceph-service/` folder, running on Cloud Run).
 *
 * Server only: it reads the shared key from the environment, so it must never be imported by a
 * component. The tracing route is its one caller.
 *
 * The tracing server is our own small box, and it sleeps when nobody uses it. Being slow to wake,
 * or briefly unreachable, is ordinary and not a reason to stop the dentist: every failure here ends
 * in one of three plain reasons, and the page then offers placing the points by hand.
 */

import { CEPH_MODEL_NAME_TO_ID, type CephLandmarkId, type CephLandmarks } from "./types";

/**
 * - `tracer_off`: this deployment has no tracing server configured.
 * - `tracer_down`: it is configured but did not give a usable answer (asleep too long, unreachable,
 *   wrong key, a crash).
 * - `tracer_no_model`: the server is up but has no model files yet. Trying again will not help.
 * - `bad_film`: the server is fine and says the file is not a picture it can read.
 */
export type TracerReason = "tracer_off" | "tracer_down" | "tracer_no_model" | "bad_film";

export class TracerError extends Error {
  readonly reason: TracerReason;
  /** What actually happened, for the server log. Never shown to the dentist. */
  readonly detail: string;
  constructor(reason: TracerReason, detail: string) {
    super(`ceph tracer: ${reason} (${detail})`);
    this.name = "TracerError";
    this.reason = reason;
    this.detail = detail;
  }
}

/** The tracing server's answer: points in the film's own pixels, under the model's own names. */
export type TracerAnswer = {
  ok: true;
  model: string;
  width: number;
  height: number;
  points: Record<string, [number, number]>;
  confidence: Record<string, number>;
};

export type TracedCeph = {
  width: number;
  height: number;
  landmarks: CephLandmarks;
  confidence: Partial<Record<CephLandmarkId, number>>;
  model: string;
};

/** One attempt may take this long: a sleeping server has to start and fetch 98 MB of weights first. */
const ATTEMPT_TIMEOUT_MS = 45_000;
/** The pause before the one retry, long enough for a server that was just woken to be listening. */
const RETRY_WAIT_MS = 2_000;
/**
 * Both attempts together must end inside the route's 60 seconds, with room left to save the result.
 * So a retry only gets whatever is left of this, and is skipped when too little is left to be worth it.
 */
const TOTAL_BUDGET_MS = 50_000;
const WORTH_RETRYING_MS = 5_000;
/** The tracing server refuses anything larger, so a bigger film is not sent at all. */
export const TRACER_MAX_BYTES = 15 * 1024 * 1024;
/** Fewer points than this is not a tracing; it is a server answering something else. */
const MIN_POINTS = 10;
const MAX_SIDE = 20_000;

function config(): { endpoint: string; key: string } | null {
  const url = (process.env.CEPH_TRACER_URL || "").trim().replace(/\/+$/, "");
  const key = (process.env.CEPH_TRACER_KEY || "").trim();
  // An address that is not a web address is the same as no address: say "off" once, clearly,
  // rather than "down" on every film.
  if (!key || !/^https?:\/\/[^\s/]+/i.test(url)) return null;
  return { endpoint: `${url}/trace`, key };
}

/** True when this deployment knows where the tracing server is and holds its key. */
export function tracerConfigured(): boolean {
  return config() !== null;
}

function isBag(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const rounded = (v: number, digits: number) => Number(v.toFixed(digits));

type Attempt =
  | { answer: TracerAnswer }
  | { answer: null; reason: "tracer_down" | "tracer_no_model" | "bad_film"; retry: boolean; detail: string };

async function attempt(endpoint: string, key: string, body: ArrayBuffer, timeoutMs: number): Promise<Attempt> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response: Response;
    let text: string;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", "x-ceph-key": key },
        body,
        signal: controller.signal,
        cache: "no-store",
      });
      // Read under the same timer: a server that sends its headers and then stalls is still down.
      text = await response.text();
    } catch (error) {
      if (controller.signal.aborted) {
        // No second try after a timeout: there is no time left for one, and a server that did not
        // answer in 45 seconds will not answer in the next few.
        return { answer: null, reason: "tracer_down", retry: false, detail: `no answer in ${Math.round(timeoutMs / 1000)}s` };
      }
      // Refused, reset or not found by DNS: typically the instant a sleeping server is being woken.
      const why = error instanceof Error ? `${error.message}${error.cause instanceof Error ? `: ${error.cause.message}` : ""}` : String(error);
      return { answer: null, reason: "tracer_down", retry: true, detail: `unreachable (${why.slice(0, 200)})` };
    }

    let payload: unknown = null;
    try {
      payload = JSON.parse(text);
    } catch {
      // Not JSON (a proxy's HTML error page, say): the status below is all there is to go on.
    }
    const said = isBag(payload) && typeof payload.reason === "string" ? payload.reason.slice(0, 60) : "";

    if (response.ok) {
      if (isBag(payload) && payload.ok === true && isBag(payload.points)) return { answer: payload as TracerAnswer };
      return { answer: null, reason: "tracer_down", retry: false, detail: `status ${response.status} without a tracing` };
    }
    // The server looked at the file and refused the file itself.
    if (response.status === 400 || response.status === 413 || response.status === 415 || response.status === 422) {
      return { answer: null, reason: "bad_film", retry: false, detail: `status ${response.status} ${said}`.trim() };
    }
    // 502 / 503: the server (or the platform in front of it) is starting or has no model yet.
    const retry = response.status === 502 || response.status === 503;
    // The server says in so many words that its model files are not there: "try again in a minute"
    // would be a lie, so this gets its own reason. Still retried once, as a waking server can say it.
    const reason = response.status === 503 && said === "model_missing" ? "tracer_no_model" : "tracer_down";
    return { answer: null, reason, retry, detail: `status ${response.status} ${said}`.trim() };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Sends one film to the tracing server and returns its answer as it came.
 *
 * Tries twice at most: the first call to a sleeping server can fail while it wakes, so a network
 * error or a 502/503 gets one more try two seconds later. Throws a TracerError otherwise.
 * `options` exists for the tests, which cannot wait 45 seconds.
 */
export async function traceFilm(
  bytes: Buffer,
  options: { timeoutMs?: number; retryWaitMs?: number } = {},
): Promise<TracerAnswer> {
  const cfg = config();
  if (!cfg) throw new TracerError("tracer_off", "CEPH_TRACER_URL or CEPH_TRACER_KEY is not set");
  if (!bytes || bytes.length === 0) throw new TracerError("bad_film", "empty file");
  if (bytes.length > TRACER_MAX_BYTES) throw new TracerError("bad_film", `file of ${bytes.length} bytes is over the tracer's limit`);

  const timeoutMs = options.timeoutMs ?? ATTEMPT_TIMEOUT_MS;
  const retryWaitMs = options.retryWaitMs ?? RETRY_WAIT_MS;
  const deadline = Date.now() + Math.max(TOTAL_BUDGET_MS, timeoutMs);
  // A plain ArrayBuffer of exactly these bytes: a Buffer can be a window onto a larger shared pool.
  const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

  const first = await attempt(cfg.endpoint, cfg.key, body, timeoutMs);
  if (first.answer) return first.answer;
  if (!first.retry) throw new TracerError(first.reason, first.detail);

  await new Promise((resolve) => setTimeout(resolve, retryWaitMs));
  const left = deadline - Date.now();
  if (left < Math.min(WORTH_RETRYING_MS, timeoutMs)) throw new TracerError(first.reason, `${first.detail}; no time left to retry`);

  const second = await attempt(cfg.endpoint, cfg.key, body, Math.min(timeoutMs, left));
  if (second.answer) return second.answer;
  throw new TracerError(second.reason, `${second.detail} (after a retry; first: ${first.detail})`);
}

/**
 * Turns the tracing server's answer into what a case stores. Pure.
 *
 * The answer comes from another machine, so nothing in it is taken on trust: names the app does not
 * know are dropped, a point that is not two real numbers is dropped, and what is kept is turned from
 * pixels into fractions of the film (0..1) and pulled back onto the film if the model pointed just
 * outside it. Null when the answer is not a tracing at all.
 */
export function tracerAnswerToCeph(answer: unknown): TracedCeph | null {
  if (!isBag(answer) || answer.ok === false) return null;
  const { width, height, points } = answer;
  if (!isNumber(width) || !isNumber(height) || width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) return null;
  if (!isBag(points)) return null;
  const scores = isBag(answer.confidence) ? answer.confidence : {};

  const landmarks: CephLandmarks = {};
  const confidence: Partial<Record<CephLandmarkId, number>> = {};
  let kept = 0;
  for (const [name, id] of Object.entries(CEPH_MODEL_NAME_TO_ID)) {
    // Own keys only: a name like "constructor" must not be found on the object's prototype.
    if (!Object.prototype.hasOwnProperty.call(points, name)) continue;
    const p = points[name];
    if (!Array.isArray(p) || p.length !== 2 || !isNumber(p[0]) || !isNumber(p[1])) continue;
    // Six decimals is finer than a hundredth of a pixel on the largest film, and keeps the stored
    // case free of 17-digit noise.
    landmarks[id] = { x: rounded(clamp01(p[0] / width), 6), y: rounded(clamp01(p[1] / height), 6) };
    kept += 1;
    const score = Object.prototype.hasOwnProperty.call(scores, name) ? scores[name] : null;
    if (isNumber(score)) confidence[id] = rounded(clamp01(score), 4);
  }
  if (kept < MIN_POINTS) return null;

  return {
    width: Math.round(width),
    height: Math.round(height),
    landmarks,
    confidence,
    model: typeof answer.model === "string" ? answer.model.trim().slice(0, 80) : "",
  };
}
