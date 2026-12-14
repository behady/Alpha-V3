/**
 * The clinic's history through the real routes, against the Firestore emulator.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npx tsx tests/historyRoutes.test.mts
 *
 * (a) an insurance approval's status change writes ONE history row with treated -> approved and
 *     the person; (b) a permissions change writes a row with what was added and removed;
 * (c) /api/history/event takes a valid signal, refuses a non-member, ignores a name or role in
 *     the body, and writes one row for two opens in the same ten minutes;
 * (d) GET /api/history answers the owner and an admin, and refuses a receptionist and a member
 *     of another clinic.
 * The browser side (no client may read or write clinic_history) is in tests/firestore.rules.test.mjs.
 *
 * Same harness as approvalDateRoute.test.mts: only the login check is stood in for.
 */

import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-history-routes";
const CLINIC = "C1";
const OTHER_CLINIC = "C2";
const OWNER = "owner-1";
const ADMIN = "admin-1";
const RECEP = "recep-1";
const OUTSIDER = "admin-of-c2";
const TARGET = "staff-target";
const SUPER = "platform-super";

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
const claimsRoute = await import("../src/app/api/insurance/claims/route");
const updateUser = await import("../src/app/api/admin/update-user/route");
const eventRoute = await import("../src/app/api/history/event/route");
const readRoute = await import("../src/app/api/history/route");
const mcpKeys = await import("../src/app/api/admin/mcp-keys/route");

const db = adminDb();
const clinic = db.collection("clinics").doc(CLINIC);
const rows = db.collection("clinic_history").doc(CLINIC).collection("rows");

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
async function call(handler: (r: Request) => Promise<Response>, uid: string, method: string, url: string, body?: Json): Promise<{ status: number; json: Json }> {
  const res = await handler(
    new Request(`http://localhost${url}`, {
      method,
      headers: { authorization: `Bearer ${idToken(uid)}`, "content-type": "application/json", "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Safari/537.36" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
  );
  return { status: res.status, json: (await res.json()) as Json };
}

// --- the clinic ------------------------------------------------------------------------------
await db.recursiveDelete(clinic);
await db.recursiveDelete(db.collection("clinic_history").doc(CLINIC));
await clinic.set({ name: "History Test", status: "Active", subscriptionTier: "Premium", features: { insurance: true }, ownerId: OWNER });
await db.collection("clinics").doc(OTHER_CLINIC).set({ name: "Other", status: "Active", subscriptionTier: "Premium" });
await db.collection("users").doc(OWNER).set({ name: "Dr Owner", clinicRoles: { [CLINIC]: "Owner" } });
await db.collection("users").doc(ADMIN).set({ name: "Faten Admin", clinicRoles: { [CLINIC]: "Admin" } });
await db.collection("users").doc(RECEP).set({ name: "Hagar Desk", clinicRoles: { [CLINIC]: "Receptionist" }, clinicPermissions: { [CLINIC]: ["dashboard.view", "access.patients"] } });
await db.collection("users").doc(OUTSIDER).set({ name: "Other Admin", clinicRoles: { [OTHER_CLINIC]: "Admin" } });
await db.collection("users").doc(SUPER).set({ name: "Platform Support", isSuperAdmin: true });
await db.collection("users").doc(TARGET).set({ uid: TARGET, name: "Mona Staff", clinicRoles: { [CLINIC]: "Receptionist" }, clinicPermissions: { [CLINIC]: ["dashboard.view", "access.patients"] }, permissions: ["dashboard.view", "access.patients"] });
// A support person once added to the team list: still never offered to the clinic as a person.
await clinic.collection("staff").doc("S-super").set({ uid: SUPER, name: "Platform Support", role: "Admin" });
await clinic.collection("staff").doc("S-target").set({ uid: TARGET, name: "Mona Staff", role: "Receptionist", permissions: ["dashboard.view", "access.patients"] });
await clinic.collection("patients").doc("P1").set({ name: "مصطفى سيد" });

console.log("(a) an approval marked not treated: one row, treated -> approved, and who");
{
  const line = (code: string, description: string, amount: number) => ({
    code, description, unitsRequested: 1, grossPerUnit: amount, grossTotal: amount,
    unitsApproved: 1, patientShare: 0, approvedAmount: amount, comment: "", confidence: 1,
  });
  const LINES = [line("D0120", "EXAMINATION / ORAL EVALUATION", 60), line("D2391", "COMPOSITE ONE SURFACE", 400)];
  const id = "metlife_c0099000111_1";
  await clinic.collection("insurance_claims").doc(id).set({
    insurer: "metlife", payerId: "metlife", status: "treated", approvalNumber: "C0099000111/1", approvalDate: "2026-12-01", treatedDate: "2026-12-01",
    patientId: "P1", patientName: "مصطفى سيد", paperPatientName: "MOSTAFA SAYED",
    metlife: { policyNumber: "6480600000", employer: "", certificateNumber: "124", dependentCode: "1", paperPatientNameAr: "مصطفى سيد" },
    lines: LINES, totals: { requested: 460, approved: 460, patientShare: 0 },
    ledgerIds: Object.fromEntries([0, 1].map((i) => [i, { ledgerId: `${id}-L${i}`, noteId: `${id}-N${i}` }])),
    dentists: {}, lineStatus: {},
  });
  for (const i of [0, 1]) {
    await clinic.collection("ledger").doc(`${id}-L${i}`).set({ patientId: "P1", type: "procedure", claimId: id, date: "2026-12-01", amount: LINES[i].approvedAmount, cost: LINES[i].approvedAmount, paid: 0, description: LINES[i].description });
    await clinic.collection("clinical_notes").doc(`${id}-N${i}`).set({ patientId: "P1", claimId: id, date: "2026-12-01", status: "Completed", procedure: LINES[i].description, cost: LINES[i].approvedAmount, note: "", doctorId: null, tooth: "Gen", payerId: "metlife", ledgerId: `${id}-L${i}` });
  }
  const r = await call(claimsRoute.PATCH, ADMIN, "PATCH", "/api/insurance/claims", { clinicId: CLINIC, claimId: id, patch: { status: "approved" } });
  check("the press is accepted", r.status === 200, r.json);
  const mine = (await rows.where("docId", "==", id).get()).docs.map((d) => d.data());
  check("exactly one history row for the approval", mine.length === 1, mine.length);
  const row = mine[0] || {};
  const status = (row.changes || []).find((c: Json) => c.field === "status");
  check("status treated -> approved", status?.from === "treated" && status?.to === "approved", row.changes);
  check("the person is Faten, an Admin", row.byUid === ADMIN && row.byName === "Faten Admin" && row.byRole === "Admin", row);
  check("labelled with the approval number", row.label === "C0099000111/1", row.label);
  check("filed under the patient", row.patientId === "P1", row.patientId);
  check("area, kind, server source and a timestamp", row.area === "insurance_approval" && row.kind === "change" && row.source === "server" && !!row.at, row);
  const removed = (await rows.where("area", "==", "treatment").where("action", "==", "delete").get()).size;
  check("the treatments it removed are recorded too (ledger audit)", removed >= 2, removed);
  const failedPatch = await call(claimsRoute.PATCH, RECEP, "PATCH", "/api/insurance/claims", { clinicId: CLINIC, claimId: id, patch: { status: "treated" } });
  const after = (await rows.where("docId", "==", id).get()).size;
  check("a refused edit writes no row", failedPatch.status !== 200 && after === 1, { status: failedPatch.status, after });
}

console.log("(b) a permissions change: before and after");
{
  const r = await call(updateUser.POST, ADMIN, "POST", "/api/admin/update-user", { clinicId: CLINIC, userDocId: TARGET, patch: { permissions: ["dashboard.view", "access.finance"] } });
  check("saved", r.status === 200, r.json);
  const found = (await rows.where("docId", "==", TARGET).where("area", "==", "permissions").get()).docs.map((d) => d.data());
  check("one permissions row", found.length === 1, found.length);
  const row = found[0] || {};
  const field = (name: string) => (row.changes || []).find((c: Json) => c.field === name);
  check("before and after lists", field("permissions")?.from === "access.patients, dashboard.view" && field("permissions")?.to === "access.finance, dashboard.view", row.changes);
  check("added access.finance", field("permissionsAdded")?.to === "access.finance", row.changes);
  check("removed access.patients", field("permissionsRemoved")?.from === "access.patients", row.changes);
  check("by the admin, about Mona", row.byUid === ADMIN && row.label === "Mona Staff", row);
}

console.log("(c) signals: valid, non-member, body name ignored, opens deduped");
{
  await rows.where("kind", "==", "open").get().then((s) => Promise.all(s.docs.map((d) => d.ref.delete())));
  const open = { clinicId: CLINIC, kind: "open", action: "patient_file", patientId: "P1", name: "The Boss", role: "Owner", byUid: OWNER };
  const first = await call(eventRoute.POST, RECEP, "POST", "/api/history/event", open);
  check("a valid open is written", first.status === 200 && first.json.written === 1, first.json);
  const second = await call(eventRoute.POST, RECEP, "POST", "/api/history/event", open);
  check("the same open again is not", second.status === 200 && second.json.written === 0, second.json);
  const opens = (await rows.where("kind", "==", "open").get()).docs.map((d) => d.data());
  check("one open row", opens.length === 1, opens.length);
  check("name and role from the profile, not the body", opens[0]?.byName === "Hagar Desk" && opens[0]?.byRole === "Receptionist" && opens[0]?.byUid === RECEP, opens[0]);
  check("the patient's name is looked up", opens[0]?.patientName === "مصطفى سيد", opens[0]?.patientName);
  check("the device is named", opens[0]?.device === "Chrome on Windows", opens[0]?.device);
  check("a deterministic id", /^open_recep-1_P1_\d+$/.test((await rows.where("kind", "==", "open").get()).docs[0]?.id || ""));
  const outsider = await call(eventRoute.POST, OUTSIDER, "POST", "/api/history/event", open);
  check("a member of another clinic is refused", outsider.status === 403, outsider);
  const change = await call(eventRoute.POST, RECEP, "POST", "/api/history/event", { clinicId: CLINIC, kind: "change", action: "update" });
  check("a browser cannot send a change", change.status === 400, change);
  const print = await call(eventRoute.POST, RECEP, "POST", "/api/history/event", { clinicId: CLINIC, kind: "print", action: "receipt", patientId: "P1" });
  check("a print is written", print.json.written === 1, print.json);
  const ghost = await call(eventRoute.POST, RECEP, "POST", "/api/history/event", { clinicId: CLINIC, kind: "open", action: "patient_file", patientId: "NOPE" });
  check("an open for a patient not in this clinic is not written", ghost.json.written === 0, ghost.json);
  const a1 = await call(eventRoute.POST, RECEP, "POST", "/api/history/event", { clinicId: CLINIC, kind: "login", action: "app_open" });
  const a2 = await call(eventRoute.POST, RECEP, "POST", "/api/history/event", { clinicId: CLINIC, kind: "login", action: "app_open" });
  check("one app open a day", a1.json.written === 1 && a2.json.written === 0, [a1.json, a2.json]);
}

console.log("(d) reading: owner and admin yes, receptionist and another clinic no");
{
  const url = `/api/history?clinicId=${CLINIC}`;
  const owner = await call(readRoute.GET, OWNER, "GET", url);
  check("the owner reads", owner.status === 200 && Array.isArray(owner.json.rows) && owner.json.rows.length > 0, owner.status);
  const admin = await call(readRoute.GET, ADMIN, "GET", url);
  check("an admin reads", admin.status === 200 && admin.json.rows.length === owner.json.rows.length, admin.status);
  const times = owner.json.rows.map((r: Json) => r.at);
  check("newest first", times.every((t: number, i: number) => i === 0 || times[i - 1] >= t), times);
  const recep = await call(readRoute.GET, RECEP, "GET", url);
  check("a receptionist is refused", recep.status === 403, recep.status);
  const outsider = await call(readRoute.GET, OUTSIDER, "GET", url);
  check("another clinic's admin is refused", outsider.status === 403, outsider.status);
  const byPatient = await call(readRoute.GET, OWNER, "GET", `${url}&patientId=P1&kind=open`);
  check("patient + type filter", byPatient.status === 200 && byPatient.json.rows.length === 1 && byPatient.json.rows[0].kind === "open", byPatient.json.rows?.map((r: Json) => r.kind));
  const byPerson = await call(readRoute.GET, OWNER, "GET", `${url}&byUid=${ADMIN}`);
  check("person filter", byPerson.json.rows.length > 0 && byPerson.json.rows.every((r: Json) => r.byUid === ADMIN), byPerson.json.rows?.length);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
  const day = await call(readRoute.GET, OWNER, "GET", `${url}&day=${today}`);
  check("today's rows", day.json.rows.length === owner.json.rows.length, [day.json.rows.length, owner.json.rows.length]);
  const old = await call(readRoute.GET, OWNER, "GET", `${url}&day=2020-01-01`);
  check("an old day is empty", old.json.rows.length === 0, old.json.rows.length);
  const find = await call(readRoute.GET, OWNER, "GET", `${url}&find=${encodeURIComponent("مصطفى")}`);
  check("patient search finds by name", find.json.patients?.[0]?.id === "P1", find.json);
  const odd = await call(readRoute.GET, OWNER, "GET", `${url}&find=${encodeURIComponent("\u200f\u0000")}`);
  check("a search of only marks and control characters answers empty, never an error", odd.status === 200 && Array.isArray(odd.json.patients) && odd.json.patients.length === 0, odd);
  const quote = await call(readRoute.GET, OWNER, "GET", `${url}&find=${encodeURIComponent("م'\"\\")}`);
  check("quotes and a backslash do not throw", quote.status === 200 && Array.isArray(quote.json.patients), quote);
}

console.log("(f) a settings route: an AI assistant key");
{
  const seen = new Set((await rows.get()).docs.map((d) => d.id));
  const r = await call(mcpKeys.POST, ADMIN, "POST", "/api/admin/mcp-keys", { clinicId: CLINIC, label: "Laptop", scope: "read" });
  check("key made", r.status === 200 && r.json.ok === true, r.json);
  const fresh = (await rows.get()).docs.filter((d) => !seen.has(d.id)).map((d) => d.data());
  const row = fresh[0] || {};
  check("one row: ai_key, the admin, the label, no secret", fresh.length === 1 && row.area === "ai_key" && row.action === "create" && row.byUid === ADMIN && row.label === "Laptop" && !JSON.stringify(row).includes(String(r.json.secret || "@@none")), row);
}

console.log("(g) a platform superadmin is 'superadmin' on every path");
{
  const seen = new Set((await rows.get()).docs.map((d) => d.id));
  const r = await call(updateUser.POST, SUPER, "POST", "/api/admin/update-user", { clinicId: CLINIC, userDocId: TARGET, patch: { permissions: ["dashboard.view"] } });
  check("superadmin saves a permission change", r.status === 200, r.json);
  const s = await call(eventRoute.POST, SUPER, "POST", "/api/history/event", { clinicId: CLINIC, kind: "open", action: "patient_file", patientId: "P1" });
  check("superadmin's signal accepted", s.status === 200, s.json);
  const fresh = (await rows.get()).docs.filter((d) => !seen.has(d.id)).map((d) => d.data());
  check("server route and signal rows both say superadmin", fresh.length === 2 && fresh.every((x) => x.byRole === "superadmin" && x.byUid === SUPER), fresh.map((x) => [x.area, x.byRole]));
}

console.log("(h) a superadmin's rows: recorded, shown to superadmins, hidden from the clinic");
{
  const url = `/api/history?clinicId=${CLINIC}`;
  const asSuper = await call(readRoute.GET, SUPER, "GET", `${url}&byUid=${SUPER}`);
  check("a superadmin reads them", asSuper.status === 200 && asSuper.json.rows.length === 2 && asSuper.json.rows.every((r: Json) => r.byRole === "superadmin"), asSuper.json.rows?.length);
  const asOwner = await call(readRoute.GET, OWNER, "GET", `${url}&byUid=${SUPER}`);
  check("the owner gets an empty page when they would be the only rows, and no next page", asOwner.status === 200 && asOwner.json.rows.length === 0 && asOwner.json.cursor === null, asOwner.json);
  const ownerAll = await call(readRoute.GET, OWNER, "GET", `${url}&people=1`);
  check("nowhere in the owner's full list", ownerAll.json.rows.length > 0 && ownerAll.json.rows.every((r: Json) => r.byRole !== "superadmin"), ownerAll.json.rows?.map((r: Json) => r.byRole));
  check("the person filter never offers the superadmin to the clinic", Array.isArray(ownerAll.json.people) && !ownerAll.json.people.some((p: Json) => p.uid === SUPER) && ownerAll.json.people.some((p: Json) => p.uid === TARGET), ownerAll.json.people);
  const superAll = await call(readRoute.GET, SUPER, "GET", `${url}&people=1`);
  check("a superadmin is offered everyone", superAll.json.people?.some((p: Json) => p.uid === SUPER), superAll.json.people);
  const stored = (await rows.where("byUid", "==", SUPER).get()).size;
  check("the rows are still stored", stored === 2, stored);
}

console.log("(i) the watcher's diagnostic field reaches superadmins only");
{
  await rows.doc("w_test_watch_field").set({
    clinicId: CLINIC, day: "2026-12-10", kind: "change", action: "update", area: "watch_probe", collection: "services", docId: "s1",
    patientId: null, patientName: null, label: "Scaling", amount: null, byUid: TARGET, byName: "Hagar", byRole: "Receptionist",
    via: "client", source: "watcher", changes: [{ field: "price", from: 300, to: 350 }], changesCut: false, device: null,
    watch: { authType: "unknown", authId: "fake-auth-id@example.test", events: ["e1"] }, at: new Date(),
  });
  const url = `/api/history?clinicId=${CLINIC}&area=watch_probe`;
  const asOwner = await call(readRoute.GET, OWNER, "GET", url);
  check("an owner sees the row without `watch`", asOwner.status === 200 && asOwner.json.rows.length === 1 && !("watch" in asOwner.json.rows[0]) && asOwner.json.rows[0].label === "Scaling", asOwner.json.rows);
  const asSuper = await call(readRoute.GET, SUPER, "GET", url);
  check("a superadmin sees `watch`", asSuper.status === 200 && asSuper.json.rows.length === 1 && asSuper.json.rows[0].watch?.authType === "unknown", asSuper.json.rows);
}

authServer.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
