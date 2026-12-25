/**
 * The ortho clinical route (`/api/ortho/clinical`): the case a dentist works in (ceph, photos,
 * diagnosis, plan), through the real route handler, against the Firestore emulator.
 *
 *   npx firebase-tools@13 emulators:exec --only firestore "npx --yes tsx tests/orthoClinicalRoute.test.mts"
 *   (or, with an emulator already on 127.0.0.1:8085: npx --yes tsx tests/orthoClinicalRoute.test.mts)
 *
 * Same harness as orthoRoute.test.mts: only the login check is stood in for. Nothing here reaches
 * Storage: every film is sent with its size, so the route never has to open a file.
 */

import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-ortho-clinical";
const CLINIC = "OCC1";
const OFF_CLINIC = "OCC2";
const LAPSED_CLINIC = "OCC3";
const OWNER = "occ-owner";
const DENTIST = "occ-dentist";
const DENTIST_VIEW = "occ-dentist-view";
const ASSISTANT = "occ-assistant";
const ASSISTANT_VIEW = "occ-assistant-view";
const DESK = "occ-desk";
const OUTSIDER = "occ-outsider";

const { privateKey: PEM } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

const authServer = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    res.setHeader("content-type", "application/json");
    if (!req.url?.includes("accounts:lookup")) {
      res.statusCode = 404;
      res.end("{}");
      return;
    }
    const ids = (JSON.parse(body || "{}").localId as string[] | undefined) ?? [];
    res.end(JSON.stringify({ users: ids.map((localId) => ({ localId, disabled: false, validSince: "0" })) }));
  });
});
await new Promise<void>((resolve) => authServer.listen(0, "127.0.0.1", resolve));
const authPort = (authServer.address() as { port: number }).port;

process.env.FIREBASE_PROJECT_ID = PROJECT;
process.env.FIREBASE_CLIENT_EMAIL = `sa@${PROJECT}.iam.gserviceaccount.com`;
process.env.FIREBASE_PRIVATE_KEY = PEM;
process.env.FIRESTORE_EMULATOR_HOST ||= "127.0.0.1:8085";
process.env.FIREBASE_AUTH_EMULATOR_HOST = `127.0.0.1:${authPort}`;

function idToken(uid: string): string {
  const now = Math.floor(Date.now() / 1000);
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${enc({ alg: "none", typ: "JWT" })}.${enc({
    iss: `https://securetoken.google.com/${PROJECT}`,
    aud: PROJECT,
    sub: uid,
    user_id: uid,
    iat: now,
    exp: now + 3600,
    auth_time: now,
    firebase: { sign_in_provider: "password", identities: {} },
  })}.`;
}

const { adminDb } = await import("../src/lib/firebaseAdmin");
const route = await import("../src/app/api/ortho/clinical/route");

const db = adminDb();
const clinic = db.collection("clinics").doc(CLINIC);
const offClinic = db.collection("clinics").doc(OFF_CLINIC);
const lapsedClinic = db.collection("clinics").doc(LAPSED_CLINIC);
// Cases live in `ortho_ai_reports`, never in `ortho_cases`: that one belongs to the old Android app.
const cases = clinic.collection("ortho_ai_reports");
const androidCases = clinic.collection("ortho_cases");
const media = clinic.collection("patient_media");
const historyRows = db.collection("clinic_history").doc(CLINIC).collection("rows");

let passed = 0;
let failed = 0;
function check(label: string, condition: boolean, detail: unknown = "") {
  if (condition) {
    console.log(`  ok    ${label}`);
    passed += 1;
  } else {
    console.log(`  FAIL  ${label}${detail !== "" ? ` — ${JSON.stringify(detail)}` : ""}`);
    failed += 1;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- answers are read loosely, as in orthoRoute.test.mts
type Json = Record<string, any>;
async function send(headers: Record<string, string>, body: string) {
  const res = await route.POST(new Request("http://localhost/api/ortho/clinical", { method: "POST", headers, body }));
  return { status: res.status, json: (await res.json()) as Json };
}
const call = (uid: string, action: string, body: Json = {}, clinicId: string = CLINIC) =>
  send({ authorization: `Bearer ${idToken(uid)}`, "content-type": "application/json" }, JSON.stringify({ clinicId, action, ...body }));
const stored = async (id: string) => (await cases.doc(id).get()).data() as Json | undefined;
const history = async () => (await historyRows.get()).docs.map((d) => d.data() as Json);
const cephSection = (c: Json | undefined) => (c?.diagnosis?.sections as Json[] | undefined)?.find((x) => x.key === "cephalometric")?.body as string | undefined;
const refused = (r: { status: number; json: Json }, status: number, reason: string) =>
  r.status === status && r.json.ok === false && r.json.reason === reason && typeof r.json.error === "string" && r.json.error.includes(" / ");

/** Firebase's download link for a Storage path, as `getDownloadURL` hands it to the browser. */
const link = (path: string) => `https://firebasestorage.googleapis.com/v0/b/${PROJECT}.appspot.com/o/${encodeURIComponent(path)}?alt=media&token=t`;
const mediaPath = (patientId: string, file: string, clinicId = CLINIC) => `clinics/${clinicId}/patients/${patientId}/media/${file}`;

for (const c of [clinic, offClinic, lapsedClinic]) await db.recursiveDelete(c);
await db.recursiveDelete(db.collection("clinic_history").doc(CLINIC));
await clinic.set({ name: "Ortho Clinical Test", status: "Active", subscriptionTier: "Premium", features: { orthoPlans: true } });
await offClinic.set({ name: "Ortho Off", status: "Active", subscriptionTier: "Premium" });
await lapsedClinic.set({ name: "Ortho Lapsed", status: "Expired", subscriptionTier: "Premium", features: { orthoPlans: true } });
await db.collection("users").doc(OWNER).set({ name: "Owner Tester", clinicRoles: { [CLINIC]: "Owner", [OFF_CLINIC]: "Owner", [LAPSED_CLINIC]: "Owner" } });
await db.collection("users").doc(DENTIST).set({ name: "Dr Dentist", clinicRoles: { [CLINIC]: "Dentist" }, clinicPermissions: { [CLINIC]: ["access.clinical", "clinical.edit"] } });
await db.collection("users").doc(DENTIST_VIEW).set({ name: "Dr Viewer", clinicRoles: { [CLINIC]: "Dentist" }, clinicPermissions: { [CLINIC]: [] } });
await db.collection("users").doc(ASSISTANT).set({ name: "Assistant Writer", clinicRoles: { [CLINIC]: "Assistant" }, clinicPermissions: { [CLINIC]: ["access.clinical", "clinical.edit"] } });
await db.collection("users").doc(ASSISTANT_VIEW).set({ name: "Assistant Viewer", clinicRoles: { [CLINIC]: "Assistant" }, clinicPermissions: { [CLINIC]: ["access.clinical"] } });
// The desk holds clinical.edit but not the clinical side of the file: the write key alone opens nothing.
await db.collection("users").doc(DESK).set({ name: "Desk Tester", clinicRoles: { [CLINIC]: "Receptionist" }, clinicPermissions: { [CLINIC]: ["finance.add", "clinical.edit"] } });
await db.collection("users").doc(OUTSIDER).set({ name: "Other Owner", clinicRoles: { [OFF_CLINIC]: "Owner" } });
for (const p of ["P1", "P2", "P3", "P4"]) await clinic.collection("patients").doc(p).set({ name: `Patient ${p}` });
await offClinic.collection("patients").doc("P1").set({ name: "Off Patient" });
await lapsedClinic.collection("patients").doc("P1").set({ name: "Lapsed Patient" });

await media.doc("M1").set({ patientId: "P1", url: link(mediaPath("P1", "ceph_a.jpg")), category: "X-Ray" });
await media.doc("M1b").set({ patientId: "P1", url: link(mediaPath("P1", "photo_front.jpg")), category: "Clinical Photo" });
await media.doc("M2").set({ patientId: "P2", url: link(mediaPath("P2", "theirs.jpg")), category: "X-Ray" });
await media.doc("M3").set({ patientId: "P1", url: link(mediaPath("P1", "elsewhere.jpg", OFF_CLINIC)), category: "X-Ray" });
await media.doc("M4").set({ patientId: "P1", url: "https://example.com/a.jpg", category: "X-Ray" });
await media.doc("M5").set({ patientId: "P1", url: link(mediaPath("P1", "photo_smile.jpg")), category: "Clinical Photo" });
// Uploaded before files moved under the clinic's folder: the file sits in the patient's own old folder.
await media.doc("M6").set({ patientId: "P1", url: link("patients/P1/media/old_ceph.jpg"), category: "X-Ray" });
await media.doc("M7").set({ patientId: "P1", url: link("patients/P2/media/not_his.jpg"), category: "X-Ray" });

// A document of an older shape in the same collection: it must never be listed, opened or changed.
const OLD_REPORT = { patientId: "P1", patientName: "Patient P1", kind: "ceph", report: "older AI report", createdAt: "2026-01-01T00:00:00.000Z" };
await cases.doc("OLD1").set(OLD_REPORT);
// The old Android app's own case, keyed by the patient: nothing here may ever touch its collection.
const ANDROID_CASE = { patientId: "P1", diagnosis: "Class II div 1", stage: "bonding" };
await androidCases.doc("P1").set(ANDROID_CASE);

console.log("who may come in");
{
  const none = await send({ "content-type": "application/json" }, JSON.stringify({ clinicId: CLINIC, action: "list", patientId: "P1" }));
  check("no token is a 401 signed_out, in both languages", refused(none, 401, "signed_out"), none);
  check("the desk (no clinical access) cannot list, even holding clinical.edit", refused(await call(DESK, "list", { patientId: "P1" }), 403, "forbidden"));
  check("the desk cannot start a case", refused(await call(DESK, "start", { patientId: "P1" }), 403, "forbidden"));
  check("an owner of another clinic naming this one is a 403", refused(await call(OUTSIDER, "list", { patientId: "P1" }), 403, "forbidden"));
  const viewList = await call(ASSISTANT_VIEW, "list", { patientId: "P1" });
  check("an assistant with access.clinical may list", viewList.status === 200 && viewList.json.ok === true && Array.isArray(viewList.json.cases), viewList);
  check("that assistant (no clinical.edit) cannot start a case: 403 no_permission", refused(await call(ASSISTANT_VIEW, "start", { patientId: "P1" }), 403, "no_permission"));
  check("a dentist reads by role alone", (await call(DENTIST_VIEW, "list", { patientId: "P1" })).status === 200);
  check("a dentist without clinical.edit cannot start a case", refused(await call(DENTIST_VIEW, "start", { patientId: "P1" }), 403, "no_permission"));
  check("nothing was started by any of those", (await cases.get()).size === 1);

  check("list in a clinic without the Ortho switch is a 403 MODULE_OFF", refused(await call(OWNER, "list", { patientId: "P1" }, OFF_CLINIC), 403, "MODULE_OFF"));
  check("start there is a 403 MODULE_OFF", refused(await call(OWNER, "start", { patientId: "P1" }, OFF_CLINIC), 403, "MODULE_OFF"));
  check("nothing was written there", (await offClinic.collection("ortho_ai_reports").get()).empty);

  const lapsedRead = await call(OWNER, "list", { patientId: "P1" }, LAPSED_CLINIC);
  check("a lapsed clinic still reads its cases", lapsedRead.status === 200 && lapsedRead.json.ok === true, lapsedRead);
  check("a lapsed clinic cannot start one: 403 clinic_inactive", refused(await call(OWNER, "start", { patientId: "P1" }, LAPSED_CLINIC), 403, "clinic_inactive"));

  check("an unknown action is a 400", refused(await call(OWNER, "explode"), 400, "bad_request"));
  check("a prototype key is not an action", refused(await call(OWNER, "constructor"), 400, "bad_request"));
  const garbage = await send({ authorization: `Bearer ${idToken(OWNER)}`, "content-type": "application/json" }, "{not json");
  check("a body that is not JSON is a 400", refused(garbage, 400, "bad_request"), garbage);
}

console.log("starting a case");
let caseId = "";
{
  check("no patient named is a 400", refused(await call(DENTIST, "start", {}), 400, "bad_request"));
  check("a patient id with a slash is a 400", refused(await call(DENTIST, "start", { patientId: "P1/x" }), 400, "bad_request"));
  check("a patient who does not exist is a 404 no_patient", refused(await call(DENTIST, "start", { patientId: "nobody" }), 404, "no_patient"));
  check("none of those wrote a case", (await cases.get()).size === 1);

  const before = Date.now();
  const r = await call(DENTIST, "start", { patientId: "P1" });
  check("the dentist starting a case is a 200 with the case", r.status === 200 && r.json.ok === true && typeof r.json.case?.id === "string", r);
  caseId = r.json.case.id;
  const c = r.json.case as Json;
  check("it is an open clinical-2 case on step 1 for the patient", c.schema === "clinical-2" && c.status === "open" && c.step === 1 && c.patientId === "P1" && c.patientName === "Patient P1", c);
  check("it starts empty", c.ceph.image === null && Object.keys(c.ceph.landmarks).length === 0 && c.ceph.skipped === false && c.photos.length === 0 && c.diagnosis.sections.length === 0 && c.plan.source === "", c);
  check("it records who made it and when", c.createdBy === DENTIST && c.createdByName === "Dr Dentist" && c.updatedBy === DENTIST && c.createdAtMs >= before && c.updatedAtMs === c.createdAtMs, c);
  const doc = await stored(caseId);
  check("the stored document matches the answer", doc?.schema === "clinical-2" && doc?.patientId === "P1" && doc?.createdAtMs === c.createdAtMs && doc?.ceph?.model === "", doc);

  const again = await call(ASSISTANT, "start", { patientId: "P1" });
  check("starting again for the same patient answers the open case, not a second one", again.status === 200 && again.json.case?.id === caseId, again);
  check("still one case of ours for P1", (await cases.where("schema", "==", "clinical-2").get()).size === 1);

  const race = await Promise.all([call(DENTIST, "start", { patientId: "P2" }), call(ASSISTANT, "start", { patientId: "P2" })]);
  check("two starts at once for one patient: both 200, the same case", race[0].status === 200 && race[1].status === 200 && race[0].json.case.id === race[1].json.case.id, race.map((x) => [x.status, x.json.case?.id]));
  check("that patient has exactly one case", (await cases.where("patientId", "==", "P2").get()).size === 1);
}

console.log("reading");
{
  const list = await call(ASSISTANT_VIEW, "list", { patientId: "P1" });
  check("list answers P1's one case, and not the older-shape document", list.json.cases.length === 1 && list.json.cases[0].id === caseId, list.json.cases?.map((c: Json) => c.id));
  check("list with no patient is a 400", refused(await call(DENTIST, "list", {}), 400, "bad_request"));
  check("a patient with no cases lists as empty", (await call(DENTIST, "list", { patientId: "P3" })).json.cases.length === 0);

  const got = await call(ASSISTANT_VIEW, "get", { caseId });
  check("get answers the case", got.status === 200 && got.json.case.id === caseId && got.json.case.patientId === "P1", got);
  check("get on the older-shape document is a 404 not_found", refused(await call(DENTIST, "get", { caseId: "OLD1" }), 404, "not_found"));
  check("get on a missing case is a 404 not_found", refused(await call(DENTIST, "get", { caseId: "nope" }), 404, "not_found"));
  check("get with no case id is a 400", refused(await call(DENTIST, "get", {}), 400, "bad_request"));
  check("get with a slash in the id is a 400", refused(await call(DENTIST, "get", { caseId: "a/b" }), 400, "bad_request"));
  check("the same case id asked through another clinic is a 404", refused(await call(OWNER, "get", { caseId }, LAPSED_CLINIC), 404, "not_found"));
}

console.log("saving");
{
  check("a viewer cannot save", refused(await call(ASSISTANT_VIEW, "save", { caseId, patch: { step: 2 } }), 403, "no_permission"));
  check("save with no patch is a 400 bad_patch", refused(await call(DENTIST, "save", { caseId }), 400, "bad_patch"));
  check("save on a missing case is a 404", refused(await call(DENTIST, "save", { caseId: "nope", patch: { step: 2 } }), 404, "not_found"));
  check("save on the older-shape document is a 404, and it is untouched", refused(await call(DENTIST, "save", { caseId: "OLD1", patch: { step: 2 } }), 404, "not_found") && (await stored("OLD1"))?.step === undefined && (await stored("OLD1"))?.report === "older AI report");
  check("a step of 9 is a 400 bad_patch", refused(await call(DENTIST, "save", { caseId, patch: { step: 9 } }), 400, "bad_patch"));
  check("points without a film are a 400 bad_patch", refused(await call(DENTIST, "save", { caseId, patch: { ceph: { landmarks: { S: { x: 0.5, y: 0.5 } } } } }), 400, "bad_patch"));

  const beforeDoc = await stored(caseId);
  const empty = await call(ASSISTANT, "save", { caseId, patch: {} });
  check("an empty patch is a 200 that changes nothing, not even the last-updated stamp", empty.status === 200 && (await stored(caseId))?.updatedAtMs === beforeDoc?.updatedAtMs && (await stored(caseId))?.updatedBy === DENTIST, empty);

  const skip = await call(ASSISTANT, "save", { caseId, patch: { step: 2, ceph: { skipped: true } } });
  check("skipping the ceph and moving to step 2 is saved", skip.status === 200 && skip.json.case.step === 2 && skip.json.case.ceph.skipped === true, skip);
  const doc = await stored(caseId);
  check("the write is stamped with who and when", doc?.updatedBy === ASSISTANT && doc?.updatedByName === "Assistant Writer" && doc?.updatedAtMs >= beforeDoc?.updatedAtMs && doc?.createdBy === DENTIST, doc);
  check("the answer is exactly what was stored", JSON.stringify(skip.json.case) === JSON.stringify((await call(DENTIST, "get", { caseId })).json.case));

  const note = await call(DENTIST, "save", {
    caseId,
    patch: { diagnosis: { source: "المريض عنده زحمة و Class II", sections: [{ key: "summary", body: " Skeletal Class II with crowding. " }, { key: "appliance", body: "not a diagnosis key" }, { key: "chief_complaint", body: "Crowding" }] } },
  });
  const d = note.json.case?.diagnosis;
  check("a note is saved: the words as they were, the sections cleaned and in order", note.status === 200 && d.source === "المريض عنده زحمة و Class II" && JSON.stringify(d.sections) === JSON.stringify([{ key: "chief_complaint", body: "Crowding" }, { key: "summary", body: "Skeletal Class II with crowding." }]), d);
  check("words and sections together are stamped as an AI write", typeof d.aiAtMs === "number" && d.aiAtMs === d.updatedAtMs, d);
  const edit = await call(DENTIST, "save", { caseId, patch: { diagnosis: { sections: [{ key: "summary", body: "Skeletal Class II, moderate crowding." }] } } });
  check("a hand edit replaces the sections and keeps the words and the AI time", edit.json.case.diagnosis.sections.length === 1 && edit.json.case.diagnosis.source === d.source && edit.json.case.diagnosis.aiAtMs === d.aiAtMs, edit.json.case?.diagnosis);
  check("the plan was not touched by any of it", JSON.stringify(edit.json.case.plan) === JSON.stringify({ source: "", sections: [], updatedAtMs: null, aiAtMs: null }), edit.json.case?.plan);

  const rows = (await history()).filter((h) => h.via === "ortho/clinical:save");
  const rewrite = rows.find((h) => (h.changes as Json[]).some((c) => c.field === "diagnosis.summary" && c.from === "Skeletal Class II with crowding." && c.to === "Skeletal Class II, moderate crowding."));
  check("the clinic's history keeps the earlier wording of a rewritten section, and who rewrote it", !!rewrite && rewrite.byUid === DENTIST && rewrite.area === "ortho" && rewrite.docId === caseId && rewrite.patientId === "P1" && rewrite.label === "Diagnosis" && rewrite.collection === "ortho_ai_reports", rows);
  check("skipping the ceph and changing step left no history row: two note saves, two rows", rows.length === 2, rows.map((h) => h.label));

  const marked = await call(DENTIST, "save", { caseId, patch: { plan: { sections: [{ key: "appliance", body: "MBT 0.022" }], ai: true } } });
  check("a note the page marks as the AI's is stamped, with no new words needed", marked.status === 200 && typeof marked.json.case.plan.aiAtMs === "number", marked.json.case?.plan);
  const byHand = await call(DENTIST, "save", { caseId, patch: { plan: { source: "typed, not organised", sections: [{ key: "appliance", body: "MBT 0.022, TPA" }], ai: false } } });
  check("a hand edit the page marks as such keeps the AI time, even with new words", byHand.status === 200 && byHand.json.case.plan.aiAtMs === marked.json.case.plan.aiAtMs, byHand.json.case?.plan);
  await call(DENTIST, "save", { caseId, patch: { plan: { source: "", sections: [] } } });
}

console.log("the ceph film");
{
  const film = { mediaId: "M1", width: 2400, height: 1900 };
  check("a viewer cannot set the film", refused(await call(ASSISTANT_VIEW, "set-ceph-image", { caseId, image: film }), 403, "no_permission"));
  check("no image key at all is a 400", refused(await call(DENTIST, "set-ceph-image", { caseId }), 400, "bad_request"));
  check("another patient's film is a 400 bad_image", refused(await call(DENTIST, "set-ceph-image", { caseId, image: { mediaId: "M2", width: 100, height: 100 } }), 400, "bad_image"));
  check("a file entry whose file sits in another clinic's folder is a 400", refused(await call(DENTIST, "set-ceph-image", { caseId, image: { mediaId: "M3", width: 100, height: 100 } }), 400, "bad_image"));
  check("a file entry pointing outside Firebase Storage is a 400", refused(await call(DENTIST, "set-ceph-image", { caseId, image: { mediaId: "M4", width: 100, height: 100 } }), 400, "bad_image"));
  check("a file entry that does not exist is a 400", refused(await call(DENTIST, "set-ceph-image", { caseId, image: { mediaId: "nope", width: 100, height: 100 } }), 400, "bad_image"));
  check("an uploaded path in another patient's folder is a 400", refused(await call(DENTIST, "set-ceph-image", { caseId, image: { path: mediaPath("P2", "x.jpg"), url: link(mediaPath("P2", "x.jpg")), width: 100, height: 100 } }), 400, "bad_image"));
  check("an uploaded path in a sub-folder is a 400", refused(await call(DENTIST, "set-ceph-image", { caseId, image: { path: mediaPath("P1", "sub/x.jpg"), url: link(mediaPath("P1", "sub/x.jpg")), width: 100, height: 100 } }), 400, "bad_image"));
  check("a URL that is not the link for the path is a 400", refused(await call(DENTIST, "set-ceph-image", { caseId, image: { path: mediaPath("P1", "x.jpg"), url: link(mediaPath("P1", "y.jpg")), width: 100, height: 100 } }), 400, "bad_image"));
  check("a file entry whose file sits in ANOTHER patient's old folder is a 400", refused(await call(DENTIST, "set-ceph-image", { caseId, image: { mediaId: "M7", width: 100, height: 100 } }), 400, "bad_image"));
  check("a fresh upload cannot name the old folder (only a file entry can)", refused(await call(DENTIST, "set-ceph-image", { caseId, image: { path: "patients/P1/media/x.jpg", url: link("patients/P1/media/x.jpg"), width: 100, height: 100 } }), 400, "bad_image"));
  check("a URL on another host is a 400", refused(await call(DENTIST, "set-ceph-image", { caseId, image: { path: mediaPath("P1", "x.jpg"), url: `https://evil.example/o/${encodeURIComponent(mediaPath("P1", "x.jpg"))}?alt=media`, width: 100, height: 100 } }), 400, "bad_image"));
  check("none of those set a film", (await stored(caseId))?.ceph?.image === null);

  const legacy = await call(DENTIST, "set-ceph-image", { caseId, image: { mediaId: "M6", width: 1000, height: 800 } });
  check("a film on the patient's file from before uploads moved under the clinic is accepted", legacy.status === 200 && legacy.json.case?.ceph?.image?.mediaId === "M6" && legacy.json.case.ceph.image.path === "patients/P1/media/old_ceph.jpg", legacy.json.case?.ceph?.image ?? legacy);

  const set = await call(DENTIST, "set-ceph-image", { caseId, image: film });
  const img = set.json.case?.ceph?.image;
  check("a film from the patient's file is set, with the path read from its link", set.status === 200 && img.mediaId === "M1" && img.path === mediaPath("P1", "ceph_a.jpg") && img.url === link(mediaPath("P1", "ceph_a.jpg")) && img.width === 2400 && img.height === 1900, img);
  check("adding the film un-skips the step", set.json.case.ceph.skipped === false, set.json.case?.ceph);

  // What the tracing route would have written: the model's answer, kept apart from the corrected points.
  const ai = { S: { x: 0.31, y: 0.32 }, N: { x: 0.61, y: 0.3 }, A: { x: 0.62, y: 0.5 } };
  await cases.doc(caseId).update({ "ceph.aiLandmarks": ai, "ceph.landmarks": ai, "ceph.aiConfidence": { S: 0.9, N: 0.4, A: 0.8 }, "ceph.model": "mixed-test", "ceph.tracedAtMs": 123, "ceph.noticeAckBy": DENTIST, "ceph.noticeAckAtMs": 122 });

  const moved = await call(DENTIST, "save", {
    caseId,
    patch: { ceph: { landmarks: { ...ai, A: { x: 1.7, y: -0.4 }, B: { x: 0.6, y: 0.7 }, Zz: { x: 0.1, y: 0.1 }, Pog: { x: "0.5", y: 0.8 } }, moved: ["A", "B", "B", "Zz", "Pog"], mmPerPx: 0.11 } },
  });
  const ceph = moved.json.case?.ceph;
  check("points out of the film are pulled back onto it (x 1.7 → 1, y -0.4 → 0)", moved.status === 200 && ceph.landmarks.A.x === 1 && ceph.landmarks.A.y === 0, ceph?.landmarks);
  check("unknown landmarks and non-numbers are not stored", !("Zz" in ceph.landmarks) && !("Pog" in ceph.landmarks) && Object.keys(ceph.landmarks).length === 4, ceph?.landmarks);
  check("moved keeps known, placed points, once each", JSON.stringify(ceph.moved) === JSON.stringify(["A", "B"]), ceph?.moved);
  check("the scale is stored", ceph.mmPerPx === 0.11, ceph?.mmPerPx);
  check("what the model answered is untouched by a correction", JSON.stringify(ceph.aiLandmarks) === JSON.stringify(ai) && ceph.model === "mixed-test" && ceph.aiConfidence.N === 0.4, ceph);
  check("the stored document holds the same", JSON.stringify((await stored(caseId))?.ceph?.aiLandmarks) === JSON.stringify(ai) && (await stored(caseId))?.ceph?.landmarks?.A?.x === 1);
  check("a scale of 5 mm a pixel is a 400", refused(await call(DENTIST, "save", { caseId, patch: { ceph: { mmPerPx: 5 } } }), 400, "bad_patch"));

  // The tracing section of the diagnosis is the server's: it says what the tracing says now.
  check("points on a diagnosis that has no tracing section did not create one", cephSection(moved.json.case) === undefined && moved.json.case.diagnosis.sections.length === 1, moved.json.case?.diagnosis);
  const noteWithCeph = await call(DENTIST, "save", { caseId, patch: { diagnosis: { sections: [{ key: "cephalometric", body: "SNA: 1° (an old copy)" }, { key: "summary", body: "Skeletal Class II, moderate crowding." }] } } });
  const firstBody = cephSection(noteWithCeph.json.case);
  check("a tracing section the page saves is rewritten from the tracing as it is, not taken from the browser", noteWithCeph.status === 200 && typeof firstBody === "string" && firstBody.includes("SNA:") && !firstBody.includes("old copy"), noteWithCeph.json.case?.diagnosis);
  const rowsBeforeDrag = (await history()).length;
  const dragged = await call(DENTIST, "save", { caseId, patch: { ceph: { landmarks: { S: { x: 0.31, y: 0.32 }, N: { x: 0.61, y: 0.3 }, A: { x: 0.62, y: 0.5 }, B: { x: 0.6, y: 0.7 } }, moved: ["A", "B"] } } });
  const secondBody = cephSection(dragged.json.case);
  check("correcting a point rewrites the numbers in the diagnosis", dragged.status === 200 && typeof secondBody === "string" && secondBody.includes("SNA:") && secondBody !== firstBody, { firstBody, secondBody });
  check("the stored diagnosis holds the new numbers, and the dentist's own section is untouched", cephSection(await stored(caseId)) === secondBody && dragged.json.case.diagnosis.sections.find((x: Json) => x.key === "summary")?.body === "Skeletal Class II, moderate crowding.", (await stored(caseId))?.diagnosis);
  const rescaled = await call(DENTIST, "save", { caseId, patch: { ceph: { mmPerPx: null } } });
  check("changing the scale keeps the section in step too (same angles, still there)", rescaled.status === 200 && typeof cephSection(rescaled.json.case) === "string", rescaled.json.case?.diagnosis);
  check("dragging points and setting the scale left no history row", (await history()).length === rowsBeforeDrag);

  const upload = { path: mediaPath("P1", "ortho_1_abc.jpg"), url: link(mediaPath("P1", "ortho_1_abc.jpg")), width: 1800, height: 1500 };
  const replaced = await call(ASSISTANT, "set-ceph-image", { caseId, image: upload });
  const rc = replaced.json.case?.ceph;
  check("a film the page uploaded itself (no file entry) is accepted by its path and link", replaced.status === 200 && rc.image.mediaId === null && rc.image.path === upload.path && rc.image.width === 1800 && rc.image.height === 1500, rc?.image);
  check("a new film clears the points, the model's answer, the scale and the moved list", Object.keys(rc.landmarks).length === 0 && Object.keys(rc.aiLandmarks).length === 0 && Object.keys(rc.aiConfidence).length === 0 && rc.moved.length === 0 && rc.model === "" && rc.tracedAtMs === null && rc.mmPerPx === null && rc.skipped === false, rc);
  check("who accepted the AI notice stays", rc.noticeAckBy === DENTIST && rc.noticeAckAtMs === 122, rc);
  check("the old film's numbers left the diagnosis with it; the dentist's section stays", cephSection(replaced.json.case) === undefined && replaced.json.case.diagnosis.sections.length === 1 && replaced.json.case.diagnosis.sections[0].key === "summary" && cephSection(await stored(caseId)) === undefined, replaced.json.case?.diagnosis);
  const filmRow = (await history()).filter((h) => h.via === "ortho/clinical:set-ceph-image").find((h) => (h.changes as Json[]).some((c) => c.field === "cephFilm" && c.from === "ceph_a.jpg" && c.to === "ortho_1_abc.jpg"));
  check("replacing the film is in the clinic's history, with both file names and who did it", !!filmRow && filmRow.byUid === ASSISTANT && filmRow.label === "Ceph film" && filmRow.patientId === "P1", filmRow);
  check("no undefined reached the document", JSON.stringify(await stored(caseId)).includes("\"mmPerPx\":null"));

  await call(DENTIST, "save", { caseId, patch: { ceph: { landmarks: { S: { x: 0.2, y: 0.2 } }, moved: ["S"] } } });
  const removed = await call(DENTIST, "set-ceph-image", { caseId, image: null });
  check("image: null removes the film and its points", removed.status === 200 && removed.json.case.ceph.image === null && Object.keys(removed.json.case.ceph.landmarks).length === 0 && removed.json.case.ceph.moved.length === 0, removed.json.case?.ceph);
  check("set-ceph-image on a missing case is a 404", refused(await call(DENTIST, "set-ceph-image", { caseId: "nope", image: null }), 404, "not_found"));
  await call(DENTIST, "set-ceph-image", { caseId, image: film });
}

console.log("photos");
{
  const uploadPath = mediaPath("P1", "ortho_2_def.jpg");
  const first = await call(DENTIST, "save", {
    caseId,
    patch: { photos: [{ id: "ph1", slot: "face_front", mediaId: "M1b" }, { id: "ph2", slot: "extra", path: uploadPath, url: link(uploadPath), addedAtMs: 1000 }] },
  });
  const photos = first.json.case?.photos as Json[];
  check("two photos are saved, in order", first.status === 200 && photos.length === 2 && photos[0].id === "ph1" && photos[1].id === "ph2", first);
  check("a photo from the file carries its file entry, link and path", photos[0].mediaId === "M1b" && photos[0].url === link(mediaPath("P1", "photo_front.jpg")) && photos[0].path === mediaPath("P1", "photo_front.jpg") && photos[0].slot === "face_front" && photos[0].addedAtMs > 1000, photos[0]);
  check("an uploaded photo carries its path and keeps the time the page gave", photos[1].mediaId === null && photos[1].path === uploadPath && photos[1].addedAtMs === 1000, photos[1]);

  const theirs = await call(DENTIST, "save", { caseId, patch: { step: 3, photos: [{ id: "ph1", slot: "face_front", mediaId: "M1b" }, { id: "ph3", slot: "extra", mediaId: "M2" }] } });
  check("a photo of another patient refuses the whole save: 400 bad_photo", refused(theirs, 400, "bad_photo"), theirs);
  const after = await stored(caseId);
  check("nothing of that save was written (photos and step as before)", after?.photos?.length === 2 && after?.step === 2, { photos: after?.photos?.length, step: after?.step });
  check("an uploaded photo from another patient's folder is a 400 bad_photo", refused(await call(DENTIST, "save", { caseId, patch: { photos: [{ id: "ph4", slot: "extra", path: mediaPath("P2", "z.jpg"), url: link(mediaPath("P2", "z.jpg")) }] } }), 400, "bad_photo"));
  check("a photo with no file named is a 400 bad_photo", refused(await call(DENTIST, "save", { caseId, patch: { photos: [{ id: "new", slot: "extra" }] } }), 400, "bad_photo"));
  check("two photos in one standard view is a 400 bad_patch", refused(await call(DENTIST, "save", { caseId, patch: { photos: [{ id: "ph1", slot: "face_front" }, { id: "ph2", slot: "face_front" }] } }), 400, "bad_patch"));

  // The file entry is deleted from the patient's file: the photo already on the case must survive later saves.
  await media.doc("M1b").delete();
  const moved = await call(DENTIST, "save", { caseId, patch: { photos: [{ id: "ph2", slot: "intra_front" }, { id: "ph1", slot: "face_smile", mediaId: "M1b", url: photos[0].url, path: photos[0].path }, { id: "ph5", slot: "extra", mediaId: "M5" }] } });
  const now = moved.json.case?.photos as Json[];
  check("reordering, moving to another view and adding one more is a 200", moved.status === 200 && now.length === 3 && now.map((p) => `${p.id}:${p.slot}`).join(",") === "ph2:intra_front,ph1:face_smile,ph5:extra", now);
  check("the kept photos are unchanged apart from their view", now[1].mediaId === "M1b" && now[1].url === photos[0].url && now[1].addedAtMs === photos[0].addedAtMs && now[0].addedAtMs === 1000, now);
  check("a NEW photo naming the deleted file entry is refused", refused(await call(DENTIST, "save", { caseId, patch: { photos: [{ id: "fresh", slot: "extra", mediaId: "M1b" }] } }), 400, "bad_photo"));

  const cleared = await call(DENTIST, "save", { caseId, patch: { photos: [{ id: "ph5", slot: "extra" }] } });
  check("sending a shorter list removes the others", cleared.status === 200 && cleared.json.case.photos.length === 1 && cleared.json.case.photos[0].id === "ph5", cleared.json.case?.photos);

  const photoRows = (await history()).filter((h) => h.via === "ortho/clinical:save" && h.label === "Photos").map((h) => (h.changes as Json[]).map((c) => `${c.field}:${c.from ?? ""}>${c.to ?? ""}`).join(","));
  check("photos added and removed are in the clinic's history; refused saves are not", JSON.stringify(photoRows.sort()) === JSON.stringify(["photosAdded:>1", "photosAdded:>2", "photosRemoved:2>"]), photoRows);
}

console.log("finishing and reopening");
let secondId = "";
{
  check("a viewer cannot finish the case", refused(await call(ASSISTANT_VIEW, "set-status", { caseId, status: "done" }), 403, "no_permission"));
  check("a status that is not open or done is a 400", refused(await call(DENTIST, "set-status", { caseId, status: "archived" }), 400, "bad_request"));
  check("set-status on a missing case is a 404", refused(await call(DENTIST, "set-status", { caseId: "nope", status: "done" }), 404, "not_found"));

  const done = await call(DENTIST, "set-status", { caseId, status: "done" });
  check("finishing is a 200 and the case is done", done.status === 200 && done.json.case.status === "done" && (await stored(caseId))?.status === "done", done);
  check("everything else on the case is as it was", done.json.case.photos.length === 1 && done.json.case.diagnosis.sections.length === 1 && done.json.case.ceph.image?.mediaId === "M1", done.json.case);

  check("saving a finished case is a 409 case_done", refused(await call(DENTIST, "save", { caseId, patch: { step: 4 } }), 409, "case_done"));
  check("changing the film of a finished case is a 409 case_done", refused(await call(DENTIST, "set-ceph-image", { caseId, image: null }), 409, "case_done"));
  check("nothing changed on it", (await stored(caseId))?.step === 2 && (await stored(caseId))?.ceph?.image?.mediaId === "M1");
  check("a finished case still opens for reading", (await call(ASSISTANT_VIEW, "get", { caseId })).json.case?.status === "done");

  const second = await call(DENTIST, "start", { patientId: "P1" });
  secondId = second.json.case?.id;
  check("with the first case finished, Start makes a new one", second.status === 200 && typeof secondId === "string" && secondId !== caseId && second.json.case.status === "open", second);
  const list = await call(DENTIST, "list", { patientId: "P1" });
  check("list answers both, newest first", list.json.cases.length === 2 && list.json.cases[0].id === secondId && list.json.cases[1].id === caseId, list.json.cases?.map((c: Json) => c.id));

  check("reopening the old case while the new one is open is a 409 open_exists", refused(await call(DENTIST, "set-status", { caseId, status: "open" }), 409, "open_exists"));
  await call(DENTIST, "set-status", { caseId: secondId, status: "done" });
  const reopened = await call(ASSISTANT, "set-status", { caseId, status: "open" });
  check("once the other is finished, it reopens", reopened.status === 200 && reopened.json.case.status === "open" && reopened.json.case.updatedBy === ASSISTANT, reopened);
  check("and can be saved again", (await call(DENTIST, "save", { caseId, patch: { step: 4 } })).json.case?.step === 4);
  const same = await call(DENTIST, "set-status", { caseId, status: "open" });
  check("setting the status it already has is a quiet 200", same.status === 200 && same.json.case.updatedBy === DENTIST, same.json.case?.updatedBy);
}

console.log("the older-shape document and the activity log");
{
  const old = await stored("OLD1");
  check("the older-shape document is exactly as it was", JSON.stringify(Object.entries(old || {}).sort()) === JSON.stringify(Object.entries(OLD_REPORT).sort()), old);
  const android = await androidCases.get();
  check("the old Android app's collection holds only its own case, untouched", android.size === 1 && android.docs[0].id === "P1" && JSON.stringify(Object.entries(android.docs[0].data()).sort()) === JSON.stringify(Object.entries(ANDROID_CASE).sort()), android.docs.map((d) => d.id));
  const statusRows = (await history()).filter((h) => h.via === "ortho/clinical:set-status").map((h) => String(h.label));
  check("finishing and reopening are in the clinic's history", statusRows.includes("Case finished") && statusRows.includes("Case reopened"), statusRows);
  check("set-status on it is a 404", refused(await call(DENTIST, "set-status", { caseId: "OLD1", status: "done" }), 404, "not_found"));
  check("set-ceph-image on it is a 404", refused(await call(DENTIST, "set-ceph-image", { caseId: "OLD1", image: null }), 404, "not_found"));
  const logs = (await clinic.collection("system_logs").get()).docs.map((d) => String(d.data().action));
  for (const action of ["Ortho Clinical Case Started", "Ortho Clinical Case Finished", "Ortho Clinical Case Reopened"]) {
    check(`"${action}" is in the activity log`, logs.includes(action), logs);
  }
  check("saves are not logged one by one", logs.length <= 8, logs.length);
}

for (const c of [clinic, offClinic, lapsedClinic]) await db.recursiveDelete(c);
await db.recursiveDelete(db.collection("clinic_history").doc(CLINIC));
for (const u of [OWNER, DENTIST, DENTIST_VIEW, ASSISTANT, ASSISTANT_VIEW, DESK, OUTSIDER]) await db.collection("users").doc(u).delete();
authServer.close();
console.log(`\n${passed} passed, ${failed} failed`);
if (!failed) console.log("orthoClinicalRoute: all passed");
process.exit(failed ? 1 : 0);
