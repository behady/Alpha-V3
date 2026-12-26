/**
 * The web app's line to the ceph tracing server (src/lib/orthoClinical/tracer.ts).
 *
 * Two halves. The pure half: what the tracing server answers is turned into what a case stores,
 * and nothing in that answer is taken on trust. The calling half: a stand-in tracing server on this
 * machine (127.0.0.1, nothing outside) proves the key header, the one retry, and which failure is
 * told to the dentist as what.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { TRACER_MAX_BYTES, TracerError, traceFilm, tracerAnswerToCeph, tracerConfigured } from "../src/lib/orthoClinical/tracer";
import { CEPH_LANDMARK_IDS, CEPH_MODEL_NAME_TO_ID } from "../src/lib/orthoClinical/types";

const MODEL_NAMES = Object.keys(CEPH_MODEL_NAME_TO_ID);

/** A full, well-formed answer for a 2000 x 2500 film: every point at a distinct, known place. */
function fullAnswer() {
  const points: Record<string, [number, number]> = {};
  const confidence: Record<string, number> = {};
  MODEL_NAMES.forEach((name, i) => {
    points[name] = [100 + i * 50, 200 + i * 60];
    confidence[name] = 0.5 + i / 100;
  });
  return { ok: true as const, model: "mixed-2026-12-24", width: 2000, height: 2500, points, confidence };
}

// ---------------------------------------------------------------------------------------------
// 1. The model's names cover exactly the app's 29 landmarks, once each.
// ---------------------------------------------------------------------------------------------
{
  assert.equal(MODEL_NAMES.length, 29);
  assert.deepEqual([...new Set(Object.values(CEPH_MODEL_NAME_TO_ID))].sort(), [...CEPH_LANDMARK_IDS].sort());
  // The same 29 names, in the same order, that the tracing server answers with (ceph-service/inference.py).
  const service = fs.readFileSync(path.join(process.cwd(), "ceph-service/inference.py"), "utf8");
  const block = /NAMES = \[([\s\S]*?)\]/.exec(service);
  assert.ok(block, "NAMES list not found in ceph-service/inference.py");
  const serviceNames = [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.equal(serviceNames.length, 29);
  assert.deepEqual([...serviceNames].sort(), [...MODEL_NAMES].sort());
}

// ---------------------------------------------------------------------------------------------
// 2. A good answer: pixels become fractions of the film, under the app's own ids.
// ---------------------------------------------------------------------------------------------
{
  const traced = tracerAnswerToCeph(fullAnswer());
  assert.ok(traced);
  assert.equal(traced.width, 2000);
  assert.equal(traced.height, 2500);
  assert.equal(traced.model, "mixed-2026-12-24");
  assert.equal(Object.keys(traced.landmarks).length, 29);
  assert.equal(Object.keys(traced.confidence).length, 29);
  for (const id of CEPH_LANDMARK_IDS) assert.ok(traced.landmarks[id], `missing ${id}`);

  // "A" is the first name (i = 0): (100, 200) on a 2000 x 2500 film.
  assert.deepEqual(traced.landmarks.A, { x: 0.05, y: 0.08 });
  assert.equal(traced.confidence.A, 0.5);
  // The renamed ones land on the app's ids, including the two names that end in a backtick.
  const at = (name: string) => MODEL_NAMES.indexOf(name);
  assert.deepEqual(traced.landmarks.Prn, { x: (100 + at("Pn") * 50) / 2000, y: (200 + at("Pn") * 60) / 2500 });
  assert.deepEqual(traced.landmarks.U1T, { x: (100 + at("UIT") * 50) / 2000, y: (200 + at("UIT") * 60) / 2500 });
  assert.deepEqual(traced.landmarks.L6, { x: (100 + at("LMT") * 50) / 2000, y: (200 + at("LMT") * 60) / 2500 });
  assert.deepEqual(traced.landmarks.Ns, { x: (100 + at("N`") * 50) / 2000, y: (200 + at("N`") * 60) / 2500 });
  assert.deepEqual(traced.landmarks.Pogs, { x: (100 + at("Pog`") * 50) / 2000, y: (200 + at("Pog`") * 60) / 2500 });
  assert.notDeepEqual(traced.landmarks.N, traced.landmarks.Ns);

  // Nothing undefined, NaN or out of range may reach the database.
  const stored = JSON.parse(JSON.stringify(traced));
  assert.deepEqual(stored, traced);
  for (const p of Object.values(traced.landmarks)) {
    assert.ok(p && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1);
  }
}

// ---------------------------------------------------------------------------------------------
// 3. Aspect ratio: x is divided by the width and y by the height, never the other way round.
// ---------------------------------------------------------------------------------------------
{
  const answer = fullAnswer();
  answer.width = 3000;
  answer.height = 1000;
  answer.points.S = [1500, 250];
  const traced = tracerAnswerToCeph(answer);
  assert.ok(traced);
  assert.deepEqual(traced.landmarks.S, { x: 0.5, y: 0.25 });
}

// ---------------------------------------------------------------------------------------------
// 4. Points outside the film are pulled onto its edge; long decimals are trimmed.
// ---------------------------------------------------------------------------------------------
{
  const answer = fullAnswer();
  answer.points.S = [-40, 2600];
  answer.points.N = [2000.4, -0.001];
  answer.points.Or = [1234.56789, 777.77777];
  answer.confidence.S = 1.7;
  answer.confidence.N = -0.2;
  answer.confidence.Or = 0.123456789;
  const traced = tracerAnswerToCeph(answer);
  assert.ok(traced);
  assert.deepEqual(traced.landmarks.S, { x: 0, y: 1 });
  assert.deepEqual(traced.landmarks.N, { x: 1, y: 0 });
  assert.deepEqual(traced.landmarks.Or, { x: 0.617284, y: 0.311111 });
  assert.equal(traced.confidence.S, 1);
  assert.equal(traced.confidence.N, 0);
  assert.equal(traced.confidence.Or, 0.1235);
}

// ---------------------------------------------------------------------------------------------
// 5. Unknown names and broken values are dropped; the rest of the tracing is kept.
// ---------------------------------------------------------------------------------------------
{
  const answer = fullAnswer() as unknown as { points: Record<string, unknown>; confidence: Record<string, unknown> };
  answer.points.Basion = [10, 10];                 // a landmark the app does not have
  // A name that exists on every object (set this way because TypeScript knows `constructor` is a function).
  Object.defineProperty(answer.points, "constructor", { value: [10, 10], enumerable: true });
  answer.points.S = [Number.NaN, 100];
  answer.points.N = [100, Number.POSITIVE_INFINITY];
  answer.points.Or = [100];
  answer.points.Po = "100,200";
  answer.points.ANS = { x: 100, y: 200 };
  answer.points.PNS = [100, 200, 300];
  answer.points.A = ["100", "200"];
  answer.confidence.B = "high";
  answer.confidence.Me = Number.NaN;
  delete answer.confidence.Gn;
  const traced = tracerAnswerToCeph(answer);
  assert.ok(traced);
  for (const dropped of ["S", "N", "Or", "Po", "ANS", "PNS", "A"] as const) {
    assert.equal(traced.landmarks[dropped], undefined, `${dropped} should be dropped`);
    assert.equal(traced.confidence[dropped], undefined, `${dropped} confidence should go with its point`);
  }
  assert.equal(Object.keys(traced.landmarks).length, 22);
  assert.deepEqual(Object.keys(traced.landmarks).filter((id) => !(CEPH_LANDMARK_IDS as readonly string[]).includes(id)), []);
  // A point without a usable score is kept; it simply has no score.
  assert.ok(traced.landmarks.B && traced.landmarks.Me && traced.landmarks.Gn);
  assert.equal(traced.confidence.B, undefined);
  assert.equal(traced.confidence.Me, undefined);
  assert.equal(traced.confidence.Gn, undefined);
  assert.ok(!("B" in traced.confidence), "a missing score must be absent, not undefined (Firestore refuses undefined)");
}

// ---------------------------------------------------------------------------------------------
// 6. Not a tracing at all: null.
// ---------------------------------------------------------------------------------------------
{
  for (const junk of [null, undefined, "", "ok", 42, [], [fullAnswer()], {}, { ok: true }]) {
    assert.equal(tracerAnswerToCeph(junk), null);
  }
  assert.equal(tracerAnswerToCeph({ ...fullAnswer(), ok: false }), null);
  assert.equal(tracerAnswerToCeph({ ...fullAnswer(), points: null }), null);
  assert.equal(tracerAnswerToCeph({ ...fullAnswer(), points: [[1, 2]] }), null);
  for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, "2000", null, 20001]) {
    assert.equal(tracerAnswerToCeph({ ...fullAnswer(), width: bad }), null, `width ${String(bad)}`);
    assert.equal(tracerAnswerToCeph({ ...fullAnswer(), height: bad }), null, `height ${String(bad)}`);
  }

  // Fewer than 10 usable points is a server answering something else, not a tracing.
  const few = fullAnswer();
  few.points = Object.fromEntries(Object.entries(few.points).slice(0, 9));
  assert.equal(tracerAnswerToCeph(few), null);
  const ten = fullAnswer();
  ten.points = Object.fromEntries(Object.entries(ten.points).slice(0, 10));
  assert.equal(Object.keys(tracerAnswerToCeph(ten)?.landmarks ?? {}).length, 10);

  // Missing extras do not sink a good tracing.
  const bare = { width: 2000.4, height: 2499.6, points: fullAnswer().points };
  const traced = tracerAnswerToCeph(bare);
  assert.ok(traced);
  assert.equal(traced.model, "");
  assert.deepEqual(traced.confidence, {});
  assert.equal(traced.width, 2000);
  assert.equal(traced.height, 2500);
  assert.equal(tracerAnswerToCeph({ ...fullAnswer(), model: `  ${"m".repeat(200)}  ` })?.model.length, 80);
  assert.equal(tracerAnswerToCeph({ ...fullAnswer(), model: 7 })?.model, "");
}

// ---------------------------------------------------------------------------------------------
// 7. Configured or not.
// ---------------------------------------------------------------------------------------------
const savedUrl = process.env.CEPH_TRACER_URL;
const savedKey = process.env.CEPH_TRACER_KEY;
function setEnv(url: string | null, key: string | null) {
  if (url === null) delete process.env.CEPH_TRACER_URL;
  else process.env.CEPH_TRACER_URL = url;
  if (key === null) delete process.env.CEPH_TRACER_KEY;
  else process.env.CEPH_TRACER_KEY = key;
}
{
  setEnv(null, null);
  assert.equal(tracerConfigured(), false);
  setEnv("https://tracer.example.test", null);
  assert.equal(tracerConfigured(), false);
  setEnv(null, "k");
  assert.equal(tracerConfigured(), false);
  setEnv("   ", "k");
  assert.equal(tracerConfigured(), false);
  setEnv("https://tracer.example.test", "   ");
  assert.equal(tracerConfigured(), false);
  // An address that is not a web address is "off", not "down on every film".
  setEnv("tracer.example.test", "k");
  assert.equal(tracerConfigured(), false);
  setEnv("ftp://tracer.example.test", "k");
  assert.equal(tracerConfigured(), false);
  setEnv("https://tracer.example.test", "k");
  assert.equal(tracerConfigured(), true);
  setEnv("  https://tracer.example.test/  ", " k ");
  assert.equal(tracerConfigured(), true);
  setEnv("http://127.0.0.1:9", "k");
  assert.equal(tracerConfigured(), true);
}

// ---------------------------------------------------------------------------------------------
// 8. Calling the tracing server: a stand-in on this machine.
// ---------------------------------------------------------------------------------------------
type Seen = { method: string; url: string; key: string; type: string; body: Buffer };
type Reply = { status: number; body: string; hang?: boolean };

const seen: Seen[] = [];
let script: Reply[] = [];
const hanging: http.ServerResponse[] = [];

const server = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c: Buffer) => chunks.push(c));
  req.on("end", () => {
    seen.push({
      method: req.method || "",
      url: req.url || "",
      key: String(req.headers["x-ceph-key"] || ""),
      type: String(req.headers["content-type"] || ""),
      body: Buffer.concat(chunks),
    });
    const reply = script.shift() ?? { status: 500, body: "{}" };
    if (reply.hang) {
      hanging.push(res);       // never answered: the caller's own clock has to give up
      return;
    }
    res.writeHead(reply.status, { "Content-Type": "application/json" });
    res.end(reply.body);
  });
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = (server.address() as AddressInfo).port;

const film = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
const good = JSON.stringify(fullAnswer());
const quick = { timeoutMs: 1500, retryWaitMs: 20 };

async function failure(run: () => Promise<unknown>): Promise<TracerError> {
  try {
    await run();
  } catch (e) {
    assert.ok(e instanceof TracerError, `expected a TracerError, got ${String(e)}`);
    return e;
  }
  throw new Error("expected the tracing to fail");
}

function begin(replies: Reply[]) {
  seen.length = 0;
  script = replies;
}

try {
  // The trailing slash on the address must not turn into "//trace".
  setEnv(`http://127.0.0.1:${port}/`, "  the-shared-key  ");

  // A straight answer: one call, the key in its header, the film's exact bytes as the body.
  begin([{ status: 200, body: good }]);
  // A Buffer cut out of a larger one: only its own bytes may be sent, not its neighbours.
  const padded = Buffer.concat([Buffer.from("before"), film, Buffer.from("after")]);
  const answer = await traceFilm(padded.subarray(6, 6 + film.length), quick);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].method, "POST");
  assert.equal(seen[0].url, "/trace");
  assert.equal(seen[0].key, "the-shared-key");
  assert.equal(seen[0].type, "application/octet-stream");
  assert.ok(seen[0].body.equals(film), "the film must arrive byte for byte");
  assert.equal(answer.model, "mixed-2026-12-24");
  assert.equal(Object.keys(tracerAnswerToCeph(answer)?.landmarks ?? {}).length, 29);

  // A server that was asleep: 503 first, then the tracing. One retry, and the dentist never knows.
  begin([{ status: 503, body: JSON.stringify({ ok: false, reason: "model_missing" }) }, { status: 200, body: good }]);
  assert.equal((await traceFilm(film, quick)).width, 2000);
  assert.equal(seen.length, 2);
  begin([{ status: 502, body: "<html>Bad Gateway</html>" }, { status: 200, body: good }]);
  assert.equal((await traceFilm(film, quick)).height, 2500);
  assert.equal(seen.length, 2);

  // Still down after the retry: "down", and exactly two calls, never a third.
  begin([{ status: 503, body: "{}" }, { status: 503, body: JSON.stringify({ ok: false, reason: "model_missing" }) }, { status: 200, body: good }]);
  let error = await failure(() => traceFilm(film, quick));
  assert.equal(error.reason, "tracer_no_model", "a server that says its model is missing is not just slow");
  assert.match(error.detail, /503 model_missing/);
  assert.equal(seen.length, 2);
  begin([{ status: 503, body: "{}" }, { status: 503, body: "{}" }, { status: 200, body: good }]);
  error = await failure(() => traceFilm(film, quick));
  assert.equal(error.reason, "tracer_down");
  assert.equal(seen.length, 2);

  // The server read the file and refused the file: "bad film", no retry.
  for (const status of [400, 413]) {
    begin([{ status, body: JSON.stringify({ ok: false, reason: "not_an_image" }) }, { status: 200, body: good }]);
    error = await failure(() => traceFilm(film, quick));
    assert.equal(error.reason, "bad_film", `status ${status}`);
    assert.equal(seen.length, 1);
  }

  // A wrong key, or a crash: "down" at once. Retrying cannot fix either.
  for (const status of [401, 403, 404, 500, 504]) {
    begin([{ status, body: JSON.stringify({ ok: false, reason: "unauthorized" }) }, { status: 200, body: good }]);
    error = await failure(() => traceFilm(film, quick));
    assert.equal(error.reason, "tracer_down", `status ${status}`);
    assert.equal(seen.length, 1, `status ${status} must not be retried`);
  }

  // 200 without a tracing in it (a login page, an empty object): "down", not a crash later.
  for (const body of ["<html>hello</html>", "{}", JSON.stringify({ ok: true }), JSON.stringify({ ok: false, points: {} }), "null"]) {
    begin([{ status: 200, body }]);
    error = await failure(() => traceFilm(film, quick));
    assert.equal(error.reason, "tracer_down", body);
    assert.equal(seen.length, 1);
  }

  // No answer in time: "down", and no second try (there would be no time left for one).
  begin([{ status: 200, body: good, hang: true }, { status: 200, body: good }]);
  const started = Date.now();
  error = await failure(() => traceFilm(film, { timeoutMs: 300, retryWaitMs: 20 }));
  assert.equal(error.reason, "tracer_down");
  assert.match(error.detail, /no answer/);
  assert.equal(seen.length, 1);
  assert.ok(Date.now() - started < 5000, "the timeout must cut the wait short");
  for (const res of hanging.splice(0)) res.destroy();

  // Nothing is sent for a file the tracing server would refuse anyway.
  begin([{ status: 200, body: good }]);
  error = await failure(() => traceFilm(Buffer.alloc(0), quick));
  assert.equal(error.reason, "bad_film");
  error = await failure(() => traceFilm(Buffer.alloc(TRACER_MAX_BYTES + 1), quick));
  assert.equal(error.reason, "bad_film");
  assert.equal(seen.length, 0);

  // Not configured: "off", and nothing is called.
  setEnv(null, null);
  error = await failure(() => traceFilm(film, quick));
  assert.equal(error.reason, "tracer_off");
  assert.equal(seen.length, 0);
} finally {
  for (const res of hanging.splice(0)) res.destroy();
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

// Nobody listening at all (the port the stand-in just gave up): retried once, then "down".
{
  setEnv(`http://127.0.0.1:${port}`, "k");
  const started = Date.now();
  // A generous clock: Windows takes about two seconds to say "refused" on its own machine.
  const error = await failure(() => traceFilm(film, { timeoutMs: 8000, retryWaitMs: 120 }));
  assert.equal(error.reason, "tracer_down");
  assert.match(error.detail, /unreachable/);
  assert.match(error.detail, /after a retry/);
  assert.ok(Date.now() - started >= 100, "the retry must wait first");
}

// The key never appears in an error, whatever went wrong.
{
  setEnv(`http://127.0.0.1:${port}`, "a-very-secret-key");
  const error = await failure(() => traceFilm(film, { timeoutMs: 800, retryWaitMs: 10 }));
  assert.ok(!error.message.includes("a-very-secret-key") && !error.detail.includes("a-very-secret-key"));
}

setEnv(savedUrl ?? null, savedKey ?? null);

// ---------------------------------------------------------------------------------------------
// 9. The route keeps its promises (read from its source: running it needs the database).
// ---------------------------------------------------------------------------------------------
{
  const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/ortho/clinical/trace/route.ts"), "utf8");
  assert.match(route, /export const maxDuration = 60;/);
  assert.match(route, /requireOrthoClinical\(request, [^)]*, "write"\)/);
  assert.match(route, /body\.noticeAccepted !== true/);
  for (const reason of ["no_film", "notice", "case_done", "tracer_off", "tracer_down", "bad_film", "not_ceph", "not_found", "film_changed"]) {
    assert.ok(route.includes(`"${reason}"`), `the route must be able to answer ${reason}`);
  }
  for (const field of [
    "ceph.aiLandmarks", "ceph.landmarks", "ceph.aiConfidence", "ceph.moved", "ceph.model", "ceph.tracedAtMs",
    "ceph.skipped", "ceph.noticeAckBy", "ceph.noticeAckAtMs", "ceph.image.width", "ceph.image.height",
    "updatedAtMs", "updatedBy", "updatedByName",
  ]) {
    assert.ok(route.includes(field), `the route must write ${field}`);
  }
  // Our own model: no AI credits are charged for a tracing.
  assert.ok(!/ai_usage|logAiCreditUsage|creditsUsed/.test(route));
  // Every sentence a dentist can be shown is in both languages, split the way the page expects.
  const sentences = [...route.matchAll(/refuse\(\d+, "[a-z_]+", "([^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(sentences.length >= 10);
  for (const s of sentences) {
    const parts = s.split(" / ");
    assert.equal(parts.length, 2, `one English half and one Arabic half: ${s}`);
    assert.match(parts[0], /^[\x20-\x7e]+$/, `English half: ${s}`);
    assert.match(parts[1], /[\u0600-\u06ff]/, `Arabic half: ${s}`);
  }
}

console.log("orthoClinicalTracer: all passed");
