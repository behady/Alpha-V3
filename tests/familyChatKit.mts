/**
 * The bench the family chats run on (familyBooking, familyChange, familyWriter): the real bot code against the
 * Firestore emulator, LIVE turns, with the WhatsApp send and the model stubbed. Import it first:
 * it sets the environment before any of src is read. Every name is invented.
 */
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = `demo-family-${process.pid}-${Date.now()}`;
const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
process.env.FIREBASE_PROJECT_ID = PROJECT;
process.env.FIREBASE_CLIENT_EMAIL = `sa@${PROJECT}.iam.gserviceaccount.com`;
process.env.FIREBASE_PRIVATE_KEY = privateKey;
process.env.FIRESTORE_EMULATOR_HOST ||= "127.0.0.1:8085";
for (const k of ["API_KEY", "AUTH_DOMAIN", "PROJECT_ID", "STORAGE_BUCKET", "MESSAGING_SENDER_ID", "APP_ID"]) process.env[`NEXT_PUBLIC_FIREBASE_${k}`] ||= "test";
process.env.GEMINI_API_KEY = "test";
process.env.GEMINI_PRO_API_KEY = "test";
process.env.GEMINI_RULEBOOK_CACHE = "off";
process.env.GEMINI_PRO_RULEBOOK_CACHE = "off";
delete process.env.CLAUDE_STANDARD_CLINICS;
delete process.env.CLAUDE_PRO_CLINICS;
// Nothing here may hang CI.
setTimeout(() => { console.error("family replay: timed out"); process.exit(1); }, 150_000).unref();

export type Said = { action: string; reply: string; [k: string]: unknown };
export type Step = Said | ((prompt: string) => Said);
const LOOKUPS = new Set(["find_slots"]);
/** One script per chat text, so two turns running side by side each read their own. */
let script: Step[] = [];
/** The WhatsApp line: down = every send fails. */
export const line = { down: false };
/** For turns run side by side on the real clock: what the model says next. */
export const setScript = (steps: Step[]) => { script = [...steps]; };
/** What the model was asked and the patient was sent in the last turn. */
export let prompts: string[] = [];
export let sent: string[] = [];
globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
  const body = String(init?.body || "");
  if (!String(url).includes("generativelanguage")) {
    if (line.down && body.includes("chat_id")) return new Response(JSON.stringify({ error: "down" }), { status: 500 });
    try {
      const m = JSON.parse(body);
      if (typeof m.text === "string") sent.push(m.text);
    } catch { /* a push, or anything else: not a message */ }
    return new Response(JSON.stringify({ id: "m1" }), { headers: { "content-type": "application/json" } });
  }
  prompts.push(body);
  const next = script.shift();
  if (!next) {
    console.error("the model was called more often than the test expects");
    process.exit(1);
  }
  let said: Said;
  try {
    said = typeof next === "function" ? next(body) : next;
  } catch (e) {
    console.error(e);
    process.exit(1);
  }
  const { action, ...rest } = said;
  const tool = body.includes("functionDeclarations");
  const part = !tool ? { text: JSON.stringify(said) } : LOOKUPS.has(action) ? { functionCall: { name: action, args: rest } } : { functionCall: { name: "reply", args: said } };
  return new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts: [part] }, finishReason: "STOP" }] }), { headers: { "content-type": "application/json" } });
}) as typeof fetch;

const { adminDb } = await import("../src/lib/firebaseAdmin");
const { respondToPatientMessage } = await import("../src/lib/bot/respond");
const { recordThreadMessage } = await import("../src/lib/bot/thread");
const { conversationKey } = await import("../src/lib/bot/conversation");
const { clinicNow } = await import("../src/lib/publicBooking");
const { shiftDateKey } = await import("../src/lib/bot/relativeDay");
const { firestorePatientStore, patientWithMainPhone } = await import("../src/lib/patientPhoneLookup");

export { respondToPatientMessage, recordThreadMessage, conversationKey, shiftDateKey, firestorePatientStore, patientWithMainPhone };
export const db = adminDb();
export const tomorrow = shiftDateKey(clinicNow().dateKey, 1);
export const ADDRESS = "15 شارع التجربة";
export const PHONE = "+201000000001";

export async function clinic(id: string, o: { mode?: string; pro?: boolean; known?: string } = {}) {
  const ref = db.collection("clinics").doc(id);
  await ref.set({ name: "Alpha", status: "Active", plan: "Pro", features: { whatsappIntegration: true, whatsappBot: true, aiChat: true, whatsappPro: true } });
  await ref.collection("settings").doc("clinic_info").set({
    name: "Alpha", address: ADDRESS, schedule: { start: "14:00", end: "21:00", slotDuration: 60, offDays: [], configuredAt: 1 },
  });
  await ref.collection("settings").doc("whatsapp").set({
    botEnabled: true, botAnswerStrangers: true, deliveryMode: "auto", botHumanTouch: false, botAutoConfirmBookings: true, botCanCancel: true,
    ...(o.mode ? { botMode: o.mode } : {}), ...(o.pro ? { botAiBrain: "pro" } : {}),
  });
  await db.collection("clinic_secrets").doc(id).set({ wapilot: { instanceId: "i", apiToken: "t" } });
  if (o.known) await ref.collection("patients").doc("p1").set({ name: o.known, phone: PHONE, phoneKeys: ["1000000001"] });
  return ref;
}

export function chat(clinicId: string, o: { dryRun?: boolean } = {}) {
  const ref = db.collection("clinics").doc(clinicId);
  let clock = Date.now() - 3 * 60 * 60 * 1000;
  /** Send one message; the clock moves two minutes, so no turn is throttled or taken for a repeat. */
  const say = async (text: string, steps: Step[] = []) => {
    clock += 120_000;
    script = [...steps];
    prompts = [];
    sent = [];
    await recordThreadMessage(clinicId, PHONE, { direction: "in", author: "patient", text, channel: "meta" }, clock);
    const out = (await respondToPatientMessage({ clinicId, chatId: PHONE, phone: PHONE, text, now: clock, receivedAt: clock, dryRun: o.dryRun === true })) as { status: string; reason: string; text: string };
    assert.equal(out.status, "replied", `"${text}" was not answered: ${JSON.stringify(out)}`);
    assert.equal(script.length, 0, `"${text}": the model was asked ${steps.length - script.length} of ${steps.length} times (${out.reason})`);
    return out;
  };
  const all = async (c: string) => (await ref.collection(c).get()).docs.map((d) => ({ id: d.id, ...d.data() }) as Record<string, any>);
  return {
    say,
    patients: () => all("patients"),
    visits: async () => (await all("appointments")).sort((a, b) => String(a.time).localeCompare(String(b.time))),
    saved: async () => (await ref.collection("whatsapp_conversations").doc(conversationKey(PHONE)).get()).data() || {},
    ref,
  };
}

/** The id Pro was given for a time, read from what find_slots returned. */
export const idOf = (prompt: string, clock: string): string => {
  const plain = prompt.replace(/\\"/g, '"');
  const hits = [...plain.matchAll(/"id":"(s\d+)","label":"([^"]*)"/g)].filter((m) => m[2].includes(clock));
  assert.ok(hits.length, `no slot at ${clock}`);
  return hits[hits.length - 1][1];
};
