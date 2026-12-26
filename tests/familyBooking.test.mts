/**
 * Several people booked from one WhatsApp chat, through the real bot code against the Firestore
 * emulator, on both brains. LIVE turns (not dryRun): the patients and appointments written are the
 * point. Nothing leaves the machine: the WhatsApp send and the model are stubbed here, and the
 * model's answers are scripted. Every name is invented.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npx tsx tests/familyBooking.test.mts
 */
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = `demo-family-${Date.now()}`;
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
setTimeout(() => { console.error("familyBooking: timed out"); process.exit(1); }, 150_000).unref();

type Said = { action: string; reply: string; [k: string]: unknown };
type Step = Said | ((prompt: string) => Said);
const LOOKUPS = new Set(["find_slots"]);
/** One script per chat text, so two turns running side by side each read their own. */
let script: Step[] = [];
let prompts: string[] = [];
let sent: string[] = [];
globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
  const body = String(init?.body || "");
  if (!String(url).includes("generativelanguage")) {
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

const db = adminDb();
const tomorrow = shiftDateKey(clinicNow().dateKey, 1);
const ADDRESS = "15 شارع التجربة";
const PHONE = "+201000000001";

async function clinic(id: string, o: { mode?: string; pro?: boolean; known?: string } = {}) {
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

function chat(clinicId: string, o: { dryRun?: boolean } = {}) {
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
const idOf = (prompt: string, clock: string): string => {
  const plain = prompt.replace(/\\"/g, '"');
  const hits = [...plain.matchAll(/"id":"(s\d+)","label":"([^"]*)"/g)].filter((m) => m[2].includes(clock));
  assert.ok(hits.length, `no slot at ${clock}`);
  return hits[hits.length - 1][1];
};

for (const brain of ["standard", "pro"] as const) {
  const pro = brain === "pro";
  const field = pro ? "slotId" : "slotKey";
  /** The model books this time, with whatever else it says. */
  const book = (time: string, extra: Record<string, unknown> = {}): Step[] => {
    const clock = time.replace(/^0/, "").replace(/ .*/, "");
    const part = Number(clock.split(":")[0]) < 5 ? "afternoon" : "evening";
    return pro
      ? [{ action: "find_slots", reply: "", from: tomorrow, to: tomorrow, partOfDay: part }, (p) => ({ action: "book_slot", reply: "تمام", slotId: idOf(p, clock), ...extra })]
      : [{ action: "book_slot", reply: "تمام", slotKey: `${tomorrow}|${time}|`, ...extra }];
  };

  // === a stranger books two people, then a third, then cancels one ===================================
  {
    const id = `family-${brain}`;
    await clinic(id, { mode: "ai_first", pro });
    const c = chat(id);

    const ask = await c.say("عايز احجز كشف لشخصين بكره الساعة 2", book("02:00 PM"));
    assert.equal(ask.reason, "ask_relative_name");
    assert.ok(ask.text.includes("كل اسم في سطر لوحده"), ask.text);
    assert.equal((await c.patients()).length, 0);

    // The names, on two lines: no model call, both read back with a time each, nothing written.
    const offer = await c.say("سامر عادل\nنبيل عادل");
    assert.equal(offer.reason, "group_offer", JSON.stringify(offer));
    assert.match(offer.text, /سامر عادل — ⏰ 2:00[\s\S]*نبيل عادل — ⏰ 3:00/);
    assert.ok(!offer.text.includes("✅"));
    assert.equal((await c.visits()).length, 0);
    assert.equal((await c.saved()).state, "booking_group");

    const done = await c.say("تمام");
    assert.equal(done.reason, "booked");
    assert.match(done.text, /سامر عادل — ⏰ 2:00[\s\S]*نبيل عادل — ⏰ 3:00/);
    assert.equal(done.text.split(ADDRESS).length - 1, 1, "the address once");
    assert.equal(sent.length >= 1, true, "and it was sent");
    let people = await c.patients();
    let visits = await c.visits();
    assert.deepEqual(people.map((p) => p.name).sort(), ["سامر عادل", "نبيل عادل"].sort());
    assert.deepEqual(visits.map((a) => [a.patientName, a.time, a.date]), [["سامر عادل", "02:00 PM", tomorrow], ["نبيل عادل", "03:00 PM", tomorrow]]);
    const samer = people.find((p) => p.name === "سامر عادل")!;
    const nabil = people.find((p) => p.name === "نبيل عادل")!;
    assert.deepEqual(visits.map((a) => a.patientId), [samer.id, nabil.id], "each on their own file");
    assert.equal(samer.bookedBy, undefined);
    assert.equal(nabil.bookedBy, samer.id);
    assert.equal((await c.saved()).patientId, samer.id, "the chat stays the sender's");
    assert.equal((await patientWithMainPhone(firestorePatientStore(id), PHONE))?.id, samer.id, "and so does the number");
    assert.equal((await c.saved()).pendingParty, null);

    // A third name beside a time: their own file, and the address is not said again. The model
    // forgets the name at first, as it did with the real family, and is asked for it.
    const third = book("05:00 PM", { people: [{ name: "هدى كمال" }] });
    const h = await c.say("الساعة 5\nهدى كمال", pro ? [third[0], (p) => ({ action: "book_slot", reply: "تمام", slotId: idOf(p, "5:00") }), third[1]] : [book("05:00 PM")[0], third[0]]);
    assert.equal(h.reason, "booked", JSON.stringify(h));
    assert.ok(prompts[prompts.length - 1].includes("هدى كمال") && prompts[prompts.length - 1].includes("people"));
    assert.ok(h.text.includes("هدى كمال") && !h.text.includes(ADDRESS), h.text);
    people = await c.patients();
    visits = await c.visits();
    assert.equal(people.length, 3);
    assert.equal(visits.find((a) => a.time === "05:00 PM")?.patientId, people.find((p) => p.name === "هدى كمال")?.id);
    assert.equal((await c.saved()).patientId, samer.id);
    assert.equal((await c.saved()).bookedPatientIds.length, 3);

    // "الغي الميعاد" with three on the chat is a question, and the name cancels that one alone.
    const whose = await c.say("عايز الغي الميعاد", [{ action: "cancel", reply: "تمام لغيته" }]);
    assert.equal(whose.reason, "appointment_whose", JSON.stringify(whose));
    assert.ok(["سامر عادل", "نبيل عادل", "هدى كمال"].every((x) => whose.text.includes(x)) && !whose.text.includes("لغيته"));
    const gone = await c.say("ميعاد نبيل", [{ action: "cancel", reply: "تمام لغيته" }]);
    assert.ok(gone.text.includes("نبيل عادل"), JSON.stringify(gone));
    assert.deepEqual((await c.visits()).map((a) => [a.patientName, a.status === "Cancelled"]), [["سامر عادل", false], ["نبيل عادل", true], ["هدى كمال", false]]);
  }

  // === a known patient and his wife; one hour changed before the yes ==================================
  {
    const id = `wife-${brain}`;
    await clinic(id, { mode: "ai_first", pro, known: "أحمد علي" });
    const c = chat(id);
    const o = await c.say("احجزلي انا ومراتي منى كمال بكره الساعة 2", book("02:00 PM", { people: [{ name: "منى كمال" }] }));
    assert.equal(o.reason, "group_offer", JSON.stringify(o));
    assert.match(o.text, /أحمد علي — ⏰ 2:00[\s\S]*منى كمال — ⏰ 3:00/);

    const o2 = await c.say("خلي منى الساعة 5", pro
      ? [{ action: "find_slots", reply: "", from: tomorrow, to: tomorrow, partOfDay: "evening" }, (p) => {
          assert.ok(p.includes("مستني موافقته"), "the model is told what is waiting");
          return { action: "book_slot", reply: "تمام", slotId: "s1", people: [{ name: "أحمد علي" }, { name: "منى كمال", slotId: idOf(p, "5:00") }] };
        }]
      : [(p) => {
          assert.ok(p.includes("مستني موافقته"), "the model is told what is waiting");
          return { action: "book_slot", reply: "تمام", slotKey: `${tomorrow}|02:00 PM|`, people: [{ name: "أحمد علي" }, { name: "منى كمال", slotKey: `${tomorrow}|05:00 PM|` }] };
        }]);
    assert.equal(o2.reason, "group_offer", JSON.stringify(o2));
    assert.match(o2.text, /أحمد علي — ⏰ 2:00[\s\S]*منى كمال — ⏰ 5:00/);
    assert.equal((await c.visits()).length, 0);

    // A yes in more words than "تمام" goes through the model and books what was read out.
    const done = await c.say("ايوه كده كويس اوي احجزهم", [{ action: "book_slot", reply: "تمام", [field]: pro ? "s1" : `${tomorrow}|02:00 PM|`, people: [{ name: "أحمد علي" }, { name: "منى كمال" }] }]);
    assert.equal(done.reason, "booked", JSON.stringify(done));
    const visits = await c.visits();
    assert.deepEqual(visits.map((a) => [a.patientName, a.time]), [["أحمد علي", "02:00 PM"], ["منى كمال", "05:00 PM"]]);
    assert.equal(visits[0].patientId, "p1", "his own file, not a new one");
    assert.equal((await c.patients()).length, 2);
  }

  // === one person: nothing changes ====================================================================
  {
    const id = `single-${brain}`;
    await clinic(id, { mode: "ai_first", pro, known: "أحمد علي" });
    const c = chat(id);
    const b = await c.say("احجزلي بكره الساعة 2", book("02:00 PM", { people: [{ name: "أحمد علي" }] }));
    assert.equal(b.reason, "booked");
    assert.ok(b.text.includes("✅ تم تأكيد حجزك:") && !b.text.includes("👤") && b.text.includes(ADDRESS), b.text);
    assert.equal((await c.saved()).bookedPatientIds, undefined);
    assert.equal((await c.patients()).length, 1);
  }

  // === "الغي" at an offer never touches the visit he already has ======================================
  {
    const id = `drop-${brain}`;
    const ref = await clinic(id, { mode: "ai_first", pro, known: "أحمد علي" });
    await ref.collection("appointments").add({ patientId: "p1", patientName: "أحمد علي", date: shiftDateKey(tomorrow, 3), time: "06:00 PM", status: "Confirmed", doctor: "" });
    const c = chat(id);
    const o = await c.say("احجز لسامر عادل ونبيل عادل بكره الساعة 2", book("02:00 PM", { people: [{ name: "سامر عادل" }, { name: "نبيل عادل" }] }));
    assert.equal(o.reason, "group_offer", JSON.stringify(o));
    const x = await c.say("لا خلاص الغيهم", [{ action: "cancel", reply: "تمام لغيته" }]);
    assert.equal(x.reason, "group_dropped", JSON.stringify(x));
    assert.deepEqual((await c.visits()).map((a) => a.status), ["Confirmed"]);
    assert.equal((await c.saved()).pendingParty, null);
  }
}

// === two names two seconds apart are one answer; two quick yeses are one booking ======================
{
  const id = "race";
  await clinic(id, { mode: "ai_first" });
  const c = chat(id);
  await c.say("عايز احجز لشخصين بكره الساعة 2", [{ action: "book_slot", reply: "تمام", slotKey: `${tomorrow}|02:00 PM|` }]);
  const live = async (text: string) => {
    const at = Date.now();
    await recordThreadMessage(id, PHONE, { direction: "in", author: "patient", text, channel: "meta" }, at);
    return (await respondToPatientMessage({ clinicId: id, chatId: PHONE, phone: PHONE, text, now: at, receivedAt: at })) as { status: string; reason: string; text?: string };
  };
  // The question was asked "now", as far as the running clock is concerned.
  await c.ref.collection("whatsapp_conversations").doc(conversationKey(PHONE)).set({ lastMessageAt: Date.now() }, { merge: true });
  const first = live("سامر");
  await new Promise((r) => setTimeout(r, 2000));
  const second = live("نبيل");
  const [a, b] = await Promise.all([first, second]);
  assert.deepEqual([a.status, b.status], ["skipped", "replied"], JSON.stringify([a, b]));
  assert.equal(b.reason, "group_offer", JSON.stringify(b));
  assert.ok(b.text!.includes("سامر") && b.text!.includes("نبيل"));
  const yes = await Promise.all([live("تمام"), live("ايوه")]);
  assert.equal(yes.filter((x) => x.reason === "booked").length, 1, JSON.stringify(yes));
  assert.equal((await c.visits()).length, 2);
  assert.equal((await c.patients()).length, 2);
}

// === a time taken while they were deciding: offered again, no empty files ============================
{
  const id = "taken";
  const ref = await clinic(id, { mode: "ai_first" });
  const c = chat(id);
  await c.say("احجز لسامر عادل ونبيل عادل بكره الساعة 2", [{ action: "book_slot", reply: "تمام", slotKey: `${tomorrow}|02:00 PM|`, people: ["سامر عادل", "نبيل عادل"] }]);
  await ref.collection("appointments").add({ patientId: "x", patientName: "x", date: tomorrow, time: "03:00 PM", status: "Confirmed", doctor: "", duration: 60 });
  const again = await c.say("تمام");
  assert.equal(again.reason, "group_offer", JSON.stringify(again));
  assert.match(again.text, /سامر عادل — ⏰ 2:00[\s\S]*نبيل عادل — ⏰ 4:00/);
  assert.equal((await c.patients()).length, 0);
  assert.equal((await c.say("تمام")).reason, "booked");
  assert.equal((await c.visits()).length, 3);
}

// === the menu bot, no model anywhere ==================================================================
{
  const id = "menu";
  await clinic(id);
  const c = chat(id);
  await c.say("السلام عليكم");
  assert.equal((await c.say("1")).reason, "ask_name");
  const days = await c.say("سامر عادل\nنبيل عادل");
  assert.ok(days.text.includes("اختار اليوم"), JSON.stringify(days));
  await c.say("2");
  const offer = await c.say("1");
  assert.equal(offer.reason, "group_offer", JSON.stringify(offer));
  assert.equal((await c.say("مش فاهم")).reason, "group_offer");
  assert.equal((await c.say("تمام")).reason, "booked");
  assert.deepEqual((await c.visits()).map((a) => a.patientName).sort(), ["سامر عادل", "نبيل عادل"].sort());
}

// === the test chat shows it and writes nothing ========================================================
{
  const id = "dry";
  await clinic(id, { mode: "ai_first" });
  const c = chat(id, { dryRun: true });
  await c.say("احجز لسامر عادل ونبيل عادل بكره الساعة 2", [{ action: "book_slot", reply: "تمام", slotKey: `${tomorrow}|02:00 PM|`, people: [{ name: "سامر عادل" }, { name: "نبيل عادل" }] }]);
  const t = await c.say("تمام");
  assert.ok(t.text.includes("(تجربة)") && t.text.includes("نبيل عادل"), t.text);
  assert.equal((await c.patients()).length + (await c.visits()).length, 0);
}

console.log("familyBooking: ok");
process.exit(0);
