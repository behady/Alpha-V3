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
 *
 * W8: Rania, a dentist the clinic gave "See patient money" (finance.see), also sees her month's
 * money: earned in the month, paid in the month, and what is still owed over all history. The
 * switch is per clinic, and Owner/Admin see their own without it.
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
// "See patient money" is on by default; Sohila's clinic switched it off for her.
await db.doc(`users/${SOHILA}`).set({ clinicRoles: { C1: "Dentist" }, clinicPermissions: { C1: ["no:finance.see"] } });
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

// Rania: commission stamped on her payments (200 + 300 in November, 100 in October) and one
// 250 payout in November. Earned in November 500, paid 250, still owed 600 - 250 = 350.
const RANIA = "rania-uid";
const OWNER = "owner-uid";
// Her salary: 9,100 a month on a 56-hour week is 37.5 an hour, so the one full 8-hour shift she
// worked in November is 300 of base pay — the Team page's "estimated pay" for the month.
await db.doc("clinics/C1/staff/st-rania").set({ name: "rania", uid: RANIA, role: "Dentist", attendanceSchedule: everyDay, baseSalary: 9100 });
await db.doc("clinics/C1/attendance/r-p1").set({
  userId: RANIA, staffId: "st-rania", date: "2026-11-12",
  checkIn: at("2026-11-12T08:00:00Z"), checkOut: at("2026-11-12T16:00:00Z"), durationMinutes: 480, status: "completed",
});
// Hana, a receptionist on the same salary and roster, also given the switch: one 8-hour shift
// (300 of base pay) and a 500 payout in November. The Team page holds that at zero, never -200.
const HANA = "hana-uid";
await db.doc("clinics/C1/staff/st-hana").set({ name: "hana", uid: HANA, role: "Receptionist", attendanceSchedule: everyDay, baseSalary: 9100 });
await db.doc(`users/${HANA}`).set({ clinicRoles: { C1: "Receptionist" }, clinicPermissions: { C1: ["finance.see"] } });
await db.doc("clinics/C1/attendance/h-p1").set({
  userId: HANA, staffId: "st-hana", date: "2026-11-12",
  checkIn: at("2026-11-12T08:00:00Z"), checkOut: at("2026-11-12T16:00:00Z"), durationMinutes: 480, status: "completed",
});
await db.doc("clinics/C1/staff_settlements/hs1").set({ staffId: "st-hana", kind: "payout", amount: 500, date: "2026-11-28", note: "", method: "Cash" });
await db.doc("clinics/C1/staff/st-owner").set({ name: "the owner", uid: OWNER, role: "Owner" });
await db.doc(`users/${OWNER}`).set({ clinicRoles: { C1: "Owner" } });
const pay = (id: string, date: string, commission: number) =>
  db.doc(`clinics/C1/ledger/${id}`).set({
    type: "payment",
    patientId: "p1",
    patientName: "p one",
    date,
    paid: commission * 4,
    doctorId: "st-rania",
    doctorName: "rania",
    doctorCommissionAmount: commission,
    doctorCommissionPercentage: 25,
  });
await pay("r1", "2026-11-02", 200);
await pay("r2", "2026-11-20", 300);
await pay("r0", "2026-10-15", 100);
// An old payment that names her but carries no doctorId: the Team page's "Earned this period"
// matches it by name (staffIdForRow), so My month must too. It is not in the all-history owed
// (the Team page's settlement reads rows by doctorId only).
await db.doc("clinics/C1/ledger/r-old").set({
  type: "payment", patientId: "p1", patientName: "p one", date: "2026-11-08", paid: 200,
  doctorName: "Rania", doctorCommissionAmount: 50, doctorCommissionPercentage: 25,
});
await db.doc("clinics/C1/staff_settlements/rs1").set({ staffId: "st-rania", kind: "payout", amount: 250, date: "2026-11-25", note: "", method: "Cash" });
const raniaPermissions = (map: Record<string, string[]>) =>
  db.doc(`users/${RANIA}`).set({ clinicRoles: { C1: "Dentist" }, clinicPermissions: map });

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
  assert.equal(a.pay, null, "no See patient money: pay stays empty");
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

await check("a dentist with See patient money switched off gets no pay", async () => {
  await raniaPermissions({ C1: ["clinical.edit", "no:finance.see"] });
  const a = await (await call(RANIA, "clinicId=C1&month=2026-11")).json();
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(a.pay, null);
});

await check("a dentist with See patient money in this clinic gets her month's pay", async () => {
  await raniaPermissions({ C1: ["clinical.edit", "finance.see"] });
  const a = await (await call(RANIA, "clinicId=C1&month=2026-11")).json();
  assert.equal(a.ok, true, JSON.stringify(a));
  // Owed is the Team page's figure for a dentist: November's base pay (300) + all-history unpaid (350).
  // Earned 200 + 300 by id, plus 50 on the name-only row.
  assert.deepEqual(a.pay, { earned: 550, paid: 250, deducted: 0, owed: 650 });
  const oct = await (await call(RANIA, "clinicId=C1&month=2026-10")).json();
  assert.deepEqual(oct.pay, { earned: 100, paid: 0, deducted: 0, owed: 350 }, "October: its own earnings, no shift so no base pay, the same all-history unpaid");
});

await check("switched off here: no pay, even though another clinic's map says nothing", async () => {
  await raniaPermissions({ C1: ["clinical.edit", "no:finance.see"], C2: [] });
  const a = await (await call(RANIA, "clinicId=C1&month=2026-11")).json();
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(a.pay, null);
});

await check("on by default: nothing stored for the switch = pay shown", async () => {
  await raniaPermissions({ C1: ["clinical.edit"], C2: ["no:finance.see"] });
  const a = await (await call(RANIA, "clinicId=C1&month=2026-11")).json();
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.deepEqual(a.pay, { earned: 550, paid: 250, deducted: 0, owed: 650 }, "switched off at C2 does not leak into C1");
});

await check("a receptionist with the switch: base pay less the month's payouts, never negative", async () => {
  const a = await (await call(HANA, "clinicId=C1&month=2026-11")).json();
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.deepEqual(a.pay, { earned: 0, paid: 500, deducted: 0, owed: 0 });
});

await check("a lapsed clinic still reads My month", async () => {
  await db.doc("clinics/C1").set({ status: "Expired" }, { merge: true });
  const res = await call(SOHILA, "clinicId=C1&month=2026-11");
  await db.doc("clinics/C1").set({ status: "Active" }, { merge: true });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).daysWorked, 3);
});

await check("the owner sees their own pay without the switch", async () => {
  const a = await (await call(OWNER, "clinicId=C1&month=2026-11")).json();
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.deepEqual(a.pay, { earned: 0, paid: 0, deducted: 0, owed: 0 });
});

console.log(`\n${passed} passed`);
authServer.close();
process.exit(0);
