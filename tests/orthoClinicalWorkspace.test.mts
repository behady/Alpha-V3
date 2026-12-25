/**
 * The ortho clinical case page: the rules its save queue, its requests and its picture picker run
 * on. They are small pure functions so they can be pinned here without a browser.
 *
 *   npx --yes tsx tests/orthoClinicalWorkspace.test.mts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mock } from "node:test";
import { caseImagePathAllowed, storagePathFromDownloadUrl } from "../src/lib/orthoClinical/serverMedia";
import { emptyCeph, emptyNote, type OrthoCasePatch, type OrthoClinicalCase } from "../src/lib/orthoClinical/types";

// The browser's Firebase setup refuses to load without its public config; nothing here talks to it.
process.env.NEXT_PUBLIC_FIREBASE_API_KEY ||= "test-key";
process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||= "ortho-workspace-test";
process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ||= "ortho-workspace-test.firebaseapp.com";
process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET ||= "ortho-workspace-test.firebasestorage.app";
process.env.NEXT_PUBLIC_FIREBASE_APP_ID ||= "1:1:web:1";
const quiet = console.log;
console.log = () => {};
const client = await import("../src/lib/orthoClinical/client");
const media = await import("../src/components/orthoClinical/mediaUpload");
const { auth } = await import("../src/lib/firebase");
console.log = quiet;

const {
  OrthoClinicalError, dropOutdatedCephEdits, mayOpenOrthoClinical, orthoErrorText, orthoRequestTimeoutMs, orthoRetryWaitMs,
  orthoTokenError, saveOrthoCase, traceOrthoCeph, withPendingStep,
} = client;

const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), "utf8");

function makeCase(over: Partial<OrthoClinicalCase["ceph"]> = {}): OrthoClinicalCase {
  return {
    id: "c1", schema: "clinical-2", patientId: "p1", patientName: "Test Patient", status: "open", step: 1,
    ceph: { ...emptyCeph(), ...over }, photos: [], diagnosis: emptyNote(), plan: emptyNote(),
    createdAtMs: 1, updatedAtMs: 1, createdBy: "u", createdByName: "U", updatedBy: "u", updatedByName: "U",
  };
}
const film = (name: string) => ({ url: `https://x/${name}`, path: `clinics/C1/patients/p1/media/${name}`, mediaId: null, width: 100, height: 100 });

// --- a held change is never laid over a newer tracing or a new film (finding 17) ------------------
{
  const points: OrthoCasePatch = {
    step: 2,
    ceph: { landmarks: { S: { x: 0.1, y: 0.2 } }, moved: ["S"], mmPerPx: 0.1 },
    diagnosis: { source: "words" },
  };

  // Same film, same tracing: nothing is dropped, and the very same object comes back.
  const same = makeCase({ image: film("a.jpg"), tracedAtMs: 10 });
  assert.equal(dropOutdatedCephEdits(points, same, makeCase({ image: film("a.jpg"), tracedAtMs: 10 })), points);

  // A new film: every waiting ceph change belonged to the old one, the scale included.
  const afterFilm = dropOutdatedCephEdits(points, same, makeCase({ image: film("b.jpg"), tracedAtMs: null }));
  assert.deepEqual(afterFilm, { step: 2, diagnosis: { source: "words" } });
  // The film taken away altogether counts the same.
  assert.deepEqual(dropOutdatedCephEdits(points, same, makeCase({ image: null })), { step: 2, diagnosis: { source: "words" } });

  // Traced again on the same film: the points go, the scale (still that film's) stays.
  const afterTrace = dropOutdatedCephEdits(points, same, makeCase({ image: film("a.jpg"), tracedAtMs: 99 }));
  assert.deepEqual(afterTrace, { step: 2, ceph: { mmPerPx: 0.1 }, diagnosis: { source: "words" } });
  // First tracing ever (null -> a time) is a new tracing too.
  const firstTrace = dropOutdatedCephEdits({ ceph: { landmarks: {}, moved: [] } }, makeCase({ image: film("a.jpg") }), makeCase({ image: film("a.jpg"), tracedAtMs: 5 }));
  assert.deepEqual(firstTrace, {});

  // The patch handed in is never changed in place: the queue still holds it.
  assert.deepEqual(points.ceph, { landmarks: { S: { x: 0.1, y: 0.2 } }, moved: ["S"], mmPerPx: 0.1 });

  // A change with no ceph part is left alone whatever happened to the film.
  const words: OrthoCasePatch = { plan: { source: "x" } };
  assert.equal(dropOutdatedCephEdits(words, same, makeCase({ image: film("b.jpg") })), words);

  const page = read("src/components/orthoClinical/OrthoWorkspace.tsx");
  assert.match(page, /dropOutdatedCephEdits\(held\.current, was, next\)/, "accept() must clean the held change");
  assert.match(page, /dropOutdatedCephEdits\(queued\.current\.patch, was, next\)/, "accept() must clean the queued change");
  assert.match(page, /dropOutdatedCephEdits\(patch, sentFor, now\)/, "a change lost in the air must be cleaned before it is held");
}

// --- a dropped save is sent again by itself, a few times, waiting longer each time (finding 18) ----
{
  const waits = [0, 1, 2, 3].map((n) => orthoRetryWaitMs(n));
  waits.forEach((w) => assert.ok(typeof w === "number" && w >= 1000));
  for (let i = 1; i < waits.length; i += 1) assert.ok((waits[i] as number) > (waits[i - 1] as number), "each wait is longer");
  assert.equal(orthoRetryWaitMs(4), null, "it stops trying by itself");
  assert.equal(orthoRetryWaitMs(-1), null);
  assert.equal(orthoRetryWaitMs(1.5), null);

  const page = read("src/components/orthoClinical/OrthoWorkspace.tsx");
  assert.match(page, /addEventListener\("online"/, "the connection coming back must send the held change");
  assert.match(page, /orthoRetryWaitMs\(retries\.current\)/);
}

// --- moving between steps writes nothing by itself (finding 28) -----------------------------------
{
  assert.deepEqual(withPendingStep({ ceph: { skipped: true } }, 3), { ceph: { skipped: true }, step: 3 });
  const untouched: OrthoCasePatch = { plan: { source: "x" } };
  assert.equal(withPendingStep(untouched, null), untouched);
  // A save that names its own step keeps it.
  assert.deepEqual(withPendingStep({ step: 4 }, 2), { step: 4 });

  const page = read("src/components/orthoClinical/OrthoWorkspace.tsx");
  assert.doesNotMatch(page, /save\(\{\s*step\b/, "goTo must not save the step by itself");
  assert.match(page, /pendingStep\.current = next/);
}

// --- every request has a time limit, and a token that cannot be refreshed reads plainly (19, 22) ---
{
  assert.equal(orthoRequestTimeoutMs("/api/ortho/clinical"), 30_000);
  // Tracing and organising may run 60 s on the server: the page must outwait them.
  assert.ok(orthoRequestTimeoutMs("/api/ortho/clinical/trace") > 60_000);
  assert.ok(orthoRequestTimeoutMs("/api/ortho/clinical/compose") > 60_000);

  const offline = orthoTokenError({ code: "auth/network-request-failed", message: "Firebase: Error (auth/network-request-failed)." });
  assert.ok(offline instanceof OrthoClinicalError);
  assert.equal(offline.status, 0);
  assert.equal(offline.reason, "offline");
  assert.equal(orthoErrorText(offline, false), "No connection. Check the internet and try again.");
  assert.equal(orthoErrorText(offline, true), "مفيش اتصال. اتأكد من النت وجرّب تاني.");
  const gone = orthoTokenError({ code: "auth/user-token-expired" });
  assert.equal(gone.status, 401);
  assert.equal(gone.reason, "signed_out");
  assert.match(orthoErrorText(gone, true), /سجّل الدخول/);
  assert.equal(orthoTokenError(null).reason, "signed_out");

  // The real request path, with a signed-in user and a network that never answers.
  const realFetch = globalThis.fetch;
  let tokenWork: () => Promise<string> = async () => "token";
  Object.defineProperty(auth, "currentUser", { configurable: true, get: () => ({ getIdToken: () => tokenWork() }) });
  const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));
  const failure = async (work: Promise<unknown>): Promise<InstanceType<typeof OrthoClinicalError>> => {
    try {
      await work;
    } catch (error) {
      assert.ok(error instanceof OrthoClinicalError, `expected an OrthoClinicalError, got ${String(error)}`);
      return error;
    }
    throw new Error("the request should have failed");
  };

  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let aborted = 0;
    globalThis.fetch = ((_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborted += 1;
          reject(new Error("aborted"));
        });
      })) as typeof fetch;

    // A save that hangs is given up at 30 s, as a failure the queue keeps and sends again.
    const save = failure(saveOrthoCase("C1", "c1", { step: 2 }));
    await breathe();
    mock.timers.tick(29_000);
    await breathe();
    assert.equal(aborted, 0, "a save is not given up before its limit");
    mock.timers.tick(1_000);
    const slow = await save;
    assert.equal(aborted, 1);
    assert.equal(slow.status, 0, "status 0: the queue keeps the change instead of dropping it");
    assert.equal(slow.reason, "timeout");
    assert.match(orthoErrorText(slow, true), /جرّب تاني/);

    // A tracing is allowed its full minute.
    const trace = failure(traceOrthoCeph("C1", "c1", true));
    await breathe();
    mock.timers.tick(60_000);
    await breathe();
    assert.equal(aborted, 1, "a tracing the server may still be answering is not given up at 60 s");
    mock.timers.tick(10_000);
    assert.equal((await trace).reason, "timeout");
    assert.equal(aborted, 2);

    // The network is simply down: said as such, not as a timeout.
    globalThis.fetch = (() => Promise.reject(new TypeError("Failed to fetch"))) as typeof fetch;
    const down = await failure(saveOrthoCase("C1", "c1", { step: 2 }));
    assert.equal(down.reason, "offline");
    assert.equal(down.status, 0);

    // The token cannot be refreshed over a dead line: the bilingual sentence, never Firebase's own.
    tokenWork = () => Promise.reject(Object.assign(new Error("Firebase: Error (auth/network-request-failed)."), { code: "auth/network-request-failed" }));
    const noToken = await failure(saveOrthoCase("C1", "c1", { step: 2 }));
    assert.equal(noToken.reason, "offline");
    assert.doesNotMatch(orthoErrorText(noToken, true), /Firebase/);

    // A token refresh that never answers does not hang the page either.
    tokenWork = () => new Promise<string>(() => {});
    const stuck = failure(saveOrthoCase("C1", "c1", { step: 2 }));
    await breathe();
    mock.timers.tick(15_000);
    assert.equal((await stuck).reason, "offline");

    // A working network still works, and the limit's timer is cleared behind it.
    tokenWork = async () => "token";
    globalThis.fetch = (async () => new Response(JSON.stringify({ ok: true, case: makeCase() }), { status: 200 })) as typeof fetch;
    assert.equal((await saveOrthoCase("C1", "c1", { step: 2 })).id, "c1");
    // And a route's own refusal keeps its status and reason.
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: false, reason: "case_done", error: "This case is finished. / الحالة خلصت." }), { status: 409 })) as typeof fetch;
    const refused = await failure(saveOrthoCase("C1", "c1", { step: 2 }));
    assert.equal(refused.status, 409);
    assert.equal(refused.reason, "case_done");
  } finally {
    mock.timers.reset();
    globalThis.fetch = realFetch;
  }
}

// --- who may open the page: this clinic's role and permissions, as the routes test them (41) ------
{
  assert.equal(mayOpenOrthoClinical({ isAdmin: true, role: "Admin", permissions: [] }), true);
  assert.equal(mayOpenOrthoClinical({ isAdmin: false, role: "Dentist", permissions: [] }), true);
  assert.equal(mayOpenOrthoClinical({ isAdmin: false, role: "Assistant", permissions: ["access.clinical"] }), true);
  assert.equal(mayOpenOrthoClinical({ isAdmin: false, role: "Receptionist", permissions: ["access.patients"] }), false);
  assert.equal(mayOpenOrthoClinical({ isAdmin: false, role: null, permissions: undefined }), false);

  const page = read("src/app/(dashboard)/patients/[id]/ortho/[caseId]/page.tsx");
  assert.match(page, /mayOpenOrthoClinical\(\{ isAdmin, role, permissions: permissionsInClinic\(user, clinicId\) \}\)/);
  assert.doesNotMatch(page, /PermissionGuard permission=/, "the shared guard reads another clinic's permissions");
}

// --- the picker offers only pictures the server will take (39, and the old patient folder) -------
{
  const { pathFromDownloadUrl, fileImageUsable, uploadStalled } = media;
  const link = (p: string, host = "https://firebasestorage.googleapis.com") => `${host}/v0/b/bucket/o/${encodeURIComponent(p)}?alt=media&token=t`;

  const samples = [
    link("clinics/C1/patients/p1/media/a.jpg"),
    link("clinics/C 1/صورة.jpg"),
    link("patients/p1/media/old.jpg"),
    link("clinics/C1/patients/p1/media/a.jpg", "https://example.com"),
    link("clinics/C1/patients/p1/media/a.jpg", "http://firebasestorage.googleapis.com"),
    link("clinics/C1/patients/p1/media/a.jpg", "https://firebasestorage.googleapis.com:444"),
    "https://firebasestorage.googleapis.com/v0/b/bucket/o/clinics%2FC1%2Fa.jpg",
    "https://firebasestorage.googleapis.com/v0/b/bucket/o/clinics/C1/a.jpg?alt=media",
    link("clinics/C1/../C2/a.jpg"),
    link("clinics/C1//a.jpg"),
    link("/clinics/C1/a.jpg"),
    link("clinics/C1/a\\b.jpg"),
    "https://firebasestorage.googleapis.com/v0/b/bucket/o/%E0%A4%A?alt=media",
    "not a link",
    "",
    `${link("clinics/C1/a.jpg")}${"x".repeat(2100)}`,
  ];
  // The page's reading of a link is the server's, link for link.
  for (const url of samples) {
    assert.equal(pathFromDownloadUrl(url), storagePathFromDownloadUrl(url) ?? "", `differs from the server for ${url.slice(0, 90)}`);
  }
  assert.equal(pathFromDownloadUrl(samples[0]), "clinics/C1/patients/p1/media/a.jpg");
  assert.equal(pathFromDownloadUrl(samples[3]), "", "another host is not a Storage link");

  // And so is which folders a picture may sit in.
  const paths = [
    "clinics/C1/patients/p1/media/a.jpg", "clinics/C2/patients/p1/media/a.jpg", "patients/p1/media/old.jpg",
    "patients/p2/media/old.jpg", "patients/p10/media/old.jpg", "clinical_notes/tooth_11_1.jpg", "clinics/C10/x.jpg",
  ];
  for (const p of paths) {
    assert.equal(fileImageUsable(link(p), "C1", "p1"), caseImagePathAllowed(p, "C1", "p1"), `differs from the server for ${p}`);
  }
  assert.equal(fileImageUsable(link("clinics/C1/patients/p1/media/a.jpg"), "C1", "p1"), true);
  assert.equal(fileImageUsable(link("patients/p1/media/old.jpg"), "C1", "p1"), true, "the patient's own old folder is offered");
  assert.equal(fileImageUsable(link("patients/p2/media/old.jpg"), "C1", "p1"), false, "another patient's old folder is not");
  assert.equal(fileImageUsable(link("clinics/C2/patients/p1/media/a.jpg"), "C1", "p1"), false);
  assert.equal(fileImageUsable("https://example.com/a.jpg", "C1", "p1"), false, "a link the server cannot read is hidden, not offered");
  assert.equal(fileImageUsable(link("clinics/C1/a.jpg"), "", "p1"), false);

  // A stuck upload (27): given up only when no byte has moved for the whole limit.
  assert.equal(uploadStalled(1_000, 46_001), true);
  assert.equal(uploadStalled(1_000, 46_000), false);
  assert.equal(uploadStalled(1_000, 2_000), false);
  const upload = read("src/components/orthoClinical/mediaUpload.ts");
  assert.match(upload, /uploadBytesResumable\(/, "only a resumable upload can be cancelled");
  assert.match(upload, /task\.cancel\(\)/);
  const sheet = read("src/components/orthoClinical/ImageSourceSheet.tsx");
  assert.match(sheet, /onClick=\{cancelWork\}/, "the busy cover needs a way out");
  assert.match(sheet, /fileImageUsable\(row\.url, clinicId, patientId\)/);
}

// --- one set of names for sections and photos, before and after Finish (29, 36) -------------------
{
  const done = read("src/components/orthoClinical/CaseDoneView.tsx");
  assert.match(done, /import \{ orthoSectionLabel \} from "\.\/NoteStep"/);
  assert.match(done, /import \{ orthoPhotoSlotLabel \} from "\.\/PhotosStep"/);
  assert.doesNotMatch(done, /SECTION_WORDS|SLOT_WORDS/, "the finished view must not keep its own names");
}

// --- the step bar fits four names on a 360px phone (26) -------------------------------------------
{
  const bar = read("src/components/orthoClinical/StepBar.tsx");
  // Number above name on phones: the name then has the button's whole width.
  assert.match(bar, /max-md:flex-col/);
}

// --- the AI usage screen names the ortho note (35) -----------------------------------------------
{
  const usage = read("src/components/settings/AiCreditsSettings.tsx");
  assert.match(usage, /ortho_note: \{ label: ar \? "[^"]+" : "Ortho note \(diagnosis \/ plan\)"/);
}

console.log("orthoClinicalWorkspace: all passed");
// The browser Firebase SDK keeps a handle open in Node.
process.exit(0);
