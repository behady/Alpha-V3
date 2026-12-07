/**
 * End-to-end test for GET /api/me/attendance-month against the Firestore emulator.
 *
 *   npx firebase-tools@13 emulators:exec --project demo-me-month --only firestore "npm run test:me-month-route"
 *   (or FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npm run test:me-month-route with an emulator already up)
 *
 * The real route, nothing mocked but the login check (the same tiny lookup server as
 * punchAlertRoute.test.mts). The story: Sohila opens "My month" on the dentist app and sees her own
 * November — days, hours, late minutes, the shift she left open — and nothing of Faten's; she
 * cannot ask about a clinic she does not work at, or a month that does not exist; pay stays empty.
 */

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-me-month";
const SOHILA = "sohila-uid";
const FATEN = "faten-uid";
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
const { Timestamp } = await import("firebase-admin/firestore");
const { GET } = await import("../src/app/api/me/attendance-month/route");

const db = adminDb();

// --- seed -----------------------------------------------------------------------------------
// Every day 10:00–18:00, so lateness is simple arithmetic. November in Cairo is UTC+2.
const everyDay = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), { active: true, start: "10:00", end: "18:00" }]));
await db.doc("clinics/C1").set({ status: "Active", ownerId: "owner-1", name: "C1" });
await db.doc("clinics/C1/settings/clinic_info").set({});
await db.doc("clinics/C1/staff/st-sohila").set({ name: "sohila ahmed", uid: SOHILA, role: "Dentist", attendanceSchedule: everyDay, baseSalary: 9000 });
await db.doc("clinics/C1/staff/st-faten").set({ name: "faten", uid: FATEN, role: "Receptionist", attendanceSchedule: everyDay });
await db.doc("clinics/C2").set({ status: "Active", ownerId: "owner-2", name: "C2" });
await db.doc(`users/${SOHILA}`).set({ clinicRoles: { C1: "Dentist" } });
await db.doc(`users/${FATEN}`).set({ clinicRoles: { C1: "Receptionist" } });

const at = (iso: string) => Timestamp.fromDate(new Date(iso));
const punch = (id: string, uid: string, date: string, inIso: string, outIso: string | null, minutes: number) =>
  db.doc(`clinics/C1/attendance/${id}`).set({
    userId: uid,
    userName: uid,
    staffId: uid === SOHILA ? "st-sohila" : "st-faten",
    date,
    checkIn: at(inIso),
    checkOut: outIso ? at(outIso) : null,
    durationMinutes: minutes,
    status: outIso ? "completed" : "active",
  });
// Sohila: 20 minutes late on the 3rd, on time on the 4th, forgot to clock out on the 5th.
await punch("s1", SOHILA, "2026-11-03", "2026-11-03T08:20:00Z", "2026-11-03T16:00:00Z", 460);
await punch("s2", SOHILA, "2026-11-04", "2026-11-04T07:58:00Z", "2026-11-04T15:58:00Z", 480);
await punch("s3", SOHILA, "2026-11-05", "2026-11-05T08:00:00Z", null, 0);
// Not November.
await punch("s0", SOHILA, "2026-10-31", "2026-10-31T08:00:00Z", "2026-10-31T16:00:00Z", 480);
// Faten: an hour late twice — none of it may appear in Sohila's answer.
await punch("f1", FATEN, "2026-11-03", "2026-11-03T09:00:00Z", "2026-11-03T16:00:00Z", 420);
await punch("f2", FATEN, "2026-11-06", "2026-11-06T09:00:00Z", "2026-11-06T16:00:00Z", 420);

// Mona's staff row has no `uid` (an old invite); the website finds it by her email. Her roster
// starts at 10:00, so a 10:30 clock-in is 30 minutes late — on the assumed 13:00 roster it would not be.
const MONA = "mona-uid";
await db.doc("clinics/C1/staff/st-mona").set({ name: "mona", email: "mona@clinic.test", role: "Dentist", attendanceSchedule: everyDay });
await db.doc(`users/${MONA}`).set({ email: "mona@clinic.test", clinicRoles: { C1: "Dentist" } });
await db.doc("clinics/C1/attendance/m1").set({
  userId: MONA,
  staffId: "st-mona",
  date: "2026-11-10",
  checkIn: at("2026-11-10T08:30:00Z"),
  checkOut: at("2026-11-10T16:00:00Z"),
  durationMinutes: 450,
  status: "completed",
});

const call = (as: string, query: string) =>
  GET(
    new Request(`http://localhost/api/me/attendance-month?${query}`, {
      method: "GET",
      headers: { authorization: `Bearer ${idToken(as)}` },
    }),
  );

let passed = 0;
const check = async (name: string, fn: () => Promise<void> | void) => {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

// --- run ------------------------------------------------------------------------------------
await check("Sohila gets her own November", async () => {
  const res = await call(SOHILA, "clinicId=C1&month=2026-11");
  assert.equal(res.status, 200);
  const a = await res.json();
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(a.month, "2026-11");
  assert.equal(a.daysWorked, 3, "three days with a clock-in, October's not counted");
  assert.equal(a.lateMinutes, 20, "only her own 20 minutes, none of Faten's hours");
  assert.equal(a.openShifts, 1, "the 5th she never clocked out");
  assert.ok(a.workedMinutes >= 460 + 480, `worked ${a.workedMinutes}`);
  assert.equal(a.pay, null, "pay stays empty until the money permission exists");
});

await check("Faten's answer is Faten's", async () => {
  const a = await (await call(FATEN, "clinicId=C1&month=2026-11")).json();
  assert.equal(a.daysWorked, 2);
  assert.equal(a.lateMinutes, 120);
  assert.equal(a.openShifts, 0);
});

await check("a staff row found by email is measured against its own roster", async () => {
  const a = await (await call(MONA, "clinicId=C1&month=2026-11")).json();
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(a.daysWorked, 1);
  assert.equal(a.lateMinutes, 30, "her real 10:00 roster, not the assumed one");
});

await check("a clinic she does not work at is refused", async () => {
  assert.equal((await call(SOHILA, "clinicId=C2&month=2026-11")).status, 403);
});

await check("a month that does not exist is refused", async () => {
  assert.equal((await call(SOHILA, "clinicId=C1&month=2026-13")).status, 400);
  assert.equal((await call(SOHILA, "clinicId=C1&month=nov")).status, 400);
  assert.equal((await call(SOHILA, "clinicId=C1")).status, 400);
});

await check("no clinic is refused", async () => {
  assert.equal((await call(SOHILA, "month=2026-11")).status, 400);
});

await check("another person's month cannot be asked for", async () => {
  // The route takes no uid at all: naming one changes nothing.
  const a = await (await call(SOHILA, `clinicId=C1&month=2026-11&uid=${FATEN}`)).json();
  assert.equal(a.lateMinutes, 20);
});

console.log(`\n${passed} passed`);
authServer.close();
process.exit(0);
