/**
 * "Every new WhatsApp message" (desk app opt-in), against the Firestore emulator.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npx tsx tests/newMessageAlert.test.mts
 *
 * The story: nobody at a clinic asked for it → the chat is not touched at all. Hoda switches it on
 * in the desk app → a patient's message marks the chat as buzzed; a second message a minute later
 * does not buzz again; one four minutes later does. The staff's own line and rehearsal chats never
 * buzz. Another clinic's opt-in does not count here.
 */
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-new-message-alert";
const { privateKey: PEM } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
process.env.FIREBASE_PROJECT_ID = PROJECT;
process.env.FIREBASE_CLIENT_EMAIL = `sa@${PROJECT}.iam.gserviceaccount.com`;
process.env.FIREBASE_PRIVATE_KEY = PEM;
process.env.FIRESTORE_EMULATOR_HOST ||= "127.0.0.1:8085";

const { adminDb } = await import("../src/lib/firebaseAdmin");
const { adminClinicDoc } = await import("../src/lib/adminClinicDb");
const { raiseNewMessageAlert, newMessageText, buzzedRecently, NEW_MESSAGE_QUIET_MS, NEW_MESSAGE_OPT_IN_FIELD } = await import("../src/lib/alerts/newMessage");

// --- the words, no database -----------------------------------------------------------------------
assert.deepEqual(newMessageText("Mona", "  عايزة  احجز\nبكرة "), { title: "💬 Mona", body: "عايزة احجز بكرة" });
assert.deepEqual(newMessageText("", "", "audio"), { title: "💬 رسالة جديدة", body: "🎤 رسالة صوتية" });
assert.equal(newMessageText("x", "a".repeat(400)).body.length, 160);
assert.equal(buzzedRecently(undefined, 1000), false);
assert.equal(buzzedRecently(Date.now() - 1000, Date.now()), true);
assert.equal(buzzedRecently(Date.now() - NEW_MESSAGE_QUIET_MS - 1, Date.now()), false);

// --- the clinic ---------------------------------------------------------------------------------------
const db = adminDb();
const C = "clinic-a";
const OTHER = "clinic-b";
await db.doc(`clinics/${C}`).set({ status: "Active", ownerId: "owner-1", name: C });
await db.doc(`clinics/${C}/staff/st-hoda`).set({ name: "Hoda", uid: "hoda", role: "Receptionist" });
await db.doc(`clinics/${OTHER}`).set({ status: "Active", ownerId: "owner-2", name: OTHER });
await db.doc("users/hoda").set({ name: "Hoda", clinicRoles: { [C]: "Receptionist" } });
// Somebody at another clinic asked for it there: not here.
await db.doc("users/sara").set({ name: "Sara", clinicRoles: { [OTHER]: "Receptionist" }, [NEW_MESSAGE_OPT_IN_FIELD]: [OTHER] });

const chat = (id: string) => adminClinicDoc(C, "whatsapp_conversations", id);
const buzzedAt = async (id: string) => (await chat(id).get()).data()?.newMessageAlertAtMs as number | undefined;
await chat("201001").set({ phone: "+201001", patientName: "Mona Adel", lastAt: Date.now(), unreadCount: 1 });
await chat("201005").set({ phone: "+201005", staffLine: true, lastAt: Date.now() });

// Nobody here asked: nothing happens, the chat is not even touched.
await raiseNewMessageAlert({ clinicId: C, who: "+201001", text: "hi", chatId: "201001" });
assert.equal(await buzzedAt("201001"), undefined);

// Hoda switches it on (the desk app writes exactly this).
await db.doc("users/hoda").set({ [NEW_MESSAGE_OPT_IN_FIELD]: [C] }, { merge: true });
await raiseNewMessageAlert({ clinicId: C, who: "+201001", text: "عايزة احجز", chatId: "201001" });
const first = await buzzedAt("201001");
assert.ok(first && Date.now() - first < 10_000, "the first message buzzes");

// A second message right after: the burst buzzes once.
await raiseNewMessageAlert({ clinicId: C, who: "+201001", text: "بكرة", chatId: "201001" });
assert.equal(await buzzedAt("201001"), first);

// Four minutes later it buzzes again.
await chat("201001").set({ newMessageAlertAtMs: Date.now() - NEW_MESSAGE_QUIET_MS - 60_000 }, { merge: true });
await raiseNewMessageAlert({ clinicId: C, who: "+201001", text: "تمام", chatId: "201001" });
assert.ok(((await buzzedAt("201001")) ?? 0) > Date.now() - 10_000, "a new burst buzzes again");

// The staff's own line and rehearsal chats never buzz.
await raiseNewMessageAlert({ clinicId: C, who: "+201005", text: "x", chatId: "201005" });
assert.equal(await buzzedAt("201005"), undefined);
await raiseNewMessageAlert({ clinicId: C, who: "me", text: "x", chatId: "play_hoda" });
assert.equal((await chat("play_hoda").get()).exists, false);

// The other clinic's opt-in rings only there (and never throws on a chat that does not exist yet).
await raiseNewMessageAlert({ clinicId: OTHER, who: "+2019", text: "x", chatId: "2019" });
assert.ok((await adminClinicDoc(OTHER, "whatsapp_conversations", "2019").get()).data()?.newMessageAlertAtMs);

console.log("new message alert: ok");
process.exit(0);
