/**
 * The Free plan's one-time samples as the server counts them, against the Firestore emulator:
 * reminders, bot replies, insurance readings, Sara's credits, and the end of the WhatsApp link.
 *
 *   npx firebase-tools@13 emulators:exec --only firestore "npx tsx tests/freePlanServer.test.mts"
 */
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-free-plan-server";
const { privateKey: PEM } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
process.env.FIREBASE_PROJECT_ID = PROJECT;
process.env.FIREBASE_CLIENT_EMAIL = `sa@${PROJECT}.iam.gserviceaccount.com`;
process.env.FIREBASE_PRIVATE_KEY = PEM;
process.env.FIRESTORE_EMULATOR_HOST ||= "127.0.0.1:8085";
process.env.NEXT_PUBLIC_FIREBASE_API_KEY ||= "test-key";
process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||= PROJECT;
process.env.ALPHA_WA_GATEWAY_URL = "https://gateway.test";
process.env.ALPHA_WA_GATEWAY_ADMIN_KEY = "admin-key";

/** Everything sent to the WhatsApp gateway; nothing leaves the machine. */
const gateway: { method: string; path: string }[] = [];
let sendFails = false;
let deleteFails = false;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith("https://gateway.test")) return realFetch(input as RequestInfo, init);
  const method = init?.method || "GET";
  gateway.push({ method, path: url.slice("https://gateway.test".length) });
  const bad = (method === "DELETE" && deleteFails) || (url.includes("/send-message") && sendFails);
  return new Response(JSON.stringify(bad ? { ok: false, error: "down" } : { ok: true, id: "m1" }), { status: bad ? 500 : 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;

const { adminDb } = await import("../src/lib/firebaseAdmin");
const { FREE_USAGE_DOC } = await import("../src/lib/freePlan");
const usageLib = await import("../src/lib/server/freePlanUsage");
const { reserveAiCredit } = await import("../src/lib/bot/aiCredits");
const { deliverWhatsAppMessage, resolveWhatsappDeliveryMode } = await import("../src/lib/whatsappDelivery");
const { clearWapilotConfigCache } = await import("../src/lib/wapilotConfig");
const db = adminDb();
const DAY = 86_400_000;

const usageRef = (id: string) => db.collection("clinics").doc(id).collection("ai_usage").doc(FREE_USAGE_DOC);
const usageOf = async (id: string) => (await usageRef(id).get()).data() || {};
let n = 0;
/** A fresh clinic per case: the plan check is cached for a minute, as in production. */
async function newClinic(tier: string, usage?: Record<string, unknown>, linked = true): Promise<string> {
  const id = `fp-${process.pid}-${(n += 1)}`;
  await db.collection("clinics").doc(id).set({ name: id, status: "Active", subscriptionTier: tier, ownerId: "o" });
  if (usage) await usageRef(id).set(usage);
  if (linked) {
    await db.collection("clinic_secrets").doc(id).set({
      wapilot: { provider: "alpha", instanceId: `clinic_${id}`, apiToken: "t", apiBaseUrl: "https://gateway.test/api/v2" },
      metaSocial: { keep: true },
    });
  }
  return id;
}
const reminder = (clinicId: string, k: string, phone = "+201000000001") =>
  deliverWhatsAppMessage({ clinicId, to: phone, text: "reminder", audience: "patient", queue: { key: k, type: "reminder24h", patientName: "Test" } });

console.log("taking a sample");
{
  const id = await newClinic("Free", { reminders: 45 });
  const got = await Promise.all(Array.from({ length: 12 }, () => usageLib.takeSample(id, "reminders")));
  assert.equal(got.filter((g) => g.ok).length, 5, "twelve at once against five left: exactly five go");
  assert.equal((await usageOf(id)).reminders, 50, "and the counter stops at fifty");
  await usageLib.giveBackSample(id, "reminders");
  assert.equal((await usageOf(id)).reminders, 49, "a send that failed is given back");

  const readings = await newClinic("Free", { insuranceReads: 10 });
  assert.equal(await usageLib.sampleAvailable(readings, "insuranceReads"), false);
  assert.equal(await usageLib.sampleAvailable(id, "insuranceReads"), true);

  const paid = await newClinic("Pro");
  assert.equal(await usageLib.sampleAvailable(paid, "insuranceReads"), true);
  assert.equal((await usageLib.takeSample(paid, "reminders")).ok, true, "a paid clinic is never counted");
  assert.deepEqual(await usageOf(paid), {}, "and gets no Free counters");
}

console.log("reminders");
{
  const id = await newClinic("Free", { reminders: 49, whatsappLinkedAt: Date.now() });
  assert.deepEqual(await reminder(id, "a"), { mode: "auto", sent: true });
  assert.equal((await usageOf(id)).reminders, 50);
  assert.equal((await reminder(id, "b")).mode, "queued", "the 51st waits in the hand-sending list, it is not lost");
  assert.ok((await db.doc(`clinics/${id}/whatsapp_outbox/b`).get()).exists);

  const failing = await newClinic("Free", { reminders: 3, whatsappLinkedAt: Date.now() });
  sendFails = true;
  await assert.rejects(reminder(failing, "c"));
  sendFails = false;
  assert.equal((await usageOf(failing)).reminders, 3, "a failed send costs nothing");

  const receipt = await deliverWhatsAppMessage({ clinicId: failing, to: "+201000000002", text: "receipt", audience: "patient" });
  assert.equal(receipt.mode, "manual", "on Free only reminders go out on their own; a receipt opens WhatsApp for the desk");
  const reply = await deliverWhatsAppMessage({ clinicId: failing, to: "+201000000002", text: "hello", audience: "patient", thread: { author: "staff" } });
  assert.equal(reply.mode, "auto", "a person answering a chat still can");
  assert.equal((await usageOf(failing)).reminders, 3, "neither counts as a reminder");
  assert.equal(await resolveWhatsappDeliveryMode(failing), "manual");
  assert.equal(await resolveWhatsappDeliveryMode(failing, { purpose: "bot" }), "auto");

  const paid = await newClinic("Premium");
  assert.deepEqual(await reminder(paid, "d"), { mode: "auto", sent: true });
  assert.equal(await resolveWhatsappDeliveryMode(paid), "auto", "paid clinics are unchanged");
}

console.log("AI credits");
{
  const id = await newClinic("Free", { creditsUsed: 49, botReplies: 99 });
  const sara = await reserveAiCredit(id, 1);
  assert.equal(sara.ok, true);
  if (sara.ok) await sara.charge("chat", "q", 1);
  assert.equal((await usageOf(id)).creditsUsed, 50);
  assert.deepEqual(await reserveAiCredit(id, 1), { ok: false, reason: "no_credits" });
  const bot = await reserveAiCredit(id, 1, { for: "bot" });
  assert.equal(bot.ok, true, "the bot has its own hundred: Sara's being gone does not stop it");
  if (bot.ok) await bot.charge("whatsapp_voice", "v", 1);
  assert.equal((await usageOf(id)).creditsUsed, 50, "hearing a voice note does not take Sara's credits");
  assert.equal((await usageOf(id)).botReplies, 99, "nor a reply: the answer that follows is the one counted");
  await usageRef(id).set({ botReplies: 100 }, { merge: true });
  assert.deepEqual(await reserveAiCredit(id, 1, { for: "bot" }), { ok: false, reason: "no_credits" });

  const fresh = await newClinic("Free");
  assert.deepEqual(await reserveAiCredit(fresh, 1, { for: "background" }), { ok: false, reason: "plan" }, "nothing the clinic did not ask for eats the fifty");

  const paid = await newClinic("Pro");
  const r = await reserveAiCredit(paid, 1, { for: "bot" });
  assert.equal(r.ok, true);
  if (r.ok) await r.charge("whatsapp_voice", "v", 1);
  const month = new Date().toISOString().slice(0, 7);
  assert.equal((await db.doc(`clinics/${paid}/ai_usage/${month}`).get()).data()?.creditsUsed, 1, "a paid clinic is charged by the month as before");
}

console.log("the end of the WhatsApp link");
{
  const now = Date.now();
  const old = await newClinic("Free", { whatsappLinkedAt: now - 30 * DAY });
  const spent = await newClinic("Free", { whatsappLinkedAt: now - DAY, reminders: 50, botReplies: 100 });
  const half = await newClinic("Free", { whatsappLinkedAt: now - DAY, reminders: 50 });
  const downgraded = await newClinic("Free");
  const unlinked = await newClinic("Free", undefined, false);
  const paid = await newClinic("Pro", { whatsappLinkedAt: now - 90 * DAY });
  const own = await newClinic("Free", { whatsappLinkedAt: now - 40 * DAY });
  await db.collection("clinic_secrets").doc(own).set({ wapilot: { instanceId: "x", apiToken: "y", apiBaseUrl: "https://api.wapilot.net/api/v2" } });
  const told: string[] = [];
  const tell = async (clinicId: string, _m: { title: string; body: string }) => void told.push(clinicId);

  gateway.length = 0;
  await usageLib.sweepWhatsappLines(now, tell);
  clearWapilotConfigCache();
  const linkedStill = async (id: string) => !!(await db.collection("clinic_secrets").doc(id).get()).data()?.wapilot;
  const deleted = gateway.filter((g) => g.method === "DELETE").map((g) => g.path.split("/").pop());
  assert.ok(deleted.includes(`clinic_${old}`) && deleted.includes(`clinic_${spent}`), "thirty days, or both gifts gone");
  assert.equal(await linkedStill(old), false);
  assert.equal(await linkedStill(spent), false);
  assert.deepEqual((await db.collection("clinic_secrets").doc(old).get()).data()?.metaSocial, { keep: true }, "only the WhatsApp link is removed");
  assert.equal((await usageOf(old)).whatsappEndedAt, now);
  assert.equal(await linkedStill(half), true, "one gift left keeps the line");
  assert.equal(await linkedStill(downgraded), true);
  assert.equal((await usageOf(downgraded)).whatsappLinkedAt, now, "a clinic moved down to Free starts its thirty days now");
  assert.deepEqual(await usageOf(unlinked), {});
  assert.equal(await linkedStill(paid), true, "never a paid clinic");
  assert.equal(await linkedStill(own), true, "a clinic on its own provider takes no room on our server");
  assert.ok(told.includes(old) && told.includes(spent) && !told.includes(half) && !told.includes(paid));

  told.length = 0;
  await usageLib.sweepWhatsappLines(now + 3_600_000, tell);
  assert.ok(!told.includes(old), "told once, not every hour");

  const soon = await newClinic("Free", { whatsappLinkedAt: now - 28 * DAY });
  told.length = 0;
  await usageLib.sweepWhatsappLines(now, tell);
  await usageLib.sweepWhatsappLines(now + 3_600_000, tell);
  assert.equal(told.filter((t) => t === soon).length, 1, "warned once, a few days before");
  assert.equal(await linkedStill(soon), true);

  const stuck = await newClinic("Free", { whatsappLinkedAt: now - 31 * DAY });
  deleteFails = true;
  await usageLib.sweepWhatsappLines(now, tell);
  deleteFails = false;
  assert.equal(await linkedStill(stuck), true, "the server did not answer: keep the record and try again next hour");
  await usageLib.sweepWhatsappLines(now + 3_600_000, tell);
  assert.equal(await linkedStill(stuck), false);

  assert.equal(await usageLib.whatsappLinkRefusal(old), "free-whatsapp-ended", "an ended sample cannot be linked again");
  assert.equal(await usageLib.whatsappLinkRefusal(half), null);
  assert.equal(await usageLib.whatsappLinkRefusal(paid), null);
}

console.log("an expired plan");
{
  const { Timestamp } = await import("firebase-admin/firestore");
  const now = Date.now();
  const withPlan = async (patch: Record<string, unknown>, tier = "Pro") => {
    const id = await newClinic(tier);
    await db.collection("clinics").doc(id).set(patch, { merge: true });
    return id;
  };
  const ended = await withPlan({ expiresAt: Timestamp.fromMillis(now - 60_000) });
  const trial = await withPlan({ expiresAt: Timestamp.fromMillis(now - DAY) }, "Free Trial");
  const byHand = await withPlan({ status: "Expired" });
  const soon = await withPlan({ expiresAt: Timestamp.fromMillis(now + 2 * DAY) });
  const later = await withPlan({ expiresAt: Timestamp.fromMillis(now + 40 * DAY) });
  const suspended = await withPlan({ status: "Suspended" });
  const typo = await withPlan({ expiresAt: "2020-01-01" });
  const told: string[] = [];
  const tell = async (clinicId: string, _m: { title: string; body: string }) => void told.push(clinicId);
  const linkedStill = async (id: string) => !!(await db.collection("clinic_secrets").doc(id).get()).data()?.wapilot;

  await usageLib.sweepWhatsappLines(now, tell);
  await usageLib.sweepWhatsappLines(now + 3_600_000, tell);
  for (const id of [ended, trial, byHand]) assert.equal(await linkedStill(id), false, "an expired plan is unlinked");
  for (const id of [soon, later, suspended, typo]) assert.equal(await linkedStill(id), true);
  assert.equal(told.filter((t) => t === ended).length, 1);
  assert.equal(told.filter((t) => t === soon).length, 1, "warned once, a few days before");
  assert.ok(!told.includes(later) && !told.includes(suspended));

  // Renewed after the warning: the line stays, and the next end is warned about again.
  await db.collection("clinics").doc(soon).set({ expiresAt: Timestamp.fromMillis(now + 32 * DAY) }, { merge: true });
  await usageLib.sweepWhatsappLines(now + 30 * DAY, tell);
  assert.equal(await linkedStill(soon), true);
  assert.equal(told.filter((t) => t === soon).length, 2);
}

console.log("the WhatsApp add-on on a paid plan");
{
  const { Timestamp } = await import("firebase-admin/firestore");
  const now = Date.now();
  const month = new Date().toISOString().slice(0, 7);
  const on = { whatsappIntegration: true, whatsappBot: true };
  const withPlan = async (tier: string, patch: Record<string, unknown>) => {
    const id = await newClinic(tier);
    await db.collection("clinics").doc(id).set(patch, { merge: true });
    return id;
  };
  const monthOf = async (id: string) => (await db.doc(`clinics/${id}/ai_usage/${month}`).get()).data();

  // The bot counts replies of its own; Sara's credits are a separate count.
  const small = await withPlan("Starter", { whatsappAddon: "small", features: on });
  await db.doc(`clinics/${small}/ai_usage/${month}`).set({ creditsUsed: 50, botReplies: 299 });
  assert.deepEqual(await reserveAiCredit(small, 1), { ok: false, reason: "no_credits" }, "Sara's fifty are used");
  const voice = await reserveAiCredit(small, 1, { for: "bot" });
  assert.equal(voice.ok, true, "the bot still has a reply left");
  if (voice.ok) await voice.charge("whatsapp_voice", "v", 1);
  assert.equal((await monthOf(small))?.creditsUsed, 50);
  await db.doc(`clinics/${small}/ai_usage/${month}`).set({ botReplies: 300 }, { merge: true });
  assert.deepEqual(await reserveAiCredit(small, 1, { for: "bot" }), { ok: false, reason: "no_credits" });
  const { firestoreProSink } = await import("../src/lib/botPro/proContext");
  await firestoreProSink(small, "q").charge(3, { model: "test" } as never);
  assert.deepEqual([(await monthOf(small))?.creditsUsed, (await monthOf(small))?.botReplies], [50, 301], "the Pro brain counts one reply too");
  const fresh = await withPlan("Starter", {});
  assert.deepEqual(await reserveAiCredit(fresh, 1, { for: "background" }), { ok: false, reason: "plan" }, "nothing unasked for eats fifty credits");
  const vip = await newClinic("Premium");
  assert.equal((await reserveAiCredit(vip, 1, { for: "background" })).ok, true, "VIP as before");

  // Linking.
  assert.equal(await usageLib.whatsappLinkRefusal(small), null);
  assert.equal(await usageLib.whatsappLinkRefusal(fresh), "plan-no-whatsapp");
  assert.equal(await usageLib.whatsappLinkRefusal(vip), null);

  // Its end.
  const over = await withPlan("Growth", { whatsappAddon: "small", features: on, whatsappEndsAt: Timestamp.fromMillis(now - 60_000) });
  const soon = await withPlan("Growth", { whatsappAddon: "small", features: on, whatsappEndsAt: Timestamp.fromMillis(now + 2 * DAY) });
  const open = await withPlan("Growth", { whatsappAddon: "small", features: on, whatsappEndsAt: null });
  const vipOld = await withPlan("Premium", { whatsappEndsAt: Timestamp.fromMillis(now - DAY) });
  assert.equal(await usageLib.whatsappLinkRefusal(over), "plan-no-whatsapp");
  const told: { id: string; body: string }[] = [];
  await usageLib.sweepWhatsappLines(now, async (id, m) => void told.push({ id, body: m.body }));
  const linkedStill = async (id: string) => !!(await db.collection("clinic_secrets").doc(id).get()).data()?.wapilot;
  assert.equal(await linkedStill(over), false);
  for (const id of [soon, open, small, vipOld]) assert.equal(await linkedStill(id), true);
  assert.deepEqual(told.filter((t) => [over, soon].includes(t.id)).length, 2, "one is told it ended, one that it will");
  assert.ok(told.filter((t) => t.id === over).every((t) => !t.body.includes("اشتراك العيادة خلص")), "their plan has not ended, only WhatsApp");
}

console.log("freePlanServer: ok");
process.exit(0);
