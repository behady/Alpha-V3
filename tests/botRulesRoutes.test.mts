/**
 * The Bot rules page's API, end to end against the Firestore emulator.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npx tsx tests/botRulesRoutes.test.mts
 *
 * Proves: approving a card into a full box asks which line to replace; with one named it replaces
 * it and keeps a version; a rejected card is remembered; only the owner/admin may save; the clash
 * check never blocks a save when the model fails.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-bot-rules-routes";
const CLINIC = "R1";
const ADMIN = "admin-1";
const DESK = "desk-1";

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
// The switch route imports the bot, which reaches the browser Firebase config on load.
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
const { setLearningModelForTests } = await import("../src/lib/bot/learn/model");
const { findClashes } = await import("../src/lib/bot/rules/clashCheck");
const rulesRoute = await import("../src/app/api/whatsapp/rules/route");
const suggestionsRoute = await import("../src/app/api/whatsapp/rules/suggestions/route");
const slangRoute = await import("../src/app/api/whatsapp/rules/slang/route");
const switchRoute = await import("../src/app/api/whatsapp/rules/switch/route");

const db = adminDb();
let passed = 0;
const check = async (name: string, fn: () => Promise<void> | void) => {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

for (const name of ["default", "(default)"]) {
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/${name}/documents`, { method: "DELETE" });
}

// --- seed ---------------------------------------------------------------------------------
await db.doc(`clinics/${CLINIC}`).set({ name: CLINIC, status: "Active" });
await db.doc(`clinics/${CLINIC}/settings/whatsapp`).set({ botAiEnabled: true });
await db.doc(`users/${ADMIN}`).set({ name: "Owner", clinicRoles: { [CLINIC]: "Admin" } });
await db.doc(`users/${DESK}`).set({ name: "Desk", clinicRoles: { [CLINIC]: "Receptionist" }, clinicPermissions: { [CLINIC]: ["whatsapp.view"] } });

const FULL = Array.from({ length: 15 }, (_, i) => `قاعدة رقم ${"ابجدهوزحطيكلمنس"[i]}`);
await db.doc(`clinics/${CLINIC}/bot_rules/current`).set({ offers: [], alwaysDo: FULL, neverSay: [], handoffWhen: [], tone: "warm", prices: "ranges" });

const card = (id: string, over: Record<string, unknown> = {}) =>
  db.doc(`clinics/${CLINIC}/bot_suggestions/${id}`).set({
    kind: "rule",
    box: "alwaysDo",
    text: "ابعت اللوكيشن لو المريض سأل فين",
    proof: [{ chatId: "c1", quote: "فين العيادة", by: "patient" }],
    fingerprint: id,
    status: "open",
    ...over,
  });
await card("card1");
await card("card2", { text: "متقولش مواعيد مش موجودة" });

let clashReply: unknown = { clashes: [] };
setLearningModelForTests({
  async generate() {
    if (clashReply instanceof Error) throw clashReply;
    return { json: clashReply, usage: { inTok: 1, outTok: 1 } };
  },
});

const req = (url: string, method: string, uid: string | null, body?: unknown) =>
  new Request(`http://localhost${url}`, {
    method,
    headers: { ...(uid ? { authorization: `Bearer ${idToken(uid)}` } : {}), "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

const versions = async () => (await db.collection(`clinics/${CLINIC}/bot_rules_versions`).get()).size;

await check("approving into a full box without naming a line to replace is 409", async () => {
  const res = await suggestionsRoute.POST(req("/api/whatsapp/rules/suggestions", "POST", ADMIN, { clinicId: CLINIC, id: "card1", decision: "approve" }));
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.full, true);
  assert.equal(body.box, "alwaysDo");
  assert.equal((await db.doc(`clinics/${CLINIC}/bot_suggestions/card1`).get()).data()?.status, "open");
});

await check("with a line named, the new line takes its place and a version is kept", async () => {
  const before = await versions();
  const res = await suggestionsRoute.POST(req("/api/whatsapp/rules/suggestions", "POST", ADMIN, { clinicId: CLINIC, id: "card1", decision: "approve", replaceLine: FULL[3] }));
  assert.equal(res.status, 200, await res.clone().text());
  const rules = (await db.doc(`clinics/${CLINIC}/bot_rules/current`).get()).data();
  assert.equal(rules?.alwaysDo[3], "ابعت اللوكيشن لو المريض سأل فين");
  assert.equal(rules?.alwaysDo.length, 15);
  assert.equal(await versions(), before + 1);
  assert.equal((await db.doc(`clinics/${CLINIC}/bot_suggestions/card1`).get()).data()?.status, "approved");
});

await check("a rejected card is remembered", async () => {
  const res = await suggestionsRoute.POST(req("/api/whatsapp/rules/suggestions", "POST", ADMIN, { clinicId: CLINIC, id: "card2", decision: "reject" }));
  assert.equal(res.status, 200);
  const rejected = await db.collection(`clinics/${CLINIC}/bot_suggestions`).where("status", "==", "rejected").get();
  assert.deepEqual(rejected.docs.map((d) => d.id), ["card2"]);
});

await check("open cards are listed", async () => {
  await card("card3", { kind: "question", text: "بتشتغلوا يوم الجمعة؟", answers: ["أيوة", "لا"], box: "alwaysDo" });
  const res = await suggestionsRoute.GET(req(`/api/whatsapp/rules/suggestions?clinicId=${CLINIC}`, "GET", ADMIN));
  const body = await res.json();
  assert.deepEqual(body.cards.map((c: { id: string }) => c.id), ["card3"]);
});

await check("a question answered becomes a line", async () => {
  await db.doc(`clinics/${CLINIC}/bot_rules/current`).set({ alwaysDo: [] }, { merge: true });
  const res = await suggestionsRoute.POST(req("/api/whatsapp/rules/suggestions", "POST", ADMIN, { clinicId: CLINIC, id: "card3", decision: "approve", answer: "أيوة" }));
  assert.equal(res.status, 200, await res.clone().text());
  const rules = (await db.doc(`clinics/${CLINIC}/bot_rules/current`).get()).data();
  assert.ok(rules?.alwaysDo.some((l: string) => l.includes("بتشتغلوا يوم الجمعة") && l.includes("أيوة")));
});

await check("the desk cannot save the rules", async () => {
  const res = await rulesRoute.PUT(req("/api/whatsapp/rules", "PUT", DESK, { clinicId: CLINIC, rules: { alwaysDo: ["x"] } }));
  assert.equal(res.status, 403);
});

await check("a clash is shown first; force saves anyway", async () => {
  clashReply = { clashes: ["النبرة رسمية بس قاعدة بتقول اتكلم عامية"] };
  const rules = { alwaysDo: ["اتكلم عامية"], tone: "formal" };
  const first = await (await rulesRoute.PUT(req("/api/whatsapp/rules", "PUT", ADMIN, { clinicId: CLINIC, rules }))).json();
  assert.deepEqual(first.clashes, ["النبرة رسمية بس قاعدة بتقول اتكلم عامية"]);
  assert.equal(first.saved, undefined);
  const forced = await (await rulesRoute.PUT(req("/api/whatsapp/rules", "PUT", ADMIN, { clinicId: CLINIC, rules, force: true }))).json();
  assert.equal(forced.saved, true);
  clashReply = { clashes: [] };
});

await check("GET shows the rules, the switch and the versions", async () => {
  const body = await (await rulesRoute.GET(req(`/api/whatsapp/rules?clinicId=${CLINIC}`, "GET", ADMIN))).json();
  assert.deepEqual(body.rules.alwaysDo, ["اتكلم عامية"]);
  assert.equal(body.live, false);
  assert.ok(body.versions.length >= 2);
});

await check("going back to a version restores it as a new version", async () => {
  const before = await versions();
  const res = await rulesRoute.POST(req("/api/whatsapp/rules", "POST", ADMIN, { clinicId: CLINIC, restore: 1 }));
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(await versions(), before + 1);
});

await check("a slang word is removed", async () => {
  await db.doc(`clinics/${CLINIC}/bot_slang/current`).set({ entries: [{ phrase: "س٦", meaning: "الساعة ٦ بالليل" }], removed: [] });
  const res = await slangRoute.DELETE(req("/api/whatsapp/rules/slang", "DELETE", ADMIN, { clinicId: CLINIC, phrase: "س٦" }));
  assert.equal(res.status, 200);
  const list = await (await slangRoute.GET(req(`/api/whatsapp/rules/slang?clinicId=${CLINIC}`, "GET", ADMIN))).json();
  assert.deepEqual(list.local, []);
  assert.ok(list.removed.includes("س٦"));
});

await check("switch: the draft is built from the old settings, approve switches, undo goes back", async () => {
  await db.doc(`clinics/${CLINIC}/settings/whatsapp`).set({ botBrief: { tone: "formal", focus: "اعرض الكشف" }, botCoaching: "" }, { merge: true });
  const draft = await (await switchRoute.POST(req("/api/whatsapp/rules/switch", "POST", ADMIN, { clinicId: CLINIC, step: "draft" }))).json();
  assert.equal(draft.rules.tone, "formal");
  assert.deepEqual(draft.rules.alwaysDo, ["اعرض الكشف"]);
  const approved = await switchRoute.POST(req("/api/whatsapp/rules/switch", "POST", ADMIN, { clinicId: CLINIC, step: "approve" }));
  assert.equal(approved.status, 200, await approved.clone().text());
  let s = (await db.doc(`clinics/${CLINIC}/settings/whatsapp`).get()).data();
  assert.equal(s?.botRulesLive, true);
  assert.deepEqual((await db.doc(`clinics/${CLINIC}/bot_rules/current`).get()).data()?.alwaysDo, ["اعرض الكشف"]);
  const undone = await switchRoute.POST(req("/api/whatsapp/rules/switch", "POST", ADMIN, { clinicId: CLINIC, step: "undo" }));
  assert.equal(undone.status, 200);
  s = (await db.doc(`clinics/${CLINIC}/settings/whatsapp`).get()).data();
  assert.equal(s?.botRulesLive, false);
});

await check("switch: undo after 31 days is refused", async () => {
  await db.doc(`clinics/${CLINIC}/settings/whatsapp`).set({ botRulesLive: true, botRulesSwitchedAtMs: Date.now() - 31 * 86_400_000 }, { merge: true });
  const res = await switchRoute.POST(req("/api/whatsapp/rules/switch", "POST", ADMIN, { clinicId: CLINIC, step: "undo" }));
  assert.equal(res.status, 409);
  assert.equal((await db.doc(`clinics/${CLINIC}/settings/whatsapp`).get()).data()?.botRulesLive, true);
});

await check("switch: the desk cannot switch the clinic", async () => {
  const res = await switchRoute.POST(req("/api/whatsapp/rules/switch", "POST", DESK, { clinicId: CLINIC, step: "approve" }));
  assert.equal(res.status, 403);
});

await check("the clash check never fails a save: a model error is no clashes", async () => {
  const rules = { offers: [], alwaysDo: ["x"], neverSay: [], handoffWhen: [], tone: "warm" as const, prices: "ranges" as const };
  const throwing = { generate: async () => { throw new Error("down"); } };
  assert.deepEqual(await findClashes(rules, {}, [], throwing), []);
  let calls = 0;
  const counting = { generate: async () => { calls += 1; return { json: { clashes: [] }, usage: { inTok: 0, outTok: 0 } }; } };
  await findClashes({ ...rules, alwaysDo: [] }, {}, [], counting);
  assert.equal(calls, 0, "nothing written, nothing to check");
});

console.log(`${passed} passed`);
authServer.close();
process.exit(0);
