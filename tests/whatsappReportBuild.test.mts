/**
 * The WhatsApp weekly report builder and its routes, end to end against the Firestore emulator.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npx tsx tests/whatsappReportBuild.test.mts
 *
 * Proves: a build saves exact counts and only vetted AI items; a finished week is never rebuilt
 * (never charged twice) but a partial one is; a model failure still saves the numbers; a fresh lock
 * blocks a second build; only a scheduled build alerts; last week's numbers ride along.
 * All chats are made up.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-wa-report";
const CLINIC = "W1";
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
process.env.NEXT_PUBLIC_FIREBASE_API_KEY ||= "test-key";
process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||= PROJECT;

export function idToken(uid: string): string {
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
const { buildWeeklyReport, reportRef } = await import("../src/lib/whatsappReport/build.server");
const { weekOf } = await import("../src/lib/whatsappReport/week");
type JsonModel = import("../src/lib/botPro/onboarding/jsonModel").JsonModel;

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

// --- seed: one week, three made-up chats -------------------------------------------------
const HOUR = 3_600_000;
const week = weekOf(Date.parse("2026-12-15T10:00:00Z"));
const prevWeek = weekOf(week.startMs - 1);
const T = week.startMs + 2 * 24 * HOUR;
const NOW = week.endMs + 4 * HOUR; // Saturday morning after the week

await db.doc(`clinics/${CLINIC}`).set({ name: "عيادة تجربة", status: "Active", features: { whatsappIntegration: true } });
await db.doc("clinics/W2").set({ name: "عيادة من غير واتساب", status: "Active", features: { whatsappIntegration: false } });
await db.doc(`users/${ADMIN}`).set({ name: "Owner", clinicRoles: { [CLINIC]: "Admin", W2: "Admin" } });
await db.doc(`users/${DESK}`).set({ name: "Desk", clinicRoles: { [CLINIC]: "Receptionist" } });

const conv = async (id: string, data: Record<string, unknown>, msgs: Array<[string, string, unknown]>) => {
  const ref = db.doc(`clinics/${CLINIC}/whatsapp_conversations/${id}`);
  await ref.set({ lastMessageAt: T + 10 * 60_000, ...data });
  for (const [i, [author, text, at]] of msgs.entries()) await ref.collection("messages").doc(`m${i}`).set({ author, text, at });
};
// Newest first, so the model sees c1 as #1, c2 as #2, c3 as #3.
await conv("c1", { lastMessageAt: T + 30 * 60_000, patientId: "p1", ad: { id: "ad9", headline: "عرض الزراعة" } }, [["patient", "بكام الزرعة؟", T], ["bot", "تبدأ من ١٠ آلاف", T + 60_000], ["patient", "غالية أوي", T + 120_000]]);
await conv("c2", { lastMessageAt: T + 20 * 60_000, patientId: "p2" }, [["patient", "انتو فين؟ أنا في المنيا", T], ["staff", "إحنا في المعادي", T + 60_000]]);
// c3 stores `at` as a Timestamp, the way some production lines do.
const { Timestamp, FieldValue } = await import("firebase-admin/firestore");
await conv("c3", {}, [["patient", "هو التقويم بيوجع؟", Timestamp.fromMillis(T)]]);
await conv("play_x", {}, [["patient", "تجربة", T]]);
await db.doc(`clinics/${CLINIC}/patients/p1`).set({ name: "مريض تجربة" });
await db.doc(`clinics/${CLINIC}/appointments/a1`).set({ patientId: "p1", createdAtMs: T + 3 * HOUR, date: "2026-12-20" });
await db.doc(`clinics/${CLINIC}/appointments/a2`).set({ patientId: "p2", createdAtMs: week.startMs - HOUR, date: "2026-12-10" });
await reportRef(CLINIC, prevWeek.weekId).set({ weekId: prevWeek.weekId, status: "done", partial: false, counts: { chats: 2, booked: 0, answered: 2, notAnswered: 0, notAnsweredIds: [], campaigns: [] } });

let calls = 0;
let reply: unknown = {
  services: [{ label: "زراعة", count: 1, chats: [1], quotes: [] }],
  worries: [{ label: "الألم", count: 1, chats: [3], quotes: [{ chat: 3, quote: "هو التقويم بيوجع؟" }] }],
  turnOffs: [
    { label: "بعيد", count: 1, chats: [2], quotes: [{ chat: 2, quote: "أنا في المنيا" }] },
    { label: "مخترع", count: 1, chats: [2], quotes: [{ chat: 2, quote: "مقالش كده" }] },
  ],
  tips: [{ text: "قول العنوان من أول رسالة", chats: [2] }],
};
const model: JsonModel = {
  async generate() {
    calls += 1;
    if (reply instanceof Error) throw reply;
    return { json: reply, usage: { inTok: 1000, outTok: 200 } };
  },
};
const alerts: string[] = [];
const notify = async (_c: unknown, weekId: string) => { alerts.push(weekId); };

await check("builds and saves done, with exact counts and vetted insights", async () => {
  const r = await buildWeeklyReport(CLINIC, week, model, "test-model", { nowMs: NOW, partial: false, scheduled: true, notify });
  assert.equal(r.status, "done");
  const d = (await reportRef(CLINIC, week.weekId).get()).data()!;
  assert.equal(d.status, "done");
  assert.equal(d.partial, false);
  assert.deepEqual([d.counts.chats, d.counts.booked, d.counts.answered, d.counts.notAnswered], [3, 1, 1, 2]);
  assert.deepEqual(d.counts.notAnsweredIds.sort(), ["c1", "c3"]);
  assert.equal(d.counts.campaigns[0].key, "ad9");
  assert.equal(d.chatsRead, 3);
  assert.deepEqual(d.insights.turnOffs.map((t: { label: string }) => t.label), ["بعيد"]);
  assert.deepEqual(d.insights.worries[0].quotes, [{ chatId: "c3", quote: "هو التقويم بيوجع؟" }]);
  assert.deepEqual(d.usage, { inTok: 1000, outTok: 200 });
  assert.deepEqual(d.counts.bookings, [{ patientId: "p1", chatId: "c1", adKey: "ad9" }]);
  assert.equal(d.followUp.rows.length, 1);
  assert.deepEqual(
    [d.followUp.rows[0].name, d.followUp.rows[0].state, d.followUp.rows[0].visitDate, d.followUp.came, d.followUp.paid],
    ["مريض تجربة", "coming", "2026-12-20", 0, 0],
  );
  const log = await db.collection(`clinics/${CLINIC}/ai_usage_log`).where("feature", "==", "whatsapp_report").get();
  assert.equal(log.size, 1);
});

await check("prev filled from last week's doc", async () => {
  const d = (await reportRef(CLINIC, week.weekId).get()).data()!;
  assert.deepEqual(d.prev, { chats: 2, booked: 0, answered: 2, notAnswered: 0 });
});

await check("scheduled build notifies once", () => {
  assert.deepEqual(alerts, [week.weekId]);
});

await check("second build of a done week is skipped", async () => {
  const r = await buildWeeklyReport(CLINIC, week, model, "test-model", { nowMs: NOW + HOUR, partial: false, scheduled: true, notify });
  assert.equal(r.status, "skipped");
  assert.equal(calls, 1);
  assert.equal(alerts.length, 1);
});

await check("partial manual build does not notify, and the scheduled run rebuilds it", async () => {
  const w2 = weekOf(NOW);
  await conv("c4", { lastMessageAt: NOW - HOUR }, [["patient", "عندكم تبييض؟", NOW - HOUR]]);
  const a = await buildWeeklyReport(CLINIC, w2, model, "test-model", { nowMs: NOW, partial: true, scheduled: false, force: true, notify });
  assert.equal(a.status, "done");
  assert.equal(alerts.length, 1);
  assert.equal((await reportRef(CLINIC, w2.weekId).get()).data()!.partial, true);
  const b = await buildWeeklyReport(CLINIC, w2, model, "test-model", { nowMs: w2.endMs + HOUR, partial: false, scheduled: true, notify });
  assert.equal(b.status, "done");
  assert.equal((await reportRef(CLINIC, w2.weekId).get()).data()!.partial, false);
  assert.equal(alerts.length, 2);
});

await check("model throw saves numbers_only", async () => {
  const w3 = prevWeek;
  await reportRef(CLINIC, w3.weekId).delete();
  await conv("old1", { lastMessageAt: w3.startMs + HOUR }, [["patient", "سلام", w3.startMs + HOUR]]);
  reply = new Error("model down");
  const r = await buildWeeklyReport(CLINIC, w3, model, "test-model", { nowMs: NOW, partial: false, scheduled: false });
  assert.equal(r.status, "numbers_only");
  const d = (await reportRef(CLINIC, w3.weekId).get()).data()!;
  assert.equal(d.status, "numbers_only");
  assert.equal(d.insights, null);
  assert.equal(d.counts.chats, 1);
});

await check("a numbers_only week is retried by the next scheduled run, at most 3 tries, one alert", async () => {
  const w3 = prevWeek;
  const alertsBefore = alerts.length;
  // Today's live docs have no aiTries: a numbers_only doc with chats counts as one failed try.
  await reportRef(CLINIC, w3.weekId).update({ aiTries: FieldValue.delete() });
  const t1 = calls;
  const a = await buildWeeklyReport(CLINIC, w3, model, "test-model", { nowMs: NOW + HOUR, partial: false, scheduled: true, notify });
  assert.equal(a.status, "numbers_only");
  assert.equal(calls, t1 + 1);
  assert.equal((await reportRef(CLINIC, w3.weekId).get()).data()!.aiTries, 2);
  const b = await buildWeeklyReport(CLINIC, w3, model, "test-model", { nowMs: NOW + 2 * HOUR, partial: false, scheduled: true, notify });
  assert.equal(b.status, "numbers_only");
  assert.equal((await reportRef(CLINIC, w3.weekId).get()).data()!.aiTries, 3);
  const c = await buildWeeklyReport(CLINIC, w3, model, "test-model", { nowMs: NOW + 3 * HOUR, partial: false, scheduled: true, notify });
  assert.equal(c.status, "skipped");
  assert.equal(calls, t1 + 2);
  assert.equal(alerts.length, alertsBefore, "a retry never sends the alert again");
});

await check("a retry that works turns the week into done", async () => {
  const w3 = prevWeek;
  await reportRef(CLINIC, w3.weekId).update({ aiTries: 1 });
  reply = { services: [{ label: "سلام", count: 1, chats: [1], quotes: [] }], worries: [], turnOffs: [], tips: [] };
  const r = await buildWeeklyReport(CLINIC, w3, model, "test-model", { nowMs: NOW + 4 * HOUR, partial: false, scheduled: true, notify });
  assert.equal(r.status, "done");
  assert.equal((await reportRef(CLINIC, w3.weekId).get()).data()!.status, "done");
});

await check("no model saves numbers_only without trying", async () => {
  const w4 = weekOf(prevWeek.startMs - 1);
  const before = calls;
  const r = await buildWeeklyReport(CLINIC, w4, null, "", { nowMs: NOW, partial: false, scheduled: false });
  assert.equal(r.status, "numbers_only");
  assert.equal(calls, before);
});

await check("fresh building lock returns locked; a stale one is taken over", async () => {
  const w5 = weekOf(week.startMs - 30 * 24 * HOUR);
  await reportRef(CLINIC, w5.weekId).set({ status: "building", lockAtMs: NOW - 60_000 });
  const r = await buildWeeklyReport(CLINIC, w5, model, "test-model", { nowMs: NOW, partial: false, scheduled: false });
  assert.equal(r.status, "locked");
  await reportRef(CLINIC, w5.weekId).set({ status: "building", lockAtMs: NOW - 11 * 60_000 });
  reply = { services: [], worries: [], turnOffs: [], tips: [] };
  const s = await buildWeeklyReport(CLINIC, w5, model, "test-model", { nowMs: NOW, partial: false, scheduled: false });
  assert.notEqual(s.status, "locked");
});

// --- routes ----------------------------------------------------------------------------------
const manualRoute = await import("../src/app/api/whatsapp/reports/route");
const cronRoute = await import("../src/app/api/automation/whatsapp-report/route");
const { setLearningModelForTests } = await import("../src/lib/bot/learn/model");
setLearningModelForTests({ async generate() { return { json: { services: [], worries: [], turnOffs: [], tips: [] }, usage: { inTok: 1, outTok: 1 } }; } });
const post = (url: string, uid: string | null, headers: Record<string, string> = {}) =>
  new Request(`http://localhost${url}`, { method: "POST", headers: { ...(uid ? { authorization: `Bearer ${idToken(uid)}` } : {}), ...headers } });

await check("manual route: non-admin gets 403", async () => {
  const res = await manualRoute.POST(post(`/api/whatsapp/reports?clinicId=${CLINIC}`, DESK));
  assert.equal(res.status, 403);
});

await check("manual route: admin builds once, second press the same day is 429", async () => {
  await db.doc(`clinics/${CLINIC}/whatsapp_reports/state`).delete();
  const a = await manualRoute.POST(post(`/api/whatsapp/reports?clinicId=${CLINIC}`, ADMIN));
  assert.equal(a.status, 200);
  const body = await a.json();
  assert.equal(body.ok, true);
  const b = await manualRoute.POST(post(`/api/whatsapp/reports?clinicId=${CLINIC}`, ADMIN));
  assert.equal(b.status, 429);
});

await check("manual route: a press that finds the week locked does not use up the day", async () => {
  await db.doc(`clinics/${CLINIC}/whatsapp_reports/state`).delete();
  const current = weekOf(Date.now());
  await reportRef(CLINIC, current.weekId).set({ status: "building", lockAtMs: Date.now() });
  const a = await manualRoute.POST(post(`/api/whatsapp/reports?clinicId=${CLINIC}`, ADMIN));
  assert.equal(a.status, 409);
  await reportRef(CLINIC, current.weekId).set({ status: "partial_done", lockAtMs: 0 });
  const b = await manualRoute.POST(post(`/api/whatsapp/reports?clinicId=${CLINIC}`, ADMIN));
  assert.equal(b.status, 200);
});

await check("cron without the bearer secret is rejected", async () => {
  process.env.CRON_SECRET = "s3cret";
  const res = await cronRoute.GET(post("/api/automation/whatsapp-report", null));
  assert.equal(res.status, 401);
});

await check("manual route: a clinic without the WhatsApp add-on gets 403", async () => {
  const res = await manualRoute.POST(post("/api/whatsapp/reports?clinicId=W2", ADMIN));
  assert.equal(res.status, 403);
});

await check("cron with the secret builds the finished week only for clinics with the add-on", async () => {
  const res = await cronRoute.GET(post("/api/automation/whatsapp-report", null, { authorization: "Bearer s3cret" }));
  assert.equal(res.status, 200);
  const body = await res.json();
  const status = (id: string) => body.clinics.find((c: { clinicId: string }) => c.clinicId === id)?.status;
  assert.equal(status("W2"), "no_addon");
  assert.ok(["done", "numbers_only", "skipped"].includes(status(CLINIC)), String(status(CLINIC)));
  const followUps = body.clinics.find((c: { clinicId: string }) => c.clinicId === CLINIC)?.followUps;
  assert.ok(typeof followUps === "number" && followUps >= 1, `the morning run refreshes came/money too (got ${followUps})`);
});

const { refreshRecentFollowUps } = await import("../src/lib/whatsappReport/followUp.server");

await check("morning refresh: the visit happened and was paid, so came and money update", async () => {
  await db.doc(`clinics/${CLINIC}/appointments/a1`).update({ status: "Completed" });
  // The shape the side panel writes: amount 0, the cash in `paid`.
  await db.doc(`clinics/${CLINIC}/ledger/l1`).set({ patientId: "p1", type: "payment", date: "2026-12-20", paid: 1200, amount: 0 });
  await db.doc(`clinics/${CLINIC}/ledger/l2`).set({ patientId: "p1", type: "procedure", date: "2026-12-20", paid: 1200, cost: 5000 });
  const n = await refreshRecentFollowUps(CLINIC, Date.parse("2026-12-21T08:00:00Z"));
  assert.ok(n >= 1);
  const f = (await reportRef(CLINIC, week.weekId).get()).data()!.followUp;
  assert.deepEqual([f.came, f.paid, f.rows[0].state], [1, 1200, "came"]);
  assert.deepEqual(f.byAd, [{ key: "ad9", came: 1, paid: 1200 }]);
});

await check("a booking that came with no ad saves (Firestore refuses __none__ as a field name)", async () => {
  await reportRef(CLINIC, prevWeek.weekId).set({ weekId: prevWeek.weekId, startMs: prevWeek.startMs, endMs: prevWeek.endMs, status: "done", partial: false, counts: { chats: 1, booked: 1, answered: 1, notAnswered: 0, notAnsweredIds: [], campaigns: [], bookings: [{ patientId: "p1", chatId: "c1", adKey: "__none__" }] } });
  await refreshRecentFollowUps(CLINIC, Date.parse("2026-12-21T08:00:00Z"));
  const f = (await reportRef(CLINIC, prevWeek.weekId).get()).data()!.followUp;
  assert.deepEqual(f.byAd, [{ key: "__none__", came: 1, paid: 1200 }]);
});

await check("a week saved before bookings were kept gets them on the next morning run", async () => {
  // The shape of a week built before this change: counts without `bookings`, no followUp.
  await reportRef(CLINIC, week.weekId).set({ weekId: week.weekId, startMs: week.startMs, endMs: week.endMs, status: "done", partial: false, counts: { chats: 2, booked: 1, answered: 2, notAnswered: 0, notAnsweredIds: [], campaigns: [] } });
  const { weekBookings } = await import("../src/lib/whatsappReport/build.server");
  await refreshRecentFollowUps(CLINIC, Date.parse("2026-12-21T08:00:00Z"), (w) => weekBookings(CLINIC, w));
  const d = (await reportRef(CLINIC, week.weekId).get()).data()!;
  assert.deepEqual(d.counts.bookings, [{ patientId: "p1", chatId: "c1", adKey: "ad9" }]);
  assert.equal(d.counts.chats, 2, "the rest of counts is kept");
  assert.deepEqual([d.followUp.came, d.followUp.paid], [1, 1200]);
});

await check("morning refresh leaves weeks older than 4 alone", async () => {
  const old = weekOf(week.startMs - 6 * 7 * 24 * HOUR);
  await reportRef(CLINIC, old.weekId).set({ weekId: old.weekId, startMs: old.startMs, endMs: old.endMs, status: "done", partial: false, counts: { chats: 1, booked: 1, answered: 1, notAnswered: 0, notAnsweredIds: [], campaigns: [], bookings: [{ patientId: "p1", chatId: "c1", adKey: "ad9" }] } });
  await refreshRecentFollowUps(CLINIC, Date.parse("2026-12-21T08:00:00Z"));
  assert.equal((await reportRef(CLINIC, old.weekId).get()).data()!.followUp, undefined);
});

// --- the month report: read in parts, merged in one answer ----------------------------------
const { monthOf } = await import("../src/lib/whatsappReport/week");
const { MERGE_SCHEMA } = await import("../src/lib/whatsappReport/insights");
const month = monthOf(week.startMs); // December 2026
await reportRef(CLINIC, monthOf(month.startMs - 1).weekId).set({ weekId: "month-2026-11", kind: "month", status: "done", partial: false, counts: { chats: 9, booked: 2, answered: 9, notAnswered: 0, notAnsweredIds: [], campaigns: [] } });

let monthCalls: string[] = [];
let failChunk = false;
const monthModel: JsonModel = {
  async generate(prompt, schema) {
    if (schema === MERGE_SCHEMA) {
      monthCalls.push("merge");
      return { json: { services: [{ label: "زراعة الأسنان", from: [1, 2] }, { label: "زرع", from: [3] }], worries: [], turnOffs: [], tips: [{ text: "رد أسرع", from: { services: [1], worries: [], turnOffs: [] } }] }, usage: { inTok: 300, outTok: 50 } };
    }
    monthCalls.push(prompt.includes("of one month") ? "part" : "other");
    if (failChunk && monthCalls.length === 2) throw new Error("boom");
    return { json: { services: [{ label: "زراعة", count: 1, chats: [1], quotes: [] }], worries: [], turnOffs: [], tips: [] }, usage: { inTok: 1000, outTok: 100 } };
  },
};
const monthAlerts: string[] = [];

await check("month: reads the month in parts, merges them, sums counts in code, alerts once", async () => {
  const r = await buildWeeklyReport(CLINIC, month, monthModel, "test-model", { nowMs: month.endMs + 4 * HOUR, partial: false, scheduled: true, notify: async (_c, id) => { monthAlerts.push(id); }, chunkSize: 2 });
  assert.equal(r.status, "done");
  const d = (await reportRef(CLINIC, month.weekId).get()).data()!;
  assert.equal(d.kind, "month");
  assert.equal(d.counts.chats, 5, "every chat of December (c1–c4 and old1), not one week");
  assert.deepEqual(monthCalls, ["part", "part", "part", "merge"]);
  assert.deepEqual(d.insights.services.map((x: { label: string; count: number }) => [x.label, x.count]), [["زراعة الأسنان", 2], ["زرع", 1]]);
  assert.equal(d.insights.tips[0].text, "رد أسرع");
  assert.deepEqual(d.usage, { inTok: 3300, outTok: 350 });
  assert.equal(d.prev.chats, 9, "last month's numbers ride along");
  assert.deepEqual(monthAlerts, [month.weekId]);
});

await check("month: one part failing saves the numbers only, to be tried again", async () => {
  monthCalls = [];
  failChunk = true;
  await reportRef(CLINIC, month.weekId).delete();
  const r = await buildWeeklyReport(CLINIC, month, monthModel, "test-model", { nowMs: month.endMs + 5 * HOUR, partial: false, scheduled: true, notify: async () => {}, chunkSize: 2 });
  assert.equal(r.status, "numbers_only");
  assert.ok(!monthCalls.includes("merge"));
  failChunk = false;
});

await check("month: the morning refresh keeps a month's came / money fresh too", async () => {
  await reportRef(CLINIC, month.weekId).set({ followUp: null, counts: { bookings: [{ patientId: "p1", chatId: "c1", adKey: "ad9" }] } }, { merge: true });
  await refreshRecentFollowUps(CLINIC, month.endMs + 10 * HOUR);
  const f = (await reportRef(CLINIC, month.weekId).get()).data()!.followUp;
  assert.equal(f.came, 1);
});

await check("month: Make it now for the month has its own once-a-day", async () => {
  const a = await manualRoute.POST(post(`/api/whatsapp/reports?clinicId=${CLINIC}&period=month`, ADMIN));
  assert.equal(a.status, 200, "the week press used today does not block the month");
  const body = await a.json();
  assert.match(body.weekId, /^month-/);
  const b = await manualRoute.POST(post(`/api/whatsapp/reports?clinicId=${CLINIC}&period=month`, ADMIN));
  assert.equal(b.status, 429);
});

await check("cron also builds the last finished month", async () => {
  const res = await cronRoute.GET(post("/api/automation/whatsapp-report", null, { authorization: "Bearer s3cret" }));
  const body = await res.json();
  assert.match(body.monthId, /^month-/);
  const row = body.clinics.find((c: { clinicId: string }) => c.clinicId === CLINIC);
  assert.ok(["done", "numbers_only", "skipped", "later"].includes(row.month), String(row.month));
});

console.log(`\n${passed} checks passed`);
authServer.close();
process.exit(0);
