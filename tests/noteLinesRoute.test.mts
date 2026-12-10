/**
 * End-to-end test for POST /api/appointments/note-lines against the Firestore emulator.
 *
 *   npx firebase-tools@13 emulators:exec --project demo-note-lines --only firestore "npm run test:note-lines-route"
 *   (or FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npm run test:note-lines-route with an emulator already up)
 *
 * The real route, nothing mocked but the login check (the same tiny lookup server as
 * attendancePunchRoute.test.mts). The story: an old booking for Dr Ali carries an unsigned note.
 * Mona at the desk adds a line — the old note is kept word for word as "written before signing",
 * `notes` is rebuilt, and Dr Ali (only him) is told. Dr Ali adds his own line (nobody is told) and
 * edits it. Nobody — the owner included — can change Mona's line but Mona, and nobody can change
 * the old note. Mona deletes her own line.
 */

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-note-lines";
const OWNER = "owner-1";
const MONA = "mona-uid";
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
const { POST } = await import("../src/app/api/appointments/note-lines/route");

const db = adminDb();

await db.doc("clinics/N1").set({ status: "Active", ownerId: OWNER, name: "N1" });
await db.doc("clinics/N1/settings/clinic_info").set({
  alertPreferences: { events: { noteLineAdded: { bell: true, push: false } } },
});
await db.doc("clinics/N1/staff/st-mona").set({ name: "Mona Adel", uid: MONA, role: "Receptionist" });
await db.doc("clinics/N1/staff/st-ali").set({ name: "Ali Samir", uid: ALI, role: "Dentist" });
await db.doc("clinics/N1/staff/st-nour").set({ name: "Nour", uid: NOUR, role: "Assistant" });
await db.doc("clinics/N1/staff/st-owner").set({ name: "The Owner", uid: OWNER, role: "Owner" });
await db.doc("clinics/N2").set({ status: "Active", ownerId: "someone", name: "N2" });
await db.doc(`users/${OWNER}`).set({ name: "owner profile", clinicRoles: { N1: "Owner" } });
// Mona's profile name differs from her staff row: the line is signed with the clinic's name for her.
await db.doc(`users/${MONA}`).set({ name: "mona profile", clinicRoles: { N1: "Receptionist" }, clinicPermissions: { N1: ["access.appointments"] } });
await db.doc(`users/${ALI}`).set({ name: "ali profile", clinicRoles: { N1: "Dentist" }, clinicPermissions: { N1: ["access.appointments"] } });
// Nour may not see appointments.
await db.doc(`users/${NOUR}`).set({ name: "nour", clinicRoles: { N1: "Assistant" }, clinicPermissions: { N1: ["access.patients"] } });
await db.doc(`users/${OUTSIDER}`).set({ name: "outsider", clinicRoles: { N2: "Owner" } });

const APPT = "clinics/N1/appointments/a1";
await db.doc(APPT).set({
  patientId: "p1",
  patientName: "Hassan Omar",
  doctor: "Dr Ali",
  doctorId: "st-ali",
  date: "2026-12-08",
  time: "10:00 AM",
  status: "Scheduled",
  notes: "paid by GASCO\nbring the panoramic",
});

const call = (as: string, body: Record<string, unknown>) =>
  POST(
    new Request("http://localhost/api/appointments/note-lines", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${idToken(as)}` },
      body: JSON.stringify(body),
    }),
  );

type Line = { id: string; text: string; uid: string | null; name: string; role: string; at: number; editedAt?: number; kind?: string };
const appt = async () => (await db.doc(APPT).get()).data() as { notes: string; noteLines?: Line[] };
/** The alert is sent after the answer (after()), so give it a moment to land. */
const settle = () => new Promise((r) => setTimeout(r, 600));
const bellRows = async (want: number) => {
  for (let i = 0; i < 25; i++) {
    const found = (await bell()).filter((r) => r.eventType === "noteLineAdded");
    if (found.length >= want) return found;
    await new Promise((r) => setTimeout(r, 200));
  }
  return (await bell()).filter((r) => r.eventType === "noteLineAdded");
};
const bell = async () =>
  (await db.collection("clinics/N1/notifications").get()).docs.map((d) => d.data() as { title: string; body: string; audience: string[]; eventType: string });

let passed = 0;
const check = async (name: string, fn: () => Promise<void> | void) => {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

let monaLine = "";
let aliLine = "";

await check("Mona adds a line to an old booking: the old note is kept word for word, notes rebuilt, Dr Ali told", async () => {
  const res = await call(MONA, { clinicId: "N1", appointmentId: "a1", action: "add", text: "  patient will be 10 min late  ", name: "Forged Name", role: "Owner" });
  const a = await res.json();
  assert.equal(res.status, 200, JSON.stringify(a));
  assert.equal(a.ok, true);
  monaLine = a.line.id;
  const d = await appt();
  assert.equal(d.noteLines?.length, 2);
  assert.equal(d.noteLines![0].kind, "legacy");
  assert.equal(d.noteLines![0].text, "paid by GASCO\nbring the panoramic");
  const line = d.noteLines![1];
  assert.equal(line.text, "patient will be 10 min late");
  assert.equal(line.uid, MONA);
  assert.equal(line.name, "Mona Adel", "the name comes from the clinic's staff row, never the body");
  assert.equal(line.role, "Receptionist");
  const raw = (await db.doc(APPT).get()).data()!;
  assert.equal(raw.modifiedBy, undefined, "a line is not an edit of the whole booking: modifiedBy stays as it was");
  assert.ok(raw.noteLinesUpdatedAt, "the lines carry their own stamp");
  assert.equal(typeof line.at, "number");
  assert.ok(!("editedAt" in line) && !("kind" in line));
  assert.equal(d.notes, "paid by GASCO\nbring the panoramic\nMona Adel: patient will be 10 min late");
  const rows = await bellRows(1);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].audience, [ALI], "only the booking's dentist");
  assert.equal(rows[0].title, "New note · Hassan Omar");
  assert.equal(rows[0].body, "Mona Adel: patient will be 10 min late");
});

await check("Dr Ali adds his own line: stored, nobody told", async () => {
  const res = await call(ALI, { clinicId: "N1", appointmentId: "a1", action: "add", text: "x-ray 36 first" });
  const a = await res.json();
  assert.equal(res.status, 200, JSON.stringify(a));
  aliLine = a.line.id;
  assert.equal((await appt()).noteLines?.length, 3);
  await settle();
  assert.equal((await bell()).filter((r) => r.eventType === "noteLineAdded").length, 1);
});

await check("Dr Ali edits his own line: new text, editedAt, notes rebuilt", async () => {
  const res = await call(ALI, { clinicId: "N1", appointmentId: "a1", action: "edit", lineId: aliLine, text: "x-ray 36 and 37 first" });
  assert.equal(res.status, 200);
  const d = await appt();
  const line = d.noteLines!.find((l) => l.id === aliLine)!;
  assert.equal(line.text, "x-ray 36 and 37 first");
  assert.equal(typeof line.editedAt, "number");
  assert.ok(d.notes.endsWith("Ali Samir: x-ray 36 and 37 first"));
  await settle();
  assert.equal((await bell()).filter((r) => r.eventType === "noteLineAdded").length, 1, "an edit tells nobody");
});

await check("Dr Ali cannot edit Mona's line; the owner cannot delete it", async () => {
  const edit = await call(ALI, { clinicId: "N1", appointmentId: "a1", action: "edit", lineId: monaLine, text: "changed" });
  assert.equal(edit.status, 403);
  assert.equal((await edit.json()).reason, "notYours");
  const del = await call(OWNER, { clinicId: "N1", appointmentId: "a1", action: "delete", lineId: monaLine });
  assert.equal(del.status, 403);
  assert.equal((await del.json()).reason, "notYours");
  assert.equal((await appt()).noteLines!.find((l) => l.id === monaLine)?.text, "patient will be 10 min late");
});

await check("the old note is locked for everyone", async () => {
  const res = await call(OWNER, { clinicId: "N1", appointmentId: "a1", action: "delete", lineId: "legacy" });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).reason, "locked");
});

await check("Mona deletes her own line; notes follow", async () => {
  const res = await call(MONA, { clinicId: "N1", appointmentId: "a1", action: "delete", lineId: monaLine });
  assert.equal(res.status, 200);
  const d = await appt();
  assert.equal(d.noteLines?.length, 2);
  assert.equal(d.notes, "paid by GASCO\nbring the panoramic\nAli Samir: x-ray 36 and 37 first");
});

await check("the clinic history: one row per accepted line change, none for the refused ones", async () => {
  const hist = (await db.collection("clinic_history/N1/rows").where("area", "==", "appointment_note").get()).docs.map((d) => d.data());
  // Mona add, Ali add, Ali edit, Mona delete; the two refusals and the locked old note wrote none.
  assert.deepEqual(hist.map((h) => `${h.byUid}:${h.action}`).sort(), [`${ALI}:create`, `${ALI}:update`, `${MONA}:create`, `${MONA}:delete`].sort());
  for (const h of hist) {
    assert.equal(h.patientId, "p1");
    assert.equal(h.docId, "a1");
    assert.ok(!/"undefined"/.test(JSON.stringify(h)) && h.at, "no undefined, has a time");
  }
});

await check("text must be 1–1000 characters", async () => {
  assert.equal((await call(MONA, { clinicId: "N1", appointmentId: "a1", action: "add", text: "   " })).status, 400);
  assert.equal((await call(MONA, { clinicId: "N1", appointmentId: "a1", action: "add", text: "x".repeat(1001) })).status, 400);
  assert.equal((await appt()).noteLines?.length, 2);
});

await check("someone who may not see appointments cannot add", async () => {
  assert.equal((await call(NOUR, { clinicId: "N1", appointmentId: "a1", action: "add", text: "hi" })).status, 403);
});

await check("another clinic's person is refused; an unknown booking or line is 404", async () => {
  assert.equal((await call(OUTSIDER, { clinicId: "N1", appointmentId: "a1", action: "add", text: "hi" })).status, 403);
  assert.equal((await call(MONA, { clinicId: "N1", appointmentId: "nope", action: "add", text: "hi" })).status, 404);
  const r = await call(MONA, { clinicId: "N1", appointmentId: "a1", action: "edit", lineId: "nope", text: "hi" });
  assert.equal(r.status, 404);
  assert.equal((await r.json()).reason, "notFound");
});

await check("a bad request is refused, not guessed", async () => {
  assert.equal((await call(MONA, { clinicId: "N1", appointmentId: "a1", action: "rewrite", text: "x" })).status, 400);
  assert.equal((await call(MONA, { clinicId: "N1", action: "add", text: "x" })).status, 400);
  assert.equal((await call(MONA, { clinicId: "N1", appointmentId: "a1", action: "edit", text: "x" })).status, 400);
  assert.equal((await call(MONA, { clinicId: "N1", appointmentId: "a/b", action: "add", text: "x" })).status, 400);
});

await check("a General booking (no dentist) tells nobody", async () => {
  await db.doc("clinics/N1/appointments/a2").set({ patientId: "p2", patientName: "Sara", doctor: "General", date: "2026-12-08", time: "11:00 AM", status: "Scheduled" });
  const before = (await bell()).length;
  assert.equal((await call(MONA, { clinicId: "N1", appointmentId: "a2", action: "add", text: "walk-in" })).status, 200);
  await settle();
  assert.equal((await bell()).length, before);
  assert.equal(((await db.doc("clinics/N1/appointments/a2").get()).data() as { notes: string }).notes, "Mona Adel: walk-in");
});

await check("a branch-scoped person cannot write on another branch's booking", async () => {
  await db.doc("clinics/N1/settings/locations").set({ branches: [{ id: "b1", name: "Maadi", rooms: [] }, { id: "b2", name: "Zayed", rooms: [] }] });
  await db.doc("clinics/N1/staff/st-mona").update({ branchIds: ["b1"] });
  await db.doc("clinics/N1/appointments/a3").set({ patientId: "p3", patientName: "Omar", doctor: "Dr Ali", doctorId: "st-ali", branchId: "b2", date: "2026-12-08", time: "12:00 PM", status: "Scheduled" });
  const res = await call(MONA, { clinicId: "N1", appointmentId: "a3", action: "add", text: "hi" });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).reason, "branch_forbidden");
  assert.equal((await db.doc("clinics/N1/appointments/a3").get()).data()?.noteLines, undefined);
  // Her own branch is fine, and an admin may write anywhere.
  await db.doc("clinics/N1/appointments/a3").update({ branchId: "b1" });
  assert.equal((await call(MONA, { clinicId: "N1", appointmentId: "a3", action: "add", text: "hi" })).status, 200);
  await db.doc("clinics/N1/appointments/a3").update({ branchId: "b2" });
  assert.equal((await call(OWNER, { clinicId: "N1", appointmentId: "a3", action: "add", text: "owner here" })).status, 200);
  await db.doc("clinics/N1/staff/st-mona").update({ branchIds: [] });
});

// --- the assistant's own writes are System lines ------------------------------------------------
const { createPendingAppointment, createPendingAppointmentUpdate, resolvePendingAiAction } = await import("../src/lib/aiPendingActions");

await check("an assistant reschedule: the signed lines travel to the new booking, both get a System trace line", async () => {
  const staged = await createPendingAppointmentUpdate({
    clinicId: "N1", appointmentId: "a1", updates: { time: "11:30 AM" }, title: "Move appointment", userId: OWNER, userName: "The Owner", userRole: "Owner",
  });
  assert.ok(staged.ok);
  const done = await resolvePendingAiAction({ clinicId: "N1", actionId: (staged as { preview: { id: string } }).preview.id, decision: "approve", userId: OWNER, userName: "The Owner", userRole: "Owner" });
  assert.ok(done.ok, JSON.stringify(done));
  const old = await appt();
  const last = old.noteLines!.at(-1)!;
  assert.equal(last.kind, "system");
  assert.equal(last.name, "System");
  assert.equal(last.text, "Rescheduled to 2026-12-08 11:30 AM (via assistant).");
  assert.equal(old.noteLines!.length, 3, "the old booking keeps its lines and gains one");
  assert.ok(old.notes.endsWith("Ali Samir: x-ray 36 and 37 first\nRescheduled to 2026-12-08 11:30 AM (via assistant)."));
  const newId = (done as { newAppointmentId?: string }).newAppointmentId!;
  const moved = (await db.doc(`clinics/N1/appointments/${newId}`).get()).data() as { notes: string; noteLines: Line[] };
  assert.deepEqual(moved.noteLines.slice(0, 2), old.noteLines!.slice(0, 2), "the lines travel with the visit, signatures intact");
  assert.equal(moved.noteLines[2].text, "Rescheduled from 2026-12-08 10:00 AM (via assistant).");
  assert.equal(moved.noteLines[2].kind, "system");
});

await check("an assistant reschedule carries the agreed plan jobs (part 9); a booking without them gains no key", async () => {
  const items = [{ planId: "PL", optionId: "A", lineId: "L1", visit: 2, serviceName: "Root canal", teeth: [36], minutes: 60 }];
  await db.doc("clinics/N1/appointments/a5").set({ patientId: "p5", patientName: "Mai", doctor: "Dr Ali", doctorId: "st-ali", date: "2026-12-09", time: "10:00 AM", status: "Scheduled", planItems: items });
  await db.doc("clinics/N1/appointments/a6").set({ patientId: "p6", patientName: "Nada", doctor: "Dr Ali", doctorId: "st-ali", date: "2026-12-09", time: "11:00 AM", status: "Scheduled" });
  const move = async (appointmentId: string) => {
    const staged = await createPendingAppointmentUpdate({
      clinicId: "N1", appointmentId, updates: { time: "04:00 PM" }, title: "Move appointment", userId: OWNER, userName: "The Owner", userRole: "Owner",
    });
    assert.ok(staged.ok);
    const done = await resolvePendingAiAction({ clinicId: "N1", actionId: (staged as { preview: { id: string } }).preview.id, decision: "approve", userId: OWNER, userName: "The Owner", userRole: "Owner" });
    assert.ok(done.ok, JSON.stringify(done));
    return (await db.doc(`clinics/N1/appointments/${(done as { newAppointmentId?: string }).newAppointmentId}`).get()).data() as Record<string, unknown>;
  };
  const withJobs = await move("a5");
  assert.deepEqual(withJobs.planItems, items, "the new booking holds the jobs; the old one (Rescheduled) gives them up");
  const old5 = (await db.doc("clinics/N1/appointments/a5").get()).data() as Record<string, unknown>;
  assert.equal(old5.status, "Rescheduled");
  assert.deepEqual(old5.planItems, items, "the old booking is left as it was");
  const without = await move("a6");
  assert.ok(!("planItems" in without), "an old booking with no jobs: no planItems key on the new one");
});

await check("an assistant booking's note is a System line", async () => {
  const staged = await createPendingAppointment({
    clinicId: "N1", patientId: "p1", patientName: "Hassan Omar", patientPhone: "", date: "2026-12-10", time: "01:00 PM", duration: 30,
    doctor: "Dr Ali", doctorId: "st-ali", treatment: "Consultation", branchId: null, branchName: null, notes: " bring the old x-ray ",
    userId: OWNER, userName: "The Owner", userRole: "Owner",
  });
  assert.ok(staged.ok);
  await db.doc("clinics/N1/patients/p1").set({ name: "Hassan Omar" });
  const done = await resolvePendingAiAction({ clinicId: "N1", actionId: (staged as { preview: { id: string } }).preview.id, decision: "approve", userId: OWNER, userName: "The Owner", userRole: "Owner" });
  assert.ok(done.ok, JSON.stringify(done));
  const made = (await db.doc(`clinics/N1/appointments/${(done as { newAppointmentId?: string }).newAppointmentId}`).get()).data() as { notes: string; noteLines: Line[] };
  assert.equal(made.notes, "bring the old x-ray");
  assert.equal(made.noteLines.length, 1);
  assert.equal(made.noteLines[0].kind, "system");
});

console.log(`\n${passed} passed`);
authServer.close();
process.exit(0);
