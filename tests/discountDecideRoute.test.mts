/**
 * W7: the Owner or an Admin answers a discount request — /api/discounts/decide, against the
 * Firestore emulator, with requests made through the real save door (/api/finance/ledger update).
 *
 *   npx firebase-tools@13 emulators:exec --only firestore --project demo-prepush "npm run --silent test:discount-decide-route"
 *
 * An approval changes only the one charge (and its linked clinical note); a decline changes nothing
 * but the request. The asker is told either way; an approval never raises "discount above the line".
 */

import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-discount-decide";
const CLINIC = "C1";
const OWNER = "owner-1";
const ADMIN = "admin-1";
const DESK = "desk-1"; // Receptionist, no own limit → the clinic's 20%
const ADMIN_B = "admin-b"; // an Admin of another clinic only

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
const ledgerRoute = await import("../src/app/api/finance/ledger/route");
const decideRoute = await import("../src/app/api/discounts/decide/route");

const db = adminDb();
const clinic = db.collection("clinics").doc(CLINIC);
const clinicB = db.collection("clinics").doc("C2");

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
async function post(route: { POST: (r: Request) => Promise<Response> }, as: string, body: Json) {
  const res = await route.POST(
    new Request("http://localhost/api", {
      method: "POST",
      headers: { authorization: `Bearer ${idToken(as)}`, "content-type": "application/json" },
      body: JSON.stringify({ clinicId: CLINIC, ...body }),
    }),
  );
  return { status: res.status, json: (await res.json()) as Json };
}
const decide = (as: string, requestId: string, decision: string) => post(decideRoute, as, { requestId, decision });
const row = async (id: string) => (await clinic.collection("ledger").doc(id).get()).data() as Json;
const note = async (id: string) => (await clinic.collection("clinical_notes").doc(id).get()).data() as Json;
const request = async (id: string) => (await clinic.collection("discount_requests").doc(id).get()).data() as Json;
const bell = async () => (await clinic.collection("notifications").get()).docs.map((d) => d.data() as Json);
const settle = () => new Promise((r) => setTimeout(r, 600));

async function seedCharge(id: string, percent: number, extra: Json = {}) {
  const amount = (1000 * percent) / 100;
  const cost = 1000 - amount;
  const commission = Number((cost * 0.3).toFixed(2));
  const priced = { listPrice: 1000, discountMode: percent ? "percent" : "none", discountValue: percent || null, discountAmount: amount, discountReason: percent ? "Promotion" : null, cost };
  await clinic.collection("clinical_notes").doc(`N-${id}`).set({ patientId: "P1", procedure: "Crown", ...priced, ledgerId: id });
  await clinic.collection("ledger").doc(id).set({
    patientId: "P1", patientName: "Mona Ali", type: "procedure", category: "Treatment", amount: cost, description: "Crown (T: 11)",
    serviceName: "Crown", doctorId: "st-dr", doctorName: "Dr Omar", doctorCommissionPercentage: 30, doctorCommissionAmount: commission,
    clinicProfit: Number((cost - commission).toFixed(2)), labFee: 0, paid: 0, date: "2026-11-01", clinicalNoteId: `N-${id}`, ...priced, ...extra,
  });
}
/** Reception asks for `percent` on charge `id` through the real save door; returns the request id. */
async function ask(id: string, percent: number): Promise<string> {
  const res = await post(ledgerRoute, DESK, { action: "update", id, patch: { listPrice: 1000, discountMode: "percent", discountPercent: percent, discountReason: "Promotion" } });
  if (!res.json.discountRequestId) throw new Error(`no request made: ${JSON.stringify(res.json)}`);
  return res.json.discountRequestId as string;
}

// --- seed -------------------------------------------------------------------------------------
await db.recursiveDelete(clinic);
await db.recursiveDelete(clinicB);
await clinic.set({ name: "Decide Test", status: "Active", subscriptionTier: "Premium", ownerId: OWNER });
await clinicB.set({ name: "Other", status: "Active", subscriptionTier: "Premium", ownerId: "owner-b" });
await clinic.collection("settings").doc("clinic_info").set({ alertPreferences: { events: { discountAbove: { bell: true, push: false } } } });
const deskPerms = { [CLINIC]: ["clinical.edit", "finance.edit"] };
await db.collection("users").doc(OWNER).set({ name: "Owner", clinicRoles: { [CLINIC]: "Owner" } });
await db.collection("users").doc(ADMIN).set({ name: "Admin", clinicRoles: { [CLINIC]: "Admin" } });
await db.collection("users").doc(DESK).set({ name: "Faten", clinicRoles: { [CLINIC]: "Receptionist" }, clinicPermissions: deskPerms });
await db.collection("users").doc(ADMIN_B).set({ name: "Other Admin", clinicRoles: { C2: "Admin" } });
await clinic.collection("staff").doc("st-dr").set({ name: "Dr Omar", role: "Dentist", commissionPercentage: 30 });
await clinic.collection("staff").doc("st-admin").set({ name: "Admin", role: "Admin", uid: ADMIN });
await clinic.collection("staff").doc("st-desk").set({ name: "Faten", role: "Receptionist", uid: DESK });
await clinic.collection("patients").doc("P1").set({ name: "Mona Ali" });

console.log("asking");
await seedCharge("A1", 10);
const pay = { type: "payment", patientId: "P1", procedureId: "A1", paid: 300, amount: 300, date: "2026-11-02", doctorId: "st-dr", doctorCommissionPercentage: 30, doctorCommissionAmount: 90, clinicProfit: 210, labFee: 0 };
await clinic.collection("ledger").doc("PAY1").set(pay);
const q1 = await ask("A1", 40);
await settle();
{
  const rows = (await bell()).filter((n) => n.eventType === "discountRequested");
  check("the Owner and the Admin are told about the request, the asker is not", rows.length === 1 && rows[0].audience.includes(OWNER) && rows[0].audience.includes(ADMIN) && !rows[0].audience.includes(DESK), rows);
}

console.log("who may answer");
{
  const desk = await decide(DESK, q1, "approve");
  check("reception cannot approve: 403", desk.status === 403, desk.json);
  const other = await decide(ADMIN_B, q1, "approve");
  check("an admin of another clinic cannot: 403", other.status === 403, other.json);
  const bad = await decide(OWNER, q1, "maybe");
  check("an unknown decision: 400", bad.status === 400, bad.json);
  check("nothing was written by those tries", (await request(q1)).status === "pending" && (await row("A1")).cost === 900);
}

console.log("approve");
{
  const othersBefore = JSON.stringify((await clinic.collection("ledger").get()).docs.filter((d) => d.id !== "A1").map((d) => [d.id, d.data()]));
  const res = await decide(OWNER, q1, "approve");
  const r = await row("A1");
  check("the Owner approves: 200 approved", res.status === 200 && res.json.status === "approved", res.json);
  check("the charge now carries the 40% discount", r.discountAmount === 400 && r.cost === 600 && r.amount === 600 && r.discountMode === "percent" && r.discountReason === "Promotion", r);
  check("the commission is recomputed on the new net", r.doctorCommissionAmount === 180 && r.clinicProfit === 420, r);
  const n = await note("N-A1");
  check("the linked clinical note follows", n.cost === 600 && n.discountValue === 40 && n.discountAmount === 400, n);
  const q = await request(q1);
  check("the request is approved, with who decided", q.status === "approved" && q.decidedByUid === OWNER && !!q.decidedAt, q);
  check("no other row changed (the payment included)", JSON.stringify((await clinic.collection("ledger").get()).docs.filter((d) => d.id !== "A1").map((d) => [d.id, d.data()])) === othersBefore);
  await settle();
  const told = (await bell()).filter((n) => n.eventType === "discountApproved");
  check("the asker alone is told it was approved", told.length === 1 && JSON.stringify(told[0].audience) === JSON.stringify([DESK]), told);
  check("an approval does not raise 'discount above the line'", (await bell()).every((n) => n.eventType !== "discountAbove"), (await bell()).map((n) => n.eventType));
  const twice = await decide(ADMIN, q1, "approve");
  check("approving twice: 409 notPending, nothing written", twice.status === 409 && twice.json.reason === "notPending" && (await row("A1")).updatedByUid === OWNER, twice.json);
}

console.log("decline");
{
  await seedCharge("D1", 10);
  const q2 = await ask("D1", 50);
  const before = JSON.stringify(await row("D1"));
  const res = await decide(ADMIN, q2, "decline");
  check("the Admin declines: 200 declined", res.status === 200 && res.json.status === "declined", res.json);
  check("the charge is untouched", JSON.stringify(await row("D1")) === before);
  check("the request is declined", (await request(q2)).status === "declined" && (await request(q2)).decidedByUid === ADMIN);
  await settle();
  const told = (await bell()).filter((n) => n.eventType === "discountDeclined");
  check("the asker alone is told it was declined", told.length === 1 && JSON.stringify(told[0].audience) === JSON.stringify([DESK]), told);
  const again = await decide(OWNER, q2, "approve");
  check("approving a declined request: 409", again.status === 409 && again.json.reason === "notPending", again.json);
}

console.log("the charge changed in between");
{
  await seedCharge("G1", 10);
  const q3 = await ask("G1", 40);
  await clinic.collection("ledger").doc("G1").delete();
  const gone = await decide(OWNER, q3, "approve");
  check("the charge was deleted: 409 rowGone, the request is stale", gone.status === 409 && gone.json.reason === "rowGone" && (await request(q3)).status === "stale", gone.json);
  check("no charge was recreated", !(await clinic.collection("ledger").doc("G1").get()).exists);

  // Review A, scenario 1: an Admin sets 50% on the charge directly after reception asked for 30%.
  await seedCharge("P1X", 10);
  const q4 = await ask("P1X", 30);
  check("(the request remembers the charge as it was)", (await request(q4)).rowAtRequest?.listPrice === 1000 && (await request(q4)).rowAtRequest?.discountAmount === 100, await request(q4));
  const direct = await post(ledgerRoute, ADMIN, { action: "update", id: "P1X", patch: { listPrice: 1000, discountMode: "percent", discountPercent: 50, discountReason: "Promotion" } });
  check("(an Admin set 50% directly)", direct.status === 200 && (await row("P1X")).cost === 500, direct.json);
  const afterDirect = JSON.stringify(await row("P1X"));
  const changed = await decide(OWNER, q4, "approve");
  check("approve after a direct edit: 409 rowChanged, the request is stale", changed.status === 409 && changed.json.reason === "rowChanged" && (await request(q4)).status === "stale", changed.json);
  check("the charge keeps the Admin's 50% (not lowered back to 30%)", JSON.stringify(await row("P1X")) === afterDirect);

  // Review A, scenario 2: a fixed 500 off a 1,000 crown, then the treatment becomes a 300 service.
  await seedCharge("P2", 0);
  const fixed = await post(ledgerRoute, DESK, { action: "update", id: "P2", patch: { listPrice: 1000, discountMode: "fixed", discountFixed: 500, discountReason: "Promotion" } });
  const q5 = String(fixed.json.discountRequestId || "");
  check("(a fixed 500 off 1,000 by reception is a request)", fixed.json.discountRequested === true && !!q5, fixed.json);
  const reprice = await post(ledgerRoute, ADMIN, { action: "update", id: "P2", patch: { listPrice: 300 } });
  check("(re-priced to 300)", reprice.status === 200 && (await row("P2")).cost === 300, reprice.json);
  const afterPrice = JSON.stringify(await row("P2"));
  const priceChanged = await decide(OWNER, q5, "approve");
  check("approve after the price changed: 409 rowChanged, stale", priceChanged.status === 409 && priceChanged.json.reason === "rowChanged" && (await request(q5)).status === "stale", priceChanged.json);
  check("the charge is not made free", JSON.stringify(await row("P2")) === afterPrice && (await row("P2")).cost === 300);

  await seedCharge("S1", 10);
  const old = await ask("S1", 40);
  const newer = await ask("S1", 45);
  const stale = await decide(OWNER, old, "approve");
  check("a request superseded by a newer one: 409, the charge untouched", stale.status === 409 && (await row("S1")).cost === 900 && (await request(newer)).status === "pending", stale.json);
}

console.log("control: the 'discount above the line' alert is live in this clinic");
{
  await seedCharge("C9", 0);
  const res = await post(ledgerRoute, ADMIN, { action: "update", id: "C9", patch: { listPrice: 1000, discountMode: "percent", discountPercent: 40, discountReason: "Promotion" } });
  await settle();
  check("an Admin's own 40% desk edit does raise it (so the approval's silence above is real)", res.status === 200 && (await bell()).some((n) => n.eventType === "discountAbove"), (await bell()).map((n) => n.eventType));
}

await db.recursiveDelete(clinic);
await db.recursiveDelete(clinicB);
authServer.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
