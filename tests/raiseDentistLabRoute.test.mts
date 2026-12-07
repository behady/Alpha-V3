/**
 * End-to-end test for the dentist half of "a lab case is back" in /api/notifications/raise, on the
 * Firestore emulator.
 *
 *   npx firebase-tools@13 emulators:exec --project demo-raise-lab --only firestore "npm run test:raise-lab-route"
 *
 * The desk marks a case received and the case's own dentist is told — once. Calling the route again
 * (a double tap, a stale page) does not tell them again, and a case that is not actually back
 * cannot be used to ring the dentist at all.
 */

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-raise-lab";
const DENTIST = "ali-uid";
const DESK = "hagar-uid";
const TZ = "Africa/Cairo";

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
process.env.CLINIC_TIMEZONE = TZ;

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

await db.doc("clinics/L1").set({ status: "Active", ownerId: "owner-1", name: "L1" });
await db.doc("clinics/L1/settings/clinic_info").set({
  alertPreferences: { events: { labCaseBack: { bell: true }, dentistLabCaseBack: { bell: true, push: true } } },
});
await db.doc("clinics/L1/staff/st-ali").set({ name: "Ali Samir", uid: DENTIST, role: "Dentist" });
await db.doc("clinics/L1/staff/st-hagar").set({ name: "Hagar", uid: DESK, role: "Receptionist" });
await db.doc(`users/${DENTIST}`).set({ clinicRoles: { L1: "Dentist" } });
await db.doc(`users/${DESK}`).set({ clinicRoles: { L1: "Receptionist" } });
const labCase = (status: string) => ({
  code: "MAD-0142", patientId: "p1", patientName: "Mona Adel", doctorId: "st-ali", labName: "Cairo Lab", workType: "zirconia", status,
});
await db.doc("clinics/L1/lab_cases/c-back").set(labCase("back"));
await db.doc("clinics/L1/lab_cases/c-atlab").set(labCase("at_lab"));

const raise = (labCaseId: string) =>
  POST(
    new Request("http://localhost/api/notifications/raise", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${idToken(DESK)}` },
      body: JSON.stringify({ clinicId: "L1", event: "labCaseBack", title: "A lab case is back", body: "MAD-0142", data: { screen: "lab", labCaseId } }),
    }),
  );
const dentistRows = async () =>
  (await db.collection("clinics/L1/notifications").where("eventType", "==", "dentistLabCaseBack").get()).docs.map((d) => d.data());

let passed = 0;
const check = async (name: string, fn: () => Promise<void> | void) => {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

await check("the desk marks the case back: its dentist is told", async () => {
  assert.equal((await raise("c-back")).status, 200);
  const rows = await dentistRows();
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].audience, [DENTIST]);
  assert.equal(rows[0].title, "Lab case back · Mona Adel");
});

await check("calling again does not tell the dentist twice", async () => {
  assert.equal((await raise("c-back")).status, 200);
  assert.equal((await dentistRows()).length, 1);
});

await check("a case still at the lab cannot ring the dentist", async () => {
  assert.equal((await raise("c-atlab")).status, 200);
  assert.equal((await dentistRows()).length, 1);
});

console.log(`
${passed} passed`);
authServer.close();
process.exit(0);
