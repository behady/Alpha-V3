/**
 * W10, the patient notebook: POST /api/patients/notebook (add) and DELETE (hide), end to end
 * against the Firestore emulator.
 *
 *   npx firebase-tools@13 emulators:exec --only firestore "npm run --silent test:notebook-route"
 *
 * The real route, nothing mocked but the login check (the same tiny lookup server as
 * patientMoneyRoute.test.mts). The story: Dr Rania writes in a patient's notebook; the entry is
 * signed with her name and role from her profile, whatever the request body claims. A note for
 * another clinic's patient, a missing patient or an empty / over-long text writes nothing. Faten at
 * the desk may hide her own entry but not the doctor's; the Owner and an Admin may hide any.
 * Hidden entries are kept (with who hid them), and hiding twice changes nothing.
 */

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-patient-notebook";
const RANIA = "rania-uid";
const FATEN = "faten-uid";
const ADMIN = "admin-uid";
const OWNER = "owner-uid";
const OUTSIDER = "outsider-uid";
const LAPSED = "lapsed-uid";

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
const route = await import("../src/app/api/patients/notebook/route");

const db = adminDb();
const notebook = (clinicId: string) => db.collection(`clinics/${clinicId}/patient_notebook`);

// --- seed -----------------------------------------------------------------------------------
for (const d of (await db.collection("deleted_records").where("clinicId", "==", "C1").get()).docs) await db.recursiveDelete(d.ref);
for (const c of ["C1", "C2", "C3"]) await db.recursiveDelete(db.doc(`clinics/${c}`));
await db.doc("clinics/C1").set({ status: "Active", ownerId: OWNER, name: "C1" });
await db.doc("clinics/C2").set({ status: "Active", ownerId: "owner-2", name: "C2" });
await db.doc("clinics/C3").set({ status: "Expired", ownerId: "owner-3", name: "C3" });
await db.doc(`users/${RANIA}`).set({ name: "Dr. Rania", clinicRoles: { C1: "Dentist" }, clinicPermissions: { C1: ["clinical.edit"] } });
await db.doc(`users/${FATEN}`).set({ name: "Faten", clinicRoles: { C1: "Receptionist" }, clinicPermissions: { C1: [] } });
await db.doc(`users/${ADMIN}`).set({ name: "Admin Ahmed", clinicRoles: { C1: "Admin" } });
await db.doc(`users/${OWNER}`).set({ name: "Owner Omar", clinicRoles: { C1: "Owner" } });
await db.doc(`users/${OUTSIDER}`).set({ name: "Dr. Other", clinicRoles: { C2: "Admin" } });
await db.doc(`users/${LAPSED}`).set({ name: "Dr. Lapsed", clinicRoles: { C3: "Dentist" } });

await db.doc("clinics/C1/patients/p1").set({ name: "patient one" });
await db.doc("clinics/C2/patients/p9").set({ name: "C2 patient" });
await db.doc("clinics/C3/patients/p3").set({ name: "C3 patient" });

type Json = Record<string, any>;
async function call(method: "POST" | "DELETE", as: string | null, body: unknown): Promise<{ status: number; json: Json }> {
  const handler = method === "POST" ? route.POST : route.DELETE;
  const res = await handler(
    new Request("http://localhost/api/patients/notebook", {
      method,
      headers: { ...(as ? { authorization: `Bearer ${idToken(as)}` } : {}), "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, json: (await res.json()) as Json };
}
const add = (as: string | null, body: Json) => call("POST", as, body);
const hide = (as: string | null, body: Json) => call("DELETE", as, body);
const entriesOf = async (clinicId: string) => (await notebook(clinicId).get()).docs.map((d) => ({ id: d.id, ...d.data() }) as Json);

let passed = 0;
const check = async (name: string, fn: () => Promise<void> | void) => {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

// --- add ------------------------------------------------------------------------------------
let raniaEntry = "";
await check("a dentist adds an entry: trimmed, signed by the server, timestamped", async () => {
  const { status, json } = await add(RANIA, { clinicId: "C1", patientId: "p1", text: "  Allergic to penicillin  " });
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.ok, true);
  assert.equal(typeof json.id, "string");
  raniaEntry = json.id;
  const d = (await notebook("C1").doc(raniaEntry).get()).data()!;
  assert.equal(d.patientId, "p1");
  assert.equal(d.text, "Allergic to penicillin");
  assert.equal(d.uid, RANIA);
  assert.equal(d.name, "Dr. Rania");
  assert.equal(d.role, "Dentist");
  assert.ok(d.at instanceof Timestamp, "at is a server timestamp");
  assert.deepEqual(Object.keys(d).sort(), ["at", "name", "patientId", "role", "text", "uid"], "no branchId, no hidden fields, nothing undefined");
});

await check("a forged uid / name / role in the body is ignored", async () => {
  const { status, json } = await add(FATEN, { clinicId: "C1", patientId: "p1", text: "Prefers evening visits", uid: OWNER, name: "Owner Omar", role: "Owner", at: 1 });
  assert.equal(status, 200, JSON.stringify(json));
  const d = (await notebook("C1").doc(json.id).get()).data()!;
  assert.equal(d.uid, FATEN);
  assert.equal(d.name, "Faten");
  assert.equal(d.role, "Receptionist");
  assert.ok(d.at instanceof Timestamp);
});

await check("Arabic text is stored exactly; a branch id is kept when sent", async () => {
  const text = "المريض عنده حساسية من البنسلين — يُبلغ الطبيب قبل أي علاج";
  const { status, json } = await add(RANIA, { clinicId: "C1", patientId: "p1", text, branchId: "b1" });
  assert.equal(status, 200, JSON.stringify(json));
  const d = (await notebook("C1").doc(json.id).get()).data()!;
  assert.equal(d.text, text);
  assert.equal(d.branchId, "b1");
});

await check("2000 characters are accepted; 2001 are refused with nothing written", async () => {
  const before = (await entriesOf("C1")).length;
  const ok = await add(RANIA, { clinicId: "C1", patientId: "p1", text: "ض".repeat(2000) });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const long = await add(RANIA, { clinicId: "C1", patientId: "p1", text: "x".repeat(2001) });
  assert.equal(long.status, 400);
  assert.equal(long.json.reason, "tooLong");
  assert.equal((await entriesOf("C1")).length, before + 1);
});

await check("empty, whitespace-only or missing text is refused", async () => {
  const before = (await entriesOf("C1")).length;
  for (const text of ["", "   \n\t  ", undefined, 42]) {
    const { status, json } = await add(RANIA, { clinicId: "C1", patientId: "p1", ...(text === undefined ? {} : { text }) });
    assert.equal(status, 400, `text ${JSON.stringify(text)}`);
    assert.equal(json.reason, "empty");
  }
  assert.equal((await entriesOf("C1")).length, before);
});

await check("a missing patient, or another clinic's patient named under this clinic, is 404", async () => {
  const before = (await entriesOf("C1")).length;
  const missing = await add(RANIA, { clinicId: "C1", patientId: "nobody", text: "hello" });
  assert.equal(missing.status, 404);
  assert.equal(missing.json.reason, "notFound");
  const foreign = await add(RANIA, { clinicId: "C1", patientId: "p9", text: "hello" });
  assert.equal(foreign.status, 404);
  assert.equal((await entriesOf("C1")).length, before);
  assert.equal((await entriesOf("C2")).length, 0, "nothing written in the other clinic either");
});

await check("someone with no role at the clinic is refused; no login is 401; bad ids are 400", async () => {
  const outsider = await add(OUTSIDER, { clinicId: "C1", patientId: "p1", text: "hello" });
  assert.equal(outsider.status, 403);
  const noLogin = await add(null, { clinicId: "C1", patientId: "p1", text: "hello" });
  assert.equal(noLogin.status, 401);
  const noPatient = await add(RANIA, { clinicId: "C1", text: "hello" });
  assert.equal(noPatient.status, 400);
  const slash = await add(RANIA, { clinicId: "C1", patientId: "p1/x", text: "hello" });
  assert.equal(slash.status, 400);
  const noClinic = await add(RANIA, { patientId: "p1", text: "hello" });
  assert.equal(noClinic.status, 400);
});

await check("a lapsed clinic cannot add (records stay readable, new entries paused)", async () => {
  const { status } = await add(LAPSED, { clinicId: "C3", patientId: "p3", text: "hello" });
  assert.equal(status, 403);
  assert.equal((await entriesOf("C3")).length, 0);
});

// --- hide -----------------------------------------------------------------------------------
let fatenEntry = "";
await check("the desk may not hide the doctor's entry", async () => {
  const mine = await add(FATEN, { clinicId: "C1", patientId: "p1", text: "Called, will come Sunday" });
  fatenEntry = mine.json.id;
  const { status, json } = await hide(FATEN, { clinicId: "C1", entryId: raniaEntry });
  assert.equal(status, 403);
  assert.equal(json.reason, "notYours");
  const d = (await notebook("C1").doc(raniaEntry).get()).data()!;
  assert.equal(d.hiddenAt, undefined, "still shown");
});

await check("the writer hides her own entry: kept, with when and who", async () => {
  const { status, json } = await hide(FATEN, { clinicId: "C1", entryId: fatenEntry });
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.ok, true);
  const d = (await notebook("C1").doc(fatenEntry).get()).data()!;
  assert.ok(d.hiddenAt instanceof Timestamp);
  assert.equal(d.hiddenByName, "Faten");
  assert.equal(d.hiddenBy, FATEN);
  assert.equal(d.text, "Called, will come Sunday", "the text is kept for the record");
});

await check("hiding twice changes nothing", async () => {
  const first = (await notebook("C1").doc(fatenEntry).get()).data()!;
  const { status, json } = await hide(ADMIN, { clinicId: "C1", entryId: fatenEntry });
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.alreadyHidden, true);
  const again = (await notebook("C1").doc(fatenEntry).get()).data()!;
  assert.equal(again.hiddenByName, "Faten");
  assert.ok(again.hiddenAt.isEqual(first.hiddenAt));
});

await check("an Admin and the Owner may hide anyone's entry", async () => {
  const a = await hide(ADMIN, { clinicId: "C1", entryId: raniaEntry });
  assert.equal(a.status, 200, JSON.stringify(a.json));
  assert.equal((await notebook("C1").doc(raniaEntry).get()).data()!.hiddenByName, "Admin Ahmed");
  const other = await add(RANIA, { clinicId: "C1", patientId: "p1", text: "Needs premedication" });
  const o = await hide(OWNER, { clinicId: "C1", entryId: other.json.id });
  assert.equal(o.status, 200, JSON.stringify(o.json));
  assert.equal((await notebook("C1").doc(other.json.id).get()).data()!.hiddenByName, "Owner Omar");
});

await check("a missing entry, another clinic's admin, or another clinic's entry: refused", async () => {
  const missing = await hide(ADMIN, { clinicId: "C1", entryId: "nope" });
  assert.equal(missing.status, 404);
  const fresh = await add(RANIA, { clinicId: "C1", patientId: "p1", text: "Keep" });
  const outsider = await hide(OUTSIDER, { clinicId: "C1", entryId: fresh.json.id });
  assert.equal(outsider.status, 403);
  const crossed = await hide(OUTSIDER, { clinicId: "C2", entryId: fresh.json.id });
  assert.equal(crossed.status, 404, "C2's admin naming his own clinic does not reach C1's entry");
  assert.equal((await notebook("C1").doc(fresh.json.id).get()).data()!.hiddenAt, undefined);
  const noId = await hide(ADMIN, { clinicId: "C1" });
  assert.equal(noId.status, 400);
});

// --- the patient goes to the recycle bin, and comes back (Review Focus 4) ----------------------
const { liveEntryId } = await import("../src/lib/server/recycleBinStore");
const deleteRoute = await import("../src/app/api/records/delete/route");
const restoreRoute = await import("../src/app/api/records/restore/route");
const purgeRoute = await import("../src/app/api/records/purge/route");
const bin = db.collection("deleted_records");
async function binCall(handler: (r: Request) => Promise<Response>, body: Json): Promise<{ status: number; json: Json }> {
  const res = await handler(
    new Request("http://localhost/api/records", {
      method: "POST",
      headers: { authorization: `Bearer ${idToken(ADMIN)}`, "content-type": "application/json" },
      body: JSON.stringify({ clinicId: "C1", ...body }),
    }),
  );
  return { status: res.status, json: (await res.json()) as Json };
}
const deletePatient = (id: string) => binCall(deleteRoute.POST, { acknowledgeOrphans: true, items: [{ collection: "patients", documentId: id }] });
const liveFor = async (patientId: string) => (await notebook("C1").where("patientId", "==", patientId).get()).docs;

await check("a deleted patient's notebook goes to the bin with them, hidden entries too", async () => {
  await db.doc("clinics/C1/patients/p5").set({ name: "Binned Patient" });
  await db.doc("clinics/C1/patients/p6").set({ name: "Other Patient" });
  const a = await add(RANIA, { clinicId: "C1", patientId: "p5", text: "First" });
  const b = await add(FATEN, { clinicId: "C1", patientId: "p5", text: "Second" });
  await hide(FATEN, { clinicId: "C1", entryId: b.json.id });
  await add(RANIA, { clinicId: "C1", patientId: "p6", text: "Not this patient" });

  const asked = await binCall(deleteRoute.POST, { items: [{ collection: "patients", documentId: "p5" }] });
  assert.equal(asked.status, 409, JSON.stringify(asked.json));
  assert.equal(asked.json.counts?.patient_notebook, 2, "the confirm prompt counts the notebook");

  const { status, json } = await deletePatient("p5");
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.results?.[0]?.status, "deleted", JSON.stringify(json));
  assert.equal((await liveFor("p5")).length, 0, "no notebook entry left live");
  assert.equal((await liveFor("p6")).length, 1, "another patient's notebook is untouched");
  const children = await bin.where("cascadeOf", "==", liveEntryId("C1", "patients", "p5")).get();
  const ids = children.docs.filter((d) => d.data().collection === "patient_notebook").map((d) => d.data().documentId).sort();
  assert.deepEqual(ids, [a.json.id, b.json.id].sort());

  const back = await binCall(restoreRoute.POST, { entryId: liveEntryId("C1", "patients", "p5") });
  assert.equal(back.status, 200, JSON.stringify(back.json));
  const restored = Object.fromEntries((await liveFor("p5")).map((d) => [d.id, d.data()]));
  assert.equal(restored[a.json.id]?.text, "First");
  assert.equal(restored[a.json.id]?.name, "Dr. Rania");
  assert.equal(restored[a.json.id]?.hiddenAt, undefined, "a shown entry comes back shown");
  assert.equal(restored[b.json.id]?.hiddenByName, "Faten", "a hidden entry comes back hidden");
  assert.ok(restored[b.json.id]?.hiddenAt, "with its hide time");
});

await check("a permanent delete takes the notebook with it", async () => {
  const del = await deletePatient("p5");
  assert.equal(del.json.results?.[0]?.status, "deleted", JSON.stringify(del.json));
  const gone = await binCall(purgeRoute.POST, { entryId: liveEntryId("C1", "patients", "p5") });
  assert.equal(gone.status, 200, JSON.stringify(gone.json));
  assert.equal((await liveFor("p5")).length, 0);
  const children = await bin.where("cascadeOf", "==", liveEntryId("C1", "patients", "p5")).get();
  assert.equal(children.docs.filter((d) => d.data().collection === "patient_notebook" && d.data().status === "deleted").length, 0, "nothing left to restore");
});

for (const d of (await bin.where("clinicId", "==", "C1").get()).docs) await db.recursiveDelete(d.ref);
for (const c of ["C1", "C2", "C3"]) await db.recursiveDelete(db.doc(`clinics/${c}`));
authServer.close();
console.log(`\npatientNotebookRoute: ${passed} passed`);
process.exit(0);
