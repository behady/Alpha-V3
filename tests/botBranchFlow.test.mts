/**
 * Whole conversations with a clinic that has two branches, through the real bot code against the
 * Firestore emulator. Nothing is sent (dryRun) and Google is never called: the model's answers are
 * scripted here, and its prompt is read to see what it was told.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npm run test:bot-branch-flow
 */
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = `demo-bot-branch-${Date.now()}`;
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

/** What the "model" answers next, and everything it was asked. */
type Said = { action: string; reply: string; [k: string]: unknown };
let script: Array<Said | ((prompt: string) => Said)> = [];
let prompts: string[] = [];
let pro = false;
globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
  const url = String(_url);
  assert.ok(url.includes("generativelanguage"), `no other network call is expected: ${url}`);
  const prompt = String(init?.body || "");
  prompts.push(prompt);
  const next = script.shift();
  assert.ok(next, "the model was called more often than the test expects");
  let said: Said;
  try {
    said = typeof next === "function" ? next(prompt) : next;
  } catch (e) {
    // The bot treats a model error as an outage; a failed check here must fail the test instead.
    console.error(e);
    process.exit(1);
  }
  const part = !pro
    ? { text: JSON.stringify(said) }
    : said.action === "find_slots"
      ? { functionCall: { name: "find_slots", args: { from: said.from } } }
      : { functionCall: { name: "reply", args: said } };
  return new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts: [part] }, finishReason: "STOP" }] }), { headers: { "content-type": "application/json" } });
}) as typeof fetch;

const { adminDb } = await import("../src/lib/firebaseAdmin");
const { respondToPatientMessage } = await import("../src/lib/bot/respond");
const { recordThreadMessage } = await import("../src/lib/bot/thread");
const { conversationKey } = await import("../src/lib/bot/conversation");
const { clinicNow, createPatientBooking, loadPublicClinicProfile, movePatientBooking } = await import("../src/lib/publicBooking");
const { shiftDateKey } = await import("../src/lib/bot/relativeDay");

const db = adminDb();
const today = clinicNow().dateKey;
const tomorrow = shiftDateKey(today, 1);
const week = (start: string, end: string) =>
  Object.fromEntries(["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].map((d) => [d, [{ start, end }]]));

/** A clinic open 9-21 whose second branch keeps 14:00-16:00; `one` keeps only the first branch. */
async function clinic(id: string, o: { mode?: string; dentists?: string[]; one?: boolean; pro?: boolean } = {}) {
  const ref = db.collection("clinics").doc(id);
  await ref.set({ name: "Alpha", status: "Active", plan: "Pro", features: { whatsappIntegration: true, whatsappBot: true, aiChat: true, whatsappPro: true } });
  await ref.collection("settings").doc("clinic_info").set({
    name: "Alpha",
    address: "العنوان الرئيسي",
    schedule: { start: "09:00", end: "21:00", slotDuration: 30, offDays: [], configuredAt: 1, ...(o.one ? {} : { branchDays: { n: week("14:00", "16:00") } }) },
  });
  await ref.collection("settings").doc("locations").set({
    branches: [
      { id: "m", name: "فرع المعادي", address: "15 شارع 9", rooms: [] },
      ...(o.one ? [] : [{ id: "n", name: "فرع مدينة نصر", address: "3 عباس العقاد", rooms: [] }]),
    ],
  });
  await ref.collection("settings").doc("whatsapp").set({
    botEnabled: true, botAnswerStrangers: true, deliveryMode: "auto",
    ...(o.mode ? { botMode: o.mode } : {}), ...(o.pro ? { botAiBrain: "pro" } : {}),
  });
  await db.collection("clinic_secrets").doc(id).set({ wapilot: { instanceId: "i", apiToken: "t" } });
  for (const [i, name] of (o.dentists ?? []).entries()) await ref.collection("staff").doc(`d${i}`).set({ name, role: "Dentist", status: "Active", isActive: true });
  await ref.collection("patients").doc("p1").set({ name: "أحمد علي", phone: "+201000000001", phoneKeys: ["1000000001"] });
  return ref;
}

function chat(clinicId: string, chatId = "+201000000001") {
  const say = async (text: string) => {
    await recordThreadMessage(clinicId, chatId, { direction: "in", author: "patient", text, channel: "meta" });
    const out = await respondToPatientMessage({ clinicId, chatId, phone: chatId, text, dryRun: true });
    assert.equal(out.status, "replied", `"${text}" was not answered: ${JSON.stringify(out)}`);
    return out as { text: string; reason: string; structure?: { list?: { rows: Array<{ id: string; title: string }> } } };
  };
  const saved = async () => (await db.collection("clinics").doc(clinicId).collection("whatsapp_conversations").doc(conversationKey(chatId)).get()).data() || {};
  return { say, saved };
}

// === the menu bot =================================================================================
{
  await clinic("menu");
  const { say, saved } = chat("menu");
  await say("السلام عليكم");
  const q = await say("1");
  assert.equal(q.reason, "booking_branch");
  assert.ok(q.text.includes("أنهي فرع") && q.text.includes("*1* — فرع المعادي") && q.text.includes("*2* — فرع مدينة نصر"));
  assert.deepEqual(q.structure?.list?.rows.map((r) => r.id), ["br|m", "br|n", "back_menu"]);
  const days = await say("2");
  assert.ok(days.text.includes("📍 فرع مدينة نصر") && days.text.includes("اختار اليوم"), days.text);
  const times = await say("2");
  assert.ok(times.text.includes("2:00") && !times.text.includes("9:00") && !times.text.includes("4:00"), `only that branch's hours: ${times.text}`);
  const done = await say("1");
  assert.equal(done.reason, "booked");
  assert.ok(done.text.includes("📍 فرع مدينة نصر — 3 عباس العقاد"), done.text);
  assert.equal((await saved()).pendingBranch, "n");
}
// A day named with the booking waits for the branch; the branch is answered by name.
{
  await clinic("menuday");
  const { say } = chat("menuday");
  assert.equal((await say("عايز احجز بكره")).reason, "booking_branch");
  const t = await say("المعادي");
  assert.equal(t.reason, "booking_times");
  assert.ok(t.text.includes("📍 فرع المعادي") && t.text.includes("9:00"), t.text);
}
// Two dentists: branch, then dentist, then days. An unreadable answer shows the branches again.
{
  await clinic("docs", { dentists: ["Mona", "Karim"] });
  const { say } = chat("docs");
  assert.equal((await say("عايز احجز")).reason, "booking_branch");
  assert.ok((await say("9")).text.includes("أنهي فرع"));
  assert.ok((await say("br|m")).text.includes("تحجز مع مين"));
  assert.ok((await say("1")).text.includes("اختار اليوم"));
}
// One branch: the booking opens on the days, with no word about branches.
{
  await clinic("one", { one: true });
  const { say, saved } = chat("one");
  const d = await say("عايز احجز");
  assert.ok(d.text.includes("اختار اليوم") && !d.text.includes("فرع"), d.text);
  assert.equal((await saved()).pendingBranch, null);
}

// === the selling bot, both brains ====================================================================
for (const brain of ["standard", "pro"] as const) {
  pro = brain === "pro";
  const id = `ai-${brain}`;
  await clinic(id, { mode: "ai_first", pro });
  const { say, saved } = chat(id);

  prompts = [];
  script = [
    ...(pro ? [{ action: "find_slots", reply: "", from: tomorrow }] : []),
    { action: "answer", reply: "أهلاً بحضرتك 🙏 تحب تحجز في فرع مدينة نصر ولا فرع المعادي؟" },
  ];
  await say("عايز احجز كشف");
  assert.ok(prompts[0].includes("لسه مختارش"), "the model is told to ask for the branch");
  assert.ok(!prompts[0].includes("slotKey → "), "and is given no times");
  if (pro) assert.ok(prompts[1].includes("المريض لسه مختارش الفرع") && !prompts[1].includes("no free time"), "a search without a branch says so");
  assert.deepEqual((await saved()).pendingBranches, ["n", "m"], "the order the patient read");

  // "1" is the first branch the model named, not the first in the settings and not the menu.
  prompts = [];
  script = [
    ...(pro ? [{ action: "find_slots", reply: "", from: tomorrow }] : []),
    (p: string) => {
      assert.ok(p.includes("«مدينة نصر»"), "the model is told which branch was chosen");
      const offered = pro ? prompts[1].slice(prompts[1].indexOf("functionResponse")) : p.slice(p.indexOf("slotKey → "));
      assert.ok(offered.includes("2:00") && !offered.includes("9:00"), "and offered that branch's times only");
      return { action: "answer", reply: "تمام، يناسب حضرتك بكره الساعة 2:00 م؟" };
    },
  ];
  await say("1");
  const c = await saved();
  assert.equal(c.pendingBranch, "n");
  assert.equal(c.pendingSlots?.[0]?.slice(0, 19), `${tomorrow}|02:00 PM`);

  // Agreeing books it there.
  script = [(p: string) => (pro ? { action: "book_slot", reply: "تمام", slotId: "s1" } : { action: "book_slot", reply: "تمام", slotKey: `${tomorrow}|02:00 PM|` })];
  const b = await say("ايوه الساعة 2");
  assert.equal(b.reason, "booked", JSON.stringify(b));
  assert.ok(b.text.includes("📍 فرع مدينة نصر"), b.text);
}
// The model opens the booking lists instead of asking: the branches come first.
{
  pro = false;
  await clinic("ai-open", { mode: "ai_first" });
  const { say } = chat("ai-open");
  script = [{ action: "open_booking", reply: "تمام يا فندم" }];
  assert.ok((await say("عايز احجز")).text.includes("أنهي فرع"));
}
// One branch: the selling bot's prompt says nothing about choosing.
{
  await clinic("ai-one", { mode: "ai_first", one: true });
  const { say } = chat("ai-one");
  prompts = [];
  script = [{ action: "answer", reply: "أهلاً بحضرتك" }];
  await say("عايز احجز كشف");
  assert.ok(prompts[0].includes("slotKey → ") && !prompts[0].includes("باختيار الفرع") && !prompts[0].includes("اختار فرع"));
}

// === what is written on the calendar ==================================================================
{
  const ref = await clinic("write");
  const profile = await loadPublicClinicProfile("write", { requireEnabled: false, loadDoctors: true });
  const base = { clinicId: "write", profile, patientId: "p1", patientName: "أحمد", phone: "+201000000001", source: "whatsapp_bot" };
  assert.deepEqual(await createPatientBooking({ ...base, dateKey: tomorrow, time: "10:00 AM", branchId: "n" }), { ok: false, reason: "slot_taken" }, "closed at that hour there");
  assert.ok((await createPatientBooking({ ...base, dateKey: tomorrow, time: "02:00 PM", branchId: "n" })).ok);
  const [doc] = (await ref.collection("appointments").get()).docs;
  assert.equal(doc.data().branchId, "n");
  assert.equal(doc.data().branchName, "فرع مدينة نصر");
  // A move with no branch named stays where it is; one with another branch goes there.
  const move = { clinicId: "write", profile, appointmentId: doc.id, dateKey: tomorrow };
  assert.deepEqual(await movePatientBooking({ ...move, time: "10:00 AM" }), { ok: false, reason: "slot_taken" });
  assert.ok((await movePatientBooking({ ...move, time: "03:00 PM" })).ok);
  assert.equal((await doc.ref.get()).data()?.branchId, "n");
  assert.ok((await movePatientBooking({ ...move, time: "10:00 AM", branchId: "m" })).ok);
  assert.equal((await doc.ref.get()).data()?.branchName, "فرع المعادي");
}
// Moving through the chat: the appointment's own branch, never asked.
{
  const { say } = chat("write");
  const m = await say("عايز اغير الميعاد");
  assert.ok(m.text.includes("هنعدّل") && m.text.includes("📍 فرع المعادي") && !m.text.includes("أنهي فرع"), m.text);
}

console.log("botBranchFlow: all good");
process.exit(0);
