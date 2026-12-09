/**
 * Close the day, through the real route, against the Firestore emulator: the per-clinic switch
 * (off by default, Owner-only), the drawer count per branch, "already closed" under a race, the
 * Owner-only reopen, and the Owner's alert. Then the ledger route on a closed day: new rows move
 * to the next day, edits need the Owner, the closing time moves "today", and switching off lifts
 * every lock.
 *
 *   npx firebase-tools@13 emulators:exec --only firestore "npm run --silent test:day-close-route"
 *
 * Same harness as branchMoneyRoutes.test.mts: only the login check is stood in for.
 */

import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-day-close";
const CLINIC = "DC1";
const OWNER = "owner-1";
const ADMIN = "admin-1";
const DESK = "desk-1";
const VIEWER = "viewer-1";
const DESK_B1 = "desk-b1";
const OTHER_CLINIC = "DC2";
const OTHER_OWNER = "other-owner";
const FLAT_CLINIC = "DC3";
const FLAT_OWNER = "flat-owner";
const DAY = "2026-12-09";
const RACE_DAY = "2026-12-08";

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
// The assistant's module reaches the browser SDK's config through a shared import; never used here.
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
const { moneyDay } = await import("../src/lib/dayClose");
type DayClosure = import("../src/lib/dayClose").DayClosure;
const { clinicTimeZone, ymdInTimeZone } = await import("../src/lib/clinicDate");
const route = await import("../src/app/api/finance/day-close/route");
const ledgerRoute = await import("../src/app/api/finance/ledger/route");
const { isDayClosed } = await import("../src/lib/dayCloseServer");
const { DAY_CLOSED_MESSAGE } = await import("../src/lib/dayClose");
const { RECEIPT_CATEGORY_IDS } = await import("../src/lib/receiptScan");
const claimsRoute = await import("../src/app/api/insurance/claims/route");
const stockRoute = await import("../src/app/api/stock/route");
const settlementsRoute = await import("../src/app/api/staff/settlements/route");
const { createPendingAiDelete, createPendingPayment, resolvePendingAiAction } = await import("../src/lib/aiPendingActions");
const recordsDeleteRoute = await import("../src/app/api/records/delete/route");
const recordsRestoreRoute = await import("../src/app/api/records/restore/route");
const appointmentDeleteRoute = await import("../src/app/api/appointments/delete/route");
const { binCollection, liveEntryId } = await import("../src/lib/server/recycleBinStore");
const { PAST_DAY_LOCKED_MESSAGE } = await import("../src/lib/pastDayLock");
const { SAMPLE_RAW } = await import("./fixtures/insuranceMetlife.fixture");

const db = adminDb();
const clinic = db.collection("clinics").doc(CLINIC);
const otherClinic = db.collection("clinics").doc(OTHER_CLINIC);
const ledger = clinic.collection("ledger");

let passed = 0;
let failed = 0;
function check(label: string, condition: boolean, detail: unknown = "") {
  if (condition) {
    console.log(`  ok    ${label}`);
    passed += 1;
  } else {
    console.log(`  FAIL  ${label}${detail !== "" ? ` — ${JSON.stringify(detail)}` : ""}`);
    failed += 1;
  }
}

/** What the test sends. */
type Body = Record<string, unknown>;
/** The answers of both routes, as far as this test reads them. */
type Reply = {
  ok?: boolean;
  error?: string;
  code?: string;
  reason?: string;
  enabled?: boolean;
  closingTime?: string;
  date?: string;
  branchId?: string | null;
  id?: string;
  ids?: string[];
  closure?: Partial<DayClosure> | null;
  summary?: Partial<Record<"cashIn" | "cashOut" | "cardIn" | "instapayIn" | "expectedCash", number>>;
  movedFromClosedDay?: string;
  ledgerId?: string | null;
  claimId?: string;
  payments?: string[];
  alertSent?: boolean;
  deleted?: number;
};
type Row = Record<string, unknown>;
async function post(handler: (req: Request) => Promise<Response>, path: string, uid: string, body: Body) {
  const res = await handler(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${idToken(uid)}`, "content-type": "application/json" },
      body: JSON.stringify({ clinicId: CLINIC, ...body }),
    }),
  );
  return { status: res.status, json: (await res.json()) as Reply };
}
const call = (uid: string, body: Body) => post(route.POST, "/api/finance/day-close", uid, body);
const money = (uid: string, body: Body) => post(ledgerRoute.POST, "/api/finance/ledger", uid, body);
const status = (uid: string, extra: Body = {}) => call(uid, { action: "status", ...extra });
const close = (uid: string, extra: Body = {}) => call(uid, { action: "close", ...extra });
const rowOf = async (id: string | undefined): Promise<Row | undefined> => (id ? (await ledger.doc(id).get()).data() : undefined);

await db.recursiveDelete(clinic);
await db.recursiveDelete(otherClinic);
await db.recursiveDelete(db.collection("clinics").doc(FLAT_CLINIC));
await clinic.set({ name: "Day Close Test", status: "Active", subscriptionTier: "Premium", ownerId: OWNER });
await db.collection("users").doc(OWNER).set({ name: "Owner Tester", clinicRoles: { [CLINIC]: "Owner" } });
await db.collection("users").doc(ADMIN).set({ name: "Admin Tester", clinicRoles: { [CLINIC]: "Admin" } });
await db.collection("users").doc(DESK).set({
  name: "Desk Tester",
  clinicRoles: { [CLINIC]: "Receptionist" },
  clinicPermissions: { [CLINIC]: ["access.finance", "finance.add", "finance.edit", "access.appointments"] },
});
await db.collection("users").doc(VIEWER).set({
  name: "Viewer Tester",
  clinicRoles: { [CLINIC]: "Receptionist" },
  clinicPermissions: { [CLINIC]: ["access.finance", "access.appointments"] },
});
await db.collection("users").doc(DESK_B1).set({
  name: "Desk Heliopolis",
  clinicRoles: { [CLINIC]: "Receptionist" },
  clinicPermissions: { [CLINIC]: ["access.finance", "finance.add", "access.appointments"] },
});
await clinic.collection("staff").doc("desk-b1-staff").set({ uid: DESK_B1, name: "Desk Heliopolis", role: "Receptionist", branchIds: ["b1"] });
await otherClinic.set({ name: "Another Clinic", status: "Active", subscriptionTier: "Premium", ownerId: OTHER_OWNER });
await db.collection("users").doc(OTHER_OWNER).set({ name: "Other Owner", clinicRoles: { [OTHER_CLINIC]: "Owner" } });
await clinic.collection("patients").doc("pat-b1").set({ name: "Heliopolis Patient", branchId: "b1" });
await clinic.collection("patients").doc("pat-b2").set({ name: "Tagamoa Patient", branchId: "b2" });
await clinic.collection("settings").doc("locations").set({
  branches: [
    { id: "b1", name: "Heliopolis", rooms: [] },
    { id: "b2", name: "Tagamoa", rooms: [] },
  ],
});

const tz = clinicTimeZone();
const today = ymdInTimeZone(tz);

console.log("the switch is off by default");
{
  const s = await status(DESK, { branchId: "b1" });
  check("status with no settings doc is a 200 with enabled false", s.status === 200 && s.json.ok === true && s.json.enabled === false, s);
  check("with the switch off the day is plain clinic today", s.json.date === today, [s.json.date, today]);
  check("and the closing time reads 00:00", s.json.closingTime === "00:00", s.json);
  const c = await close(DESK, { branchId: "b1", date: DAY, countedCash: 0 });
  check("close with the switch off is a 409 not-enabled", c.status === 409 && c.json.error === "not-enabled", c);
  check("nothing was written", (await clinic.collection("day_closures").get()).size === 0);
  const asAdmin = await call(ADMIN, { action: "save-settings", enabled: true });
  check("an Admin cannot turn the switch on (403)", asAdmin.status === 403, asAdmin);
  const asDesk = await call(DESK, { action: "save-settings", enabled: true });
  check("a Receptionist cannot turn the switch on (403)", asDesk.status === 403, asDesk);
  const asOwner = await call(OWNER, { action: "save-settings", enabled: true });
  check("the Owner turns it on (200)", asOwner.status === 200 && asOwner.json.enabled === true && asOwner.json.closingTime === "00:00", asOwner);
  const after = await status(DESK, { branchId: "b1" });
  check("status now says enabled true", after.status === 200 && after.json.enabled === true, after);
  check("and the day is the money day", after.json.date === moneyDay(new Date(), tz, "00:00"), after.json);
  const bad = await call(OWNER, { action: "save-settings", enabled: "yes" });
  check("save-settings without a boolean is a 400", bad.status === 400, bad);
}

console.log("the drawer's should-be, per branch");
await ledger.doc("p1").set({ type: "payment", paid: 500, amount: 500, method: "Cash", date: DAY, branchId: "b1" });
await ledger.doc("p2").set({ type: "payment", paid: 1600, amount: 1600, method: "Card", date: DAY, branchId: "b1" });
await ledger.doc("e1").set({ type: "expense", amount: 350, method: "Cash", date: DAY, branchId: "b1" });
await ledger.doc("p3").set({ type: "payment", paid: 300, amount: 300, method: "Cash", date: DAY, branchId: "b2" });
{
  const s = await status(DESK, { branchId: "b1", date: DAY });
  check("status b1: should-be is 500 − 350 = 150", s.status === 200 && s.json.summary?.expectedCash === 150, s);
  check("card is reported apart (1,600) and not in the drawer", s.json.summary?.cardIn === 1600, s.json.summary);
  check("no closure yet", s.json.closure === null && s.json.branchId === "b1" && s.json.date === DAY, s.json);
  const s2 = await status(DESK, { branchId: "b2", date: DAY });
  check("status b2: should-be is 300", s2.json.summary?.expectedCash === 300, s2.json);
  const noBranch = await status(DESK, { date: DAY });
  check("a clinic with branches must name one (400)", noBranch.status === 400, noBranch);
}

console.log("closing a branch");
{
  const c = await close(DESK, { branchId: "b1", date: DAY, countedCash: 150 });
  check("close b1 counted 150 is a 200", c.status === 200 && c.json.ok === true, c);
  check("its difference is 0", c.json.closure?.difference === 0 && c.json.closure?.expectedCash === 150 && c.json.closure?.countedCash === 150, c.json.closure);
  check("it is stored as closed, by the desk", c.json.closure?.status === "closed" && c.json.closure?.closedByUid === DESK, c.json.closure);
  const stored = (await clinic.collection("day_closures").doc(`${DAY}_b1`).get()).data();
  check("the closure document sits at <date>_<branch>", stored?.status === "closed" && stored?.branchId === "b1", stored);
  check("no undefined reason was written", stored !== undefined && !("reason" in stored), stored);
  const again = await close(DESK, { branchId: "b1", date: DAY, countedCash: 150 });
  check("a second close of b1 is a 409 already-closed", again.status === 409 && again.json.error === "already-closed", again);
  const s = await status(DESK, { branchId: "b1", date: DAY });
  check("status b1 shows the closure", s.json.closure?.status === "closed", s.json);
  check("isDayClosed b1 is true", (await isDayClosed(CLINIC, DAY, "b1")) === true);
  check("isDayClosed b2 is still false", (await isDayClosed(CLINIC, DAY, "b2")) === false);

  const bells = await clinic.collection("notifications").where("eventType", "==", "dayClosed").get();
  const bell = bells.docs[0]?.data();
  check("the Owner got a dayClosed alert in the bell", bells.size === 1 && Array.isArray(bell?.audience) && bell.audience.includes(OWNER), bells.docs.map((d) => d.data()));
  check("the alert names the branch and the count", typeof bell?.body === "string" && bell.body.includes("Heliopolis") && bell.body.includes("150") && bell.body.includes("1,600"), bell?.body);

  const noReason = await close(DESK, { branchId: "b2", date: DAY, countedCash: 250 });
  check("close b2 counted 250 with no reason is a 400 reason-needed", noReason.status === 400 && noReason.json.error === "reason-needed", noReason);
  const badCount = await close(DESK, { branchId: "b2", date: DAY, countedCash: "abc" });
  check("a count that is not a number is a 400 bad-count", badCount.status === 400 && badCount.json.error === "bad-count", badCount);
  const withReason = await close(DESK, { branchId: "b2", date: DAY, countedCash: 250, reason: "Change given from the drawer" });
  check("with a reason it is a 200", withReason.status === 200, withReason);
  check("difference −50", withReason.json.closure?.difference === -50 && withReason.json.closure?.reason === "Change given from the drawer", withReason.json.closure);
}

console.log("a future day cannot be closed");
{
  const [y, m, d] = today.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 2, 12));
  const future = next.toISOString().slice(0, 10);
  const r = await close(DESK, { branchId: "b1", date: future, countedCash: 0 });
  check("closing a date after the money day is a 400", r.status === 400 && r.json.error === "future-date", r);
  const badDate = await close(DESK, { branchId: "b1", date: "09/12/2026", countedCash: 0 });
  check("a malformed date is a 400", badDate.status === 400, badDate);
}

console.log("two people close at the same time");
{
  const raced = await Promise.all([
    close(DESK, { branchId: "b1", date: RACE_DAY, countedCash: 0 }),
    close(ADMIN, { branchId: "b1", date: RACE_DAY, countedCash: 0 }),
  ]);
  const statuses = raced.map((r) => r.status).sort();
  check("exactly one 200 and one 409", statuses[0] === 200 && statuses[1] === 409, raced);
  const loser = raced.find((r) => r.status === 409);
  check("the loser hears already-closed", loser?.json.error === "already-closed", loser);
}

console.log("only the Owner reopens");
{
  const desk = await call(DESK, { action: "reopen", branchId: "b1", date: DAY });
  check("a Receptionist reopening is a 403", desk.status === 403, desk);
  const admin = await call(ADMIN, { action: "reopen", branchId: "b1", date: DAY });
  check("an Admin reopening is a 403", admin.status === 403, admin);
  const owner = await call(OWNER, { action: "reopen", branchId: "b1", date: DAY });
  check("the Owner reopening is a 200", owner.status === 200 && owner.json.ok === true, owner);
  const s = await status(DESK, { branchId: "b1", date: DAY });
  check("status shows reopened, by the Owner", s.json.closure?.status === "reopened" && s.json.closure?.reopenedByUid === OWNER, s.json.closure);
  check("the numbers are kept", s.json.closure?.countedCash === 150 && s.json.closure?.expectedCash === 150, s.json.closure);
  check("isDayClosed is false once reopened", (await isDayClosed(CLINIC, DAY, "b1")) === false);
  const none = await call(OWNER, { action: "reopen", branchId: "b1", date: "2026-11-01" });
  check("reopening a day that was never closed is a 404", none.status === 404, none);
  const reclose = await close(DESK, { branchId: "b1", date: DAY, countedCash: 150 });
  check("it can be closed again (200)", reclose.status === 200 && reclose.json.closure?.status === "closed", reclose);
}

console.log("permissions");
{
  const r = await close(VIEWER, { branchId: "b1", date: "2026-12-07", countedCash: 0 });
  check("a user without finance.add cannot close (403)", r.status === 403, r);
  const s = await status(VIEWER, { branchId: "b1", date: DAY });
  check("but may see the status (access.finance)", s.status === 200, s);
  const unknown = await call(DESK, { action: "explode" });
  check("an unknown action is a 400", unknown.status === 400, unknown);
}

console.log("the closing time, and turning the switch off");
{
  const bad = await call(OWNER, { action: "save-settings", enabled: true, closingTime: "02:10" });
  check("a closing time off the quarter hour is a 400", bad.status === 400 && bad.json.error === "bad-closing-time", bad);
  const ok = await call(OWNER, { action: "save-settings", enabled: true, closingTime: "02:00" });
  check("02:00 is saved", ok.status === 200 && ok.json.closingTime === "02:00", ok);
  const s = await status(DESK, { branchId: "b1" });
  check("status reports closingTime 02:00", s.json.closingTime === "02:00", s.json);
  check("and the day is the money day at 02:00", s.json.date === moneyDay(new Date(), tz, "02:00"), [s.json.date, moneyDay(new Date(), tz, "02:00")]);
  const keep = await call(OWNER, { action: "save-settings", enabled: false });
  check("turning it off keeps the closing time", keep.status === 200 && keep.json.enabled === false && keep.json.closingTime === "02:00", keep);
  check("with the switch off a closed day is not closed", (await isDayClosed(CLINIC, DAY, "b1")) === false);
  const stored = (await clinic.collection("settings").doc("dayClose").get()).data();
  check("the settings doc says who changed it", stored?.changedByUid === OWNER && typeof stored?.changedAtMs === "number", stored);
}

console.log("who may ask about a branch's day");
{
  const s = await status(DESK_B1, { branchId: "b2", date: DAY });
  check("a desk limited to b1 asking b2's status is a 403 branch_forbidden", s.status === 403 && s.json.code === "branch_forbidden", s);
  const c = await close(DESK_B1, { branchId: "b2", date: "2026-12-07", countedCash: 0 });
  check("and closing b2 is a 403 branch_forbidden", c.status === 403 && c.json.code === "branch_forbidden", c);
  check("nothing was written for b2 on that day", !(await clinic.collection("day_closures").doc("2026-12-07_b2").get()).exists);
  const own = await status(DESK_B1, { branchId: "b1", date: DAY });
  check("its own branch b1 is a 200", own.status === 200, own);
  const stranger = await status(OTHER_OWNER, { branchId: "b1", date: DAY });
  check("another clinic's owner sending this clinic's id is a 403", stranger.status === 403, stranger);
  const strangerClose = await close(OTHER_OWNER, { branchId: "b1", date: "2026-12-07", countedCash: 0 });
  check("and cannot close its day (403)", strangerClose.status === 403, strangerClose);
}

/** A Cairo wall-clock time, by moving the process clock (`new Date()`, `Date.now()`) and letting it run on. */
const RealDate = Date;
function setClock(isoUtc: string): () => void {
  const offset = new RealDate(isoUtc).getTime() - RealDate.now();
  class FakeDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now() + offset);
      else super(...(args as [string | number | Date]));
    }
    static now(): number {
      return RealDate.now() + offset;
    }
  }
  globalThis.Date = FakeDate as DateConstructor;
  return () => {
    globalThis.Date = RealDate;
  };
}

const pay = (uid: string, extra: Body) =>
  money(uid, { action: "create-payment", patientId: "pat-b1", amount: 200, method: "Cash", branchId: "b1", ...extra });

console.log("the ledger on a closed day");
{
  const on = await call(OWNER, { action: "save-settings", enabled: true, closingTime: "00:00" });
  check("the Owner turns the switch on again, closing at 00:00", on.status === 200 && on.json.enabled === true, on);
  const reopenB2 = await call(OWNER, { action: "reopen", branchId: "b2", date: DAY });
  check("b2 is reopened for the test (200)", reopenB2.status === 200, reopenB2);
  check("b1 is closed on 2026-12-09", (await isDayClosed(CLINIC, DAY, "b1")) === true);

  const p = await pay(DESK, { date: DAY });
  const pRow = await rowOf(p.json.id);
  check("a cash payment dated 2026-12-09 for a b1 patient is a 200", p.status === 200 && p.json.ok === true, p);
  check("it is stored on 2026-12-10", pRow?.date === "2026-12-10", pRow);
  check("and says it moved from 2026-12-09", pRow?.movedFromClosedDay === "2026-12-09", pRow);
  check("the answer tells the screen where it went", p.json.date === "2026-12-10", p.json);

  const p2 = await pay(DESK, { date: DAY, patientId: "pat-b2", branchId: "b2" });
  const p2Row = await rowOf(p2.json.id);
  check("the same payment at b2 (open) stays on 2026-12-09", p2.status === 200 && p2Row?.date === DAY, p2Row);
  check("with no movedFromClosedDay field at all", p2Row !== undefined && !("movedFromClosedDay" in p2Row), p2Row);

  const e = await money(DESK, { action: "create-entry", type: "expense", amount: 75, description: "Water", category: "Supplies", method: "Cash", date: DAY, branchId: "b1" });
  const eRow = await rowOf(e.json.id);
  check("an expense on b1 2026-12-09 is a 200", e.status === 200, e);
  check("moved to 2026-12-10, from 2026-12-09", eRow?.date === "2026-12-10" && eRow?.movedFromClosedDay === DAY, eRow);

  const receiptPath = `clinics/${CLINIC}/expense_receipts/rcpt1/photo.jpg`;
  const r = await money(DESK, {
    action: "create-receipt-entries",
    receiptId: "rcpt1",
    receiptPath,
    receiptImageUrl: `https://firebasestorage.googleapis.com/v0/b/test-bucket/o/${encodeURIComponent(receiptPath)}?alt=media`,
    lines: [{ category: RECEIPT_CATEGORY_IDS[0], amount: 40, description: "Gloves" }],
    method: "Cash",
    date: DAY,
    branchId: "b1",
  });
  const rRow = await rowOf(r.json.ids?.[0]);
  check("a scanned receipt on b1 2026-12-09 is a 200", r.status === 200, r);
  check("its rows move to 2026-12-10 too", rRow?.date === "2026-12-10" && rRow?.movedFromClosedDay === DAY, rRow);

  await clinic.collection("patients").doc("GP1").set({ name: "Gasco Patient" });
  await ledger.doc("G1").set({ type: "procedure", patientId: "GP1", patientName: "Gasco Patient", description: "Crown", payerId: "gasco", payerName: "GASCO", cost: 1000, amount: 1000, paid: 0, doctorId: "omar", doctorName: "Dr Omar", date: "2026-12-01", branchId: "b1" });
  const ic = await money(OWNER, { action: "insurer-collect", payerId: "gasco", chargeIds: ["G1"], date: DAY });
  const icRows = (await ledger.where("procedureId", "==", "G1").where("method", "==", "Insurance").get()).docs.map((d) => d.data());
  check("the insurance company's money on b1 2026-12-09 is a 200", ic.status === 200, ic);
  check("and lands on 2026-12-10, from 2026-12-09", icRows.length === 1 && icRows[0].date === "2026-12-10" && icRows[0].movedFromClosedDay === DAY, icRows);

  const closureBefore = JSON.stringify((await clinic.collection("day_closures").doc(`${DAY}_b1`).get()).data());
  const deskEdit = await money(DESK, { action: "update", id: "p1", patch: { paid: 450 } });
  check("a Receptionist editing the amount of a b1 2026-12-09 row is a 403", deskEdit.status === 403, deskEdit);
  check("with the closed-day message", deskEdit.json.error === DAY_CLOSED_MESSAGE, deskEdit.json);
  check("the row is unchanged", (await rowOf("p1"))?.paid === 500, await rowOf("p1"));
  const adminEdit = await money(ADMIN, { action: "update", id: "p1", patch: { paid: 450 } });
  check("an Admin editing it is a 403 too", adminEdit.status === 403 && adminEdit.json.error === DAY_CLOSED_MESSAGE, adminEdit);
  const ownerEdit = await money(OWNER, { action: "update", id: "p1", patch: { paid: 450 } });
  check("the Owner editing it is a 200", ownerEdit.status === 200, ownerEdit);
  check("the row now says 450", (await rowOf("p1"))?.paid === 450, await rowOf("p1"));
  const closureAfter = JSON.stringify((await clinic.collection("day_closures").doc(`${DAY}_b1`).get()).data());
  check("the closure document is unchanged", closureBefore === closureAfter, [closureBefore, closureAfter]);

  const onto = await money(ADMIN, { action: "update", id: p.json.id, patch: { date: DAY } });
  check("an Admin moving a row onto b1 2026-12-09 is a 403", onto.status === 403 && onto.json.error === DAY_CLOSED_MESSAGE, onto);
  check("the row stays on 2026-12-10", (await rowOf(p.json.id))?.date === "2026-12-10");
  const del = await money(ADMIN, { action: "delete", id: "e1" });
  check("an Admin deleting a b1 2026-12-09 row is a 403", del.status === 403 && del.json.error === DAY_CLOSED_MESSAGE, del);
  check("the row is still there", (await ledger.doc("e1").get()).exists);
  const b2Edit = await money(DESK, { action: "update", id: "p3", patch: { paid: 310 } });
  check("a b2 row on the same day (b2 open) is editable (200)", b2Edit.status === 200, b2Edit);

  const reopen = await call(OWNER, { action: "reopen", branchId: "b1", date: DAY });
  check("the Owner reopens b1", reopen.status === 200, reopen);
  const deskAgain = await money(DESK, { action: "update", id: "p1", patch: { paid: 400 } });
  check("then the same Receptionist edit is a 200", deskAgain.status === 200 && (await rowOf("p1"))?.paid === 400, deskAgain);
}

console.log("a late-night clinic: closing time 02:00, the clock at 01:10 on 2026-12-10");
{
  const saved = await call(OWNER, { action: "save-settings", enabled: true, closingTime: "02:00" });
  check("the Owner saves closing time 02:00", saved.status === 200 && saved.json.closingTime === "02:00", saved);
  const restore = setClock("2026-12-09T23:10:00Z");
  try {
    check("the fake clock reads 2026-12-10 in the clinic's zone", ymdInTimeZone(tz) === "2026-12-10", ymdInTimeZone(tz));
    const sentToday = await pay(DESK, { date: "2026-12-10" });
    check("a payment sent with today's date 2026-12-10 is stored on 2026-12-09", sentToday.status === 200 && (await rowOf(sentToday.json.id))?.date === DAY, [sentToday, await rowOf(sentToday.json.id)]);
    const noDate = await pay(DESK, {});
    check("a payment sent with no date is stored on 2026-12-09", noDate.status === 200 && (await rowOf(noDate.json.id))?.date === DAY, await rowOf(noDate.json.id));
    const older = await pay(DESK, { date: "2026-12-05" });
    check("a payment sent with an older date 2026-12-05 keeps it", older.status === 200 && (await rowOf(older.json.id))?.date === "2026-12-05", await rowOf(older.json.id));
    const closed = await close(DESK, { branchId: "b1", date: DAY, countedCash: 0, reason: "Counted for the test" });
    check("closing b1 2026-12-09 at 01:10 is a 200", closed.status === 200, closed);
    const after = await pay(DESK, {});
    const afterRow = await rowOf(after.json.id);
    check("a payment at 01:10 once yesterday is closed lands on 2026-12-10", after.status === 200 && afterRow?.date === "2026-12-10" && afterRow?.movedFromClosedDay === DAY, afterRow);
  } finally {
    restore();
  }
}

console.log("switching off lifts every lock");
{
  check("b1 is closed on 2026-12-09 again", (await clinic.collection("day_closures").doc(`${DAY}_b1`).get()).data()?.status === "closed");
  const off = await call(OWNER, { action: "save-settings", enabled: false });
  check("the Owner switches it off", off.status === 200 && off.json.enabled === false, off);
  const p = await pay(DESK, { date: DAY });
  const pRow = await rowOf(p.json.id);
  check("a new cash payment dated 2026-12-09 stays on 2026-12-09", p.status === 200 && pRow?.date === DAY, pRow);
  check("with no movedFromClosedDay field", pRow !== undefined && !("movedFromClosedDay" in pRow), pRow);
  check("and the answer is the old shape (no date)", p.json.date === undefined, p.json);
  const edit = await money(DESK, { action: "update", id: "p1", patch: { paid: 380 } });
  check("a Receptionist edit of a b1 2026-12-09 row is a 200", edit.status === 200, edit);
  const del = await money(ADMIN, { action: "delete", id: "e1" });
  check("and an Admin may delete one (200)", del.status === 200, del);
}

// ---------------------------------------------------------------------------------------------
// Every other server writer of a cash row: staff payouts, stock deliveries, the assistant's
// payments, the insurance patient share. Same rules as the ledger route.
// ---------------------------------------------------------------------------------------------

async function send(handler: (req: Request) => Promise<Response>, method: string, path: string, uid: string, body: Body) {
  const res = await handler(
    new Request(`http://localhost${path}`, {
      method,
      headers: { authorization: `Bearer ${idToken(uid)}`, "content-type": "application/json" },
      body: JSON.stringify({ clinicId: CLINIC, ...body }),
    }),
  );
  return { status: res.status, json: (await res.json()) as Reply };
}
const settle = (uid: string, body: Body) => send(settlementsRoute.POST, "POST", "/api/staff/settlements", uid, body);
const stock = (uid: string, body: Body) => send(stockRoute.POST, "POST", "/api/stock", uid, { clinicId: FLAT_CLINIC, ...body });
const saveClaim = (uid: string, body: Body) => send(claimsRoute.POST, "POST", "/api/insurance/claims", uid, body);
const patchClaim = (uid: string, claimId: string, patch: Body) =>
  send(claimsRoute.PATCH, "PATCH", "/api/insurance/claims", uid, { claimId, patch, branchId: "b1" });
const flatLedger = db.collection("clinics").doc(FLAT_CLINIC).collection("ledger");
const settlementOf = async (id: string | undefined): Promise<Row | undefined> =>
  id ? (await clinic.collection("staff_settlements").doc(id).get()).data() : undefined;
const nextDay = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1, 12)).toISOString().slice(0, 10);
};
/** A MetLife paper with one crown: the insurer approves 800, the patient pays 200 at the desk. */
function crownPaper(approvalNumber: string) {
  const [y, m, d] = today.split("-");
  return {
    header: {
      ...SAMPLE_RAW.header,
      approvalNumber,
      approvalDate: `${d}/${m}/${y}`,
      paperPatientName: "INSURED PATIENT",
      estimatedCost: 1000,
      requestedTotal: 1000,
      approvedTotal: 800,
      patientShareTotal: 200,
      collectNote: 200,
    },
    lines: [
      { code: "D2740", description: "CROWN - PORCELAIN", unitsRequested: 1, grossPerUnit: 1000, grossTotal: 1000, unitsApproved: 1, patientShare: 200, approvedAmount: 800, comment: "", confidence: 0.95 },
    ],
  };
}
/** A treated crown approval for the b1 patient, Dr Ins on it, ready for its share to be taken. */
async function treatedCrown(approvalNumber: string): Promise<string> {
  const saved = await saveClaim(ADMIN, { payerId: "metlife", docId: `doc-${approvalNumber}`, extraction: crownPaper(approvalNumber), patient: { id: "pat-ins" }, dentistId: "dr-ins", branchId: "b1" });
  check(`the approval ${approvalNumber} is saved treated (201)`, saved.status === 201 && typeof saved.json.claimId === "string", saved);
  return saved.json.claimId ?? "";
}

await clinic.collection("staff").doc("st-nurse").set({ name: "Nurse Pay", role: "Assistant" });
await clinic.collection("staff").doc("dr-ins").set({ name: "Dr Ins", role: "Dentist", commissionPercentage: 30 });
await clinic.collection("patients").doc("pat-ins").set({ name: "Insured Patient", branchId: "b1" });
await clinic.update({ features: { insurance: true } });
await clinic.collection("settings").doc("payers").set({
  payers: [
    { id: "private", name: "Private", active: true, isDefault: true },
    { id: "metlife", name: "MetLife", format: "metlife", providerCode: "DNC0001", active: true, isDefault: false },
  ],
});
// A payout already on b1's closed day: its settlement and the Salary row it wrote.
await clinic.collection("staff_settlements").doc("set-closed").set({ staffId: "st-nurse", staffName: "Nurse Pay", kind: "payout", amount: 250, date: DAY, note: "", method: "Cash", ledgerId: "led-set-closed", branchId: "b1" });
await ledger.doc("led-set-closed").set({ type: "expense", amount: 250, cost: 250, category: "Salary", method: "Cash", date: DAY, branchId: "b1", staffId: "st-nurse", settlementId: "set-closed" });
await ledger.doc("e-owner").set({ type: "expense", amount: 60, method: "Cash", category: "Supplies", description: "Tea", date: DAY, branchId: "b1" });

// A clinic with no branches: its closures are "<date>_main".
const flatClinic = db.collection("clinics").doc(FLAT_CLINIC);
await flatClinic.set({ name: "One-room Clinic", status: "Active", subscriptionTier: "Premium", ownerId: FLAT_OWNER });
await db.collection("users").doc(FLAT_OWNER).set({ name: "Flat Owner", clinicRoles: { [FLAT_CLINIC]: "Owner" } });
await flatClinic.collection("stock_drawers").doc("dr1").set({ code: "A1", name: "Drawer A1" });
await flatClinic.collection("stock_items").doc("it1").set({ nameEn: "Gloves", shape: "box", unit: "box" });
await flatClinic.collection("stock_variants").doc("v1").set({ itemId: "it1", brand: "Glove Co", product: "Gloves M", spec: "", isGeneric: false });
const delivery = (date: string) =>
  stock(FLAT_OWNER, { action: "receive-delivery", date, supplier: "Supplier", lines: [{ variantId: "v1", drawerId: "dr1", qty: 2, price: 50 }] });

/** The assistant's payment, staged and approved by the Owner in-process (there is no route to call). */
async function assistantPayment(date: string): Promise<Row | undefined> {
  const staged = await createPendingPayment({ clinicId: CLINIC, patientId: "pat-b1", amount: 120, description: "Paid via assistant", date, branchId: "b1", userId: OWNER, userName: "Owner Tester", userRole: "Owner" });
  if (!staged.ok) return { stageError: staged.error };
  const done = await resolvePendingAiAction({ clinicId: CLINIC, actionId: staged.preview.id, decision: "approve", userId: OWNER, userName: "Owner Tester", userRole: "Owner" });
  if (!done.ok || done.status !== "approved") return { resolveError: done };
  return rowOf(done.documentId);
}

console.log("every other cash writer on a closed day");
{
  const on = await call(OWNER, { action: "save-settings", enabled: true, closingTime: "00:00" });
  check("the Owner turns the switch on, closing at 00:00", on.status === 200 && on.json.enabled === true && on.json.closingTime === "00:00", on);
  check("b1 is closed on 2026-12-09", (await isDayClosed(CLINIC, DAY, "b1")) === true);

  // Staff payouts
  const created = await settle(ADMIN, { action: "create", staffId: "st-nurse", kind: "payout", amount: 300, date: DAY, branchId: "b1" });
  const createdRow = await rowOf(created.json.ledgerId ?? undefined);
  check("a cash staff payout dated b1 2026-12-09 is a 200", created.status === 200 && created.json.ok === true, created);
  check("its Salary row is stored on 2026-12-10, from 2026-12-09", createdRow?.date === "2026-12-10" && createdRow?.movedFromClosedDay === DAY, createdRow);
  const createdSettlement = await settlementOf(created.json.id);
  check("and the payout itself is dated 2026-12-10 too", createdSettlement?.date === "2026-12-10" && createdSettlement?.movedFromClosedDay === DAY, createdSettlement);
  check("the answer tells the screen where it went", created.json.date === "2026-12-10" && created.json.movedFromClosedDay === DAY, created.json);
  const deduction = await settle(ADMIN, { action: "create", staffId: "st-nurse", kind: "deduction", amount: 40, date: DAY, branchId: "b1" });
  const deductionDoc = await settlementOf(deduction.json.id);
  check("a deduction (no cash, no ledger row) keeps 2026-12-09", deduction.status === 200 && deductionDoc?.date === DAY && !("movedFromClosedDay" in (deductionDoc ?? {})), deductionDoc);

  const adminEdit = await settle(ADMIN, { action: "update", id: "set-closed", amount: 350 });
  check("an Admin editing a payout on b1 2026-12-09 is a 403", adminEdit.status === 403 && adminEdit.json.error === DAY_CLOSED_MESSAGE && adminEdit.json.reason === "DAY_CLOSED", adminEdit);
  check("its Salary row is unchanged", (await rowOf("led-set-closed"))?.amount === 250 && (await settlementOf("set-closed"))?.amount === 250, await rowOf("led-set-closed"));
  const adminOnto = await settle(ADMIN, { action: "update", id: created.json.id, date: DAY });
  check("an Admin moving a payout onto b1 2026-12-09 is a 403", adminOnto.status === 403 && adminOnto.json.error === DAY_CLOSED_MESSAGE, adminOnto);
  check("that payout stays on 2026-12-10", (await rowOf(created.json.ledgerId ?? undefined))?.date === "2026-12-10");
  const adminDelete = await settle(ADMIN, { action: "delete", id: "set-closed" });
  check("an Admin deleting a payout on b1 2026-12-09 is a 403", adminDelete.status === 403 && adminDelete.json.error === DAY_CLOSED_MESSAGE, adminDelete);
  check("the payout and its row are still there", (await ledger.doc("led-set-closed").get()).exists && (await settlementOf("set-closed")) !== undefined);
  const ownerEdit = await settle(OWNER, { action: "update", id: "set-closed", amount: 350 });
  check("the Owner editing it is a 200", ownerEdit.status === 200, ownerEdit);
  check("its row now says 350", (await rowOf("led-set-closed"))?.amount === 350, await rowOf("led-set-closed"));
  const deductionEdit = await settle(ADMIN, { action: "update", id: deduction.json.id, amount: 45 });
  check("a deduction on the closed day (no cash row) is still editable by an Admin", deductionEdit.status === 200, deductionEdit);

  // The ledger's own delete, by the Owner
  const ownerLedgerDelete = await money(OWNER, { action: "delete", id: "e-owner" });
  check("the Owner deleting a b1 2026-12-09 ledger row is a 200", ownerLedgerDelete.status === 200, ownerLedgerDelete);
  check("and it is gone", !(await ledger.doc("e-owner").get()).exists);

  // The assistant's payment
  const ai = await assistantPayment(DAY);
  check("an assistant payment approved with date 2026-12-09 on b1 lands on 2026-12-10", ai?.date === "2026-12-10" && ai?.movedFromClosedDay === DAY, ai);
  check("as Cash", ai?.method === "Cash", ai);

  // Stock deliveries, in a clinic with no branches
  const flatOn = await call(FLAT_OWNER, { clinicId: FLAT_CLINIC, action: "save-settings", enabled: true, closingTime: "00:00" });
  check("the one-room clinic's Owner turns the switch on", flatOn.status === 200 && flatOn.json.enabled === true, flatOn);
  const flatClose = await call(FLAT_OWNER, { clinicId: FLAT_CLINIC, action: "close", date: DAY, countedCash: 0 });
  check("and closes 2026-12-09 (main)", flatClose.status === 200 && (await flatClinic.collection("day_closures").doc(`${DAY}_main`).get()).data()?.status === "closed", flatClose);
  const got = await delivery(DAY);
  const gotRow = got.json.ledgerId ? (await flatLedger.doc(got.json.ledgerId).get()).data() : undefined;
  check("a delivery dated 2026-12-09 is a 200", got.status === 200, got);
  check("its cash Supplies expense is stored on 2026-12-10, from 2026-12-09", gotRow?.date === "2026-12-10" && gotRow?.movedFromClosedDay === DAY && gotRow?.method === "Cash", gotRow);

  // The insurance patient share, taken today at b1 once b1's today is closed
  const claimId = await treatedCrown("D9100001");
  const todayClosure = (await clinic.collection("day_closures").doc(`${today}_b1`).get()).data();
  if (todayClosure?.status !== "closed") {
    const c = await close(OWNER, { branchId: "b1", date: today, countedCash: 0, reason: "Closed for the test" });
    check(`b1 is closed today (${today})`, c.status === 200, c);
  }
  const share = await patchClaim(ADMIN, claimId, { collectShare: true });
  const shareRow = await rowOf(share.json.payments?.[0]);
  check("collecting the patient's share on b1 is a 200", share.status === 200 && share.json.payments?.length === 1, share);
  check(`its cash payment is stored on ${nextDay(today)}, from ${today}`, shareRow?.date === nextDay(today) && shareRow?.movedFromClosedDay === today && shareRow?.method === "Cash", shareRow);
  check("the answer tells the screen where it went", share.json.date === nextDay(today) && share.json.movedFromClosedDay === today, share.json);
  const claim = (await clinic.collection("insurance_claims").doc(claimId).get()).data();
  check("the claim's shareCollected names the same day", claim?.shareCollected?.date === nextDay(today), claim?.shareCollected);
}

console.log("with the switch off, every other cash writer behaves as before");
{
  const off = await call(OWNER, { action: "save-settings", enabled: false });
  check("the Owner switches it off", off.status === 200 && off.json.enabled === false, off);
  const flatOff = await call(FLAT_OWNER, { clinicId: FLAT_CLINIC, action: "save-settings", enabled: false });
  check("so does the one-room clinic's Owner", flatOff.status === 200 && flatOff.json.enabled === false, flatOff);

  const created = await settle(ADMIN, { action: "create", staffId: "st-nurse", kind: "payout", amount: 300, date: DAY, branchId: "b1" });
  const createdRow = await rowOf(created.json.ledgerId ?? undefined);
  check("a staff payout dated b1 2026-12-09 stays on 2026-12-09", created.status === 200 && createdRow?.date === DAY, createdRow);
  check("with no movedFromClosedDay on the row or the payout", createdRow !== undefined && !("movedFromClosedDay" in createdRow) && !("movedFromClosedDay" in ((await settlementOf(created.json.id)) ?? {})), createdRow);
  check("and the answer is the old shape", created.json.date === undefined && created.json.movedFromClosedDay === undefined, created.json);
  const adminEdit = await settle(ADMIN, { action: "update", id: "set-closed", amount: 360 });
  check("an Admin may edit the closed-day payout (200)", adminEdit.status === 200 && (await rowOf("led-set-closed"))?.amount === 360, adminEdit);
  const adminDelete = await settle(ADMIN, { action: "delete", id: "set-closed" });
  check("and delete it (200)", adminDelete.status === 200 && !(await ledger.doc("led-set-closed").get()).exists, adminDelete);

  const ai = await assistantPayment(DAY);
  check("an assistant payment dated 2026-12-09 stays on 2026-12-09", ai?.date === DAY, ai);
  check("with no movedFromClosedDay field", ai !== undefined && !("movedFromClosedDay" in ai), ai);

  const got = await delivery(DAY);
  const gotRow = got.json.ledgerId ? (await flatLedger.doc(got.json.ledgerId).get()).data() : undefined;
  check("a delivery dated 2026-12-09 keeps its expense on 2026-12-09", got.status === 200 && gotRow?.date === DAY, gotRow);
  check("with no movedFromClosedDay field", gotRow !== undefined && !("movedFromClosedDay" in gotRow), gotRow);

  const claimId = await treatedCrown("D9100002");
  const share = await patchClaim(ADMIN, claimId, { collectShare: true });
  const shareRow = await rowOf(share.json.payments?.[0]);
  check(`the patient's share is stored today (${today}) on closed b1`, share.status === 200 && shareRow?.date === today, [share, shareRow]);
  check("with no movedFromClosedDay field", shareRow !== undefined && !("movedFromClosedDay" in shareRow), shareRow);
  check("and the answer is the old shape", share.json.date === undefined && share.json.movedFromClosedDay === undefined, share.json);
}

// ---------------------------------------------------------------------------------------------
// Final-review fixes: the count against what the screen showed, the alert that went out, money
// written with no branch, the past-day lock on a late-night clinic, and the side doors.
// ---------------------------------------------------------------------------------------------

const switchOn = (closingTime = "00:00") => call(OWNER, { action: "save-settings", enabled: true, closingTime });
const switchOff = () => call(OWNER, { action: "save-settings", enabled: false });

console.log("the count against the should-be the screen showed");
{
  const on = await switchOn();
  check("the Owner turns the switch on", on.status === 200 && on.json.enabled === true, on);
  const D = "2026-11-26";
  await ledger.doc("nc1").set({ type: "payment", paid: 100, amount: 100, method: "Cash", date: D, branchId: "b2" });
  const shown = await status(DESK, { branchId: "b2", date: D });
  check("the counter screen shows should-be 100", shown.json.summary?.expectedCash === 100, shown.json.summary);
  await ledger.doc("nc2").set({ type: "payment", paid: 50, amount: 50, method: "Cash", date: D, branchId: "b2" });
  const moved = await close(DESK, { branchId: "b2", date: D, countedCash: 100, expectedCash: 100 });
  check("a payment came in while counting: 409 numbers-changed", moved.status === 409 && moved.json.error === "numbers-changed", moved);
  check("and nothing was written", !(await clinic.collection("day_closures").doc(`${D}_b2`).get()).exists);
  const again = await close(DESK, { branchId: "b2", date: D, countedCash: 150, expectedCash: 150 });
  check("counted again against 150: 200", again.status === 200 && again.json.closure?.expectedCash === 150, again);
  check("the Owner's summary went out: alertSent true", again.json.alertSent === true, again.json);

  await clinic.collection("settings").doc("clinic_info").set({ alertPreferences: { events: { dayClosed: { bell: false, push: false, whatsapp: false } } } });
  const quiet = await close(DESK, { branchId: "b2", date: "2026-11-27", countedCash: 0, expectedCash: 0 });
  check("with the day-closed alert switched off the close is a 200", quiet.status === 200, quiet);
  check("and alertSent is false: no 'summary sent' claim", quiet.json.alertSent === false, quiet.json);
  await clinic.collection("settings").doc("clinic_info").delete();
}

console.log("money written with no branch is the first branch's drawer");
{
  const D = "2026-11-25";
  await ledger.doc("nb1").set({ type: "payment", paid: 70, amount: 70, method: "Cash", date: D });
  await ledger.doc("nb2").set({ type: "payment", paid: 30, amount: 30, method: "Cash", date: D, branchId: "b2" });
  const b1 = await status(DESK, { branchId: "b1", date: D });
  check("b1 (the first branch) counts the branchless 70", b1.json.summary?.expectedCash === 70, b1.json.summary);
  const b2 = await status(DESK, { branchId: "b2", date: D });
  check("b2 counts only its own 30", b2.json.summary?.expectedCash === 30, b2.json.summary);
  const closed = await close(OWNER, { branchId: "b1", date: D, countedCash: 70, expectedCash: 70 });
  check("b1 closes on 2026-11-25 (200)", closed.status === 200, closed);
  const edit = await money(ADMIN, { action: "update", id: "nb1", patch: { paid: 80 } });
  check("an Admin editing the branchless row on closed b1 is a 403", edit.status === 403 && edit.json.error === DAY_CLOSED_MESSAGE, edit);
  check("the row is unchanged", (await rowOf("nb1"))?.paid === 70);
  const b2Edit = await money(DESK, { action: "update", id: "nb2", patch: { paid: 35 } });
  check("b2's row on the same day (b2 open) is still editable (200)", b2Edit.status === 200, b2Edit);

  await clinic.collection("stock_drawers").doc("dr1").set({ code: "A1", name: "Drawer A1" });
  await clinic.collection("stock_items").doc("it1").set({ nameEn: "Gloves", shape: "box", unit: "box" });
  await clinic.collection("stock_variants").doc("v1").set({ itemId: "it1", brand: "Glove Co", product: "Gloves M", spec: "", isGeneric: false });
  const got = await send(stockRoute.POST, "POST", "/api/stock", OWNER, { action: "receive-delivery", date: D, supplier: "Supplier", lines: [{ variantId: "v1", drawerId: "dr1", qty: 1, price: 40 }] });
  const gotRow = await rowOf(got.json.ledgerId ?? undefined);
  check("a delivery (no branch) in a clinic with branches is a 200", got.status === 200, got);
  check("its expense moves off b1's closed 2026-11-25 to 2026-11-26", gotRow?.date === "2026-11-26" && gotRow?.movedFromClosedDay === D, gotRow);

  const staged = await createPendingPayment({ clinicId: CLINIC, patientId: "pat-b1", amount: 60, description: "No branch", date: D, userId: OWNER, userName: "Owner Tester", userRole: "Owner" });
  const done = staged.ok ? await resolvePendingAiAction({ clinicId: CLINIC, actionId: staged.preview.id, decision: "approve", userId: OWNER, userName: "Owner Tester", userRole: "Owner" }) : null;
  const aiRow = done?.ok && done.status === "approved" ? await rowOf(done.documentId) : undefined;
  check("an assistant payment with no branch moves off b1's closed day too", aiRow?.date === "2026-11-26" && aiRow?.movedFromClosedDay === D && !("branchId" in (aiRow ?? {})), [staged, done, aiRow]);
}

console.log("the past-day lock on a late-night clinic (closing 02:00)");
{
  await clinic.collection("settings").doc("discounts").set({ lockPastPaymentsNonAdmin: true });
  const on = await switchOn("02:00");
  check("the Owner turns the switch on, closing at 02:00", on.status === 200 && on.json.closingTime === "02:00", on);
  check("b2 is open on 2026-12-09", (await isDayClosed(CLINIC, DAY, "b2")) === false);
  let restore = setClock("2026-12-09T23:10:00Z");
  let paidId: string | undefined;
  try {
    const p = await pay(DESK, { patientId: "pat-b2", branchId: "b2" });
    paidId = p.json.id;
    check("a payment at 01:10 is stored on last night's 2026-12-09", p.status === 200 && (await rowOf(paidId))?.date === DAY, [p, await rowOf(paidId)]);
  } finally {
    restore();
  }
  restore = setClock("2026-12-09T23:20:00Z");
  try {
    const fix = await money(DESK, { action: "update", id: paidId, patch: { paid: 210 } });
    check("the Receptionist corrects it at 01:20 with the lock on: 200", fix.status === 200 && (await rowOf(paidId))?.paid === 210, fix);
    const dated = await pay(DESK, { patientId: "pat-b2", branchId: "b2", date: DAY });
    check("a payment sent dated 2026-12-09 at 01:20: 200, on 2026-12-09", dated.status === 200 && (await rowOf(dated.json.id))?.date === DAY, dated);

    const off = await switchOff();
    check("the Owner switches Close the day off", off.status === 200 && off.json.enabled === false, off);
    const offFix = await money(DESK, { action: "update", id: paidId, patch: { paid: 220 } });
    check("switch off: the same correction is refused by the lock, as before (403)", offFix.status === 403 && offFix.json.error === PAST_DAY_LOCKED_MESSAGE, offFix);
    const offDated = await pay(DESK, { patientId: "pat-b2", branchId: "b2", date: DAY });
    check("switch off: a payment dated 2026-12-09 at 01:20 is refused, as before (403)", offDated.status === 403 && offDated.json.error === PAST_DAY_LOCKED_MESSAGE, offDated);
  } finally {
    restore();
  }
  await clinic.collection("settings").doc("discounts").delete();
}

const binDelete = (uid: string, patientId: string) =>
  send(recordsDeleteRoute.POST, "POST", "/api/records/delete", uid, { items: [{ collection: "patients", documentId: patientId }], acknowledgeOrphans: true });
const binRestore = (uid: string, patientId: string) =>
  send(recordsRestoreRoute.POST, "POST", "/api/records/restore", uid, { entryId: liveEntryId(CLINIC, "patients", patientId) });
const deleteVisit = (uid: string, appointmentId: string, servicesAction: "delete" | "keep") =>
  send(appointmentDeleteRoute.POST, "POST", "/api/appointments/delete", uid, { appointmentId, servicesAction });
const exists = async (collection: string, id: string) => (await clinic.collection(collection).doc(id).get()).exists;

console.log("the side doors on a closed day");
const SIDE = "2026-11-28";
let aiDeleteId = "";
{
  const on = await switchOn();
  check("the Owner turns the switch on, closing at 00:00", on.status === 200 && on.json.closingTime === "00:00", on);
  await clinic.collection("patients").doc("pat-side").set({ name: "Side Door Patient", branchId: "b1" });
  await ledger.doc("side-pay").set({ type: "payment", paid: 90, amount: 90, method: "Cash", date: SIDE, branchId: "b1", patientId: "pat-side" });
  await clinic.collection("patients").doc("pat-appt").set({ name: "Visit Patient", branchId: "b1" });
  await clinic.collection("appointments").doc("appt-side").set({ patientId: "pat-appt", patientName: "Visit Patient", date: SIDE, branchId: "b1" });
  await ledger.doc("appt-pay").set({ type: "payment", paid: 40, amount: 40, method: "Cash", date: SIDE, branchId: "b1", patientId: "pat-appt", appointmentId: "appt-side" });
  await clinic.collection("appointments").doc("appt-keep").set({ patientId: "pat-appt", patientName: "Visit Patient", date: SIDE, branchId: "b1" });
  await ledger.doc("keep-pay").set({ type: "payment", paid: 25, amount: 25, method: "Cash", date: SIDE, branchId: "b1", patientId: "pat-appt", appointmentId: "appt-keep" });
  const closed = await close(OWNER, { branchId: "b1", date: SIDE, countedCash: 155, expectedCash: 155 });
  check("b1 closes on 2026-11-28 (200)", closed.status === 200, closed);

  const adminBin = await binDelete(ADMIN, "pat-side");
  check("an Admin binning a patient whose payment sits on the closed day: 403", adminBin.status === 403 && adminBin.json.error === DAY_CLOSED_MESSAGE && adminBin.json.reason === "DAY_CLOSED", adminBin);
  check("the patient and the payment are still there", (await exists("patients", "pat-side")) && (await exists("ledger", "side-pay")));
  const ownerBin = await binDelete(OWNER, "pat-side");
  check("the Owner may (200)", ownerBin.status === 200 && ownerBin.json.deleted === 1, ownerBin);
  check("the payment went with the patient", !(await exists("ledger", "side-pay")));
  const adminBack = await binRestore(ADMIN, "pat-side");
  check("an Admin restoring it puts money back on a closed day: 403", adminBack.status === 403 && adminBack.json.error === DAY_CLOSED_MESSAGE, adminBack);
  check("nothing came back", !(await exists("patients", "pat-side")) && !(await exists("ledger", "side-pay")));
  const ownerBack = await binRestore(OWNER, "pat-side");
  check("the Owner restoring it: 200, the payment is back on 2026-11-28", ownerBack.status === 200 && (await rowOf("side-pay"))?.date === SIDE, ownerBack);

  const adminVisit = await deleteVisit(ADMIN, "appt-side", "delete");
  check("an Admin deleting a visit with its services, a payment on the closed day: 403", adminVisit.status === 403 && adminVisit.json.error === DAY_CLOSED_MESSAGE, adminVisit);
  check("the visit and its payment are still there", (await exists("appointments", "appt-side")) && (await exists("ledger", "appt-pay")));
  const keep = await deleteVisit(ADMIN, "appt-keep", "keep");
  check("deleting a visit but keeping its services changes no money: 200", keep.status === 200 && (await exists("ledger", "keep-pay")), keep);

  const staged = await createPendingAiDelete({ clinicId: CLINIC, collection: "ledger", documentId: "side-pay", userId: ADMIN, userName: "Admin Tester", userRole: "Admin" });
  aiDeleteId = staged?.id ?? "";
  const aiDel = await resolvePendingAiAction({ clinicId: CLINIC, actionId: aiDeleteId, decision: "approve", userId: ADMIN, userName: "Admin Tester", userRole: "Admin" });
  check("an Admin approving the assistant's delete of a closed-day payment is refused", aiDel.ok === false && "error" in aiDel && aiDel.error === DAY_CLOSED_MESSAGE, aiDel);
  check("the payment is still there", await exists("ledger", "side-pay"));
}

console.log("the side doors with the switch off behave as before");
{
  const off = await switchOff();
  check("the Owner switches it off", off.status === 200 && off.json.enabled === false, off);
  const adminBin = await binDelete(ADMIN, "pat-side");
  check("an Admin bins the patient and the closed-day payment (200)", adminBin.status === 200 && adminBin.json.deleted === 1 && !(await exists("ledger", "side-pay")), adminBin);
  const adminBack = await binRestore(ADMIN, "pat-side");
  check("and restores them (200)", adminBack.status === 200 && (await exists("ledger", "side-pay")), adminBack);
  const adminVisit = await deleteVisit(ADMIN, "appt-side", "delete");
  check("an Admin deletes the visit with its services (200)", adminVisit.status === 200 && !(await exists("ledger", "appt-pay")), adminVisit);
  const aiDel = await resolvePendingAiAction({ clinicId: CLINIC, actionId: aiDeleteId, decision: "approve", userId: ADMIN, userName: "Admin Tester", userRole: "Admin" });
  check("the assistant's delete goes through", aiDel.ok === true && !(await exists("ledger", "side-pay")), aiDel);
}

for (const entry of (await binCollection().where("clinicId", "==", CLINIC).get()).docs) await db.recursiveDelete(entry.ref);

await db.recursiveDelete(clinic);
await db.recursiveDelete(otherClinic);
await db.recursiveDelete(flatClinic);
authServer.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
