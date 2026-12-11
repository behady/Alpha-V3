/**
 * The bot switch per chat, through the real route, against the Firestore emulator: Off writes the
 * hand-switched pause, On writes today's "Hand back" and the bot answers again, and nobody outside
 * the clinic's staff can flip it — not a patient account, not another clinic's owner, not a
 * suspended clinic. Bad bodies and unknown chats write nothing.
 *
 *   npx firebase-tools@13 emulators:exec --only firestore "npm run --silent test:bot-switch-route"
 *
 * Same harness as dayCloseRoute.test.mts: only the login check is stood in for.
 */

import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-bot-switch";
const CLINIC = "BS1";
const OWNER = "owner-1";
const DESK = "desk-1";
const PATIENT = "patient-1";
const STRANGER = "stranger-1";
const OTHER_CLINIC = "BS2";
const OTHER_OWNER = "other-owner";
const SUSPENDED_CLINIC = "BS3";
const SUSPENDED_OWNER = "suspended-owner";
const PHONE = "+201000000001";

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
const { conversationKey, loadConversation } = await import("../src/lib/bot/conversation");
const route = await import("../src/app/api/whatsapp/bot-switch/route");

const db = adminDb();
const clinic = db.collection("clinics").doc(CLINIC);
const otherClinic = db.collection("clinics").doc(OTHER_CLINIC);
const suspendedClinic = db.collection("clinics").doc(SUSPENDED_CLINIC);
const CONV = conversationKey(PHONE);
const conv = clinic.collection("whatsapp_conversations").doc(CONV);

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

type Reply = { ok?: boolean; on?: boolean; error?: string };
async function call(uid: string | null, body: Record<string, unknown>, raw?: string) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (uid) headers.authorization = `Bearer ${idToken(uid)}`;
  const res = await route.POST(
    new Request("http://localhost/api/whatsapp/bot-switch", {
      method: "POST",
      headers,
      body: raw ?? JSON.stringify(body),
    }),
  );
  return { status: res.status, json: (await res.json()) as Reply };
}
const flip = (uid: string | null, on: unknown, extra: Record<string, unknown> = {}) =>
  call(uid, { clinicId: CLINIC, conversationId: CONV, on, ...extra });
const doc = async () => (await conv.get()).data() || {};
const logs = async () => (await clinic.collection("system_logs").get()).docs.map((d) => d.data());

await db.recursiveDelete(clinic);
await db.recursiveDelete(otherClinic);
await db.recursiveDelete(suspendedClinic);
await clinic.set({ name: "Bot Switch Test", status: "Active", subscriptionTier: "Premium", ownerId: OWNER });
await otherClinic.set({ name: "Another Clinic", status: "Active", subscriptionTier: "Premium", ownerId: OTHER_OWNER });
await suspendedClinic.set({ name: "Suspended Clinic", status: "Suspended", subscriptionTier: "Premium", ownerId: SUSPENDED_OWNER });
await db.collection("users").doc(OWNER).set({ name: "Owner Tester", clinicRoles: { [CLINIC]: "Owner" } });
// The reply route asks for a staff role in the clinic and nothing more; so does the switch.
await db.collection("users").doc(DESK).set({
  name: "Desk Tester",
  clinicRoles: { [CLINIC]: "Receptionist" },
  clinicPermissions: { [CLINIC]: ["access.appointments"] },
});
await db.collection("users").doc(PATIENT).set({ name: "Patient Account", clinicRoles: { [CLINIC]: "Patient" } });
await db.collection("users").doc(STRANGER).set({ name: "No Role", clinicRoles: {} });
await db.collection("users").doc(OTHER_OWNER).set({ name: "Other Owner", clinicRoles: { [OTHER_CLINIC]: "Owner" } });
await db.collection("users").doc(SUSPENDED_OWNER).set({ name: "Suspended Owner", clinicRoles: { [SUSPENDED_CLINIC]: "Owner" } });

const t0 = Date.now();
// A chat the bot handed off an hour ago, that a person also wrote in five minutes ago.
await conv.set({
  phone: PHONE,
  patientName: "Mona Test",
  state: "handed_off",
  lastMessageAt: t0 - 60_000,
  needsHuman: true,
  handoffAtMs: t0 - 60 * 60_000,
  humanActiveAtMs: t0 - 5 * 60_000,
});
await suspendedClinic.collection("whatsapp_conversations").doc(CONV).set({ phone: PHONE, botPaused: false });

console.log("Off, by a staff member");
{
  const r = await flip(DESK, false);
  check("200 { ok: true, on: false }", r.status === 200 && r.json.ok === true && r.json.on === false, r);
  const d = await doc();
  check("botPaused true, botPausedManual true", d.botPaused === true && d.botPausedManual === true, d);
  check("botPausedBy is the caller, botPausedAtMs is now", d.botPausedBy === DESK && Number(d.botPausedAtMs) >= t0, d);
  check("the rest of the chat is untouched", d.patientName === "Mona Test" && d.needsHuman === true, d);
  const later = await loadConversation(CLINIC, PHONE, Date.now() + 30 * 24 * 60 * 60_000);
  check("the bot still treats it as held a month later", later.humanOwned === true && later.staffPaused === true, later);
  const l = await logs();
  check("an activity line was written", l.some((x) => x.userId === DESK && /off/i.test(String(x.action))), l);
}

console.log("On, by a staff member: today's Hand back");
{
  const before = Date.now();
  const r = await flip(DESK, true);
  check("200 { ok: true, on: true }", r.status === 200 && r.json.ok === true && r.json.on === true, r);
  const d = await doc();
  check("botPaused false, botPausedManual false", d.botPaused === false && d.botPausedManual === false, d);
  check("needsHuman false, humanActiveAtMs 0", d.needsHuman === false && d.humanActiveAtMs === 0, d);
  check("handledAtMs now, handledBy the caller", Number(d.handledAtMs) >= before && d.handledBy === DESK, d);
  const now = await loadConversation(CLINIC, PHONE, Date.now());
  check("the bot answers the next message (no hold left)", now.humanOwned === false && now.staffPaused === false && now.state !== "handed_off", now);
  const l = await logs();
  check("an activity line for On too", l.some((x) => x.userId === DESK && /on/i.test(String(x.action)) && !/off/i.test(String(x.action))), l);
}

console.log("the Owner can flip it too");
{
  const r = await flip(OWNER, false);
  check("Owner Off: 200", r.status === 200 && (await doc()).botPausedManual === true, r);
  const back = await flip(OWNER, true);
  check("Owner On: 200", back.status === 200 && (await doc()).botPaused === false, back);
}

console.log("who may not");
{
  const snapshot = JSON.stringify(await doc());
  const noToken = await flip(null, false);
  check("no login: 401", noToken.status === 401, noToken);
  const patient = await flip(PATIENT, false);
  check("a Patient account: 403", patient.status === 403, patient);
  const stranger = await flip(STRANGER, false);
  check("a user with no role in the clinic: 403", stranger.status === 403, stranger);
  const other = await flip(OTHER_OWNER, false);
  check("another clinic's owner naming this clinic: 403", other.status === 403, other);
  const sideways = await call(OTHER_OWNER, { clinicId: OTHER_CLINIC, conversationId: CONV, on: false });
  check("another clinic's owner sending this clinic's chat id under their own clinic: 404", sideways.status === 404, sideways);
  check(
    "and no chat was created in their clinic",
    !(await otherClinic.collection("whatsapp_conversations").doc(CONV).get()).exists,
  );
  check("this clinic's chat was not written by any of them", JSON.stringify(await doc()) === snapshot);
  const suspended = await call(SUSPENDED_OWNER, { clinicId: SUSPENDED_CLINIC, conversationId: CONV, on: false });
  check("a suspended clinic: 403", suspended.status === 403, suspended);
  check(
    "and its chat was not written",
    (await suspendedClinic.collection("whatsapp_conversations").doc(CONV).get()).data()?.botPaused === false,
  );
}

console.log("bad requests write nothing");
{
  const snapshot = JSON.stringify(await doc());
  const logCount = (await logs()).length;
  const unknown = await call(DESK, { clinicId: CLINIC, conversationId: "201999999999", on: false });
  check("unknown chat: 404", unknown.status === 404, unknown);
  check("and it was not created", !(await clinic.collection("whatsapp_conversations").doc("201999999999").get()).exists);
  for (const bad of ["false", 0, 1, null, "off"]) {
    const r = await flip(DESK, bad);
    check(`on = ${JSON.stringify(bad)}: 400`, r.status === 400, r);
  }
  const noOn = await call(DESK, { clinicId: CLINIC, conversationId: CONV });
  check("no on: 400", noOn.status === 400, noOn);
  const noId = await call(DESK, { clinicId: CLINIC, on: false });
  check("no conversationId: 400", noId.status === 400, noId);
  const slash = await call(DESK, { clinicId: CLINIC, conversationId: `${CONV}/messages/x`, on: false });
  check("a conversationId with a slash: 400", slash.status === 400, slash);
  const noClinic = await call(DESK, { conversationId: CONV, on: false });
  check("no clinicId: 400", noClinic.status === 400, noClinic);
  const junk = await call(DESK, {}, "not json");
  check("a body that is not JSON: 400", junk.status === 400, junk);
  check("the chat is unchanged", JSON.stringify(await doc()) === snapshot);
  check("no activity line for any of them", (await logs()).length === logCount);
}

console.log("a chat deleted between the read and the write");
{
  // Made deterministic by deleting the chat right after the route's own read: the route sees it
  // exist, then its update meets a missing document — NOT_FOUND, which must be a 404, not a 500.
  const RACE = conversationKey("+201000000099");
  const raceRef = clinic.collection("whatsapp_conversations").doc(RACE);
  await raceRef.set({ phone: "+201000000099", botPaused: false });
  const logCount = (await logs()).length;
  const proto = Object.getPrototypeOf(raceRef) as { get: (...a: unknown[]) => Promise<unknown> };
  const realGet = proto.get;
  proto.get = async function (this: { path: string }, ...a: unknown[]) {
    const snap = await realGet.apply(this, a);
    if (this.path === raceRef.path) await raceRef.delete();
    return snap;
  };
  let r: Awaited<ReturnType<typeof call>>;
  try {
    r = await call(DESK, { clinicId: CLINIC, conversationId: RACE, on: false });
  } finally {
    proto.get = realGet;
  }
  check("404 Conversation not found", r.status === 404 && r.json.error === "Conversation not found", r);
  check("and the chat was not brought back", !(await raceRef.get()).exists);
  check("and no activity line", (await logs()).length === logCount);
}

await db.recursiveDelete(clinic);
await db.recursiveDelete(otherClinic);
await db.recursiveDelete(suspendedClinic);
for (const uid of [OWNER, DESK, PATIENT, STRANGER, OTHER_OWNER, SUSPENDED_OWNER]) await db.collection("users").doc(uid).delete();
authServer.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
