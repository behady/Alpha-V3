/**
 * The two Cloud Functions that tell a clinic somebody is waiting: handoffSla (a patient waiting for
 * a person on WhatsApp) and leadSpeedAlerts (a new lead nobody answered).
 *
 * handoffSla crashed on every run from 6 Sep to 22 Dec 2026 on a function that was never defined,
 * and nothing here ran it. So these run the real handlers, on the Firestore emulator; only the
 * scheduler wrapper and the push itself are replaced.
 *
 * Run: FIRESTORE_EMULATOR_HOST=127.0.0.1:8086 npx tsx tests/alertJobs.test.mts
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("Needs FIRESTORE_EMULATOR_HOST");
const require = createRequire(import.meta.url);
const Module = require("node:module") as { _load: (...a: unknown[]) => unknown };

type Push = { clinicId: string; body: string; event: string };
const sent: Push[] = [];
/** Documents the job's own queries returned, so a job that re-reads old rows is caught. */
let read = 0;

const realLoad = Module._load;
Module._load = function (request: unknown, ...rest: unknown[]) {
  if (request === "firebase-functions/v2/scheduler") return { onSchedule: (_o: unknown, run: () => Promise<void>) => run };
  if (request === "luxon") return {};
  const real = realLoad.call(this, request, ...rest) as Record<string, unknown>;
  if (request === "./clinicPush") {
    return {
      ...real,
      sendClinicPush: async (_db: unknown, clinicId: string, note: { body: string }, opts: { event: string }) => {
        sent.push({ clinicId, body: note.body, event: opts.event });
      },
    };
  }
  return real;
};

const admin = require("firebase-admin");
const { getFirestore, Query, Timestamp } = require("firebase-admin/firestore");
const app = admin.initializeApp({ projectId: "demo-alert-jobs" });
const db = getFirestore(app, "default");
const realGet = Query.prototype.get;
Query.prototype.get = async function () {
  const snap = await realGet.call(this);
  read += snap.size;
  return snap;
};
const fn = (name: string) => require(fileURLToPath(new URL(`../functions/${name}.js`, import.meta.url)));
const handoffSla = fn("handoffSla").handoffSla as () => Promise<void>;
const leadSpeedAlerts = fn("marketingAutomations").leadSpeedAlerts as () => Promise<void>;

let failed = 0;
async function test(name: string, run: () => Promise<void>) {
  try {
    for (const c of (await db.collection("clinics").listDocuments())) await db.recursiveDelete(c);
    sent.length = 0;
    await run();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed++;
    console.log(`not ok - ${name}`);
    console.error(error);
  }
}
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const ago = (ms: number) => Date.now() - ms;
const clinic = (id: string, data: object = {}) => db.doc(`clinics/${id}`).set({ name: id, ...data });
const chat = (c: string, id: string, data: object) => db.doc(`clinics/${c}/whatsapp_conversations/${id}`).set({ patientName: id, ...data });
const lead = (c: string, id: string, ageMs: number, data: object = {}) =>
  db.doc(`clinics/${c}/leads/${id}`).set({ name: id, stage: "new", createdAt: Timestamp.fromMillis(ago(ageMs)), ...data });
const events = () => sent.map((s) => `${s.clinicId} ${s.event}`).sort();

await test("a patient waiting 20 minutes: the desk is told, once", async () => {
  await clinic("A", { status: "Active" });
  await chat("A", "Mona", { needsHuman: true, handoffAtMs: ago(20 * MIN) });
  await handoffSla();
  await handoffSla();
  assert.deepEqual(events(), ["A patientWaitingReply"]);
});

await test("an hour with no reply goes to the owner, once", async () => {
  await clinic("A");
  await chat("A", "Mona", { needsHuman: true, handoffAtMs: ago(60 * MIN) });
  await handoffSla();
  await handoffSla();
  assert.deepEqual(events(), ["A patientWaitingReplyEscalated"]);
});

await test("a patient who wrote after a person took the chat is not lost", async () => {
  await clinic("A");
  await chat("A", "Mona", { needsHuman: false, lastDirection: "in", humanActiveAtMs: ago(30 * MIN), lastInboundAt: ago(20 * MIN) });
  await handoffSla();
  assert.deepEqual(events(), ["A patientRepliedAfterClaim"]);
});

await test("answered, too fresh, stale, or a suspended clinic: silence", async () => {
  await clinic("A");
  await clinic("S", { status: "Suspended" });
  await chat("A", "answered", { needsHuman: true, handoffAtMs: ago(20 * MIN), humanActiveAtMs: ago(5 * MIN) });
  await chat("A", "fresh", { needsHuman: true, handoffAtMs: ago(3 * MIN) });
  await chat("A", "stale", { needsHuman: true, handoffAtMs: ago(2 * DAY) });
  await chat("A", "closed", { needsHuman: false, handoffAtMs: ago(20 * MIN) });
  await chat("S", "suspended", { needsHuman: true, handoffAtMs: ago(20 * MIN) });
  await handoffSla();
  assert.deepEqual(events(), []);
});

await test("old open chats are not read again every quarter of an hour", async () => {
  await clinic("A");
  for (let i = 0; i < 20; i++) await chat("A", `old${i}`, { needsHuman: true, handoffAtMs: ago(30 * DAY) });
  read = 0;
  await handoffSla();
  assert.equal(read, 1, "only the clinic itself");
});

const MARKETING = { features: { marketingText: true } };
await test("a new lead is nudged after 15 minutes and escalated after two hours, once each", async () => {
  await clinic("A", MARKETING);
  await lead("A", "Fresh", 5 * MIN);
  await lead("A", "Waiting", 20 * MIN);
  await lead("A", "Abandoned", 3 * HOUR, { speedAlertAt: Timestamp.now() });
  await lead("A", "Contacted", 3 * HOUR, { stage: "contacted" });
  await leadSpeedAlerts();
  await leadSpeedAlerts();
  assert.deepEqual(events(), ["A leadAbandoned", "A leadWaiting"]);
  assert.ok(sent.every((s) => !/Fresh|Contacted/.test(s.body)));
});

await test("a lead that came in overnight, at the longest wait a clinic can set, is still escalated", async () => {
  await clinic("A", MARKETING);
  await lead("A", "Slow", 24 * HOUR + 11 * HOUR, { speedAlertAt: Timestamp.now() });
  await leadSpeedAlerts();
  assert.deepEqual(events(), ["A leadAbandoned"]);
});

await test("leads left in New for weeks are not read again every ten minutes", async () => {
  await clinic("A", MARKETING);
  for (let i = 0; i < 20; i++) await lead("A", `old${i}`, 30 * DAY, { speedAlertAt: Timestamp.now(), escalatedAt: Timestamp.now() });
  read = 0;
  await leadSpeedAlerts();
  assert.equal(read, 1, "only the clinic itself");
});

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
process.exit(0);
