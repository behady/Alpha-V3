/**
 * /api/automation/bot-learn end to end, against the Firestore emulator, with a fake model.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npx tsx tests/botLearnRoute.test.mts
 *
 * Proves: the "Read new chats" button writes suggestion cards and slang; a second run while one is
 * going gets 409; the old daily coach stands down for a clinic on the Bot rules page.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-bot-learn";
const CLINIC = "L1";
const UID = "admin-1";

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
process.env.CRON_SECRET = "test-cron-secret";
process.env.GEMINI_API_KEY = "not-a-real-key";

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
const learn = await import("../src/app/api/automation/bot-learn/route");
const coach = await import("../src/app/api/automation/bot-coach/route");

const db = adminDb();
let passed = 0;
const check = async (name: string, fn: () => Promise<void> | void) => {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

// --- seed ---------------------------------------------------------------------------------
// A clean database each run: the lock, the cards and the glossary from a previous run would hide this one's.
for (const name of ["default", "(default)"]) {
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/${name}/documents`, { method: "DELETE" });
}
await db.doc(`clinics/${CLINIC}`).set({ name: CLINIC, status: "Active" });
await db.doc(`clinics/${CLINIC}/settings/whatsapp`).set({ botAiEnabled: true, botRulesLive: true, botMode: "ai_first" });
await db.doc(`users/${UID}`).set({ name: "Owner", clinicRoles: { [CLINIC]: "Admin" } });
const now = Date.now();
const convo = db.doc(`clinics/${CLINIC}/whatsapp_conversations/201000000001`);
await convo.set({ lastMessageAt: now - 60_000, aiUsed: true });
await convo.collection("messages").doc("a").set({ author: "patient", text: "التلات س٦ ينفع؟", at: now - 120_000 });
await convo.collection("messages").doc("b").set({ author: "staff", text: "احنا فاتحين يوم الجمعة من بعد الصلاة", at: now - 90_000 });
await db.collection(`clinics/${CLINIC}/bot_misses`).doc("m1").set({ text: "التلات س٦ ينفع؟", reason: "ai_unsure", atMs: now - 100_000 });

const calls: string[] = [];
setLearningModelForTests({
  async generate(prompt) {
    calls.push(prompt);
    if (prompt.startsWith("These are WhatsApp messages")) return { json: { tags: [{ id: "m1", audience: "patient" }] }, usage: { inTok: 5, outTok: 2 } };
    return {
      json: {
        cards: [{ kind: "fact", box: "facts.hours", text: "فاتحين يوم الجمعة بعد الصلاة", proof: [{ chatId: "201000000001", quote: "فاتحين يوم الجمعة", by: "staff" }] }],
        slang: [{ phrase: "س٦", meaning: "الساعة ٦ بالليل" }],
        handoffTopics: [],
      },
      usage: { inTok: 50, outTok: 20 },
    };
  },
});

const press = () =>
  learn.POST(new Request(`http://localhost/api/automation/bot-learn?clinicId=${CLINIC}`, { method: "POST", headers: { authorization: `Bearer ${idToken(UID)}` } }));

await check("the button writes a card, the slang and the tag", async () => {
  const res = await press();
  assert.equal(res.status, 200, await res.clone().text());
  const body = await res.json();
  assert.equal(body.cards, 1);
  const cards = await db.collection(`clinics/${CLINIC}/bot_suggestions`).get();
  assert.equal(cards.size, 1);
  assert.equal(cards.docs[0].data().status, "open");
  const slang = (await db.doc(`clinics/${CLINIC}/bot_slang/current`).get()).data();
  assert.deepEqual(slang?.entries.map((e: { phrase: string }) => e.phrase), ["س٦"]);
  assert.equal((await db.doc(`clinics/${CLINIC}/bot_misses/m1`).get()).data()?.audience, "patient");
  const state = (await db.doc(`clinics/${CLINIC}/bot_learning/state`).get()).data();
  assert.equal(state?.lockUntilMs, 0);
  assert.ok(state?.lastRunMs >= now);
});

await check("a second run while one is going gets 409", async () => {
  await db.doc(`clinics/${CLINIC}/bot_learning/state`).set({ lockUntilMs: Date.now() + 60_000 }, { merge: true });
  const before = calls.length;
  const res = await press();
  assert.equal(res.status, 409);
  assert.equal(calls.length, before, "no model call");
  await db.doc(`clinics/${CLINIC}/bot_learning/state`).set({ lockUntilMs: 0 }, { merge: true });
});

await check("a stranger cannot press the button", async () => {
  const res = await learn.POST(new Request(`http://localhost/api/automation/bot-learn?clinicId=${CLINIC}`, { method: "POST" }));
  assert.equal(res.status, 401);
});

await check("the old daily coach stands down for a clinic on the Bot rules page", async () => {
  const res = await coach.GET(new Request("http://localhost/api/automation/bot-coach", { headers: { authorization: "Bearer test-cron-secret" } }));
  const body = await res.json();
  const mine = body.clinics.find((c: { clinicId: string }) => c.clinicId === CLINIC);
  assert.equal(mine.skipped, "rules_page");
});

console.log(`${passed} passed`);
authServer.close();
process.exit(0);
