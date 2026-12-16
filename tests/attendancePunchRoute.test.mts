/**
 * End-to-end test for POST /api/attendance/punch against the Firestore emulator.
 *
 *   npx firebase-tools@13 emulators:exec --project demo-punch-route --only firestore "npm run test:punch-route"
 *   (or FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npm run test:punch-route with an emulator already up)
 *
 * The real route, nothing mocked but the login check (the same tiny lookup server as
 * punchAlertRoute.test.mts). The story: Sohila clocks in from the dentist app standing 20 m from
 * the clinic, and the server — not the phone — decides she is close enough. A second clock-in is
 * refused, her clock-out closes the shift, Faten 400 m away is refused and the refusal is logged,
 * another phone is refused once Sohila's is registered, and a clinic that switched the location
 * check off takes a punch with no coordinates at all.
 */

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-punch-route";
const OWNER = "owner-1";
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
const { POST } = await import("../src/app/api/attendance/punch/route");

const db = adminDb();
const today = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());

// The clinic sits at 30.0, 31.0 with a 50 m circle. 0.00018° of latitude is about 20 m.
const CLINIC = { lat: 30.0, lng: 31.0 };
const near = { lat: CLINIC.lat + 0.00018, lng: CLINIC.lng, accuracy: 10 };
const far = { lat: CLINIC.lat + 0.0036, lng: CLINIC.lng, accuracy: 10 };

async function seedClinic(id: string, info: Record<string, unknown>) {
  await db.doc(`clinics/${id}`).set({ status: "Active", ownerId: OWNER, name: id });
  await db.doc(`clinics/${id}/settings/clinic_info`).set({
    alertPreferences: { events: { staffClockInOut: { bell: true, push: true } } },
    ...info,
  });
  await db.doc(`clinics/${id}/staff/st-sohila`).set({ name: "sohila ahmed", uid: SOHILA, role: "Receptionist" });
  await db.doc(`clinics/${id}/staff/st-faten`).set({ name: "faten", uid: FATEN, role: "Receptionist" });
}
const located = { attendanceLat: String(CLINIC.lat), attendanceLng: String(CLINIC.lng), attendanceRadius: "50" };
await seedClinic("P1", located);
await seedClinic("P2", { attendanceRequireLocation: false });
await seedClinic("P3", {});
for (const [uid, role] of [[OWNER, "Owner"], [SOHILA, "Receptionist"], [FATEN, "Receptionist"]] as const) {
  await db.doc(`users/${uid}`).set({ name: uid, clinicRoles: { P1: role, P2: role, P3: role } });
}
// Staff rows the website page also finds: one with no `uid` field (found by email, as old invites
// left them), one whose document id IS the uid. And Hany, whose open row lost its clock-in time.
const MONA = "mona-uid";
const KARIM = "karim-uid";
const HANY = "hany-uid";
await db.doc("clinics/P1/staff/st-mona").set({ name: "mona", email: "mona@clinic.test", role: "Dentist" });
await db.doc(`clinics/P1/staff/${KARIM}`).set({ name: "karim", role: "Dentist" });
await db.doc("clinics/P2/staff/st-hany").set({ name: "hany", uid: HANY, role: "Assistant" });
await db.doc(`users/${MONA}`).set({ name: "mona", email: "mona@clinic.test", clinicRoles: { P1: "Dentist" } });
await db.doc(`users/${KARIM}`).set({ name: "karim", clinicRoles: { P1: "Dentist" } });
await db.doc(`users/${HANY}`).set({ name: "hany", clinicRoles: { P2: "Assistant" } });
await db.doc("clinics/P2/attendance/broken").set({ userId: HANY, staffId: "st-hany", date: today, checkIn: null, checkOut: null, status: "active" });

const call = (as: string, body: Record<string, unknown>) =>
  POST(
    new Request("http://localhost/api/attendance/punch", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${idToken(as)}`, "user-agent": "Mozilla/5.0 (Linux; Android 14) Mobile" },
      body: JSON.stringify(body),
    }),
  );

const rowsOf = async (clinic: string, uid: string) =>
  (await db.collection(`clinics/${clinic}/attendance`).where("userId", "==", uid).get()).docs.map((d) => ({ id: d.id, ...d.data() }) as Record<string, unknown>);

let passed = 0;
const check = async (name: string, fn: () => Promise<void> | void) => {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

// --- run ------------------------------------------------------------------------------------
let firstId = "";

await check("20 m from the clinic: clocked in, the row is the page's row, the phone is registered", async () => {
  const res = await call(SOHILA, { clinicId: "P1", type: "in", ...near, deviceId: "dev-A" });
  const a = await res.json();
  assert.equal(res.status, 200, JSON.stringify(a));
  assert.equal(a.ok, true);
  assert.equal(a.type, "in");
  firstId = a.attendanceId;
  // The phone app shows "20 m from the clinic · inside the 50 m circle": the answer carries both.
  assert.equal(typeof a.distance, "number");
  assert.ok(a.distance < 30);
  assert.equal(a.radius, 50);
  const rows = await rowsOf("P1", SOHILA);
  assert.equal(rows.length, 1);
  const r = rows[0];
  assert.equal(r.id, firstId);
  assert.equal(r.status, "active");
  assert.equal(r.staffId, "st-sohila");
  assert.equal(r.date, today);
  assert.equal(r.checkOut, null);
  assert.equal(r.durationMinutes, 0);
  assert.ok(r.checkIn, "checkIn written");
  assert.equal(typeof r.checkInDistanceM, "number");
  assert.ok((r.checkInDistanceM as number) < 30);
  assert.equal((await db.doc("clinics/P1/staff/st-sohila").get()).data()?.registeredDeviceId, "dev-A");
});

await check("the owner's punch alert rang, as from the website", async () => {
  const bell = (await db.collection("clinics/P1/notifications").get()).docs.map((d) => d.data());
  assert.equal(bell.filter((b) => b.eventType === "staffClockInOut").length, 1);
});

await check("a second clock-in is refused: already in", async () => {
  const res = await call(SOHILA, { clinicId: "P1", type: "in", ...near, deviceId: "dev-A" });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).reason, "alreadyIn");
  assert.equal((await rowsOf("P1", SOHILA)).length, 1);
});

await check("clocking out closes the same row with its duration", async () => {
  const res = await call(SOHILA, { clinicId: "P1", type: "out", ...near, deviceId: "dev-A" });
  const a = await res.json();
  assert.equal(res.status, 200, JSON.stringify(a));
  assert.equal(a.attendanceId, firstId);
  const r = (await rowsOf("P1", SOHILA))[0];
  assert.equal(r.status, "completed");
  assert.ok(r.checkOut, "checkOut written");
  assert.equal(typeof r.durationMinutes, "number");
  assert.equal(typeof r.checkOutDistanceM, "number");
});

await check("clocking out with no open shift is refused: not in", async () => {
  const res = await call(SOHILA, { clinicId: "P1", type: "out", ...near, deviceId: "dev-A" });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).reason, "notIn");
});

await check("400 m away: refused, nothing written, the refusal is in the activity log", async () => {
  const res = await call(FATEN, { clinicId: "P1", type: "in", ...far, deviceId: "dev-F" });
  assert.equal(res.status, 403);
  const a = await res.json();
  assert.equal(a.reason, "outside");
  assert.equal(a.radius, 50);
  assert.ok(a.distance > 300, `distance ${a.distance}`);
  assert.equal((await rowsOf("P1", FATEN)).length, 0);
  const logs = (await db.collection("clinics/P1/system_logs").where("userId", "==", FATEN).get()).docs.map((d) => d.data());
  assert.equal(logs.length, 1);
  assert.equal(logs[0].action, "Attendance: clock-in refused");
  assert.match(String(logs[0].details), /Too far/);
  assert.equal((await db.doc("clinics/P1/staff/st-faten").get()).data()?.registeredDeviceId, undefined, "a refused punch registers no phone");
});

await check("the clinic history: one row for the clock-in, one for the clock-out, one for the refusal", async () => {
  const hist = (await db.collection("clinic_history/P1/rows").where("area", "==", "punch").get()).docs.map((d) => d.data());
  const sohila = hist.filter((h) => h.byUid === SOHILA);
  assert.deepEqual(sohila.map((h) => h.action).sort(), ["create", "update"], JSON.stringify(sohila.map((h) => h.action)));
  const faten = hist.filter((h) => h.byUid === FATEN);
  assert.equal(faten.length, 1);
  assert.equal(faten[0].action, "refused");
  assert.equal(faten[0].changes?.[0]?.to, "outside");
  for (const h of hist) assert.ok(!/"undefined"/.test(JSON.stringify(h)) && h.at, "no undefined, has a time");
});

await check("another phone, once Sohila's is registered: refused", async () => {
  const res = await call(SOHILA, { clinicId: "P1", type: "in", ...near, deviceId: "dev-B" });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).reason, "wrongDevice");
  assert.equal((await rowsOf("P1", SOHILA)).length, 1);
});

await check("no coordinates where the location is checked: refused", async () => {
  const res = await call(FATEN, { clinicId: "P1", type: "in", deviceId: "dev-F" });
  assert.equal(res.status, 400);
  assert.equal((await rowsOf("P1", FATEN)).length, 0);
});

await check("a clinic with the location check off: clocked in without coordinates", async () => {
  const res = await call(SOHILA, { clinicId: "P2", type: "in", deviceId: "dev-A" });
  const a = await res.json();
  assert.equal(res.status, 200, JSON.stringify(a));
  const r = (await rowsOf("P2", SOHILA))[0];
  assert.equal(r.status, "active");
  assert.equal(r.checkInLocationOff, true);
  assert.equal(r.checkInDistanceM, undefined);
});

await check("a clinic that never saved its location: refused, not waved through", async () => {
  const res = await call(SOHILA, { clinicId: "P3", type: "in", ...near, deviceId: "dev-A" });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).reason, "noLocationSet");
});

await check("the phone lock is on and no phone is named: refused, nothing written", async () => {
  const res = await call(FATEN, { clinicId: "P1", type: "in", ...near });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).reason, "noDevice");
  const blank = await call(FATEN, { clinicId: "P1", type: "in", ...near, deviceId: "  " });
  assert.equal(blank.status, 400);
  assert.equal((await rowsOf("P1", FATEN)).length, 0);
  assert.equal((await db.doc("clinics/P1/staff/st-faten").get()).data()?.registeredDeviceId, undefined);
});

await check("an open row with no clock-in time is not closed with a duration from 1970", async () => {
  const res = await call(HANY, { clinicId: "P2", type: "out", deviceId: "dev-H" });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).reason, "notIn");
  const r = (await db.doc("clinics/P2/attendance/broken").get()).data();
  assert.equal(r?.status, "active");
});

await check("a staff row with no uid, found by email like the website does: clocks in, and gets the uid", async () => {
  const res = await call(MONA, { clinicId: "P1", type: "in", ...near, deviceId: "dev-M" });
  const a = await res.json();
  assert.equal(res.status, 200, JSON.stringify(a));
  assert.equal((await rowsOf("P1", MONA))[0].staffId, "st-mona");
  assert.equal((await db.doc("clinics/P1/staff/st-mona").get()).data()?.uid, MONA, "the row is linked for next time");
});

await check("a staff row whose id is the uid: clocks in, and gets the uid", async () => {
  const res = await call(KARIM, { clinicId: "P1", type: "in", ...near, deviceId: "dev-K" });
  assert.equal(res.status, 200);
  assert.equal((await rowsOf("P1", KARIM))[0].staffId, KARIM);
  assert.equal((await db.doc(`clinics/P1/staff/${KARIM}`).get()).data()?.uid, KARIM);
});

await check("a bad request is refused, not guessed", async () => {
  assert.equal((await call(SOHILA, { clinicId: "P1", type: "sideways" })).status, 400);
  assert.equal((await call(SOHILA, { type: "in" })).status, 400);
});

console.log(`\n${passed} passed`);
authServer.close();
process.exit(0);
