/**
 * End-to-end test for POST /api/patients/create (the desk app's New patient) against the
 * Firestore emulator. The real route, nothing mocked but the login check.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npm run test:desk-patient-route
 */

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-desk-patient";
const OWNER = "owner-1";
const MONA = "mona-uid";
const SARA = "sara-uid";
const ALI = "ali-uid";
const NOUR = "nour-uid";
const OUTSIDER = "outsider-uid";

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
// The assistant's module reaches the browser SDK config through its imports; it is never used here.
process.env.NEXT_PUBLIC_FIREBASE_API_KEY ||= "test-key";
process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||= PROJECT;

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
const { POST } = await import("../src/app/api/patients/create/route");
const db = adminDb();

for (const path of ["clinic_history/N1/rows", "clinics/N1/patients", "clinics/N1/settings"]) {
  for (const d of (await db.collection(path).get()).docs) await d.ref.delete();
}
await db.doc("clinics/N1").set({ status: "Active", ownerId: OWNER, name: "N1" });
await db.doc("clinics/N1/staff/st-mona").set({ name: "Mona Adel", uid: MONA, role: "Receptionist" });
await db.doc(`users/${OWNER}`).set({ name: "owner", clinicRoles: { N1: "Owner" } });
await db.doc(`users/${MONA}`).set({ name: "mona", clinicRoles: { N1: "Receptionist" }, clinicPermissions: { N1: ["access.patients", "patients.add"] } });
await db.doc(`users/${SARA}`).set({ name: "sara", clinicRoles: { N1: "Dentist" }, clinicPermissions: { N1: ["access.patients"] } });
await db.doc(`users/${OUTSIDER}`).set({ name: "outsider", clinicRoles: { N2: "Owner" } });
await db.doc("clinics/N1/patients/old1").set({ name: "Hassan Omar", phone: "+201001112222", fileId: "PT-0999" });

const call = (as: string, body: Record<string, unknown>) =>
  POST(new Request("http://localhost/api/patients/create", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${idToken(as)}` }, body: JSON.stringify({ clinicId: "N1", ...body }) }));
const thisYear = new Date().getFullYear();

let passed = 0;
const check = async (name: string, fn: () => Promise<void> | void) => {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

await check("a new patient: the next file number, the mobile with its code, the website form's fields", async () => {
  const res = await call(MONA, { name: " Hana Said ", phone: "0100 333 4444", gender: "Female", birthYear: thisYear - 30, referral: "Google", allergies: "Penicillin", payerId: "axa", memberNumber: "AXA 8812", requestKey: "pat-aaaa-0001" });
  const a = await res.json();
  assert.equal(res.status, 200, JSON.stringify(a));
  assert.equal(a.fileId, "PT-1000");
  assert.equal(a.repeat, false);
  const p = (await db.doc(`clinics/N1/patients/${a.patientId}`).get()).data()!;
  assert.equal(p.name, "Hana Said");
  assert.equal(p.phone, "+201003334444");
  assert.equal(p.gender, "Female");
  assert.equal(p.age, 30);
  assert.equal(p.referral, "Google");
  assert.equal(p.allergies, "Penicillin");
  assert.equal(p.status, "New");
  assert.deepEqual(p.insurance, { axa: { memberNumber: "AXA 8812" } });
  assert.ok(Array.isArray(p.phoneKeys) && p.phoneKeys.length > 0, "the phone index the WhatsApp lookups use");
  assert.equal(p.source, undefined, "`source` is how they heard; never the app's name");
  assert.equal((await db.doc("clinics/N1/settings/counters").get()).data()!.patientId, 1000);
  const rows = (await db.collection("clinic_history/N1/rows").where("docId", "==", a.patientId).get()).docs.map((d) => d.data());
  assert.equal(rows.length, 1);
  assert.equal(rows[0].via, "patients/create");
});

await check("the same request again is the same file, not a second one", async () => {
  const a = await (await call(MONA, { name: "Hana Said", phone: "0100 333 4444", requestKey: "pat-aaaa-0001" })).json();
  assert.equal(a.repeat, true);
  assert.equal(a.fileId, "PT-1000");
  assert.equal((await db.collection("clinics/N1/patients").get()).size, 2);
});

await check("a mobile already on a file: the website's warning, then saved when the desk says it is shared", async () => {
  const res = await call(MONA, { name: "Omar Hassan", phone: "01001112222", requestKey: "pat-aaaa-0002" });
  assert.equal(res.status, 409);
  const a = await res.json();
  assert.equal(a.reason, "duplicate");
  assert.deepEqual(a.patient, { id: "old1", name: "Hassan Omar", fileId: "PT-0999" });
  const ok = await (await call(MONA, { name: "Omar Hassan", phone: "01001112222", allowDuplicate: true, requestKey: "pat-aaaa-0002" })).json();
  assert.equal(ok.fileId, "PT-1001");
});

await check("refusals: no name, no mobile, a bad year, no permission, another clinic", async () => {
  assert.equal((await (await call(MONA, { name: "", phone: "0100", requestKey: "pat-aaaa-0003" })).json()).reason, "noName");
  assert.equal((await (await call(MONA, { name: "X", phone: "", requestKey: "pat-aaaa-0003" })).json()).reason, "badPhone");
  assert.equal((await (await call(MONA, { name: "X", phone: "01005556666", birthYear: 1700, requestKey: "pat-aaaa-0003" })).json()).reason, "badYear");
  const sara = await call(SARA, { name: "X", phone: "01005556666", requestKey: "pat-aaaa-0004" });
  assert.equal(sara.status, 403);
  const out = await call(OUTSIDER, { name: "X", phone: "01005556666", requestKey: "pat-aaaa-0005" });
  assert.equal(out.status, 403);
  assert.equal((await db.collection("clinics/N1/patients").get()).size, 3, "nothing written by a refusal");
});

await check("an Owner needs no list", async () => {
  const a = await (await call(OWNER, { name: "Laila", phone: "+201007778888", requestKey: "pat-aaaa-0006" })).json();
  assert.equal(a.fileId, "PT-1002");
});

console.log(`${passed} passed`);
authServer.close();
process.exit(0);
