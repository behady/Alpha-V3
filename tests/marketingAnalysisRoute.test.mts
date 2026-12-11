/**
 * The marketing analysis API, end to end against the Firestore EMULATOR (never production).
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npm run test:marketing-route
 *
 * Runs the real route handlers — the month, "Refresh now", a patient's treatments, the currency
 * rate — with nothing mocked but the login check: a tiny local server answers the one Auth lookup
 * verifyIdToken makes. The owner's rule it pins: without `marketing.analysis` the API gives nothing
 * away — no numbers, no names; the Owner and Admins pass without ticking anything.
 *
 * ANTHROPIC_API_KEY is removed before anything loads, so "Refresh now" pauses the advice instead of
 * calling the API: this suite never spends money.
 */

import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";
import { historyIds, newHistoryRows, rowProblems } from "./fixtures/historyRows.fixture";

delete process.env.ANTHROPIC_API_KEY;

const PROJECT = "demo-marketing-route";
const CLINIC = "MA1"; // the add-on on, a month built
const LOCKED = "MA2"; // the add-on off
const FRESH = "MA3"; // the add-on just switched on: nothing built yet
const LAPSED = "MA4"; // the subscription ran out
const POOR = "MA5"; // 120 AI credits a month: "Refresh now" (100) fits only when 20 or fewer are used
const CLINICS = [CLINIC, LOCKED, FRESH, LAPSED, POOR];
const ADMIN = "ma-admin";
const DESK = "ma-desk"; // a receptionist without marketing.analysis
const ANALYST = "ma-analyst"; // a receptionist with it
const OUTSIDER = "ma-outsider"; // an Admin of another clinic only
const USERS = [ADMIN, DESK, ANALYST, OUTSIDER];
const NAME = "Mariam Test";
const OTHER_BRANCH_NAME = "Bassem Branch Two";

const { privateKey: PEM } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

// The login check: verifyIdToken, in emulator mode, skips the signature and asks the Auth emulator
// whether the account still exists. This answers that one question.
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

/** An unsigned emulator ID token: what the Auth emulator itself hands out. */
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

const { Timestamp } = await import("firebase-admin/firestore");
const { adminDb } = await import("../src/lib/firebaseAdmin");
const { emptySlice } = await import("../src/lib/marketing/analysis");
const { monthsEndingAt } = await import("../src/lib/marketing/analysisServer");
const { usageDay } = await import("../src/lib/usage");
const analysisRoute = await import("../src/app/api/marketing/analysis/route");
const refreshRoute = await import("../src/app/api/marketing/analysis/refresh/route");
const { reserveAdviceCredits } = await import("../src/lib/marketing/adviceCredits");
const patientRoute = await import("../src/app/api/marketing/analysis/patient/route");
const settingsRoute = await import("../src/app/api/marketing/analysis/settings/route");

const db = adminDb();
const analysis = db.collection("marketing_analysis");
const col = (clinic: string, name: string) => db.collection("clinics").doc(clinic).collection(name);

let passed = 0;
let failed = 0;
function check(label: string, condition: boolean, detail: unknown = "") {
  if (condition) {
    console.log(`  ok    ${label}`);
    passed += 1;
  } else {
    console.log(`  FAIL  ${label}${detail !== "" ? ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
    failed += 1;
  }
}

type Json = Record<string, any>;
type Reply = { status: number; json: Json; text: string };
async function call(handler: (r: Request) => Promise<Response>, method: string, path: string, uid: string | null, body?: unknown): Promise<Reply> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (uid) headers.authorization = `Bearer ${idToken(uid)}`;
  const res = await handler(
    new Request(`http://localhost${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }),
  );
  const text = await res.text();
  return { status: res.status, json: JSON.parse(text) as Json, text };
}
const getMonth = (uid: string | null, clinic: string, month: string, branch = "") =>
  call(analysisRoute.GET, "GET", `/api/marketing/analysis?clinicId=${clinic}&month=${month}${branch ? `&branch=${branch}` : ""}`, uid);
const getPatient = (uid: string | null, clinic: string, patientId: string) =>
  call(patientRoute.GET, "GET", `/api/marketing/analysis/patient?clinicId=${clinic}&patientId=${patientId}`, uid);
const refresh = (uid: string | null, clinic: string, month: string) =>
  call(refreshRoute.POST, "POST", "/api/marketing/analysis/refresh", uid, { clinicId: clinic, month });
const setRate = (uid: string | null, clinic: string, currencyRate: unknown) =>
  call(settingsRoute.PUT, "PUT", "/api/marketing/analysis/settings", uid, { clinicId: clinic, currencyRate });

async function wipe() {
  for (const clinic of CLINICS) {
    await db.recursiveDelete(db.collection("clinics").doc(clinic));
    for (const doc of (await analysis.where("clinicId", "==", clinic).get()).docs) await doc.ref.delete();
  }
  for (const uid of USERS) await db.recursiveDelete(db.collection("users").doc(uid));
}

// --- what is stored ------------------------------------------------------------------------------

const ladder = (people: number, money: number) => ({ ...emptySlice().totals, people, talkedBack: people, booked: people, came: people, paid: people, money });
/** A slice with one Meta ad that brought one paying patient. */
function sliceWith(patientId: string, name: string, money: number) {
  const ad = {
    key: "120200001",
    adId: "120200001",
    name: "Implant offer",
    firstSeen: "2026-11-02",
    ladder: ladder(1, money),
    patients: [{ patientId, name, arrived: "2026-11-03", money, step: "paid" }],
  };
  return {
    ...emptySlice(),
    totals: ladder(1, money),
    newPatients: 1,
    sources: [{ source: "Meta ads", ladder: ladder(1, money), campaigns: [{ key: "c1", name: "November implants", ladder: ladder(1, money), ads: [ad] }] }],
  };
}
const advice = {
  happened: [{ ar: "إعلان الزرعات جاب مريضة", en: "The implant ad brought one patient" }],
  actions: [],
  warnings: [],
  model: "claude-opus-5",
  writtenAt: Date.UTC(2026, 10, 30),
  inputHash: "abc",
};
const monthDoc = (clinicId: string, month: string, all: Json, extra: Json = {}) => ({
  clinicId,
  month,
  builtAt: Date.UTC(2026, 10, 30, 1, 10),
  all,
  branches: {},
  currency: { account: "USD", rate: null },
  metaConnected: true,
  ...extra,
});

await wipe();
await db.collection("clinics").doc(CLINIC).set({ name: "Marketing Test", status: "Active", subscriptionTier: "Premium", features: { marketingText: true } });
await db.collection("clinics").doc(LOCKED).set({ name: "No Add-on", status: "Active", subscriptionTier: "Premium", features: { marketingText: false } });
await db.collection("clinics").doc(FRESH).set({ name: "Just Unlocked", status: "Active", subscriptionTier: "Premium", features: { marketingText: true } });
await db.collection("clinics").doc(LAPSED).set({ name: "Lapsed", status: "Expired", subscriptionTier: "Premium", features: { marketingText: true } });
await db.collection("clinics").doc(POOR).set({
  name: "Few Credits",
  status: "Active",
  subscriptionTier: "Premium",
  features: { marketingText: true, aiChat: true, aiMonthlyCredits: 120 },
});

const everywhere = Object.fromEntries(CLINICS.map((c) => [c, "Admin"]));
await db.collection("users").doc(ADMIN).set({ name: "Owner", clinicRoles: everywhere });
await db.collection("users").doc(DESK).set({
  name: "Desk",
  clinicRoles: { [CLINIC]: "Receptionist" },
  // The old Marketing page and Finance, but not the analysis.
  clinicPermissions: { [CLINIC]: ["access.marketing", "access.patients", "access.finance"] },
});
await db.collection("users").doc(ANALYST).set({ name: "Analyst", clinicRoles: { [CLINIC]: "Receptionist" }, clinicPermissions: { [CLINIC]: ["marketing.analysis"] } });
await db.collection("users").doc(OUTSIDER).set({ name: "Other Owner", clinicRoles: { [FRESH]: "Admin" } });

await analysis.doc(`${CLINIC}__2026-11`).set(
  monthDoc(CLINIC, "2026-11", sliceWith("P1", NAME, 1500), {
    branches: { B1: sliceWith("P1", NAME, 1500), B2: sliceWith("P9", OTHER_BRANCH_NAME, 800) },
    advice,
  }),
);
await analysis.doc(`${CLINIC}__2026-10`).set(monthDoc(CLINIC, "2026-10", sliceWith("P7", "October Person", 400)));
await analysis.doc(`${CLINIC}__2026-08`).set(monthDoc(CLINIC, "2026-08", sliceWith("P8", "August Person", 200)));
// Seven months before November: outside the history.
await analysis.doc(`${CLINIC}__2026-04`).set(monthDoc(CLINIC, "2026-04", sliceWith("P6", "April Person", 100)));
await analysis.doc(`${LOCKED}__2026-11`).set(monthDoc(LOCKED, "2026-11", sliceWith("Q1", NAME, 999)));
await analysis.doc(`${LAPSED}__2026-11`).set(monthDoc(LAPSED, "2026-11", sliceWith("R1", "Lapsed Person", 300)));

// Mariam: a crown of 3000 with two payments against it. Her file was opened today, so "Refresh now"
// finds one person this month and has advice to write.
await col(CLINIC, "patients").doc("P1").set({ name: NAME, phone: "+201000000001", createdAt: Timestamp.now() });
await col(CLINIC, "ledger").doc("L1").set({
  patientId: "P1", type: "procedure", date: "2026-11-03", description: "Crown (T: 16) | 3000×1=3000",
  cost: 3000, amount: 3000, doctorName: "Dr. Sara", serviceName: "Zirconia crown",
});
await col(CLINIC, "ledger").doc("L2").set({ patientId: "P1", type: "payment", date: "2026-11-03", paid: 1000, amount: 1000, procedureId: "L1" });
await col(CLINIC, "ledger").doc("L3").set({ patientId: "P1", type: "payment", date: "2026-11-10", paid: 500, amount: 500, procedureId: "L1" });
await col(CLINIC, "ledger").doc("L4").set({ patientId: "P2", type: "procedure", date: "2026-11-04", description: "Filling (T: 11)", cost: 700 });
await col(CLINIC, "patients").doc("P2").set({ name: "Somebody Else", phone: "+201000000002" });
await col(FRESH, "patients").doc("PX").set({ name: "Patient Of Another Clinic", phone: "+201000000003" });
await col(LOCKED, "patients").doc("Q1").set({ name: NAME, phone: "+201000000004" });

// --- the door ------------------------------------------------------------------------------------

console.log("bad requests");
{
  check("no clinic → 400", (await call(analysisRoute.GET, "GET", "/api/marketing/analysis?month=2026-11", ADMIN)).status === 400);
  check("month 2026-13 → 400", (await getMonth(ADMIN, CLINIC, "2026-13")).status === 400);
  check("month 'november' → 400", (await getMonth(ADMIN, CLINIC, "november")).status === 400);
  check("treatments with no patient → 400", (await call(patientRoute.GET, "GET", `/api/marketing/analysis/patient?clinicId=${CLINIC}`, ADMIN)).status === 400);
  check("refresh with no month → 400", (await call(refreshRoute.POST, "POST", "/api/marketing/analysis/refresh", ADMIN, { clinicId: CLINIC })).status === 400);
  check("refresh with no body → 400", (await call(refreshRoute.POST, "POST", "/api/marketing/analysis/refresh", ADMIN)).status === 400);
  check("rate with no clinic → 400", (await call(settingsRoute.PUT, "PUT", "/api/marketing/analysis/settings", ADMIN, { currencyRate: 50 })).status === 400);
}

console.log("signed out");
{
  const month = await getMonth(null, CLINIC, "2026-11");
  check("the month → 401, nothing in it", month.status === 401 && !month.text.includes(NAME), month.json);
  check("treatments → 401", (await getPatient(null, CLINIC, "P1")).status === 401);
  check("refresh → 401", (await refresh(null, CLINIC, "2026-11")).status === 401);
  check("rate → 401", (await setRate(null, CLINIC, 50)).status === 401);
}

console.log("a receptionist WITHOUT marketing.analysis (but with the old Marketing page and Finance)");
{
  const month = await getMonth(DESK, CLINIC, "2026-11");
  check("the month → 403", month.status === 403, month.json);
  check("and no name, no number in the answer", !month.text.includes(NAME) && !month.text.includes("1500") && !month.text.includes("Implant offer"), month.text);
  check("the reason names the permission", /marketing\.analysis/.test(month.json.error ?? ""), month.json);
  const branch = await getMonth(DESK, CLINIC, "2026-11", "B1");
  check("a branch → 403, no name", branch.status === 403 && !branch.text.includes(NAME), branch.json);
  const treatments = await getPatient(DESK, CLINIC, "P1");
  check("the treatments → 403", treatments.status === 403, treatments.json);
  check("and no name, no price in the answer", !treatments.text.includes(NAME) && !treatments.text.includes("3000") && !treatments.text.includes("Zirconia"), treatments.text);
  const r = await refresh(DESK, CLINIC, "2026-11");
  check("refresh → 403", r.status === 403, r.json);
  check("and the day's refresh is not used up", !(await analysis.doc(`${CLINIC}__state`).get()).exists);
  check("the currency rate → 403", (await setRate(DESK, CLINIC, 50)).status === 403);
  check("and no summary was rebuilt by it", !(await analysis.doc(`${CLINIC}__${usageDay().slice(0, 7)}`).get()).exists);
}

console.log("a receptionist WITH marketing.analysis");
{
  const month = await getMonth(ANALYST, CLINIC, "2026-11");
  check("the month → 200", month.status === 200 && month.json.ok === true, month.json);
  check("slice.sources is there, with the ad's patient", Array.isArray(month.json.slice?.sources) && month.text.includes(NAME), month.json.slice);
  const treatments = await getPatient(ANALYST, CLINIC, "P1");
  check("the treatments → 200", treatments.status === 200 && treatments.json.rows?.length === 1, treatments.json);
  check("but not the currency rate: that is the Owner's or an Admin's", (await setRate(ANALYST, CLINIC, 50)).status === 403);
}

console.log("an Admin, with no permission list at all");
{
  const { status, json } = await getMonth(ADMIN, CLINIC, "2026-11");
  check("the month → 200", status === 200 && json.ok === true, json);
  check("the whole clinic's slice", json.slice?.totals?.money === 1500 && json.slice?.sources?.[0]?.campaigns?.[0]?.ads?.[0]?.patients?.[0]?.name === NAME, json.slice);
  check("its advice, as stored", json.advice?.happened?.[0]?.en === advice.happened[0].en && json.advicePaused === null, json.advice);
  check("when it was built", json.builtAt === Date.UTC(2026, 10, 30, 1, 10), json.builtAt);
  check("the currency and the Meta connection", json.currency?.account === "USD" && json.currency?.rate === null && json.metaConnected === true, json);
  check("refresh is available: not used today", json.refreshAvailable === true, json.refreshAvailable);
  check(
    "history: the months built in the 6 ending at November, oldest first (September and April left out)",
    JSON.stringify(json.history?.map((h: Json) => [h.month, h.totals?.money])) === JSON.stringify([["2026-08", 200], ["2026-10", 400], ["2026-11", 1500]]),
    json.history,
  );
  check("history carries totals only, never a patient", !JSON.stringify(json.history).includes("Person"), json.history);
}

console.log("branches");
{
  const b1 = await getMonth(ADMIN, CLINIC, "2026-11", "B1");
  check("branch 1 shows its own patient", b1.status === 200 && b1.text.includes(NAME), b1.json.slice);
  check("and not branch 2's", !b1.text.includes(OTHER_BRANCH_NAME), b1.json.slice);
  const b2 = await getMonth(ADMIN, CLINIC, "2026-11", "B2");
  check("branch 2 shows its own and not branch 1's", b2.text.includes(OTHER_BRANCH_NAME) && !b2.text.includes(NAME), b2.json.slice);
  const none = await getMonth(ADMIN, CLINIC, "2026-11", "B-unknown");
  check("a branch with nobody → an empty slice, no other branch's people", none.status === 200 && JSON.stringify(none.json.slice) === JSON.stringify(emptySlice()), none.json.slice);
  for (const odd of ["__proto__", "constructor"]) {
    const r = await getMonth(ADMIN, CLINIC, "2026-11", odd);
    check(`branch "${odd}" → an empty slice, not an object's insides`, r.status === 200 && JSON.stringify(r.json.slice) === JSON.stringify(emptySlice()), r.json.slice);
  }
}

console.log("an Admin of ANOTHER clinic");
{
  const month = await getMonth(OUTSIDER, CLINIC, "2026-11");
  check("cannot read this clinic's month", month.status === 403 && !month.text.includes(NAME), month.json);
  check("nor its treatments", (await getPatient(OUTSIDER, CLINIC, "P1")).status === 403);
}

console.log("a clinic without the add-on");
{
  const month = await getMonth(ADMIN, LOCKED, "2026-11");
  check("the month → 403, even for its Admin", month.status === 403 && month.json.reason === "feature_locked", month.json);
  check("and its stored month gives nothing away", !month.text.includes(NAME) && !month.text.includes("999"), month.text);
  const treatments = await getPatient(ADMIN, LOCKED, "Q1");
  check("the treatments → 403", treatments.status === 403 && treatments.json.reason === "feature_locked" && !treatments.text.includes(NAME), treatments.json);
  check("refresh → 403", (await refresh(ADMIN, LOCKED, "2026-11")).json.reason === "feature_locked");
  check("and its day is not used up", !(await analysis.doc(`${LOCKED}__state`).get()).exists);
  check("the currency rate → 403", (await setRate(ADMIN, LOCKED, 50)).json.reason === "feature_locked");
  check("and nothing saved", !(await col(LOCKED, "settings").doc("marketing_analysis").get()).exists);
  check("and nothing rebuilt", !(await analysis.doc(`${LOCKED}__${usageDay().slice(0, 7)}`).get()).exists);
}

console.log("a clinic that just switched the add-on on: nothing built yet");
{
  const { status, json } = await getMonth(ADMIN, FRESH, "2026-11");
  check("200, not an error", status === 200 && json.ok === true, json);
  check("an empty slice", JSON.stringify(json.slice) === JSON.stringify(emptySlice()), json.slice);
  check("no advice, no build time, no history", json.advice === null && json.advicePaused === null && json.builtAt === null && json.history?.length === 0, json);
  check("refresh is available", json.refreshAvailable === true, json);
}

console.log("a patient's treatments");
{
  const { status, json } = await getPatient(ADMIN, CLINIC, "P1");
  check("one line: the crown, paid 1000 + 500 of 3000", status === 200 && JSON.stringify(json.rows) === JSON.stringify([
    { date: "2026-11-03", treatment: "Zirconia crown", tooth: "16", dentist: "Dr. Sara", price: 3000, paid: 1500, remaining: 1500 },
  ]), json);
  check("another patient's treatment is not in it", !JSON.stringify(json).includes("Filling"), json);
  const missing = await getPatient(ADMIN, CLINIC, "NOPE");
  check("a patient who does not exist → 404", missing.status === 404, missing.json);
  const elsewhere = await getPatient(ADMIN, CLINIC, "PX");
  check("a patient of another clinic, asked here → 404", elsewhere.status === 404 && !elsewhere.text.includes("Another Clinic"), elsewhere.json);
  check("a patient id with a slash → 400", (await getPatient(ADMIN, CLINIC, "P1%2Fx")).status === 400);
}

console.log("the currency rate");
{
  const settingsDoc = col(CLINIC, "settings").doc("marketing_analysis");
  const seen = await historyIds(db, CLINIC);
  const saved = await setRate(ADMIN, CLINIC, 50);
  check("the Admin saves 50", saved.status === 200 && saved.json.currencyRate === 50, saved.json);
  {
    const rows = await newHistoryRows(db, CLINIC, seen);
    const problems = rowProblems(rows[0], { area: "marketing_rate", action: "update", byUid: ADMIN, label: null });
    const line = (rows[0]?.changes as { field: string; to: unknown }[] | undefined)?.find((c) => c.field === "currencyRate");
    check("one history row: the rate, the Admin, the new value", rows.length === 1 && problems.length === 0 && line?.to === 50, { n: rows.length, problems, line });
  }
  const doc = (await settingsDoc.get()).data();
  check("stored on settings/marketing_analysis, with who set it", doc?.currencyRate === 50 && doc?.updatedBy === ADMIN, doc);
  // Ruling 34: the save rebuilds the summaries before answering, so the warning clears at once.
  const rebuilt = (await analysis.doc(`${CLINIC}__${usageDay().slice(0, 7)}`).get()).data();
  check("the summaries are rebuilt at once, with the rate in them", saved.json.rebuilt === true && rebuilt?.currency?.rate === 50, { reply: saved.json, currency: rebuilt?.currency });
  check("this month holds Mariam, from the clinic's own records", rebuilt?.all?.totals?.people === 1, rebuilt?.all?.totals);
  check("numbers only: the rebuild writes no advice and no pause", rebuilt?.advice === undefined && rebuilt?.advicePaused === undefined, rebuilt);
  check("and does not use up the day's Refresh now", !(await analysis.doc(`${CLINIC}__state`).get()).exists);
  for (const bad of [0, -3, "50", null]) {
    const r = await setRate(ADMIN, CLINIC, bad);
    check(`${JSON.stringify(bad)} → 400`, r.status === 400, r.json);
  }
  check("and the saved rate is untouched", (await settingsDoc.get()).data()?.currencyRate === 50);
  // A merge: whatever else the settings doc holds stays.
  await settingsDoc.set({ note: "kept" }, { merge: true });
  await setRate(ADMIN, CLINIC, 48.5);
  const after = (await settingsDoc.get()).data();
  check("a second rate replaces the first and keeps the rest of the doc", after?.currencyRate === 48.5 && after?.note === "kept", after);
}

console.log("a clinic whose subscription lapsed");
{
  const month = await getMonth(ADMIN, LAPSED, "2026-11");
  check("still reads its own month", month.status === 200 && month.text.includes("Lapsed Person"), month.json);
  const r = await refresh(ADMIN, LAPSED, "2026-11");
  check("but cannot refresh: it writes and costs AI", r.status === 403 && r.json.reason === "clinic_inactive", r.json);
  check("nor set the currency rate", (await setRate(ADMIN, LAPSED, 50)).status === 403);
}

// --- "Refresh now" -------------------------------------------------------------------------------

const TODAY = usageDay();
const THIS_MONTH = TODAY.slice(0, 7);

console.log("refresh: a month the rebuild does not cover keeps the advice it has");
{
  const { status, json } = await refresh(ADMIN, FRESH, "2020-01");
  check("200: the 12 months are built", status === 200 && json.ok === true && json.months === 12, json);
  check("no advice is written for 2020-01", json.advice === null, json);
  check("this month's summary now exists", (await analysis.doc(`${FRESH}__${THIS_MONTH}`).get()).exists);
}

console.log("refresh: two taps at once, the same day");
{
  // Last month, carrying advice: always inside the 12 months a refresh rebuilds (a fixed month would
  // fall out of them a year on).
  const LAST_MONTH = monthsEndingAt(THIS_MONTH, 2)[0];
  await analysis.doc(`${CLINIC}__${LAST_MONTH}`).set(monthDoc(CLINIC, LAST_MONTH, sliceWith("P1", NAME, 1500), { advice }));
  const builtBefore = (await analysis.doc(`${CLINIC}__${LAST_MONTH}`).get()).data()?.builtAt;
  const both = await Promise.all([refresh(ANALYST, CLINIC, THIS_MONTH), refresh(ADMIN, CLINIC, THIS_MONTH)]);
  const statuses = both.map((r) => r.status).sort();
  check("one runs, the other is told once a day", JSON.stringify(statuses) === JSON.stringify([200, 429]), both.map((r) => r.json));
  const ran = both.find((r) => r.status === 200);
  const refused = both.find((r) => r.status === 429);
  check("the refusal is { ok: false, error: 'once_a_day' }", refused?.json.ok === false && refused?.json.error === "once_a_day", refused?.json);
  check("the run rebuilt 12 months", ran?.json.months === 12, ran?.json);
  check("its advice paused: no AI key in this test, so no API call", ran?.json.advice === "paused", ran?.json);
  check("and no credits were taken: nothing was written", ran?.json.credits === 0, ran?.json);
  const current = (await analysis.doc(`${CLINIC}__${THIS_MONTH}`).get()).data();
  check("this month holds Mariam, who came today", current?.all?.totals?.people === 1, current?.all?.totals);
  check("and says the advice is paused for want of a key", current?.advicePaused === "no_key", current?.advicePaused);
  const lastMonth = (await analysis.doc(`${CLINIC}__${LAST_MONTH}`).get()).data();
  check(`last month (${LAST_MONTH}) was rebuilt from the clinic's records`, lastMonth?.builtAt !== builtBefore, lastMonth?.builtAt);
  check("and kept its advice", lastMonth?.advice?.inputHash === "abc", lastMonth?.advice);
  const state = (await analysis.doc(`${CLINIC}__state`).get()).data();
  check("the day is recorded on the state doc", state?.refreshDay === TODAY && state?.clinicId === CLINIC && typeof state?.refreshedBy === "string", state);

  const third = await refresh(ADMIN, CLINIC, THIS_MONTH);
  check("a third tap later the same day → 429 once_a_day", third.status === 429 && third.json.error === "once_a_day", third.json);
  const month = await getMonth(ADMIN, CLINIC, THIS_MONTH);
  check("the month now says refresh is not available", month.status === 200 && month.json.refreshAvailable === false, month.json.refreshAvailable);
  const other = await getMonth(ADMIN, LAPSED, THIS_MONTH);
  check("another clinic's day is its own (its refused refresh used nothing either)", other.status === 200 && other.json.refreshAvailable === true, other.json);
}

console.log("refresh: yesterday's use does not block today");
{
  await analysis.doc(`${CLINIC}__state`).set({ refreshDay: "2000-01-01" }, { merge: true });
  check("the month says refresh is available again", (await getMonth(ADMIN, CLINIC, THIS_MONTH)).json.refreshAvailable === true);
  const r = await refresh(ADMIN, CLINIC, THIS_MONTH);
  check("and it runs", r.status === 200 && r.json.ok === true, r.json);
}

console.log("refresh: it costs 100 AI credits, checked before anything runs");
{
  const monthKey = new Date().toISOString().slice(0, 7);
  const usage = db.collection("clinics").doc(POOR).collection("ai_usage").doc(monthKey);
  await usage.set({ monthKey, creditsUsed: 60 });
  const refused = await refresh(ADMIN, POOR, THIS_MONTH);
  check("60 of 120 used: 100 more does not fit → 402 no_credits", refused.status === 402 && refused.json.error === "no_credits" && refused.json.credits === 100, refused.json);
  check("the day's refresh is not used up", !(await analysis.doc(`${POOR}__state`).get()).exists);
  check("nothing was rebuilt", !(await analysis.doc(`${POOR}__${THIS_MONTH}`).get()).exists);
  check("and nothing was charged", (await usage.get()).data()?.creditsUsed === 60);

  await usage.set({ monthKey, creditsUsed: 20 });
  const ran = await refresh(ADMIN, POOR, THIS_MONTH);
  check("20 of 120 used: 100 more fits exactly → it runs", ran.status === 200 && ran.json.ok === true && ran.json.months === 12, ran.json);
  check("an empty month gets no advice, so no credits are taken", ran.json.advice === "unchanged" && ran.json.credits === 0, ran.json);
  check("the clinic's used credits did not move", (await usage.get()).data()?.creditsUsed === 20);

  // The charge itself, as writeAdvice makes it once an advice is stored.
  const reserved = await reserveAdviceCredits(POOR, 50, Date.now());
  check("the weekly 50 fits beside 20", reserved.ok === true);
  if (reserved.ok) await reserved.charge();
  check("charging adds exactly 50 to the month's used credits", (await usage.get()).data()?.creditsUsed === 70);
  check("after it, Refresh now's 100 no longer fits", (await reserveAdviceCredits(POOR, 100, Date.now())).ok === false);
  check("but another weekly 50 still does (70 + 50 = 120)", (await reserveAdviceCredits(POOR, 50, Date.now())).ok === true);
  check("a clinic that does not exist has no credits", (await reserveAdviceCredits("no-such-clinic", 1, Date.now())).ok === false);
}

await wipe();
authServer.close();
console.log(`\nmarketingAnalysisRoute: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
