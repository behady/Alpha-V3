/**
 * End-to-end test for POST /api/appointments/status against the Firestore emulator.
 *
 *   npx firebase-tools@13 emulators:exec --project demo-appt-status --only firestore "npm run test:appt-status-route"
 *   (or FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npm run test:appt-status-route with an emulator already up)
 *
 * The real route, nothing mocked but the login check (the same tiny lookup server as
 * noteLinesRoute.test.mts). The desk confirms a patient and marks them arrived. Dr Ali presses Start on the phone for a patient the desk
 * checked in, presses it again by mistake, then presses Done. The trail is the one the website's
 * dashboards leave. Nobody without the appointments permission, from another clinic or another
 * branch gets through, and a visit the desk already closed is not reopened. A visit booked for an
 * approved insurance service marks that service done, as the website's dentist home does.
 */

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-appt-status";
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
const { POST } = await import("../src/app/api/appointments/status/route");

const db = adminDb();

// A run against an emulator that is already up starts clean: an earlier run's trail would be counted.
for (const path of ["clinic_history/N1/rows", "clinics/N1/appointments", "clinics/N1/insurance_claims", "clinics/N1/attendance"]) {
  for (const d of (await db.collection(path).get()).docs) await d.ref.delete();
}

await db.doc("clinics/N1").set({ status: "Active", ownerId: OWNER, name: "N1", features: { insurance: true } });
await db.doc("clinics/N1/staff/st-mona").set({ name: "Mona Adel", uid: MONA, role: "Receptionist" });
await db.doc("clinics/N1/staff/st-ali").set({ name: "Ali Samir", uid: ALI, role: "Dentist" });
await db.doc("clinics/N1/staff/st-sara").set({ name: "Sara Nabil", uid: SARA, role: "Dentist" });
await db.doc("clinics/N1/staff/st-nour").set({ name: "Nour", uid: NOUR, role: "Assistant" });
await db.doc("clinics/N1/staff/st-owner").set({ name: "The Owner", uid: OWNER, role: "Owner" });
await db.doc("clinics/N2").set({ status: "Active", ownerId: "someone", name: "N2" });
await db.doc(`users/${OWNER}`).set({ name: "owner profile", clinicRoles: { N1: "Owner" } });
await db.doc(`users/${MONA}`).set({ name: "mona", clinicRoles: { N1: "Receptionist" }, clinicPermissions: { N1: ["access.appointments"] } });
// Ali's profile name differs from his staff row: the trail is signed with the clinic's name for him.
await db.doc(`users/${ALI}`).set({ name: "ali profile", clinicRoles: { N1: "Dentist" }, clinicPermissions: { N1: ["access.appointments", "patients.edit"] } });
// Sara may open appointments but may not edit patients, so the approvals route refuses her.
await db.doc(`users/${SARA}`).set({ name: "sara", clinicRoles: { N1: "Dentist" }, clinicPermissions: { N1: ["access.appointments"] } });
// Nour may not see appointments.
await db.doc(`users/${NOUR}`).set({ name: "nour", clinicRoles: { N1: "Assistant" }, clinicPermissions: { N1: ["access.patients"] } });
await db.doc(`users/${OUTSIDER}`).set({ name: "outsider", clinicRoles: { N2: "Owner" } });

const checkedIn = new Date("2026-12-16T08:00:00Z");
const booking = (extra: Record<string, unknown>) => ({ patientId: "p1", patientName: "Hassan Omar", doctor: "Dr Ali", doctorId: "st-ali", date: "2026-12-16", time: "10:00 AM", ...extra });
await db.doc("clinics/N1/appointments/a1").set(booking({ status: "Checked In", checkInTime: checkedIn, statusHistory: [{ status: "Checked In", timestamp: checkedIn, modifiedBy: "Mona Adel" }] }));
await db.doc("clinics/N1/appointments/a2").set(booking({ status: "Completed" }));
await db.doc("clinics/N1/appointments/a3").set(booking({ status: "Scheduled", branchId: "b2" }));

const call = (as: string, body: Record<string, unknown>) =>
  POST(
    new Request("http://localhost/api/appointments/status", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${idToken(as)}` },
      body: JSON.stringify(body),
    }),
  );
type Appt = { status: string; modifiedBy?: string; updatedAt?: unknown; checkOutTime?: unknown; checkInTime?: unknown; statusHistory?: { status: string; modifiedBy: string; timestamp: unknown }[] };
const appt = async (id: string) => (await db.doc(`clinics/N1/appointments/${id}`).get()).data() as Appt;
const historyRows = async (id: string) =>
  (await db.collection("clinic_history/N1/rows").where("docId", "==", id).get()).docs.map((d) => d.data()).filter((r) => String(r.via || "").startsWith("appointments/status"));

let passed = 0;
const check = async (name: string, fn: () => Promise<void> | void) => {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

await check("Start seats the patient and leaves the dashboards' own trail, signed with the clinic's name", async () => {
  const res = await call(ALI, { clinicId: "N1", appointmentId: "a1", status: "In Chair", modifiedBy: "Forged Name" });
  const a = await res.json();
  assert.equal(res.status, 200, JSON.stringify(a));
  assert.deepEqual(a, { ok: true, status: "In Chair", changed: true, insurance: "none" });
  const d = await appt("a1");
  assert.equal(d.status, "In Chair");
  assert.equal(d.modifiedBy, "Ali Samir", "the name comes from the clinic's staff row, never the body");
  assert.ok(d.updatedAt);
  assert.equal(d.statusHistory?.length, 2);
  assert.equal(d.statusHistory![1].status, "In Chair");
  assert.equal(d.statusHistory![1].modifiedBy, "Ali Samir");
  assert.ok(d.statusHistory![1].timestamp);
  assert.equal(d.checkOutTime, undefined, "Start stamps no check-out");
  assert.ok(d.checkInTime, "the desk's check-in time is untouched");
  assert.equal((await historyRows("a1")).length, 1, "one line in the clinic's history");
});

await check("a second Start (a double tap, a second phone) changes nothing and adds no trail", async () => {
  const res = await call(ALI, { clinicId: "N1", appointmentId: "a1", status: "In Chair" });
  const a = await res.json();
  assert.equal(res.status, 200, JSON.stringify(a));
  assert.equal(a.changed, false);
  assert.equal((await appt("a1")).statusHistory?.length, 2);
  assert.equal((await historyRows("a1")).length, 1);
});

await check("two Starts at the same moment still leave one trail", async () => {
  await db.doc("clinics/N1/appointments/a4").set(booking({ status: "Confirmed" }));
  const answers = await Promise.all([1, 2, 3].map(() => call(ALI, { clinicId: "N1", appointmentId: "a4", status: "In Chair" }).then((r) => r.json())));
  assert.equal(answers.filter((x) => x.changed === true).length, 1, JSON.stringify(answers));
  assert.equal((await appt("a4")).statusHistory?.length, 1);
});

await check("Done sends the patient to the desk and stamps the check-out time once", async () => {
  const res = await call(ALI, { clinicId: "N1", appointmentId: "a1", status: "Checking Out" });
  const a = await res.json();
  assert.equal(res.status, 200, JSON.stringify(a));
  assert.deepEqual(a, { ok: true, status: "Checking Out", changed: true, insurance: "none" });
  const d = await appt("a1");
  assert.equal(d.status, "Checking Out");
  assert.ok(d.checkOutTime);
  assert.equal(d.statusHistory?.length, 3);
  // A check-out time the desk already stamped is kept.
  const stamped = new Date("2026-12-16T09:00:00Z");
  await db.doc("clinics/N1/appointments/a5").set(booking({ status: "In Chair", checkOutTime: stamped }));
  assert.equal((await call(ALI, { clinicId: "N1", appointmentId: "a5", status: "Checking Out" })).status, 200);
  const kept = (await appt("a5")).checkOutTime as { toMillis: () => number };
  assert.equal(kept.toMillis(), stamped.getTime());
});

await check("a visit the desk closed is not reopened, and the answer says where it stands", async () => {
  for (const status of ["In Chair", "Checking Out"]) {
    const res = await call(ALI, { clinicId: "N1", appointmentId: "a2", status });
    assert.equal(res.status, 409);
    assert.deepEqual(await res.json(), { ok: false, reason: "wrongStage", current: "Completed" });
  }
  assert.equal((await appt("a2")).status, "Completed");
  // Done without a Start first is refused too.
  await db.doc("clinics/N1/appointments/a6").set(booking({ status: "Scheduled" }));
  assert.equal((await call(ALI, { clinicId: "N1", appointmentId: "a6", status: "Checking Out" })).status, 409);
});

await check("the desk's Mark confirmed, then Arrived: the dashboards' check-in, one attendance row, no double", async () => {
  await db.doc("clinics/N1/appointments/a10").set(booking({ status: "Scheduled" }));
  const conf = await call(MONA, { clinicId: "N1", appointmentId: "a10", status: "Confirmed" });
  assert.equal(conf.status, 200, JSON.stringify(await conf.clone().json()));
  let d = (await appt("a10")) as Appt & { waitingMood?: string };
  assert.equal(d.status, "Confirmed");
  assert.equal(d.modifiedBy, "Mona Adel");
  assert.equal(d.checkInTime, undefined, "confirming is not arriving");
  const res = await call(MONA, { clinicId: "N1", appointmentId: "a10", status: "Checked In" });
  const a = await res.json();
  assert.deepEqual(a, { ok: true, status: "Checked In", changed: true, insurance: "none" });
  d = (await appt("a10")) as Appt & { waitingMood?: string };
  assert.equal(d.status, "Checked In");
  assert.ok(d.checkInTime);
  assert.equal(d.waitingMood, "neutral");
  assert.equal(d.statusHistory?.length, 2);
  const rows = async () => (await db.collection("clinics/N1/attendance").where("appointmentId", "==", "a10").get()).docs.map((x) => x.data());
  const att = await rows();
  assert.equal(att.length, 1);
  assert.equal(att[0].status, "waiting");
  assert.equal(att[0].patientId, "p1");
  assert.equal(att[0].doctor, "Dr Ali");
  assert.deepEqual((await historyRows("a10")).map((r) => r.via).sort(), ["appointments/status:arrived", "appointments/status:confirmed"]);
  // A second tap changes nothing; confirming a patient who is already here is refused.
  assert.equal((await (await call(MONA, { clinicId: "N1", appointmentId: "a10", status: "Checked In" })).json()).changed, false);
  assert.equal((await rows()).length, 1);
  assert.equal((await call(MONA, { clinicId: "N1", appointmentId: "a10", status: "Confirmed" })).status, 409);
  // A mood the desk set, and a check-in time already stamped, are kept.
  const early = new Date("2026-12-16T07:00:00Z");
  await db.doc("clinics/N1/appointments/a11").set(booking({ status: "Delayed", waitingMood: "happy", checkInTime: early }));
  assert.equal((await call(MONA, { clinicId: "N1", appointmentId: "a11", status: "Checked In" })).status, 200);
  const kept = (await appt("a11")) as Appt & { waitingMood?: string };
  assert.equal(kept.waitingMood, "happy");
  assert.equal((kept.checkInTime as { toMillis: () => number }).toMillis(), early.getTime());
  // A closed visit does not arrive again.
  assert.equal((await call(MONA, { clinicId: "N1", appointmentId: "a2", status: "Checked In" })).status, 409);
});

await check("only Start, Done, Arrived, Mark confirmed and Completed pass through this door", async () => {
  // Completed (left) only once the patient was seated.
  const early = await call(ALI, { clinicId: "N1", appointmentId: "a6", status: "Completed" });
  assert.equal(early.status, 409);
  for (const status of ["Cancelled", "No Show", "Scheduled", "", undefined]) {
    const res = await call(ALI, { clinicId: "N1", appointmentId: "a6", status });
    assert.equal(res.status, 400, String(status));
    assert.equal((await res.json()).reason, "badStatus");
  }
  assert.equal((await appt("a6")).status, "Scheduled");
  assert.equal((await call(ALI, { clinicId: "N1", appointmentId: "nope", status: "In Chair" })).status, 404);
  assert.equal((await call(ALI, { clinicId: "N1", appointmentId: "a/b", status: "In Chair" })).status, 400);
  assert.equal((await call(ALI, { appointmentId: "a6", status: "In Chair" })).status, 400);
});

await check("no sign-in, another clinic, or no appointments permission: refused, nothing written", async () => {
  const anon = await POST(new Request("http://localhost/api/appointments/status", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ clinicId: "N1", appointmentId: "a6", status: "In Chair" }) }));
  assert.equal(anon.status, 401);
  assert.equal((await call(OUTSIDER, { clinicId: "N1", appointmentId: "a6", status: "In Chair" })).status, 403);
  assert.equal((await call(NOUR, { clinicId: "N1", appointmentId: "a6", status: "In Chair" })).status, 403);
  assert.equal((await appt("a6")).status, "Scheduled");
});

await check("a branch-scoped person cannot change another branch's booking", async () => {
  await db.doc("clinics/N1/settings/locations").set({ branches: [{ id: "b1", name: "Maadi", rooms: [] }, { id: "b2", name: "Zayed", rooms: [] }] });
  await db.doc("clinics/N1/staff/st-ali").update({ branchIds: ["b1"] });
  const res = await call(ALI, { clinicId: "N1", appointmentId: "a3", status: "In Chair" });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).reason, "branch_forbidden");
  assert.equal((await appt("a3")).status, "Scheduled");
  // The owner may, anywhere.
  assert.equal((await call(OWNER, { clinicId: "N1", appointmentId: "a3", status: "In Chair" })).status, 200);
  await db.doc("clinics/N1/staff/st-ali").update({ branchIds: [] });
});

const line = (code: string, description: string, amount: number) => ({
  code, description, unitsRequested: 1, grossPerUnit: amount, grossTotal: amount, unitsApproved: 1, patientShare: 0, approvedAmount: amount, comment: "", confidence: 1,
});
const seedClaim = (id: string) =>
  db.doc(`clinics/N1/insurance_claims/${id}`).set({
    insurer: "metlife", payerId: "metlife", status: "approved", approvalNumber: id.toUpperCase(), approvalDate: "2026-12-01", treatedDate: null,
    patientId: "p1", patientName: "Hassan Omar", paperPatientName: "HASSAN OMAR",
    metlife: { policyNumber: "6480600000", employer: "", certificateNumber: "124", dependentCode: "1", paperPatientNameAr: "حسن عمر" },
    lines: [line("D0120", "EXAMINATION", 60), line("D2740", "CROWN", 900)],
    totals: { requested: 960, approved: 960, patientShare: 0 },
    dentists: {}, lineStatus: { 0: "Planned", 1: "Planned" },
  });
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());

await check("Done on a visit booked for an approved insurance service marks that service done, with this dentist", async () => {
  await db.doc("clinics/N1/patients/p1").set({ name: "Hassan Omar" });
  await seedClaim("c1");
  await db.doc("clinics/N1/appointments/a7").set(booking({ status: "In Chair", date: today, claimId: "c1", claimLine: 1, claimLinks: [{ claimId: "c1", claimLine: 1 }] }));
  const res = await call(ALI, { clinicId: "N1", appointmentId: "a7", status: "Checking Out" });
  const a = await res.json();
  assert.equal(res.status, 200, JSON.stringify(a));
  assert.equal(a.insurance, "ok", JSON.stringify(a));
  const claim = (await db.doc("clinics/N1/insurance_claims/c1").get()).data()!;
  assert.equal(claim.lineStatus[1], "Completed");
  assert.equal(claim.lineStatus[0], "Planned", "only the booked service");
  assert.equal(claim.dentists[1]?.staffId, "st-ali");
});

await check("when the approval cannot follow, the visit is still saved and the answer says so", async () => {
  await seedClaim("c2");
  await db.doc("clinics/N1/appointments/a8").set(booking({ status: "In Chair", date: today, doctor: "Dr Sara", doctorId: "st-sara", claimId: "c2", claimLine: 0 }));
  const res = await call(SARA, { clinicId: "N1", appointmentId: "a8", status: "Checking Out" });
  const a = await res.json();
  assert.equal(res.status, 200, JSON.stringify(a));
  assert.equal(a.changed, true);
  assert.equal(a.insurance, "failed");
  assert.equal((await appt("a8")).status, "Checking Out");
  assert.equal((await db.doc("clinics/N1/insurance_claims/c2").get()).data()!.lineStatus[0], "Planned");
  // Start never touches an approval.
  await db.doc("clinics/N1/appointments/a9").set(booking({ status: "Checked In", date: today, claimId: "c2", claimLine: 0 }));
  assert.equal((await (await call(ALI, { clinicId: "N1", appointmentId: "a9", status: "In Chair" })).json()).insurance, "none");
});

console.log(`\n${passed} passed`);
authServer.close();
process.exit(0);
