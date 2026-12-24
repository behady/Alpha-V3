/**
 * Sign-up opens a Free clinic (owner, 2026-12-24): no end date, one Free clinic per phone number and
 * per owner, and the two-account limit held on the server. Against the Firestore emulator.
 *
 *   npx firebase-tools@13 emulators:exec --only firestore "npx tsx tests/freePlanSignup.test.mts"
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-free-plan-signup";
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
    const ids = (JSON.parse(body || "{}").localId as string[] | undefined) ?? [];
    res.end(JSON.stringify({ users: ids.map((localId) => ({ localId, disabled: false, validSince: "0", email: `${localId}@example.test`, displayName: localId })) }));
  });
});
await new Promise<void>((r) => authServer.listen(0, "127.0.0.1", r));
process.env.FIREBASE_PROJECT_ID = PROJECT;
process.env.FIREBASE_CLIENT_EMAIL = `sa@${PROJECT}.iam.gserviceaccount.com`;
process.env.FIREBASE_PRIVATE_KEY = PEM;
process.env.FIRESTORE_EMULATOR_HOST ||= "127.0.0.1:8085";
process.env.FIREBASE_AUTH_EMULATOR_HOST = `127.0.0.1:${(authServer.address() as { port: number }).port}`;
process.env.NEXT_PUBLIC_FIREBASE_API_KEY ||= "test-key";
process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||= PROJECT;

function idToken(uid: string): string {
  const now = Math.floor(Date.now() / 1000);
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${enc({ alg: "none", typ: "JWT" })}.${enc({ iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: uid, user_id: uid, iat: now, exp: now + 3600, auth_time: now, firebase: { sign_in_provider: "password", identities: {} } })}.`;
}

const { adminDb } = await import("../src/lib/firebaseAdmin");
const createRoute = await import("../src/app/api/onboarding/create-clinic/route");
const acceptRoute = await import("../src/app/api/invites/accept/route");
const approveRoute = await import("../src/app/api/join-requests/approve/route");
const staffRoute = await import("../src/app/api/staff/create/route");
const db = adminDb();
const run = `r${process.pid}${Date.now()}`;
const base = String(Date.now() % 1_000_000).padStart(6, "0");
const phoneOf = (i: number) => `+2010${base}${String(i).padStart(2, "0")}`;

type Handler = (r: Request) => Promise<Response>;
async function call(handler: Handler, uid: string, body: unknown) {
  const res = await handler(new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${idToken(uid)}` }, body: JSON.stringify(body) }));
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}
const signUp = (uid: string, clinicName: string, ownerPhone: string) => call(createRoute.POST as Handler, uid, { clinicName, ownerPhone, signupKey: `${uid}-${clinicName}`.replace(/\W/g, "-") });

// --- the new clinic ---
const a = `${run}a`;
const first = await signUp(a, "Smile One", phoneOf(1));
assert.equal(first.status, 200, JSON.stringify(first.json));
const clinicId = first.json.clinicId as string;
const doc = (await db.collection("clinics").doc(clinicId).get()).data()!;
assert.equal(doc.subscriptionTier, "Free");
assert.equal("expiresAt" in doc, false, "no end date is written at all");

const again = await signUp(a, "Smile One", phoneOf(1));
assert.equal(again.json.existing, true, "pressing Create twice still hands back the same clinic");

// --- one Free clinic each ---
const samePhone = await signUp(`${run}b`, "Other Name", phoneOf(1));
assert.equal(samePhone.status, 409);
assert.equal(samePhone.json.code, "free-clinic-exists");
const sameOwner = await signUp(a, "Second Clinic", phoneOf(2));
assert.equal(sameOwner.status, 409, "nor a second one under another number by the same owner");
await db.collection("clinics").doc(clinicId).update({ subscriptionTier: "Pro" });
assert.equal((await signUp(a, "Second Clinic", phoneOf(1))).status, 200, "a clinic that pays does not block a Free one");
const paid = clinicId;

// --- two accounts ---
const o = `${run}o`;
const c = (await signUp(o, "Two Seats", phoneOf(5))).json.clinicId as string;
const { generateInviteCode } = await import("../src/lib/inviteLinks");
const INV = generateInviteCode();
const PAID = generateInviteCode();
const invite = async (clinic: string, code: string) =>
  void (await db.collection("invites").doc(code).set({ clinicId: clinic, role: "Receptionist", active: true, revoked: false, maxUses: 0, uses: 0, createdAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000) }));
await invite(c, INV);
const second = await call(acceptRoute.POST as Handler, `${run}s2`, { code: INV });
assert.equal(second.status, 200, JSON.stringify(second.json));
const third = await call(acceptRoute.POST as Handler, `${run}s3`, { code: INV });
assert.equal(third.status, 403, JSON.stringify(third.json));
assert.equal(third.json.code, "plan-accounts-full");
const back = await call(acceptRoute.POST as Handler, `${run}s2`, { code: INV });
assert.equal(back.json.ok, true, "someone already in is never refused");

await db.collection("join_requests").doc(`${run}J`).set({ clinicId: c, userId: `${run}s4`, status: "pending", userName: "S4" });
const approve = await call(approveRoute.POST as Handler, o, { requestId: `${run}J`, clinicId: c, role: "Assistant" });
assert.equal(approve.status, 403);
assert.equal(approve.json.code, "plan-accounts-full");

const third2 = await call(staffRoute.POST as Handler, o, { clinicId: c, email: `${run}new@example.test`, password: "Test-12345", name: "N", role: "Assistant", createDbRecords: true });
assert.equal(third2.status, 403, "nor by an account the owner makes by hand");
assert.equal(third2.json.code, "plan-accounts-full");

await invite(paid, PAID);
for (const s of ["p1", "p2", "p3"]) assert.equal((await call(acceptRoute.POST as Handler, `${run}${s}`, { code: PAID })).status, 200, "a paid clinic's invites work as before");

// --- the paid plans' accounts: Starter four, or what was agreed; VIP and Growth no limit ---
{
  const boss = `${run}boss`;
  const s = (await signUp(boss, "Starter Clinic", phoneOf(7))).json.clinicId as string;
  await db.collection("clinics").doc(s).update({ subscriptionTier: "Starter" });
  const code = generateInviteCode();
  await invite(s, code);
  const join = async (who: string) => (await call(acceptRoute.POST as Handler, `${run}${who}`, { code })).status;
  assert.deepEqual([await join("w1"), await join("w2"), await join("w3")], [200, 200, 200]);
  assert.equal(await join("w4"), 403, "the fifth account");
  await db.collection("clinics").doc(s).update({ features: { maxStaff: 5 } });
  assert.equal(await join("w4"), 200, "agreed for this clinic");
  assert.equal(await join("w5"), 403);
  for (const tier of ["Growth", "Premium"]) {
    await db.collection("clinics").doc(s).update({ subscriptionTier: tier, features: tier === "Premium" ? { maxStaff: 5 } : {} });
    assert.equal(await join(`w${tier}`), 200, `${tier}: the server never refuses`);
  }
}

// --- a hundred patients, on every desk route that opens a file ---
{
  const patientsRoute = await import("../src/app/api/patients/create/route");
  const add = (clinic: string, uid: string, i: number) =>
    call(patientsRoute.POST as Handler, uid, { clinicId: clinic, name: `Patient ${i}`, phone: `+2011${base}${String(i).padStart(2, "0")}`, requestKey: `req-${run}-${i}` });
  const fill = db.batch();
  for (let i = 0; i < 99; i += 1) fill.set(db.collection(`clinics/${c}/patients`).doc(`p${i}`), { name: `P${i}` });
  await fill.commit();
  const hundredth = await add(c, o, 1);
  assert.equal(hundredth.status, 200, JSON.stringify(hundredth.json));
  const over = await add(c, o, 2);
  assert.equal(over.status, 403, JSON.stringify(over.json));
  assert.equal(over.json.reason, "plan-patients-full");
  assert.equal((await add(c, o, 1)).json.repeat, true, "a repeat of the hundredth is still the hundredth");
}

// --- WhatsApp: linking again after the sample ended ---
{
  process.env.ALPHA_WA_GATEWAY_URL = "https://gateway.test";
  process.env.ALPHA_WA_GATEWAY_ADMIN_KEY = "k";
  const gatewayRoute = await import("../src/app/api/admin/wapilot-config/gateway/route");
  await db.doc(`clinics/${c}/ai_usage/free_plan`).set({ whatsappLinkedAt: 1, whatsappEndedAt: 2 });
  const link = await call(gatewayRoute.POST as Handler, o, { clinicId: c, action: "connect" });
  assert.equal(link.status, 403, JSON.stringify(link.json));
  assert.equal(link.json.code, "free-whatsapp-ended");
}

console.log("freePlanSignup: ok");
process.exit(0);
