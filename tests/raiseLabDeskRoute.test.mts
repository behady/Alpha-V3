/**
 * W9 lab desk alerts through /api/notifications/raise, on the Firestore emulator.
 *
 *   npx firebase-tools@13 emulators:exec --only firestore --project demo-prepush "npm run --silent test:raise-lab-desk-route"
 *
 * The browser names a case (and a request); the server reads the case itself and sends only when
 * the case really is in that state — once per case / per request, however often it is called.
 */

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = process.env.GCLOUD_PROJECT || "demo-prepush";
const DENTIST = "ali-uid";
const DENTIST2 = "omar-uid";
const DESK = "hagar-uid";
const ADMIN = "boss-uid";
const OWNER = "owner-uid";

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
process.env.CLINIC_TIMEZONE = "Africa/Cairo";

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
const { POST } = await import("../src/app/api/notifications/raise/route");

const db = adminDb();
const C = "LDESK";

await db.doc(`clinics/${C}`).set({ status: "Active", ownerId: OWNER, name: C });
for (const [uid, role, name] of [
  [DENTIST, "Dentist", "Ali Samir"],
  [DENTIST2, "Dentist", "Omar"],
  [DESK, "Receptionist", "Hagar"],
  [ADMIN, "Admin", "Boss"],
  [OWNER, "Owner", "Owner"],
] as const) {
  await db.doc(`clinics/${C}/staff/st-${uid}`).set({ name, uid, role });
  // Dentist Ali and Hagar may use the lab; Dr Omar may not (no access.lab). Owner/Admin need nothing.
  const lab = uid === DENTIST || uid === DESK ? { clinicPermissions: { [C]: ["access.lab"] } } : {};
  await db.doc(`users/${uid}`).set({ clinicRoles: { [C]: role }, ...lab });
}

const base = { code: "MAD-0150", patientId: "p1", patientName: "Mona Adel", doctorId: `st-${DENTIST}`, doctorName: "Ali Samir", workType: "zirconia", teeth: [16] };
const req = (id: string, status: string, extra: Record<string, unknown> = {}) => ({ id, text: `change ${id}`, byUid: DENTIST, byName: "Ali Samir", at: 1, status, ...extra });
await db.doc(`clinics/${C}/lab_cases/c-req`).set({ ...base, status: "requested" });
await db.doc(`clinics/${C}/lab_cases/c-draft`).set({ ...base, code: "MAD-0151", status: "draft" });
await db.doc(`clinics/${C}/lab_cases/c-lab`).set({
  ...base, code: "MAD-0152", status: "at_lab", labName: "Cairo Lab",
  changeRequests: [req("r-pending", "pending"), req("r-done", "done", { decidedByName: "Hagar", decidedAt: 2 }), req("r-declined", "declined", { decidedByName: "Hagar", decidedAt: 3 })],
});

const raise = (uid: string, event: string, data: Record<string, string>) =>
  POST(
    new Request("http://localhost/api/notifications/raise", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${idToken(uid)}` },
      body: JSON.stringify({ clinicId: C, event, title: "forged title", body: "forged body", data: { screen: "lab", ...data } }),
    }),
  );
const rows = async (event: string) =>
  (await db.collection(`clinics/${C}/notifications`).where("eventType", "==", event).get()).docs.map((d) => d.data());

let passed = 0;
const check = async (name: string, fn: () => Promise<void> | void) => {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

// "Admin" reaches the Owner too: the delivery gate counts an Owner as an Admin for every alert
// (notificationDelivery.matchRoles). The owner can still mute it for themself.
await check("a dentist's desk order tells Reception and Admin (the owner counts as an Admin), never the dentists", async () => {
  const res = await raise(DENTIST, "labCaseRequested", { labCaseId: "c-req" });
  assert.equal(res.status, 200);
  const sent = await rows("labCaseRequested");
  assert.equal(sent.length, 1);
  assert.deepEqual([...sent[0].audience].sort(), [ADMIN, DESK, OWNER].sort());
  assert.ok(String(sent[0].title).includes("Mona Adel") && !String(sent[0].title).includes("forged"), "the server writes the words, not the browser");
});

await check("the same desk order never alerts twice", async () => {
  assert.equal((await raise(DENTIST, "labCaseRequested", { labCaseId: "c-req" })).status, 200);
  assert.equal((await rows("labCaseRequested")).length, 1);
});

await check("a case that is not waiting for the desk cannot raise the desk alert", async () => {
  assert.equal((await raise(DENTIST, "labCaseRequested", { labCaseId: "c-draft" })).status, 409);
  assert.equal((await raise(DENTIST, "labCaseRequested", { labCaseId: "c-lab" })).status, 409);
  assert.equal((await raise(DENTIST, "labCaseRequested", { labCaseId: "nope" })).status, 404);
  assert.equal((await raise(DENTIST, "labCaseRequested", { labCaseId: "a/b" })).status, 400);
  assert.equal((await rows("labCaseRequested")).length, 1);
});

await check("a pending change request tells Reception and Admin, once", async () => {
  assert.equal((await raise(DENTIST, "labChangeRequested", { labCaseId: "c-lab", requestId: "r-pending" })).status, 200);
  assert.equal((await raise(DENTIST, "labChangeRequested", { labCaseId: "c-lab", requestId: "r-pending" })).status, 200);
  const sent = await rows("labChangeRequested");
  assert.equal(sent.length, 1);
  assert.deepEqual([...sent[0].audience].sort(), [ADMIN, DESK, OWNER].sort());
  assert.ok(String(sent[0].body).includes("change r-pending"));
});

await check("an answered or unknown request cannot raise the change alert", async () => {
  assert.equal((await raise(DENTIST, "labChangeRequested", { labCaseId: "c-lab", requestId: "r-done" })).status, 409);
  assert.equal((await raise(DENTIST, "labChangeRequested", { labCaseId: "c-lab", requestId: "zzz" })).status, 409);
  assert.equal((await raise(DENTIST, "labChangeRequested", { labCaseId: "c-lab" })).status, 400);
  assert.equal((await rows("labChangeRequested")).length, 1);
});

await check("the answer goes to the dentist who asked, only, once", async () => {
  assert.equal((await raise(DESK, "dentistLabChangeAnswered", { labCaseId: "c-lab", requestId: "r-done" })).status, 200);
  assert.equal((await raise(DESK, "dentistLabChangeAnswered", { labCaseId: "c-lab", requestId: "r-done" })).status, 200);
  assert.equal((await raise(DESK, "dentistLabChangeAnswered", { labCaseId: "c-lab", requestId: "r-declined" })).status, 200);
  const sent = await rows("dentistLabChangeAnswered");
  assert.equal(sent.length, 2, "one per answered request");
  for (const row of sent) assert.deepEqual(row.audience, [DENTIST]);
  assert.ok(sent.some((r) => /declined/i.test(String(r.title))) && sent.some((r) => /done/i.test(String(r.title))));
});

await check("a request still pending cannot be announced as answered", async () => {
  assert.equal((await raise(DESK, "dentistLabChangeAnswered", { labCaseId: "c-lab", requestId: "r-pending" })).status, 409);
  assert.equal((await rows("dentistLabChangeAnswered")).length, 2);
});

await check("someone without access.lab cannot raise any lab desk alert (403)", async () => {
  await db.doc(`clinics/${C}/lab_cases/c-req2`).set({ ...base, code: "MAD-0153", status: "requested" });
  assert.equal((await raise(DENTIST2, "labCaseRequested", { labCaseId: "c-req2" })).status, 403);
  assert.equal((await raise(DENTIST2, "labChangeRequested", { labCaseId: "c-lab", requestId: "r-pending" })).status, 403);
  assert.equal((await raise(DENTIST2, "dentistLabChangeAnswered", { labCaseId: "c-lab", requestId: "r-declined" })).status, 403);
  const mark = await db.doc(`clinics/${C}/alert_marks/labCaseRequested_c-req2`).get();
  assert.equal(mark.exists, false, "a refused call uses up nothing");
  // The owner passes without the permission.
  assert.equal((await raise(OWNER, "labCaseRequested", { labCaseId: "c-req2" })).status, 200);
});

console.log(`\n${passed} passed`);
authServer.close();
process.exit(0);
