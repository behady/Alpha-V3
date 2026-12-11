/**
 * The ortho clinical route (`/api/ortho/clinical`): the diagnosis sheet (`ortho_files`) and the
 * visit records (`ortho_visits`), through the real route handler, against the Firestore emulator.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npm run test:ortho-clinical-route
 *
 * Same harness as orthoRoute.test.mts: only the login check is stood in for.
 */

import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-ortho-clinical-route";
const CLINIC = "OCC1";
const OFF_CLINIC = "OCC2";
const OWNER = "occ-owner";
const ADMIN = "occ-admin";
const DENT1 = "occ-dent1";
const DENT2 = "occ-dent2";
const ASSIST = "occ-assist";
const ASSIST2 = "occ-assist2";
const UNLINKED_EMAIL = "unlinked.dentist@example.test";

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
// This project's own Storage bucket: a photo link must point into it.
const BUCKET = `${PROJECT}.appspot.com`;
process.env.FIREBASE_STORAGE_BUCKET = BUCKET;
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
const route = await import("../src/app/api/ortho/clinical/route");
const { cleanOrthoFileInput } = await import("../src/lib/ortho/clinical");

const db = adminDb();
const clinic = db.collection("clinics").doc(CLINIC);
const offClinic = db.collection("clinics").doc(OFF_CLINIC);
const files = clinic.collection("ortho_files");
const visits = clinic.collection("ortho_visits");

let passed = 0;
let failed = 0;
function check(label: string, condition: boolean, detail: unknown = "") {
  if (condition) {
    console.log(`  ok    ${label}`);
    passed += 1;
  } else {
    console.log(`  FAIL  ${label}${detail !== "" ? ` — ${JSON.stringify(detail)}` : ""}`);
    failed += 1;
  }
}

type Json = Record<string, any>;
async function call(uid: string, action: string, body: Json = {}, clinicId = CLINIC) {
  const res = await route.POST(
    new Request("http://localhost/api/ortho/clinical", {
      method: "POST",
      headers: { authorization: `Bearer ${idToken(uid)}`, "content-type": "application/json" },
      body: JSON.stringify({ clinicId, action, ...body }),
    }),
  );
  return { status: res.status, json: (await res.json()) as Json };
}
const fileOf = async (patientId: string) => (await files.doc(patientId).get()).data() as Json | undefined;
const visitOf = async (id: string) => (await visits.doc(id).get()).data() as Json | undefined;

/** A Firebase download link for `path`, the way getDownloadURL returns it. */
const urlFor = (path: string, bucket = BUCKET) => `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(path)}?alt=media&token=t`;
const photo = (path: string) => ({ url: urlFor(path), path });

/** Collects every key anywhere in a stored value. */
function walk(v: unknown, keys: Set<string>): void {
  if (Array.isArray(v)) v.forEach((x) => walk(x, keys));
  else if (v && typeof v === "object" && typeof (v as { toDate?: unknown }).toDate !== "function") {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      keys.add(k);
      walk(x, keys);
    }
  }
}

for (const c of [clinic, offClinic]) await db.recursiveDelete(c);
await clinic.set({ name: "Ortho Clinical Test", status: "Active", subscriptionTier: "Premium", features: { orthoPlans: true } });
await offClinic.set({ name: "Ortho Off", status: "Active", subscriptionTier: "Premium" });
await db.collection("users").doc(OWNER).set({ name: "Owner Tester", clinicRoles: { [CLINIC]: "Owner", [OFF_CLINIC]: "Owner" } });
await db.collection("users").doc(ADMIN).set({ name: "Admin Tester", clinicRoles: { [CLINIC]: "Admin" } });
for (const [uid, name] of [[DENT1, "Dr One"], [DENT2, "Dr Two"]]) {
  await db.collection("users").doc(uid).set({ name, clinicRoles: { [CLINIC]: "Dentist" }, clinicPermissions: { [CLINIC]: ["clinical.edit"] } });
}
await db.collection("users").doc(ASSIST).set({ name: "Assistant Tester", clinicRoles: { [CLINIC]: "Assistant" }, clinicPermissions: { [CLINIC]: ["clinical.edit"] } });
await clinic.collection("staff").doc("s-dent1").set({ name: "Dr One", role: "Dentist", uid: DENT1 });
await clinic.collection("staff").doc("s-dent2").set({ name: "Dr Two", role: "Dentist", uid: DENT2 });
await clinic.collection("staff").doc("s-assist").set({ name: "Assistant Tester", role: "Assistant", uid: ASSIST });
await clinic.collection("staff").doc("s-dent3").set({ name: "Dr Three", role: "Dentist" });
// An invited dentist who has never signed in: no uid on the row, only an email.
await clinic.collection("staff").doc("s-unlinked").set({ name: "Dr Unlinked", role: "Dentist", email: UNLINKED_EMAIL });
// An assistant with no staff row who has set their own users doc email to that dentist's.
await db.collection("users").doc(ASSIST2).set({ name: "Assistant Two", email: UNLINKED_EMAIL, clinicRoles: { [CLINIC]: "Assistant" }, clinicPermissions: { [CLINIC]: ["clinical.edit"] } });
await clinic.collection("patients").doc("P1").set({ name: "Ortho Patient" });
await clinic.collection("patients").doc("P2").set({ name: "Second Patient" });
await offClinic.collection("patients").doc("PX").set({ name: "Other Clinic Patient" });
await offClinic.collection("patients").doc("P1").set({ name: "Off Patient" });
await clinic.collection("ortho_plans").doc("old-case").set({ patientId: "P1", status: "finished" });
await clinic.collection("ortho_plans").doc("live-case").set({ patientId: "P1", status: "active" });
await clinic.collection("appointments").doc("A-emerg").set({ patientId: "P1", date: "2026-12-10", orthoEmergency: true, visitType: "ortho" });
await clinic.collection("appointments").doc("A-plain").set({ patientId: "P1", date: "2026-12-11", visitType: "ortho" });
await clinic.collection("appointments").doc("A-gone").set({ patientId: "P1", date: "2026-12-12", visitType: "ortho" });
await clinic.collection("appointments").doc("A-p2").set({ patientId: "P2", date: "2026-12-13", visitType: "ortho" });
await clinic.collection("appointments").doc("A-twice").set({ patientId: "P1", date: "2026-12-14", visitType: "ortho" });

const RAW_FILE = {
  findings: { chiefComplaint: "Crowded front teeth", molarRight: "class_2", overjetMm: "6", evil: "x" },
  ceph: { sna: 82.04, snb: "78", anb: 4, impa: 999, junk: 1 },
  problemList: "  Crowding  ",
  plan: "Non-extraction, fixed",
  extraction: "non_extraction",
  appliance: "fixed",
  expectedMonths: "18",
  stage: "records",
  currentTray: "",
  hack: "should not be stored",
  photos: [{ url: "https://evil.example/x.jpg", path: "x" }],
};
const VISIT = { date: "2026-12-10", done: ["wire_change", "bogus"], wireUpper: "0.016 NiTi", note: "Fine", zzz: "unknown" };

console.log("the switch is off");
{
  const r = await call(OWNER, "save-file", { patientId: "P1", file: RAW_FILE }, OFF_CLINIC);
  check("save-file in a clinic without orthoPlans is a 403 MODULE_OFF", r.status === 403 && r.json.reason === "MODULE_OFF", r);
  const v = await call(OWNER, "save-visit", { patientId: "P1", visit: VISIT }, OFF_CLINIC);
  check("save-visit there is a 403 MODULE_OFF too", v.status === 403 && v.json.reason === "MODULE_OFF", v);
  check("nothing was written there", (await offClinic.collection("ortho_files").get()).empty && (await offClinic.collection("ortho_visits").get()).empty);
}

console.log("who may write");
{
  const r = await call(ASSIST, "save-file", { patientId: "P1", file: RAW_FILE });
  check("an assistant with clinical.edit is a 403 NOT_A_DENTIST", r.status === 403 && r.json.reason === "NOT_A_DENTIST", r);
  const v = await call(ASSIST, "save-visit", { patientId: "P1", visit: VISIT, doctorId: "s-dent1" });
  check("and cannot save a visit either", v.status === 403 && v.json.reason === "NOT_A_DENTIST", v);
  const byEmail = await call(ASSIST2, "save-file", { patientId: "P1", file: RAW_FILE });
  check("an assistant whose own email matches an unlinked dentist row is a 403 NOT_A_DENTIST", byEmail.status === 403 && byEmail.json.reason === "NOT_A_DENTIST", byEmail);
  const unlinked = (await clinic.collection("staff").doc("s-unlinked").get()).data();
  check("  and that dentist row was not linked to them (no uid written)", !!unlinked && !("uid" in unlinked), unlinked);
  check("nothing was written", (await files.get()).empty && (await visits.get()).empty);
  const unknown = await call(DENT1, "nope", {});
  check("an unknown action is a 400", unknown.status === 400, unknown);
}

console.log("the diagnosis sheet");
{
  const r = await call(DENT1, "save-file", { patientId: "P1", file: RAW_FILE });
  check("a dentist saving the sheet is a 200", r.status === 200 && r.json.ok === true, r);
  const doc = await fileOf("P1");
  const cleaned = cleanOrthoFileInput(RAW_FILE) as Json;
  const same = Object.keys(cleaned).every((k) => JSON.stringify(doc?.[k]) === JSON.stringify(cleaned[k]));
  check("read back, every field equals the cleaned input", same, { doc, cleaned });
  check("patientName comes from the patient doc", doc?.patientName === "Ortho Patient" && doc?.patientId === "P1", doc);
  check("it starts with no photos (the sent photos are ignored)", Array.isArray(doc?.photos) && doc.photos.length === 0, doc?.photos);
  check("no doctor was sent, so none is stored", !("doctorId" in (doc || {})) && !("doctorName" in (doc || {})), doc);
  check("it records who made it and when", doc?.createdBy === DENT1 && doc?.createdByName === "Dr One" && !!doc?.createdAt && doc?.updatedBy === DENT1 && doc?.updatedByName === "Dr One" && !!doc?.updatedAt, doc);

  // Photos on the sheet, then a second save must keep them.
  const p = await call(DENT1, "add-photos", { target: "file", patientId: "P1", photos: [photo(`clinics/${CLINIC}/ortho_files/P1/a.jpg`)] });
  check("a photo in the patient's own folder is accepted", p.status === 200 && (await fileOf("P1"))?.photos?.length === 1, p);
  const again = await call(DENT2, "save-file", { patientId: "P1", file: { ...RAW_FILE, plan: "Extraction of 4s", extraction: "extraction" }, doctorId: "s-dent3" });
  const doc2 = await fileOf("P1");
  check("a second save is a 200", again.status === 200, again);
  check("a second save keeps the photos", doc2?.photos?.length === 1 && doc2.photos[0].path === `clinics/${CLINIC}/ortho_files/P1/a.jpg`, doc2?.photos);
  check("a second save changes the fields and keeps createdByName", doc2?.plan === "Extraction of 4s" && doc2?.createdByName === "Dr One" && doc2?.updatedByName === "Dr Two", doc2);
  check("a valid dentist id stores the doctor", doc2?.doctorId === "s-dent3" && doc2?.doctorName === "Dr Three", doc2);
  const badDoc = await call(DENT1, "save-file", { patientId: "P1", file: RAW_FILE, doctorId: "s-assist" });
  check("a doctorId that is not a dentist is a 400", badDoc.status === 400, badDoc);
  check("and the sheet is unchanged", (await fileOf("P1"))?.plan === "Extraction of 4s");

  const nobody = await call(DENT1, "save-file", { patientId: "NOPE", file: RAW_FILE });
  check("an unknown patient is a 404", nobody.status === 404, nobody);
  const other = await call(DENT1, "save-file", { patientId: "PX", file: RAW_FILE });
  check("a patient of another clinic is a 404", other.status === 404, other);
  check("neither wrote a sheet", !(await fileOf("NOPE")) && !(await fileOf("PX")));

  const stage = await call(DENT1, "set-stage", { patientId: "P1", stage: "active", currentTray: 3 });
  const doc3 = await fileOf("P1");
  check("set-stage is a 200 and changes only stage and tray", stage.status === 200 && doc3?.stage === "active" && doc3?.currentTray === 3 && doc3?.plan === "Extraction of 4s" && doc3?.photos?.length === 1, [stage, doc3]);
  const badStage = await call(DENT1, "set-stage", { patientId: "P1", stage: "flying" });
  check("an unknown stage is a 400", badStage.status === 400 && (await fileOf("P1"))?.stage === "active", badStage);
  const resave = await call(DENT1, "save-file", { patientId: "P1", file: { ...RAW_FILE, stage: "records", currentTray: 7 } });
  const doc4 = await fileOf("P1");
  check("save-file never changes the stage or the tray (set-stage owns them)", resave.status === 200 && doc4?.stage === "active" && doc4?.currentTray === 3, [resave, doc4?.stage, doc4?.currentTray]);
  const first = await call(DENT1, "save-file", { patientId: "P2", file: { ...RAW_FILE, stage: "active", currentTray: 5 } });
  const docP2 = await fileOf("P2");
  check("a first save-file starts at stage records with no tray, whatever it sends", first.status === 200 && docP2?.stage === "records" && docP2?.currentTray === null, docP2);
  const expectedKeys = ["patientId", "patientName", ...Object.keys(cleanOrthoFileInput(RAW_FILE) as Json), "photos", "createdAt", "createdBy", "createdByName", "updatedAt", "updatedBy", "updatedByName"].sort();
  check("the first sheet's keys are exactly the cleaned fields plus the server's", JSON.stringify(Object.keys(docP2 || {}).sort()) === JSON.stringify([...new Set(expectedKeys)]), [Object.keys(docP2 || {}).sort(), expectedKeys]);

  const badIds = [".", "..", "__x__", "a".repeat(201), "  "];
  for (const id of badIds) {
    const res = await call(DENT1, "save-file", { patientId: id, file: RAW_FILE });
    check(`patientId ${JSON.stringify(id.length > 20 ? `${id.slice(0, 5)}…(${id.length})` : id)} is a 400`, res.status === 400, res);
  }
  const badVisit = await call(ADMIN, "remove-visit", { visitId: "__bad__" });
  check("a visitId like __bad__ is a 400", badVisit.status === 400, badVisit);
}

console.log("visit records");
let visitId = "";
{
  const r = await call(DENT1, "save-visit", { patientId: "P1", visit: VISIT });
  check("a dentist creating a visit is a 200 with an id", r.status === 200 && r.json.ok === true && typeof r.json.visitId === "string" && !!r.json.visitId, r);
  visitId = r.json.visitId;
  const v = await visitOf(visitId);
  check("the visit is for the patient, on its date", v?.patientId === "P1" && v?.date === "2026-12-10", v);
  check("its doctor is the caller", v?.doctorId === "s-dent1" && v?.doctorName === "Dr One", v);
  check("its case is the patient's active ortho plan", v?.caseId === "live-case", v?.caseId);
  check("unknown work ids are dropped", JSON.stringify(v?.done) === JSON.stringify(["wire_change"]), v?.done);
  check("it is not removed, has no photos, and is not an emergency", v?.removed === false && Array.isArray(v?.photos) && v.photos.length === 0 && v?.emergency === false, v);
  check("it records who made it", v?.createdBy === DENT1 && v?.createdByName === "Dr One" && !!v?.createdAt && v?.updatedByName === "Dr One", v);

  const noCase = await call(DENT1, "save-visit", { patientId: "P2", visit: VISIT });
  check("a patient with no active plan gets caseId \"\"", noCase.status === 200 && (await visitOf(noCase.json.visitId))?.caseId === "", noCase);

  const empty = await call(DENT1, "save-visit", { patientId: "P1", visit: { date: "2026-12-10" } });
  check("an empty visit is a 400", empty.status === 400, empty);

  const upd = await call(DENT2, "save-visit", { patientId: "P1", visitId, visit: { ...VISIT, note: "Changed by two" } });
  const v2 = await visitOf(visitId);
  check("an update by another dentist is a 200", upd.status === 200 && upd.json.visitId === visitId, upd);
  check("it keeps createdByName and the doctor, and changes updatedByName", v2?.note === "Changed by two" && v2?.createdByName === "Dr One" && v2?.doctorId === "s-dent1" && v2?.updatedByName === "Dr Two", v2);

  const wrongPatient = await call(DENT1, "save-visit", { patientId: "P2", visitId, visit: VISIT });
  check("updating a visit under another patient is a 400", wrongPatient.status === 400 && (await visitOf(visitId))?.patientId === "P1", wrongPatient);

  const ownerNoDoctor = await call(OWNER, "save-visit", { patientId: "P1", visit: VISIT });
  check("the Owner (not a dentist) must name the dentist: 400 without one", ownerNoDoctor.status === 400, ownerNoDoctor);
  const ownerNotDentist = await call(OWNER, "save-visit", { patientId: "P1", visit: VISIT, doctorId: "s-assist" });
  check("and a 400 when the named person is not a dentist", ownerNotDentist.status === 400, ownerNotDentist);
  const ownerOk = await call(OWNER, "save-visit", { patientId: "P1", visit: VISIT, doctorId: "s-dent3" });
  check("with a dentist named, the Owner's visit carries that dentist", ownerOk.status === 200 && (await visitOf(ownerOk.json.visitId))?.doctorId === "s-dent3", ownerOk);

  const emerg = await call(DENT1, "save-visit", { patientId: "P1", visit: { ...VISIT, emergency: false }, appointmentId: "A-emerg" });
  const ve = await visitOf(emerg.json.visitId);
  check("a visit from an orthoEmergency appointment stores emergency: true", emerg.status === 200 && ve?.emergency === true && ve?.appointmentId === "A-emerg", [emerg, ve]);
  const plain = await call(DENT1, "save-visit", { patientId: "P1", visit: VISIT, appointmentId: "A-plain" });
  check("a plain ortho appointment leaves emergency false", plain.status === 200 && (await visitOf(plain.json.visitId))?.emergency === false, plain);

  const linked = await call(DENT1, "save-visit", { patientId: "P1", visit: VISIT, appointmentId: "A-gone" });
  await clinic.collection("appointments").doc("A-gone").delete();
  const afterGone = await call(DENT1, "save-visit", { patientId: "P1", visitId: linked.json.visitId, visit: { ...VISIT, note: "Edited after the appointment went" }, appointmentId: "A-emerg" });
  const vg = await visitOf(linked.json.visitId);
  check("a visit whose appointment was deleted can still be edited", linked.status === 200 && afterGone.status === 200 && vg?.note === "Edited after the appointment went", afterGone);
  check("  and the update keeps the stored appointment (the sent one is ignored)", vg?.appointmentId === "A-gone" && vg?.emergency === false, vg);
  const emergEdit = await call(DENT1, "save-visit", { patientId: "P1", visitId: emerg.json.visitId, visit: { ...VISIT, emergency: false } });
  check("an update takes emergency from the input", emergEdit.status === 200 && (await visitOf(emerg.json.visitId))?.emergency === false, emergEdit);

  // The appointment is always checked, also when the form already says emergency.
  const countBefore = (await visits.get()).size;
  const otherPatientsAppt = await call(DENT1, "save-visit", { patientId: "P1", visit: { ...VISIT, emergency: true }, appointmentId: "A-p2" });
  check("an emergency visit on another patient's appointment is a 400", otherPatientsAppt.status === 400, otherPatientsAppt);
  const missingAppt = await call(DENT1, "save-visit", { patientId: "P1", visit: { ...VISIT, emergency: true }, appointmentId: "no-such-appt" });
  check("an emergency visit on an appointment that does not exist is a 400", missingAppt.status === 400, missingAppt);
  check("  and neither wrote a visit", (await visits.get()).size === countBefore);

  // One record per appointment.
  const plainAgain = await call(DENT2, "save-visit", { patientId: "P1", visit: { ...VISIT, note: "Second save, same appointment" }, appointmentId: "A-plain" });
  const plainLive = (await visits.where("appointmentId", "==", "A-plain").get()).docs.filter((d) => d.data().removed !== true);
  check("a second save for the same appointment returns the same visit", plainAgain.status === 200 && plainAgain.json.visitId === plain.json.visitId, [plainAgain, plain.json.visitId]);
  check("  and the appointment still has one live visit, holding the new text", plainLive.length === 1 && plainLive[0].data().note === "Second save, same appointment", plainLive.map((d) => d.data().note));
  check("  its maker and doctor stay as they were", plainLive[0]?.data().createdBy === DENT1 && plainLive[0]?.data().doctorId === "s-dent1" && plainLive[0]?.data().updatedByName === "Dr Two", plainLive[0]?.data());

  const both = await Promise.all([
    call(DENT1, "save-visit", { patientId: "P1", visit: { ...VISIT, note: "Screen one" }, appointmentId: "A-twice" }),
    call(DENT2, "save-visit", { patientId: "P1", visit: { ...VISIT, note: "Screen two" }, appointmentId: "A-twice" }),
  ]);
  const twiceLive = (await visits.where("appointmentId", "==", "A-twice").get()).docs.filter((d) => d.data().removed !== true);
  check("two saves at once for one appointment make one visit", both.every((b) => b.status === 200) && twiceLive.length === 1 && both[0].json.visitId === both[1].json.visitId, [both, twiceLive.length]);

  const removed = await call(ADMIN, "remove-visit", { visitId: plain.json.visitId });
  const afterRemoved = await call(DENT1, "save-visit", { patientId: "P1", visit: VISIT, appointmentId: "A-plain" });
  check("once that visit is removed, a new save makes a new visit", removed.status === 200 && afterRemoved.status === 200 && afterRemoved.json.visitId !== plain.json.visitId, afterRemoved);
}

console.log("removing a visit");
{
  const before = (await visitOf(visitId))?.removed;
  const byDentist = await call(DENT1, "remove-visit", { visitId });
  check("a dentist removing a visit is a 403", byDentist.status === 403 && before === false && (await visitOf(visitId))?.removed === false, byDentist);
  const byAdmin = await call(ADMIN, "remove-visit", { visitId });
  const v = await visitOf(visitId);
  check("an Admin removing a visit is a 200", byAdmin.status === 200 && byAdmin.json.ok === true, byAdmin);
  check("it is marked removed with who and when, not deleted", v?.removed === true && v?.removedBy === ADMIN && !!v?.removedAt && v?.note === "Changed by two", v);
  const upd = await call(DENT1, "save-visit", { patientId: "P1", visitId, visit: { ...VISIT, note: "After removal" } });
  check("updating a removed visit is a 400", upd.status === 400 && (await visitOf(visitId))?.note === "Changed by two", upd);
  const again = await call(OWNER, "remove-visit", { visitId });
  const v2 = await visitOf(visitId);
  check("removing it again is ok and keeps who removed it and when", again.status === 200 && again.json.ok === true && v2?.removedBy === ADMIN && v2?.removedAt?.isEqual?.(v?.removedAt) === true, [again, v2?.removedBy]);
  const missing = await call(ADMIN, "remove-visit", { visitId: "no-such-visit" });
  check("removing a visit that does not exist is a 404", missing.status === 404, missing);
}

console.log("visit photos");
{
  const r = await call(DENT1, "save-visit", { patientId: "P1", visit: VISIT });
  const id = r.json.visitId as string;
  const folder = `clinics/${CLINIC}/ortho_visits/${id}/`;
  const refused = async (label: string, photos: Json[]) => {
    const res = await call(DENT1, "add-photos", { target: "visit", patientId: "P1", visitId: id, photos });
    check(`${label} is a 400`, res.status === 400, res);
    check("  and nothing was stored", ((await visitOf(id))?.photos || []).length === 0);
  };
  await refused("a path under another visit", [photo(`clinics/${CLINIC}/ortho_visits/${visitId}/a.jpg`)]);
  await refused("a path under another clinic", [photo(`clinics/${OFF_CLINIC}/ortho_visits/${id}/a.jpg`)]);
  await refused("a path containing ..", [photo(`${folder}../${visitId}/a.jpg`)]);
  await refused("a file name containing ..", [photo(`${folder}..a.jpg`)]);
  await refused("a URL that is not the download link for the path", [{ url: urlFor(`${folder}other.jpg`), path: `${folder}a.jpg` }]);
  await refused("a link in another project's bucket at the same path", [{ url: urlFor(`${folder}a.jpg`, "other-project.appspot.com"), path: `${folder}a.jpg` }]);
  await refused("a link in a bucket whose name only starts like ours", [{ url: urlFor(`${folder}a.jpg`, `${BUCKET}x`), path: `${folder}a.jpg` }]);
  await refused("a link with the path tucked into another bucket's query", [{ url: `https://firebasestorage.googleapis.com/v0/b/other-project.appspot.com/o/x?y=/v0/b/${BUCKET}/o/${encodeURIComponent(`${folder}a.jpg`)}?`, path: `${folder}a.jpg` }]);
  await refused("a good photo sent with a bad one", [photo(`${folder}good.jpg`), photo(`clinics/${OFF_CLINIC}/x/a.jpg`)]);

  const six = [1, 2, 3, 4, 5, 6].map((n) => photo(`${folder}p${n}.jpg`));
  const ok = await call(DENT1, "add-photos", { target: "visit", patientId: "P1", visitId: id, photos: six });
  const v = await visitOf(id);
  check("six photos in the visit's own folder are accepted", ok.status === 200 && v?.photos?.length === 6, ok);
  check("each stored photo has url, path, addedAt and addedBy", v?.photos?.every((p: Json) => p.url && p.path && p.addedAt && p.addedBy === "Dr One"), v?.photos);
  const seventh = await call(DENT1, "add-photos", { target: "visit", patientId: "P1", visitId: id, photos: [photo(`${folder}p7.jpg`)] });
  check("a 7th visit photo is a 400", seventh.status === 400 && (await visitOf(id))?.photos?.length === 6, seventh);

  const rm = await call(DENT1, "remove-photo", { target: "visit", patientId: "P1", visitId: id, path: `${folder}p3.jpg` });
  const after = await visitOf(id);
  check("remove-photo drops that entry only", rm.status === 200 && after?.photos?.length === 5 && !after.photos.some((p: Json) => p.path === `${folder}p3.jpg`), [rm, after?.photos]);
  const rmFile = await call(DENT1, "remove-photo", { target: "file", patientId: "P1", path: `clinics/${CLINIC}/ortho_files/P1/a.jpg` });
  check("remove-photo works on the sheet too", rmFile.status === 200 && (await fileOf("P1"))?.photos?.length === 0, rmFile);
  const wrongPatient = await call(DENT1, "add-photos", { target: "visit", patientId: "P2", visitId: id, photos: [photo(`${folder}p8.jpg`)] });
  check("photos for a visit under another patient are a 400", wrongPatient.status === 400 && (await visitOf(id))?.photos?.length === 5, wrongPatient);
  const fileOther = await call(DENT1, "add-photos", { target: "file", patientId: "P1", photos: [photo(`clinics/${CLINIC}/ortho_files/P2/a.jpg`)] });
  check("a sheet photo from another patient's folder is a 400", fileOther.status === 400 && (await fileOf("P1"))?.photos?.length === 0, fileOther);
}

console.log("what is stored");
{
  const docs = [...(await files.get()).docs, ...(await visits.get()).docs];
  const keys = new Set<string>();
  for (const d of docs) walk(d.data(), keys);
  const raw = ["hack", "evil", "junk", "zzz"].filter((k) => keys.has(k));
  check("no stored document contains the raw unknown keys", raw.length === 0, raw);
}

console.log("the activity log");
{
  const logs = (await clinic.collection("system_logs").get()).docs.map((d) => String(d.data().action));
  for (const action of ["Ortho Diagnosis Saved", "Ortho Stage Changed", "Ortho Visit Recorded", "Ortho Visit Edited", "Ortho Visit Removed", "Ortho Photos Added", "Ortho Photo Removed"]) {
    check(`"${action}" is logged`, logs.includes(action), logs);
  }
}

for (const c of [clinic, offClinic]) await db.recursiveDelete(c);
authServer.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
