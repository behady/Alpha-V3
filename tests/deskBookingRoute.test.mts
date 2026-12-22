/**
 * End-to-end test for POST /api/appointments/book (the desk app's Appointment tab) against the
 * Firestore emulator. The real route, nothing mocked but the login check.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npm run test:desk-book-route
 */

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-desk-book";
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
const { POST } = await import("../src/app/api/appointments/book/route");
const db = adminDb();

for (const path of ["clinic_history/N1/rows", "clinics/N1/appointments", "clinics/N1/patients", "clinics/N1/settings", "clinics/N1/insurance_claims"]) {
  for (const d of (await db.collection(path).get()).docs) await d.ref.delete();
}
await db.doc("clinics/N1").set({ status: "Active", ownerId: OWNER, name: "N1" });
await db.doc("clinics/N1/staff/st-mona").set({ name: "Mona Adel", uid: MONA, role: "Receptionist" });
await db.doc("clinics/N1/staff/st-ali").set({ name: "Dr Ali Samir", uid: ALI, role: "Dentist" });
await db.doc("clinics/N1/staff/st-sara").set({ name: "Dr Sara Nabil", uid: SARA, role: "Dentist" });
await db.doc("clinics/N1/staff/st-nour").set({ name: "Nour", uid: NOUR, role: "Assistant" });
await db.doc("clinics/N2").set({ status: "Active", ownerId: "someone", name: "N2" });
await db.doc(`users/${OWNER}`).set({ name: "owner", clinicRoles: { N1: "Owner" } });
await db.doc(`users/${MONA}`).set({ name: "mona profile", clinicRoles: { N1: "Receptionist" }, clinicPermissions: { N1: ["access.appointments", "appointments.add", "appointments.edit", "patients.add"] } });
// Sara may book but not add patients.
await db.doc(`users/${SARA}`).set({ name: "sara", clinicRoles: { N1: "Dentist" }, clinicPermissions: { N1: ["access.appointments", "appointments.add"] } });
await db.doc(`users/${NOUR}`).set({ name: "nour", clinicRoles: { N1: "Assistant" }, clinicPermissions: { N1: ["access.appointments"] } });
await db.doc(`users/${OUTSIDER}`).set({ name: "outsider", clinicRoles: { N2: "Owner" } });
await db.doc("clinics/N1/patients/p1").set({ name: "Hassan Omar", phone: "" });

const call = (as: string, body: Record<string, unknown>) =>
  POST(new Request("http://localhost/api/appointments/book", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${idToken(as)}` }, body: JSON.stringify({ clinicId: "N1", ...body }) }));
const appt = async (id: string) => (await db.doc(`clinics/N1/appointments/${id}`).get()).data() as Record<string, any>;
const historyRows = async (id: string) => (await db.collection("clinic_history/N1/rows").where("docId", "==", id).get()).docs.map((d) => d.data());
const book = { action: "create", patientId: "p1", doctorId: "st-ali", date: "2030-01-15", time: "15:30", duration: 45, treatment: "Check-up", patientKind: "old", workKind: "followup", note: "Bring the x-ray", requestKey: "req-aaaa-0001" };

let passed = 0;
const check = async (name: string, fn: () => Promise<void> | void) => {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

let first = "";
await check("the desk books an existing patient: the website's shape, signed with the clinic's name, one history row", async () => {
  const res = await call(MONA, book);
  const a = await res.json();
  assert.equal(res.status, 200, JSON.stringify(a));
  assert.equal(a.repeat, false);
  first = a.appointmentId;
  const d = await appt(first);
  assert.equal(d.patientName, "Hassan Omar");
  assert.equal(d.doctor, "Dr Ali Samir");
  assert.equal(d.doctorId, "st-ali");
  assert.equal(d.time, "03:30 PM");
  assert.equal(d.duration, 45);
  assert.equal(d.status, "Scheduled");
  assert.equal(d.addedBy, "Mona Adel");
  assert.equal(d.statusHistory[0].modifiedBy, "Mona Adel");
  assert.equal(d.cost, 0);
  assert.ok(d.createdAt);
  assert.equal(d.noteLines?.length, 1);
  assert.equal(d.noteLines[0].text, "Bring the x-ray");
  assert.equal((await historyRows(first)).length, 1);
});

await check("the same request again (a double tap, a retry) is the same booking, never a second", async () => {
  const a = await (await call(MONA, book)).json();
  assert.equal(a.appointmentId, first);
  assert.equal(a.repeat, true);
  assert.equal((await db.collection("clinics/N1/appointments").get()).size, 1);
  assert.equal((await historyRows(first)).length, 1);
});

await check("a new patient gets the clinic's next file number, and General books with no dentist", async () => {
  const a = await (await call(MONA, { action: "create", newPatient: { name: "Salma Nabil", phone: "0100 123 4567" }, doctorId: null, date: "2030-01-15", time: "10:00", tell: false })).json();
  assert.equal(a.ok, true, JSON.stringify(a));
  const p = (await db.doc(`clinics/N1/patients/${a.patientId}`).get()).data()!;
  assert.equal(p.fileId, "PT-1000");
  assert.equal(p.name, "Salma Nabil");
  assert.equal(p.phone, "+201001234567", "stored with the country code, as the website stores it");
  assert.equal(p.searchablePhone, "201001234567");
  const d = await appt(a.appointmentId);
  assert.equal(d.doctor, "");
  assert.equal(d.doctorId, null);
  const b = await (await call(MONA, { action: "create", newPatient: { name: "Karim" }, doctorId: null, date: "2030-01-15", time: "11:00", tell: false })).json();
  assert.equal((await db.doc(`clinics/N1/patients/${b.patientId}`).get()).data()!.fileId, "PT-1001");
});

await check("refused: no booking permission, no patient permission for a new patient, another clinic, an unknown dentist or patient", async () => {
  assert.equal((await call(NOUR, { ...book, requestKey: "req-nour-0001" })).status, 403);
  assert.equal((await call(SARA, { action: "create", newPatient: { name: "X" }, doctorId: null, date: "2030-01-15", time: "12:00" })).status, 403);
  assert.equal((await call(SARA, { ...book, requestKey: "req-sara-0001" })).status, 200, "Sara may book an existing patient");
  assert.equal((await call(OUTSIDER, { ...book, requestKey: "req-out-00001" })).status, 403);
  assert.equal((await (await call(MONA, { ...book, requestKey: "req-bad-00001", doctorId: "st-nobody" })).json()).reason, "badDentist");
  assert.equal((await call(MONA, { ...book, requestKey: "req-bad-00002", patientId: "nobody" })).status, 404);
  assert.equal((await call(MONA, { ...book, requestKey: "req-bad-00003", time: "noon" })).status, 400);
});

await check("a move changes only what moved, writes 'Moved from', and marks the patient's message for later", async () => {
  const res = await call(MONA, { action: "edit", appointmentId: first, date: "2030-01-16", time: "16:00" });
  const a = await res.json();
  assert.equal(res.status, 200, JSON.stringify(a));
  assert.equal(a.whatsapp, "later");
  const d = await appt(first);
  assert.equal(d.date, "2030-01-16");
  assert.equal(d.time, "04:00 PM");
  assert.equal(d.duration, 45);
  assert.equal(d.modifiedBy, "Mona Adel");
  assert.ok(d.changeNoticePendingAt > 0);
  assert.equal(d.previousTime, "03:30 PM");
  assert.equal(d.previousDate, "2030-01-15");
  // Told nothing: no mark.
  await db.doc(`clinics/N1/appointments/${first}`).update({ changeNoticePendingAt: null });
  assert.equal((await call(MONA, { action: "edit", appointmentId: first, doctorId: "st-sara", tell: false })).status, 200);
  const e = await appt(first);
  assert.equal(e.doctor, "Dr Sara Nabil");
  assert.equal(e.changeNoticePendingAt, null);
  // The same values again: nothing to do.
  assert.equal((await (await call(MONA, { action: "edit", appointmentId: first, doctorId: "st-sara" })).json()).reason, "nothing");
  assert.equal((await call(NOUR, { action: "edit", appointmentId: first, time: "17:00" })).status, 403);
});

await check("cancel: status and its trail; a cancelled visit is not changed again", async () => {
  const res = await call(MONA, { action: "edit", appointmentId: first, status: "Cancelled" });
  assert.equal(res.status, 200);
  const d = await appt(first);
  assert.equal(d.status, "Cancelled");
  assert.equal(d.statusHistory.at(-1).status, "Cancelled");
  assert.equal(d.statusHistory.at(-1).modifiedBy, "Mona Adel");
  const again = await call(MONA, { action: "edit", appointmentId: first, time: "18:00" });
  assert.equal(again.status, 409);
  assert.deepEqual(await again.json(), { ok: false, reason: "closed", current: "Cancelled" });
  assert.equal((await call(MONA, { action: "edit", appointmentId: first, status: "Completed" })).status, 400);
  const rows = await historyRows(first);
  assert.deepEqual(rows.map((r) => r.via).sort(), ["appointments/book:cancel", "appointments/book:create", "appointments/book:edit", "appointments/book:edit"]);
});

await check("a branch-scoped desk books and changes only its own branches", async () => {
  await db.doc("clinics/N1/settings/locations").set({ branches: [{ id: "b1", name: "Maadi", rooms: [] }, { id: "b2", name: "Zayed", rooms: [] }] });
  await db.doc("clinics/N1/staff/st-mona").update({ branchIds: ["b1"] });
  const mine = await (await call(MONA, { ...book, requestKey: "req-br-000001", branchId: "b1" })).json();
  assert.equal(mine.ok, true, JSON.stringify(mine));
  assert.equal((await appt(mine.appointmentId)).branchName, "Maadi");
  assert.equal((await call(MONA, { ...book, requestKey: "req-br-000002", branchId: "b2" })).status, 403);
  await db.doc("clinics/N1/appointments/zz").set({ patientId: "p1", patientName: "Hassan Omar", status: "Scheduled", date: "2030-01-15", time: "01:00 PM", branchId: "b2" });
  assert.equal((await call(MONA, { action: "edit", appointmentId: "zz", status: "No Show" })).status, 403);
  assert.equal((await call(OWNER, { action: "edit", appointmentId: "zz", status: "No Show" })).status, 200);
  await db.doc("clinics/N1/staff/st-mona").update({ branchIds: [] });
});

const line = (code: string, description: string, amount: number) => ({
  code, description, unitsRequested: 1, grossPerUnit: amount, grossTotal: amount, unitsApproved: 1, patientShare: 0, approvedAmount: amount, comment: "", confidence: 1,
});
const seedClaim = (id: string, patientId: string, status = "approved") =>
  db.doc(`clinics/N1/insurance_claims/${id}`).set({
    insurer: "metlife", payerId: "metlife", status, approvalNumber: id.toUpperCase(), approvalDate: "2026-12-01", treatedDate: null,
    patientId, patientName: "Hassan Omar", paperPatientName: "HASSAN OMAR",
    metlife: { policyNumber: "6480600000", employer: "", certificateNumber: "124", dependentCode: "1", paperPatientNameAr: "حسن عمر" },
    lines: [line("D0120", "EXAMINATION", 60), line("D2740", "CROWN", 900)],
    totals: { requested: 960, approved: 960, patientShare: 0 },
    dentists: {}, lineStatus: { 0: "Planned", 1: "Planned" },
  });

await check("a visit is linked to the patient's approval services: on booking, changed and unlinked on edit", async () => {
  await db.doc("clinics/N1/patients/p2").set({ name: "Other Patient", phone: "" });
  await seedClaim("cl1", "p1");
  await seedClaim("cl2", "p2");
  await seedClaim("cl3", "p1", "cancelled");
  const res = await call(MONA, { ...book, requestKey: "req-claim-0001", claimLinks: [{ claimId: "cl1", claimLine: 1 }, { claimId: "cl1", claimLine: 1 }] });
  const a = await res.json();
  assert.equal(res.status, 200, JSON.stringify(a));
  let d = await appt(a.appointmentId);
  assert.deepEqual(d.claimLinks, [{ claimId: "cl1", claimLine: 1 }], "a repeated link is kept once");
  assert.equal(d.claimId, "cl1");
  assert.equal(d.claimLine, 1);
  const both = await call(MONA, { action: "edit", appointmentId: a.appointmentId, claimLinks: [{ claimId: "cl1", claimLine: 0 }, { claimId: "cl1", claimLine: 1 }] });
  assert.equal(both.status, 200);
  d = await appt(a.appointmentId);
  assert.equal(d.claimLinks.length, 2);
  assert.equal((await (await call(MONA, { action: "edit", appointmentId: a.appointmentId, claimLinks: [{ claimId: "cl1", claimLine: 1 }, { claimId: "cl1", claimLine: 0 }] })).json()).reason, "nothing", "the same links in another order change nothing");
  assert.equal((await call(MONA, { action: "edit", appointmentId: a.appointmentId, claimLinks: [] })).status, 200);
  d = await appt(a.appointmentId);
  assert.deepEqual(d.claimLinks, []);
  assert.equal(d.claimId, null);
  assert.equal(d.claimLine, null);
});

await check("refused: another patient's approval, a cancelled one, a service it does not have, an unknown one, a new patient", async () => {
  const before = (await db.collection("clinics/N1/appointments").get()).size;
  const reason = async (body: Record<string, unknown>) => {
    const r = await call(MONA, body);
    assert.equal(r.status, 400);
    return (await r.json()).reason;
  };
  assert.equal(await reason({ ...book, requestKey: "req-claim-0002", claimLinks: [{ claimId: "cl2", claimLine: 0 }] }), "badClaimLink");
  assert.equal(await reason({ ...book, requestKey: "req-claim-0003", claimLinks: [{ claimId: "cl3", claimLine: 0 }] }), "badClaimLink");
  assert.equal(await reason({ ...book, requestKey: "req-claim-0004", claimLinks: [{ claimId: "cl1", claimLine: 5 }] }), "badClaimLink");
  assert.equal(await reason({ ...book, requestKey: "req-claim-0005", claimLinks: [{ claimId: "nope", claimLine: 0 }] }), "badClaimLink");
  assert.equal(await reason({ action: "create", newPatient: { name: "New" }, doctorId: null, date: "2030-01-15", time: "12:00", claimLinks: [{ claimId: "cl1", claimLine: 0 }] }), "badClaimLink");
  assert.equal((await db.collection("clinics/N1/appointments").get()).size, before, "nothing was booked");
  const zz = await appt("zz");
  assert.equal(await reason({ action: "edit", appointmentId: "zz", claimLinks: [{ claimId: "cl2", claimLine: 0 }] }), "badClaimLink");
  assert.deepEqual((await appt("zz")).claimLinks, zz.claimLinks);
});

console.log(`\n${passed} passed`);
authServer.close();
process.exit(0);
