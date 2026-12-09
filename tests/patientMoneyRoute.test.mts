/**
 * End-to-end test for GET /api/patients/money against the Firestore emulator.
 *
 *   npx firebase-tools@13 emulators:exec --only firestore --project demo-prepush "npm run --silent test:patient-money-route"
 *
 * The real route, nothing mocked but the login check (the same tiny lookup server as
 * punchAlertRoute.test.mts). The story: Dr Rania has "See patient money" at C1 and opens a
 * patient's money on the dentist app: the same three totals as the website's Money tab, and the
 * rows newest first. Dr Sohila has no switch and gets nothing; neither does the receptionist (the
 * route is for the phone app; the desk keeps reading as today). Another clinic's patient is 404.
 */

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-patient-money";
const RANIA = "rania-uid";
const SOHILA = "sohila-uid";
const FATEN = "faten-uid";
const OWNER = "owner-uid";
const HAZEM = "hazem-uid";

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
const { Timestamp } = await import("firebase-admin/firestore");
const { GET } = await import("../src/app/api/patients/money/route");
const { patientMoneyTotals } = await import("../src/lib/patientMoneyTotals");

const db = adminDb();

// --- seed -----------------------------------------------------------------------------------
await db.doc("clinics/C1").set({ status: "Active", ownerId: OWNER, name: "C1" });
await db.doc("clinics/C2").set({ status: "Active", ownerId: "owner-2", name: "C2" });
await db.doc(`users/${RANIA}`).set({ clinicRoles: { C1: "Dentist" }, clinicPermissions: { C1: ["clinical.edit", "finance.see"] } });
// "See patient money" is on by default: Sohila and Faten had it switched off at C1.
await db.doc(`users/${SOHILA}`).set({ clinicRoles: { C1: "Dentist" }, clinicPermissions: { C1: ["clinical.edit", "no:finance.see"], C2: [] } });
await db.doc(`users/${FATEN}`).set({ clinicRoles: { C1: "Receptionist" }, clinicPermissions: { C1: ["finance.add", "finance.edit", "access.finance", "no:finance.see"] } });
await db.doc(`users/${HAZEM}`).set({ clinicRoles: { C1: "Dentist" }, clinicPermissions: { C1: ["clinical.edit"] } });
await db.doc(`users/${OWNER}`).set({ clinicRoles: { C1: "Owner" } });

await db.doc("clinics/C1/patients/p1").set({ name: "patient one" });
await db.doc("clinics/C2/patients/p9").set({ name: "C2 patient" });
await db.doc("clinics/C1/patients/p2").set({ name: "nothing yet" });

const ts = (iso: string) => Timestamp.fromDate(new Date(iso));
const rows: Record<string, Record<string, unknown>> = {
  t1: { type: "procedure", patientId: "p1", date: "2026-11-01", description: "Filling", cost: 1000, doctorName: "Dr. Rania", createdAt: ts("2026-11-01T09:00:00Z") },
  t2: { type: "procedure", patientId: "p1", date: "2026-11-10", description: "Crown", cost: 500, doctorName: "Dr. Rania", claimId: "c1", insurerCovered: 300, payerId: "metlife", payerName: "MetLife", createdAt: ts("2026-11-10T09:00:00Z") },
  pay1: { type: "payment", patientId: "p1", date: "2026-11-10", description: "Payment", paid: 600, method: "Cash", createdAt: ts("2026-11-10T10:00:00Z") },
  pay0: { type: "payment", patientId: "p1", date: "2026-10-20", description: "Old payment", paid: 100, createdAt: ts("2026-10-20T10:00:00Z") },
  other: { type: "procedure", patientId: "p-else", date: "2026-11-11", description: "Someone else", cost: 9999 },
  // An ortho case payment (Ortho module): not this account's money. Without the filter it reads as
  // 3000 paid and turns the 500 owed into 2500 credit.
  ortho1: { type: "payment", patientId: "p1", date: "2026-11-12", description: "Ortho payment", paid: 3000, method: "Cash", category: "Ortho Payment", orthoCaseId: "oc1", createdAt: ts("2026-11-12T10:00:00Z") },
};
for (const [id, r] of Object.entries(rows)) await db.doc(`clinics/C1/ledger/${id}`).set(r);
// Same patient id in C2: must never be read for C1.
await db.doc("clinics/C2/ledger/x1").set({ type: "procedure", patientId: "p1", date: "2026-11-12", description: "C2 row", cost: 7777 });

const call = (as: string, query: string) =>
  GET(new Request(`http://localhost/api/patients/money?${query}`, { method: "GET", headers: { authorization: `Bearer ${idToken(as)}` } }));

let passed = 0;
const check = async (name: string, fn: () => Promise<void> | void) => {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

// --- run ------------------------------------------------------------------------------------
await check("a dentist without See patient money is refused, with no data", async () => {
  const res = await call(SOHILA, "clinicId=C1&patientId=p1");
  assert.equal(res.status, 403);
  const a = await res.json();
  assert.deepEqual(a, { ok: false, reason: "noMoneyPermission" });
});

await check("a receptionist without the switch is refused too", async () => {
  const res = await call(FATEN, "clinicId=C1&patientId=p1");
  assert.equal(res.status, 403);
  assert.equal((await res.json()).reason, "noMoneyPermission");
});

await check("on by default: a dentist with nothing stored for the switch gets the totals", async () => {
  const res = await call(HAZEM, "clinicId=C1&patientId=p1");
  assert.equal(res.status, 200);
  const a = await res.json();
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.deepEqual(a.totals, { cost: 1500, paid: 700, awaitingInsurer: 300, balance: 500 });
});

await check("a dentist with See patient money gets the Money tab's totals and rows", async () => {
  const res = await call(RANIA, "clinicId=C1&patientId=p1");
  assert.equal(res.status, 200);
  const a = await res.json();
  assert.equal(a.ok, true, JSON.stringify(a));
  const p1Rows = Object.values(rows).filter((r) => r.patientId === "p1");
  assert.deepEqual(a.totals, patientMoneyTotals(p1Rows));
  assert.deepEqual(a.totals, { cost: 1500, paid: 700, awaitingInsurer: 300, balance: 500 });
  assert.deepEqual(
    a.rows.map((r: { id: string }) => r.id),
    ["pay1", "t2", "t1", "pay0"],
    "newest date first; the same day by time, newest first",
  );
  const crown = a.rows.find((r: { id: string }) => r.id === "t2");
  assert.deepEqual(crown, { id: "t2", type: "procedure", date: "2026-11-10", description: "Crown", cost: 500, doctorName: "Dr. Rania", payerName: "MetLife" });
  const payment = a.rows.find((r: { id: string }) => r.id === "pay1");
  assert.deepEqual(payment, { id: "pay1", type: "payment", date: "2026-11-10", description: "Payment", paid: 600 });
});

await check("an ortho case payment is in neither the totals nor the rows", async () => {
  const a = await (await call(RANIA, "clinicId=C1&patientId=p1")).json();
  assert.equal(a.totals.paid, 700);
  assert.equal(a.totals.balance, 500);
  assert.equal(a.rows.some((r: { id: string }) => r.id === "ortho1"), false);
});

await check("an empty account is all zeros", async () => {
  const a = await (await call(RANIA, "clinicId=C1&patientId=p2")).json();
  assert.deepEqual(a, { ok: true, totals: { cost: 0, paid: 0, awaitingInsurer: 0, balance: 0 }, rows: [] });
});

await check("another clinic's patient is not found", async () => {
  assert.equal((await call(RANIA, "clinicId=C1&patientId=p9")).status, 404);
  assert.equal((await call(RANIA, "clinicId=C1&patientId=nobody")).status, 404);
});

await check("a clinic she does not work at is refused", async () => {
  assert.equal((await call(RANIA, "clinicId=C2&patientId=p9")).status, 403);
});

await check("the owner may read it without the switch", async () => {
  const a = await (await call(OWNER, "clinicId=C1&patientId=p1")).json();
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(a.totals.balance, 500);
});

await check("bad input is refused", async () => {
  assert.equal((await call(RANIA, "clinicId=C1")).status, 400);
  assert.equal((await call(RANIA, "patientId=p1")).status, 400);
  assert.equal((await call(RANIA, "clinicId=C1&patientId=a/b")).status, 400);
});

await check("a lapsed clinic still reads its own records", async () => {
  await db.doc("clinics/C1").set({ status: "Expired" }, { merge: true });
  const res = await call(RANIA, "clinicId=C1&patientId=p1");
  await db.doc("clinics/C1").set({ status: "Active" }, { merge: true });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).totals.balance, 500);
});

await check("nothing was written", async () => {
  const snap = await db.collection("clinics/C1/ledger").get();
  assert.equal(snap.size, Object.keys(rows).length);
});

console.log(`\n${passed} passed`);
authServer.close();
process.exit(0);
