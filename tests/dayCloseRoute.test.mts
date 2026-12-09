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
  const bad = await call(OWNER, { action: "save-settings", enabled: true, closingTime: "12:00" });
  check("a closing time outside 18:00–06:00 is a 400", bad.status === 400 && bad.json.error === "bad-closing-time", bad);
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

await db.recursiveDelete(clinic);
await db.recursiveDelete(otherClinic);
authServer.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
