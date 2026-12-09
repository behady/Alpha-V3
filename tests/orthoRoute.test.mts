/**
 * The ortho route (`/api/ortho`): instalment cases and their payments, through the real route
 * handlers, against the Firestore emulator. Also the ledger route's refusals on ortho rows.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npm run test:ortho-route
 *
 * Same harness as branchMoneyRoutes.test.mts: only the login check is stood in for.
 */

import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-ortho-route";
const CLINIC = "OC1";
const OFF_CLINIC = "OC2";
const ADMIN = "ortho-admin";
const DESK = "ortho-desk";
const MANAGER = "ortho-manager";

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
const orthoRoute = await import("../src/app/api/ortho/route");
const ledgerRoute = await import("../src/app/api/finance/ledger/route");
const { groupOrthoPayments } = await import("../src/lib/ortho/workRows");
const { orthoState } = await import("../src/lib/ortho/schedule");
const { clinicTimeZone, ymdInTimeZone } = await import("../src/lib/clinicDate");

const db = adminDb();
const clinic = db.collection("clinics").doc(CLINIC);
const offClinic = db.collection("clinics").doc(OFF_CLINIC);
const ledger = clinic.collection("ledger");
const plans = clinic.collection("ortho_plans");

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

type Json = Record<string, any>;
async function post(route: { POST: (r: Request) => Promise<Response> }, uid: string, body: Json) {
  const res = await route.POST(
    new Request("http://localhost/api/test", {
      method: "POST",
      headers: { authorization: `Bearer ${idToken(uid)}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, json: (await res.json()) as Json };
}
const ortho = (uid: string, action: string, body: Json = {}, clinicId = CLINIC) => post(orthoRoute, uid, { clinicId, action, ...body });
const money = (uid: string, body: Json) => post(ledgerRoute, uid, { clinicId: CLINIC, ...body });
const row = async (id: string) => (await ledger.doc(id).get()).data() as Json | undefined;
const plan = async (id: string) => (await plans.doc(id).get()).data() as Json | undefined;

/** The case as the screens will see it: the stored plan plus its ortho ledger rows. */
async function stateOf(caseId: string) {
  const c = { ...(await plan(caseId)), id: caseId } as any;
  const rows = (await ledger.where("orthoCaseId", "==", caseId).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  const { paymentsByCase, refundsByCase } = groupOrthoPayments(rows);
  return orthoState(c, paymentsByCase[caseId] || [], refundsByCase[caseId] || [], "2026-12-31");
}

for (const c of [clinic, offClinic]) await db.recursiveDelete(c);
await clinic.set({ name: "Ortho Test", status: "Active", subscriptionTier: "Premium", features: { orthoPlans: true } });
await offClinic.set({ name: "Ortho Off", status: "Active", subscriptionTier: "Premium" });
await db.collection("users").doc(ADMIN).set({ name: "Owner Tester", clinicRoles: { [CLINIC]: "Owner", [OFF_CLINIC]: "Owner" } });
await db.collection("users").doc(DESK).set({
  name: "Desk Tester",
  clinicRoles: { [CLINIC]: "Receptionist" },
  clinicPermissions: { [CLINIC]: ["finance.add", "finance.edit", "finance.delete"] },
});
await db.collection("users").doc(MANAGER).set({
  name: "Manager Tester",
  clinicRoles: { [CLINIC]: "Receptionist" },
  clinicPermissions: { [CLINIC]: ["finance.add", "finance.edit", "ortho.manage"] },
});
await clinic.collection("settings").doc("locations").set({
  branches: [
    { id: "hel", name: "Heliopolis", rooms: [], receiptPrefix: "HEL" },
    { id: "tag", name: "Tagamoa", rooms: [], receiptPrefix: "TAG" },
  ],
});
await clinic.collection("settings").doc("receipt").set({ numberIncludesYear: false });
await clinic.collection("staff").doc("ortho1").set({ name: "Dr Ortho One", role: "Dentist", orthoPay: { mode: "percent", pct: 40 } });
await clinic.collection("staff").doc("ortho2").set({ name: "Dr Ortho Two", role: "Dentist" });
await clinic.collection("patients").doc("P1").set({ name: "Ortho Patient" });
await clinic.collection("patients").doc("P2").set({ name: "Second Patient" });
await clinic.collection("staff").doc("ortho3").set({ name: "Dr Ortho Three", role: "Dentist", orthoPay: { mode: "percent", pct: 50 } });
for (const p of ["P3", "P4", "P5", "P6", "P7", "P8", "P9"]) await clinic.collection("patients").doc(p).set({ name: `Patient ${p}` });
await offClinic.collection("patients").doc("P1").set({ name: "Off Patient" });
await offClinic.collection("staff").doc("ortho1").set({ name: "Dr Off", role: "Dentist" });

const START = { patientId: "P1", total: 30000, downPayment: 6000, months: 12, dueDay: 5, startDate: "2026-11-01", doctorId: "ortho1", branchId: "hel" };

console.log("the switch is off");
{
  const r = await ortho(ADMIN, "start-case", { ...START, branchId: undefined }, OFF_CLINIC);
  check("start-case in a clinic without orthoPlans is a 403 MODULE_OFF", r.status === 403 && r.json.reason === "MODULE_OFF", r);
  check("nothing was written", (await offClinic.collection("ortho_plans").get()).empty);
  const pay = await ortho(ADMIN, "take-payment", { caseId: "x", amount: 100 }, OFF_CLINIC);
  check("take-payment there is a 403 MODULE_OFF too", pay.status === 403 && pay.json.reason === "MODULE_OFF", pay);
}

console.log("starting a case");
let caseId = "";
{
  const bad = async (label: string, extra: Json) => {
    const r = await ortho(DESK, "start-case", { ...START, ...extra });
    check(`${label} is a 400`, r.status === 400, r);
  };
  await bad("a total of 0", { total: 0 });
  await bad("a down payment above the total", { downPayment: 30001 });
  await bad("a negative down payment", { downPayment: -1 });
  await bad("61 months", { months: 61 });
  await bad("1.5 months", { months: 1.5 });
  await bad("due day 29", { dueDay: 29 });
  await bad("due day 0", { dueDay: 0 });
  await bad("an opening figure above the total", { openingPaid: 30001 });
  await bad("a start date that is not a date", { startDate: "2026-02-30" });
  await bad("a doctor not on the staff", { doctorId: "nobody" });
  await bad("a total typed as text", { total: "abc" });
  await bad("a down payment typed as text", { downPayment: "abc" });
  await bad("an opening figure typed as text", { openingPaid: "abc" });
  check("none of those wrote a case", (await plans.get()).empty);

  const r = await ortho(DESK, "start-case", START);
  check("desk (finance.add) starting a case is a 200 with an id", r.status === 200 && r.json.ok === true && typeof r.json.id === "string", r);
  caseId = r.json.id;
  const doc = await plan(caseId);
  check("the case is written with its numbers", doc?.total === 30000 && doc?.downPayment === 6000 && doc?.months === 12 && doc?.dueDay === 5 && doc?.startDate === "2026-11-01" && doc?.openingPaid === 0, doc);
  check("it is active, for the patient, with the doctor and no lab bills", doc?.status === "active" && doc?.patientId === "P1" && doc?.patientName === "Ortho Patient" && doc?.doctorId === "ortho1" && doc?.doctorName === "Dr Ortho One" && Array.isArray(doc?.labBills) && doc.labBills.length === 0, doc);
  check("the doctor history starts with the first orthodontist from the start date", doc?.doctorHistory?.length === 1 && doc.doctorHistory[0].doctorId === "ortho1" && doc.doctorHistory[0].from === "2026-11-01", doc?.doctorHistory);
  check("it carries the branch from the branch gate", doc?.branchId === "hel", doc?.branchId);
  check("it records who made it", doc?.createdBy === DESK && !!doc?.createdAt, doc);

  const again = await ortho(DESK, "start-case", START);
  check("a second case for the same patient is a 409 ACTIVE_EXISTS", again.status === 409 && again.json.reason === "ACTIVE_EXISTS", again);
  check("still one case", (await plans.get()).size === 1);

  const race = await Promise.all([ortho(DESK, "start-case", { ...START, patientId: "P2" }), ortho(DESK, "start-case", { ...START, patientId: "P2" })]);
  const statuses = race.map((x) => x.status).sort();
  check("two starts at once for one patient: one 200, one 409 ACTIVE_EXISTS", statuses[0] === 200 && statuses[1] === 409, race);
  check("the second patient has exactly one case", (await plans.where("patientId", "==", "P2").get()).size === 1);
}

console.log("taking a payment");
let firstPaymentId = "";
{
  const r = await ortho(DESK, "take-payment", { caseId, amount: 6000, date: "2026-11-01", method: "Cash", branchId: "hel" });
  check("a 6000 payment is a 200 with a receipt number", r.status === 200 && r.json.ok === true && /^HEL-\d{4}$/.test(String(r.json.receiptNumber)), r);
  firstPaymentId = r.json.id;
  const p = await row(firstPaymentId);
  check("the row is an ortho payment", p?.type === "payment" && p?.category === "Ortho Payment" && p?.orthoCaseId === caseId, p);
  check("it settles no treatment and has no payer", p?.procedureId === null && p?.payerId === null && p?.payerName === null, p);
  check("paid = amount = 6000, cost 0", p?.paid === 6000 && p?.amount === 6000 && p?.cost === 0, p);
  check("it names the case's orthodontist", p?.doctorId === "ortho1" && p?.doctorName === "Dr Ortho One", p);
  check("the share is 40% of 6000 = 2400 (no lab bills)", p?.doctorCommissionAmount === 2400 && p?.doctorCommissionPercentage === 40 && p?.labFee === 0 && p?.clinicProfit === 3600, p);
  check("it stores the receipt number and sequence, the branch and the patient", p?.receiptNumber === r.json.receiptNumber && typeof p?.receiptSeq === "number" && p?.branchId === "hel" && p?.patientId === "P1" && p?.patientName === "Ortho Patient", p);
  check("it records who took it", p?.createdBy === DESK && p?.receivedBy === "Desk Tester" && !!p?.createdAt, p);
  check("no allocation is stored on the row", !("toDown" in (p || {})) && !("allocation" in (p || {})), p);
  const audit = await clinic.collection("ledger_audit").where("documentId", "==", firstPaymentId).get();
  check("the payment is in the ledger audit", audit.size === 1 && audit.docs[0].data().via === "ortho:take-payment", audit.docs.map((d) => d.data().via));

  const over = await ortho(DESK, "take-payment", { caseId, amount: 24001, date: "2026-11-10", branchId: "hel" });
  check("paying more than the 24000 left is a 409 OVERPAY", over.status === 409 && over.json.reason === "OVERPAY" && over.json.remaining === 24000, over);
  check("nothing was written", (await ledger.where("orthoCaseId", "==", caseId).get()).size === 1);
  const text = await ortho(DESK, "take-payment", { caseId, amount: "abc", branchId: "hel" });
  check("an amount typed as text is a 400", text.status === 400, text);
  const early = await ortho(DESK, "take-payment", { caseId, amount: 100, date: "2026-10-31", branchId: "hel" });
  check("a payment dated before the case started is a 400", early.status === 400, early);
  const future = await ortho(DESK, "take-payment", { caseId, amount: 100, date: "2099-01-01", branchId: "hel" });
  check("a payment dated after today is a 400", future.status === 400, future);
  check("none of those wrote a row", (await ledger.where("orthoCaseId", "==", caseId).get()).size === 1);
  check("the payment touched the case (lastPaymentAt), so parallel payments conflict", !!(await plan(caseId))?.lastPaymentAt);

  const before = (await stateOf(caseId)).totalPaid;
  const both = await Promise.all([
    ortho(DESK, "take-payment", { caseId, amount: 2000, date: "2026-12-05", branchId: "hel" }),
    ortho(DESK, "take-payment", { caseId, amount: 2000, date: "2026-12-05", branchId: "hel" }),
  ]);
  check("two 2000 payments at once are both a 200", both.every((b) => b.status === 200 && b.json.ok === true), both);
  check("they took different receipt numbers", both[0].json.receiptNumber !== both[1].json.receiptNumber, both.map((b) => b.json.receiptNumber));
  const after = await stateOf(caseId);
  check("the case's totalPaid went up by exactly 4000", after.totalPaid === before + 4000, { before, after: after.totalPaid });
}

console.log("lab bills and the share");
let labPaymentId = "";
{
  const lab = await ortho(DESK, "add-lab-bill", { caseId, amount: 1000, date: "2026-12-06", note: "Retainer" });
  check("adding a 1000 lab bill is a 200", lab.status === 200, lab);
  const doc = await plan(caseId);
  check("the case lists the bill", doc?.labBills?.length === 1 && doc.labBills[0].amount === 1000 && doc.labBills[0].note === "Retainer" && typeof doc.labBills[0].id === "string", doc?.labBills);
  const badLab = await ortho(DESK, "add-lab-bill", { caseId, amount: 0 });
  check("a 0 lab bill is a 400", badLab.status === 400, badLab);
  const textLab = await ortho(DESK, "add-lab-bill", { caseId, amount: "abc" });
  check("a lab bill typed as text is a 400", textLab.status === 400, textLab);

  const r = await ortho(DESK, "take-payment", { caseId, amount: 1500, date: "2026-12-07", branchId: "hel" });
  labPaymentId = r.json.id;
  const p = await row(labPaymentId);
  check("a 1500 payment carries the 1000 lab bill and 40% of the 500 left", p?.labFee === 1000 && p?.doctorCommissionAmount === 200 && p?.clinicProfit === 300, p);
}

console.log("the ledger route keeps its hands off ortho rows");
{
  const upd = await money(ADMIN, { action: "update", id: firstPaymentId, patch: { paid: 1000 } });
  check("ledger update on an ortho row is a 409 ORTHO_ROW", upd.status === 409 && upd.json.reason === "ORTHO_ROW", upd);
  const link = await money(ADMIN, { action: "update", id: firstPaymentId, patch: { procedureId: "anything" } });
  check("linking an ortho row to a treatment is a 409 ORTHO_ROW", link.status === 409 && link.json.reason === "ORTHO_ROW", link);
  const split = await money(ADMIN, { action: "set-commission", id: firstPaymentId, commissionPercentage: 10 });
  check("set-commission on an ortho row is a 409 ORTHO_ROW", split.status === 409 && split.json.reason === "ORTHO_ROW", split);
  const lab = await money(ADMIN, { action: "set-lab-fee", id: firstPaymentId, labFee: 10 });
  check("set-lab-fee on an ortho row is a 409 ORTHO_ROW", lab.status === 409 && lab.json.reason === "ORTHO_ROW", lab);
  const p = await row(firstPaymentId);
  check("the row is unchanged", p?.paid === 6000 && p?.doctorCommissionAmount === 2400 && p?.procedureId === null, p);
  const fake = await money(ADMIN, { action: "create-payment", patientId: "P1", amount: 100, date: "2026-12-07", category: "Ortho Payment", branchId: "hel" });
  check("an 'Ortho Payment' through the ledger route is a 409 ORTHO_ROW", fake.status === 409 && fake.json.reason === "ORTHO_ROW", fake);
}

console.log("editing an ortho payment");
{
  const r = await ortho(DESK, "edit-payment", { id: firstPaymentId, amount: 5000 });
  check("editing the 6000 to 5000 is a 200", r.status === 200, r);
  const p = await row(firstPaymentId);
  check("its share is recomputed: 40% of 5000 = 2000", p?.paid === 5000 && p?.amount === 5000 && p?.doctorCommissionAmount === 2000 && p?.clinicProfit === 3000, p);
  check("it does not take the lab bill a later payment already carries (no lab counted twice)", p?.labFee === 0, p);

  const lab = await ortho(DESK, "edit-payment", { id: labPaymentId, amount: 2500, method: "Card" });
  const lp = await row(labPaymentId);
  check("editing the lab payment to 2500 keeps the 1000 lab and pays 40% of 1500", lab.status === 200 && lp?.labFee === 1000 && lp?.doctorCommissionAmount === 600 && lp?.clinicProfit === 900 && lp?.method === "Card", [lab, lp]);

  const over = await ortho(DESK, "edit-payment", { id: labPaymentId, amount: 50000 });
  check("editing past what is owed is a 409 OVERPAY", over.status === 409 && over.json.reason === "OVERPAY", over);
  const futureEdit = await ortho(DESK, "edit-payment", { id: labPaymentId, date: "2099-01-01" });
  check("moving a payment after today is a 400", futureEdit.status === 400, futureEdit);
  const earlyEdit = await ortho(DESK, "edit-payment", { id: labPaymentId, date: "2026-10-01" });
  check("moving a payment before the case started is a 400", earlyEdit.status === 400, earlyEdit);
  check("the payment kept its date", (await row(labPaymentId))?.date === "2026-12-07");
  const notOrtho = await money(ADMIN, { action: "create-payment", patientId: "P1", amount: 100, date: "2026-12-07", branchId: "hel" });
  const plain = await ortho(DESK, "edit-payment", { id: notOrtho.json.id, amount: 50 });
  check("edit-payment on a normal payment is refused", plain.status === 400 || plain.status === 409, plain);
  check("and the normal payment is untouched", (await row(notOrtho.json.id))?.paid === 100);
}

console.log("changing the plan and moving the orthodontist");
{
  // Paid so far: 5000 + 2000 + 2000 + 2500 = 11500.
  const denied = await ortho(DESK, "change-plan", { caseId, total: 28000 });
  check("a user without ortho.manage changing the plan is a 403", denied.status === 403, denied);
  const deniedMove = await ortho(DESK, "move-doctor", { caseId, doctorId: "ortho2" });
  check("and moving the orthodontist is a 403", deniedMove.status === 403, deniedMove);

  const below = await ortho(MANAGER, "change-plan", { caseId, total: 11000 });
  check("a total below the 11500 already paid is a 409", below.status === 409 && below.json.reason === "BELOW_PAID", below);
  const badMonths = await ortho(MANAGER, "change-plan", { caseId, months: 0 });
  check("0 months is a 400", badMonths.status === 400, badMonths);
  const ok = await ortho(MANAGER, "change-plan", { caseId, total: 28000, months: 10, dueDay: 10 });
  check("ortho.manage changing the plan is a 200", ok.status === 200, ok);
  const doc = await plan(caseId);
  check("the new numbers are stored", doc?.total === 28000 && doc?.months === 10 && doc?.dueDay === 10 && doc?.downPayment === 6000, doc);
  check("remaining is now 16500", (await stateOf(caseId)).remaining === 16500);

  const beforeStart = await ortho(MANAGER, "move-doctor", { caseId, doctorId: "ortho2", date: "2026-10-01" });
  check("a move dated before the case started is a 400", beforeStart.status === 400, beforeStart);
  const future = await ortho(MANAGER, "move-doctor", { caseId, doctorId: "ortho2", date: "2099-01-01" });
  check("a move dated after today is a 400", future.status === 400, future);
  check("neither moved the case", (await plan(caseId))?.doctorId === "ortho1" && (await plan(caseId))?.doctorHistory?.length === 1);
  const move = await ortho(MANAGER, "move-doctor", { caseId, doctorId: "ortho2", date: "2026-12-08" });
  check("moving to ortho2 is a 200", move.status === 200, move);
  const moved = await plan(caseId);
  check("the case's doctor is ortho2 and the history has the move", moved?.doctorId === "ortho2" && moved?.doctorName === "Dr Ortho Two" && moved?.doctorHistory?.length === 2 && moved.doctorHistory[1].doctorId === "ortho2" && moved.doctorHistory[1].from === "2026-12-08", moved);
  const backInTime = await ortho(MANAGER, "move-doctor", { caseId, doctorId: "ortho1", date: "2026-12-07" });
  check("a move dated before the last move is a 400", backInTime.status === 400 && (await plan(caseId))?.doctorId === "ortho2", backInTime);
  check("past rows keep their saved share", (await row(firstPaymentId))?.doctorId === "ortho1" && (await row(firstPaymentId))?.doctorCommissionAmount === 2000);

  const r = await ortho(DESK, "take-payment", { caseId, amount: 1000, date: "2026-12-08", branchId: "hel" });
  const p = await row(r.json.id);
  check("the next payment names ortho2, who has no ortho pay: share 0", r.status === 200 && p?.doctorId === "ortho2" && p?.doctorCommissionAmount === 0 && p?.clinicProfit === 1000, p);
}

console.log("finishing a case");
{
  const early = await ortho(DESK, "finish-case", { caseId });
  check("finishing while 15500 remains is a 409", early.status === 409 && early.json.remaining === 15500, early);
  check("the case is still active", (await plan(caseId))?.status === "active");

  const rest = await ortho(DESK, "take-payment", { caseId, amount: 15500, date: "2026-12-09", branchId: "hel" });
  check("paying the 15500 left is a 200", rest.status === 200, rest);
  const done = await ortho(DESK, "finish-case", { caseId });
  check("finishing with nothing left is a 200", done.status === 200, done);
  check("the case is finished", (await plan(caseId))?.status === "finished");
  const more = await ortho(DESK, "take-payment", { caseId, amount: 1, date: "2026-12-09", branchId: "hel" });
  check("a finished case takes no more payments", more.status === 409 && more.json.reason === "CASE_FINISHED", more);
  const lab = await ortho(DESK, "add-lab-bill", { caseId, amount: 100 });
  check("a finished case takes no more lab bills", lab.status === 409 && lab.json.reason === "CASE_CLOSED", lab);

  // R17: a finished case that no longer adds up is active again.
  const down = await ortho(DESK, "edit-payment", { id: rest.json.id, amount: 15000 });
  check("editing the last payment down on a finished case is a 200", down.status === 200, down);
  check("the case is active again", (await plan(caseId))?.status === "active");
  const top = await ortho(DESK, "take-payment", { caseId, amount: 500, date: "2026-12-09", branchId: "hel" });
  const again = await ortho(DESK, "finish-case", { caseId });
  check("paying the 500 and finishing again works", top.status === 200 && again.status === 200 && (await plan(caseId))?.status === "finished", [top, again]);

  const del = await money(ADMIN, { action: "delete", id: top.json.id });
  check("ledger delete on an ortho row is a 200", del.status === 200, del);
  check("the row is gone", !(await row(top.json.id)));
  check("deleting a payment of a finished case makes it active again", (await plan(caseId))?.status === "active");
  const top2 = await ortho(DESK, "take-payment", { caseId, amount: 500, date: "2026-12-09", branchId: "hel" });
  const again2 = await ortho(DESK, "finish-case", { caseId });
  check("and it can be paid up and finished again", top2.status === 200 && again2.status === 200);

  const fresh = await ortho(DESK, "start-case", START);
  check("with the first case finished, the patient may start another", fresh.status === 200, fresh);
}

console.log("stopping a case");
const settlements = clinic.collection("staff_settlements");
const TODAY = ymdInTimeZone(clinicTimeZone());
/** Starts a case for `patientId` and takes the payments given (date, amount), as the desk would. */
async function caseWith(patientId: string, extra: Json, payments: [string, number][]) {
  const s = await ortho(DESK, "start-case", { ...START, patientId, ...extra });
  const ids: string[] = [];
  for (const [date, amount] of payments) {
    const p = await ortho(DESK, "take-payment", { caseId: s.json.id, amount, date, branchId: "hel" });
    ids.push(p.json.id);
  }
  return { id: s.json.id as string, paymentIds: ids };
}
{
  const finished = await ortho(MANAGER, "stop-case", { caseId, ending: "writeOff", note: "x" });
  check("stopping a finished case is a 409 CASE_CLOSED", finished.status === 409 && finished.json.reason === "CASE_CLOSED", finished);
  check("the finished case is untouched", (await plan(caseId))?.status === "finished" && !(await plan(caseId))?.stop);

  // keepOwed
  const keep = await caseWith("P3", {}, [["2026-11-01", 1000]]);
  const denied = await ortho(DESK, "stop-case", { caseId: keep.id, ending: "keepOwed", note: "moved away" });
  check("a user without ortho.manage stopping a case is a 403", denied.status === 403, denied);
  const badEnding = await ortho(MANAGER, "stop-case", { caseId: keep.id, ending: "vanish", note: "" });
  check("an unknown ending is a 400", badEnding.status === 400, badEnding);
  check("neither stopped it", (await plan(keep.id))?.status === "active");
  const k = await ortho(MANAGER, "stop-case", { caseId: keep.id, ending: "keepOwed", note: "moved away", refundAmount: 500 });
  check("keepOwed is a 200", k.status === 200 && k.json.ok === true, k);
  const kd = await plan(keep.id);
  check("the case is stopped with stop {date today, keepOwed, note, by}", kd?.status === "stopped" && kd?.stop?.date === TODAY && kd?.stop?.ending === "keepOwed" && kd?.stop?.note === "moved away" && kd?.stop?.by === "Manager Tester", kd);
  check("keepOwed stores no final or refund amount", !("finalAmount" in (kd?.stop || {})) && !("refundAmount" in (kd?.stop || {})), kd?.stop);
  check("keepOwed writes no ledger row", (await ledger.where("orthoCaseId", "==", keep.id).get()).size === 1);
  const twice = await ortho(MANAGER, "stop-case", { caseId: keep.id, ending: "writeOff", note: "" });
  check("stopping a stopped case is a 409 CASE_CLOSED", twice.status === 409 && twice.json.reason === "CASE_CLOSED", twice);
  const keepAudit = await clinic.collection("ledger_audit").where("documentId", "==", keep.id).get();
  check("the stop is in the audit", keepAudit.docs.some((d) => d.data().via === "ortho:stop-case"), keepAudit.docs.map((d) => d.data().via));

  // writeOff
  const off = await caseWith("P4", { startDate: "2026-08-01" }, []);
  check("before the stop the case has late instalments", (await stateOf(off.id)).lateCount > 0);
  const w = await ortho(MANAGER, "stop-case", { caseId: off.id, ending: "writeOff", note: "gave up" });
  const wd = await plan(off.id);
  check("writeOff is a 200 and sets the stop", w.status === 200 && wd?.status === "stopped" && wd?.stop?.ending === "writeOff" && wd?.stop?.date === TODAY, [w, wd]);
  const ws = await stateOf(off.id);
  check("after writeOff, lateCount is 0 and nothing is owed", ws.lateCount === 0 && ws.remaining === 0, ws);

  // finalAmount
  const fin = await caseWith("P5", { openingPaid: 2000 }, [["2026-11-01", 1000]]);
  for (const [label, extra] of [
    ["no final amount", {}],
    ["a final amount typed as text", { finalAmount: "abc" }],
    ["a negative final amount", { finalAmount: -1 }],
    ["a final amount below the 2000 paid before the app", { finalAmount: 1999 }],
  ] as [string, Json][]) {
    const r = await ortho(MANAGER, "stop-case", { caseId: fin.id, ending: "finalAmount", note: "", ...extra });
    check(`finalAmount with ${label} is a 400`, r.status === 400, r);
  }
  check("none of those stopped it", (await plan(fin.id))?.status === "active");
  const f = await ortho(MANAGER, "stop-case", { caseId: fin.id, ending: "finalAmount", finalAmount: 5000, note: "agreed" });
  const fd = await plan(fin.id);
  check("finalAmount 5000 is a 200 and stores it on the stop", f.status === 200 && fd?.status === "stopped" && fd?.stop?.ending === "finalAmount" && fd?.stop?.finalAmount === 5000, [f, fd?.stop]);
  check("the patient now owes 5000 − 3000 paid = 2000", (await stateOf(fin.id)).remaining === 2000);

  // refund with the share taken back. ortho1 is 40%: 3000 → 1200, 2000 → 800.
  const ref = await caseWith("P6", { openingPaid: 1000 }, [["2026-11-01", 3000], ["2026-12-01", 2000]]);
  const settleBefore = (await settlements.get()).size;
  const tooBig = await ortho(MANAGER, "stop-case", { caseId: ref.id, ending: "refund", refundAmount: 5500, takeBackShare: true, note: "" });
  check("refunding more than the 5000 paid through the app is a 409 REFUND_TOO_BIG (the opening 1000 is not refundable)", tooBig.status === 409 && tooBig.json.reason === "REFUND_TOO_BIG", tooBig);
  const zero = await ortho(MANAGER, "stop-case", { caseId: ref.id, ending: "refund", refundAmount: 0, note: "" });
  check("a refund of 0 is a 400", zero.status === 400, zero);
  const none = await ortho(MANAGER, "stop-case", { caseId: ref.id, ending: "refund", note: "" });
  check("a refund with no amount is a 400", none.status === 400, none);
  check("none of those wrote anything", (await plan(ref.id))?.status === "active" && (await ledger.where("orthoCaseId", "==", ref.id).get()).size === 2 && (await settlements.get()).size === settleBefore);

  const rf = await ortho(MANAGER, "stop-case", { caseId: ref.id, ending: "refund", refundAmount: 2500, takeBackShare: true, note: "unhappy" });
  check("a 2500 refund with the share taken back is a 200", rf.status === 200, rf);
  const rd = await plan(ref.id);
  check("the stop is a refund of 2500", rd?.status === "stopped" && rd?.stop?.ending === "refund" && rd?.stop?.refundAmount === 2500 && rd?.stop?.date === TODAY, rd?.stop);
  const refundRows = (await ledger.where("orthoCaseId", "==", ref.id).where("category", "==", "Ortho Refund").get()).docs.map((d) => ({ id: d.id, ...d.data() })) as Json[];
  const e = refundRows[0];
  check("one refund row is written", refundRows.length === 1, refundRows);
  check("it is an expense of 2500 the manual-expense way (paid 0, amount = cost = 2500)", e?.type === "expense" && e?.paid === 0 && e?.amount === 2500 && e?.cost === 2500, e);
  check("it names the case, the patient, the method, today and the branch", e?.orthoCaseId === ref.id && e?.patientId === "P6" && e?.patientName === "Patient P6" && e?.method === "Cash" && e?.date === TODAY && e?.branchId === "hel", e);
  check("it records who wrote it and when", e?.createdBy === MANAGER && e?.addedBy === "Manager Tester" && !!e?.createdAt && typeof e?.description === "string", e);
  const refundAudit = await clinic.collection("ledger_audit").where("documentId", "==", e?.id).get();
  check("the refund row is in the ledger audit", refundAudit.size === 1 && refundAudit.docs[0].data().via === "ortho:stop-case", refundAudit.docs.map((d) => d.data().via));
  // Newest first: all of the 2000 (800) + 500 of the 3000 (1200 × 500/3000 = 200) = 1000.
  const ded = (await settlements.where("staffId", "==", "ortho1").get()).docs.map((d) => d.data()) as Json[];
  check("one deduction for ortho1 of 1000", ded.length === 1 && ded[0].kind === "deduction" && ded[0].amount === 1000, ded);
  check("written as the settlements route writes one", ded[0]?.staffName === "Dr Ortho One" && ded[0]?.date === TODAY && ded[0]?.method === null && ded[0]?.ledgerId === null && ded[0]?.branchId === "hel" && ded[0]?.createdByUid === MANAGER && ded[0]?.createdByName === "Manager Tester" && !!ded[0]?.createdAt && typeof ded[0]?.note === "string", ded[0]);
  const rs = await stateOf(ref.id);
  check("after the refund nothing is owed", rs.remaining === 0 && rs.lateCount === 0, rs);
  const refundsRead = groupOrthoPayments([e]).refundsByCase[ref.id] || [];
  check("the engine still reads the refund as 2500 (from amount)", refundsRead.length === 1 && refundsRead[0].amount === 2500, refundsRead);

  // R24: the refund and the payments it was measured against stay as they are.
  const delRefund = await money(ADMIN, { action: "delete", id: e?.id });
  check("deleting the refund row through the ledger route is a 409 ORTHO_ROW", delRefund.status === 409 && delRefund.json.reason === "ORTHO_ROW" && /[؀-ۿ]/.test(delRefund.json.error), delRefund);
  check("the refund row is still there", !!(await row(e?.id)));
  const editRefunded = await ortho(DESK, "edit-payment", { id: ref.paymentIds[0], amount: 100 });
  check("editing a payment of a refunded case is a 409 CASE_CLOSED", editRefunded.status === 409 && editRefunded.json.reason === "CASE_CLOSED", editRefunded);
  check("the payment is unchanged", (await row(ref.paymentIds[0]))?.paid === 3000);
  const delRefunded = await money(ADMIN, { action: "delete", id: ref.paymentIds[1] });
  check("deleting a payment of a refunded case is a 409 CASE_CLOSED", delRefunded.status === 409 && delRefunded.json.reason === "CASE_CLOSED" && /[؀-ۿ]/.test(delRefunded.json.error), delRefunded);
  check("the payment is still there", (await row(ref.paymentIds[1]))?.paid === 2000);
  const normal = await money(ADMIN, { action: "create-payment", patientId: "P6", amount: 50, date: TODAY, branchId: "hel" });
  const delNormal = await money(ADMIN, { action: "delete", id: normal.json.id });
  check("a normal payment of the same patient still deletes", normal.status === 200 && delNormal.status === 200 && !(await row(normal.json.id)), [normal, delNormal]);

  // refund without taking the share back
  const plainRefund = await caseWith("P7", {}, [["2026-11-01", 1000]]);
  const before7 = (await settlements.get()).size;
  const pr = await ortho(MANAGER, "stop-case", { caseId: plainRefund.id, ending: "refund", refundAmount: 400, refundMethod: "InstaPay", note: "" });
  const pe = (await ledger.where("orthoCaseId", "==", plainRefund.id).where("category", "==", "Ortho Refund").get()).docs.map((d) => d.data());
  check("a refund without takeBackShare is a 200 with its expense row and method", pr.status === 200 && pe.length === 1 && pe[0].amount === 400 && pe[0].cost === 400 && pe[0].paid === 0 && pe[0].method === "InstaPay", [pr, pe]);
  check("and writes no settlement", (await settlements.get()).size === before7);

  // A moved case: each orthodontist gives back the share on their own payments.
  const moved = await caseWith("P8", {}, [["2026-11-02", 1000]]); // ortho1, 40% → 400
  await ortho(MANAGER, "move-doctor", { caseId: moved.id, doctorId: "ortho3", date: "2026-11-15" });
  const p3 = await ortho(DESK, "take-payment", { caseId: moved.id, amount: 1000, date: "2026-11-20", branchId: "hel" }); // ortho3, 50% → 500
  check("the payment after the move is ortho3's, 500 share", (await row(p3.json.id))?.doctorId === "ortho3" && (await row(p3.json.id))?.doctorCommissionAmount === 500);
  const o1Before = (await settlements.where("staffId", "==", "ortho1").get()).size;
  const mr = await ortho(MANAGER, "stop-case", { caseId: moved.id, ending: "refund", refundAmount: 1500, takeBackShare: true, note: "" });
  check("refunding 1500 of a moved case is a 200", mr.status === 200, mr);
  const o3 = (await settlements.where("staffId", "==", "ortho3").get()).docs.map((d) => d.data());
  const o1 = (await settlements.where("staffId", "==", "ortho1").get()).docs.map((d) => d.data()).filter((s) => s.note?.includes("Patient P8"));
  check("ortho3 gives back all of his 500", o3.length === 1 && o3[0].amount === 500 && o3[0].kind === "deduction", o3);
  check("ortho1 gives back 40% of the other 500 = 200", o1.length === 1 && o1[0].amount === 200 && (await settlements.where("staffId", "==", "ortho1").get()).size === o1Before + 1, o1);
  // A share that does not divide evenly: 2333 carrying a 1000 lab bill → 40% of 1333 = 533.2;
  // refunding 1000 of it takes back 533.2 × 1000 / 2333 = 228.5469… → 228.55.
  const odd = await caseWith("P9", {}, []);
  await ortho(DESK, "add-lab-bill", { caseId: odd.id, amount: 1000, date: "2026-11-01" });
  const oddPay = await ortho(DESK, "take-payment", { caseId: odd.id, amount: 2333, date: "2026-11-02", branchId: "hel" });
  check("the 2333 payment's share is 533.2", (await row(oddPay.json.id))?.doctorCommissionAmount === 533.2, await row(oddPay.json.id));
  const oddStop = await ortho(MANAGER, "stop-case", { caseId: odd.id, ending: "refund", refundAmount: 1000, takeBackShare: true, note: "" });
  const oddDed = (await settlements.where("staffId", "==", "ortho1").get()).docs.map((d) => d.data()).filter((s) => s.note?.includes("Patient P9"));
  check("the deduction is 228.55 (prorated, 2 decimals)", oddStop.status === 200 && oddDed.length === 1 && oddDed[0].amount === 228.55, [oddStop, oddDed]);
  check("its note names the patient and the amount in English and Arabic", /Patient P9.*1000 EGP.*Patient P9.*1000 جنيه/.test(String(oddDed[0]?.note)), oddDed[0]?.note);
}

console.log("a fixed-sum orthodontist, edits on a stopped case, and long method names");
{
  await clinic.collection("staff").doc("ortho4").set({ name: "Dr Ortho Four", role: "Dentist", orthoPay: { mode: "fixed", fromDown: 1000, perInstalment: 300 } });
  for (const p of ["P10", "P11"]) await clinic.collection("patients").doc(p).set({ name: `Patient ${p}` });

  // I-2: a fixed share is not a percent of anything, so the row says null, not 0.
  const fx = await caseWith("P10", { doctorId: "ortho4" }, [["2026-11-01", 6000]]);
  const fp = await row(fx.paymentIds[0]);
  check("a fixed-sum share saves the amount with no percent (null)", fp?.doctorCommissionAmount === 1000 && fp?.doctorCommissionPercentage === null && fp?.clinicProfit === 5000, fp);
  const fe = await ortho(DESK, "edit-payment", { id: fx.paymentIds[0], method: "Card" });
  const fep = await row(fx.paymentIds[0]);
  check("editing it keeps the percent null", fe.status === 200 && fep?.doctorCommissionPercentage === null && fep?.doctorCommissionAmount === 1000, [fe, fep]);

  // M-3: a written-off case owes nothing, but its payments can still be corrected downwards.
  const wo = await caseWith("P11", {}, [["2026-11-01", 1000]]);
  const stop = await ortho(MANAGER, "stop-case", { caseId: wo.id, ending: "writeOff", note: "" });
  check("the case is written off", stop.status === 200 && (await plan(wo.id))?.status === "stopped", stop);
  const methodOnly = await ortho(DESK, "edit-payment", { id: wo.paymentIds[0], method: "InstaPay" });
  check("changing only the method on a written-off case is a 200", methodOnly.status === 200 && (await row(wo.paymentIds[0]))?.method === "InstaPay", methodOnly);
  const dateOnly = await ortho(DESK, "edit-payment", { id: wo.paymentIds[0], date: "2026-11-02" });
  check("changing only the date on a written-off case is a 200", dateOnly.status === 200 && (await row(wo.paymentIds[0]))?.date === "2026-11-02", dateOnly);
  const same = await ortho(DESK, "edit-payment", { id: wo.paymentIds[0], amount: 1000 });
  check("re-saving the same amount on a written-off case is a 200", same.status === 200, same);
  const lower = await ortho(DESK, "edit-payment", { id: wo.paymentIds[0], amount: 800 });
  check("lowering the amount on a written-off case is a 200", lower.status === 200 && (await row(wo.paymentIds[0]))?.paid === 800, lower);
  const higher = await ortho(DESK, "edit-payment", { id: wo.paymentIds[0], amount: 900 });
  check("raising it beyond what is owed (nothing) is a 409 OVERPAY", higher.status === 409 && higher.json.reason === "OVERPAY", higher);
  check("and the amount stays 800", (await row(wo.paymentIds[0]))?.paid === 800);

  // M-8: the method is a short label, like the refund method.
  const long = "x".repeat(41);
  const before = (await ledger.where("orthoCaseId", "==", fx.id).get()).size;
  const takeLong = await ortho(DESK, "take-payment", { caseId: fx.id, amount: 100, date: "2026-12-01", method: long, branchId: "hel" });
  check("a 41-character method on take-payment is a 400 in English and Arabic", takeLong.status === 400 && /40/.test(takeLong.json.error) && /[؀-ۿ]/.test(takeLong.json.error), takeLong);
  check("and wrote nothing", (await ledger.where("orthoCaseId", "==", fx.id).get()).size === before);
  const take40 = await ortho(DESK, "take-payment", { caseId: fx.id, amount: 100, date: "2026-12-01", method: "y".repeat(40), branchId: "hel" });
  check("a 40-character method is accepted", take40.status === 200 && (await row(take40.json.id))?.method === "y".repeat(40), take40);
  const editLong = await ortho(DESK, "edit-payment", { id: take40.json.id, method: long });
  check("a 41-character method on edit-payment is a 400 in English and Arabic", editLong.status === 400 && /40/.test(editLong.json.error) && /[؀-ۿ]/.test(editLong.json.error), editLong);
  check("and the method is unchanged", (await row(take40.json.id))?.method === "y".repeat(40));
}

console.log("a case that starts on a later day (owner 2026-12-09, overturning R21)");
{
  const later = (days: number) => {
    const [y, m, d] = TODAY.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
  };
  const START_ON = later(7);
  for (const p of ["P20", "P21"]) await clinic.collection("patients").doc(p).set({ name: `Patient ${p}` });
  const s = await ortho(DESK, "start-case", { ...START, patientId: "P20", startDate: START_ON });
  check("a case starting next week is a 200", s.status === 200 && typeof s.json.id === "string", s);
  const id = s.json.id as string;
  check("it is stored with that start date", (await plan(id))?.startDate === START_ON, await plan(id));

  const down = await ortho(DESK, "take-payment", { caseId: id, amount: 6000, date: TODAY, branchId: "hel" });
  check("the down payment taken today, before the start, is a 200", down.status === 200, down);
  const dated = await ortho(DESK, "take-payment", { caseId: id, amount: 100, branchId: "hel" });
  check("a payment with no date (today) before the start is a 200", dated.status === 200 && (await row(dated.json.id))?.date === TODAY, dated);
  const future = await ortho(DESK, "take-payment", { caseId: id, amount: 100, date: later(1), branchId: "hel" });
  check("a payment dated after today is still a 400", future.status === 400, future);
  const onStart = await ortho(DESK, "take-payment", { caseId: id, amount: 100, date: START_ON, branchId: "hel" });
  check("a payment dated on the (future) start day is a 400, it is after today", onStart.status === 400, onStart);
  const beforeOpen = await ortho(DESK, "take-payment", { caseId: id, amount: 100, date: later(-1), branchId: "hel" });
  check("a payment dated before the day the case was opened is a 400", beforeOpen.status === 400, beforeOpen);
  const editEarly = await ortho(DESK, "edit-payment", { id: down.json.id, date: later(-1) });
  check("moving the down payment before the day the case was opened is a 400", editEarly.status === 400 && (await row(down.json.id))?.date === TODAY, editEarly);
  const editFuture = await ortho(DESK, "edit-payment", { id: down.json.id, date: later(2) });
  check("moving it after today is a 400", editFuture.status === 400, editFuture);
  const st = await stateOf(id);
  check("the case shows 6100 paid and 23900 left", st.totalPaid === 6100 && st.remaining === 23900, st);

  // Moving the orthodontist before the start: the new one takes the case from the start, in place of the first.
  const move = await ortho(MANAGER, "move-doctor", { caseId: id, doctorId: "ortho2" });
  const moved = await plan(id);
  check("move-doctor before the start is a 200", move.status === 200, move);
  check("the history is ONE entry: ortho2 from the start date", moved?.doctorId === "ortho2" && moved?.doctorHistory?.length === 1 && moved.doctorHistory[0].doctorId === "ortho2" && moved.doctorHistory[0].from === START_ON, moved);
  const dated2 = await ortho(MANAGER, "move-doctor", { caseId: id, doctorId: "ortho1", date: TODAY });
  const back = await plan(id);
  check("a dated move before the start still lands on the start date and replaces the first", dated2.status === 200 && back?.doctorHistory?.length === 1 && back.doctorHistory[0].doctorId === "ortho1" && back.doctorHistory[0].from === START_ON, back);

  // A case whose start is earlier than the day it was opened keeps its start as the earliest payment day.
  const old = await ortho(DESK, "start-case", { ...START, patientId: "P21", startDate: "2026-10-01" });
  const oldPay = await ortho(DESK, "take-payment", { caseId: old.json.id, amount: 100, date: "2026-10-01", branchId: "hel" });
  check("a back-dated case still takes a payment on its own start day", oldPay.status === 200, oldPay);
  const tooOld = await ortho(DESK, "take-payment", { caseId: old.json.id, amount: 100, date: "2026-09-30", branchId: "hel" });
  check("and refuses one the day before its start", tooOld.status === 400, tooOld);
}

console.log("Close the day: ortho payments and refunds respect a closed day");
{
  const { DAY_CLOSED_MESSAGE } = await import("../src/lib/dayClose");
  const shift = (ymd: string, days: number) => {
    const [y, m, d] = ymd.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
  };
  const dayCloseDoc = clinic.collection("settings").doc("dayClose");
  const closures = clinic.collection("day_closures");
  const closeOn = (date: string, branchId = "hel") =>
    closures.doc(`${date}_${branchId}`).set({
      date, branchId, status: "closed", expectedCash: 0, countedCash: 0, difference: 0,
      cashIn: 0, cashOut: 0, cardIn: 0, instapayIn: 0, closedByUid: ADMIN, closedByName: "Owner Tester", closedAtMs: Date.now(),
    });
  for (const p of ["P30", "P31"]) await clinic.collection("patients").doc(p).set({ name: `Patient ${p}` });
  const CLOSED = "2026-12-01";
  await closeOn(CLOSED);

  // Switch off (no settings doc, as at every live clinic): a closed day changes nothing.
  await dayCloseDoc.delete();
  const a = await caseWith("P30", {}, []);
  const off = await ortho(DESK, "take-payment", { caseId: a.id, amount: 1000, date: CLOSED, branchId: "hel" });
  const offRow = await row(off.json.id);
  check("switch off: a payment dated on a closed day is a 200, stored on the day sent", off.status === 200 && offRow?.date === CLOSED, [off, offRow]);
  check("switch off: the row has no movedFromClosedDay", !!offRow && !("movedFromClosedDay" in offRow), offRow);
  check("switch off: the answer is the old one (ok, id, receiptNumber)", JSON.stringify(Object.keys(off.json).sort()) === JSON.stringify(["id", "ok", "receiptNumber"]), off.json);
  const offEdit = await ortho(DESK, "edit-payment", { id: off.json.id, method: "Card" });
  check("switch off: the desk may still edit it", offEdit.status === 200 && (await row(off.json.id))?.method === "Card", offEdit);

  // Switch on.
  await dayCloseDoc.set({ enabled: true, closingTime: "00:00" });
  const on = await ortho(DESK, "take-payment", { caseId: a.id, amount: 500, date: CLOSED, branchId: "hel" });
  const onRow = await row(on.json.id);
  const NEXT = shift(CLOSED, 1);
  check("switch on: a payment dated on a closed day lands on the next open day", on.status === 200 && onRow?.date === NEXT, [on, onRow]);
  check("and the row says which closed day it was meant for", onRow?.movedFromClosedDay === CLOSED, onRow);
  check("and the answer tells the desk (date, movedFromClosedDay)", on.json.date === NEXT && on.json.movedFromClosedDay === CLOSED, on.json);
  const onAudit = await clinic.collection("ledger_audit").where("documentId", "==", on.json.id).get();
  check("the audit has the placed day", onAudit.docs.some((d) => d.data().after?.date === NEXT && d.data().after?.movedFromClosedDay === CLOSED), onAudit.docs.map((d) => d.data().after));
  const caseRows = (await ledger.where("orthoCaseId", "==", a.id).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  const onPayment = (groupOrthoPayments(caseRows).paymentsByCase[a.id] || []).find((p) => p.id === on.json.id);
  check("the case reads the payment on the placed day", onPayment?.date === NEXT && onPayment?.amount === 500, onPayment);
  const onState = await stateOf(a.id);
  check("the instalment table counts it (1500 paid)", onState.totalPaid === 1500, onState);
  const open = await ortho(DESK, "take-payment", { caseId: a.id, amount: 100, date: "2026-12-03", branchId: "hel" });
  const openRow = await row(open.json.id);
  check("switch on: a payment on an open day stays there, with the old answer", open.status === 200 && openRow?.date === "2026-12-03" && !("movedFromClosedDay" in (openRow || {})) && open.json.date === undefined, [open, openRow]);

  // Editing a payment on a closed day, or moving one onto it: only the Owner.
  const deskEdit = await ortho(DESK, "edit-payment", { id: off.json.id, method: "Cash" });
  check("a non-owner editing a payment on a closed day is a 403 DAY_CLOSED", deskEdit.status === 403 && deskEdit.json.reason === "DAY_CLOSED" && deskEdit.json.error === DAY_CLOSED_MESSAGE, deskEdit);
  check("and the payment is unchanged", (await row(off.json.id))?.method === "Card");
  const deskMove = await ortho(DESK, "edit-payment", { id: open.json.id, date: CLOSED });
  check("a non-owner moving a payment onto a closed day is a 403 DAY_CLOSED", deskMove.status === 403 && deskMove.json.reason === "DAY_CLOSED", deskMove);
  check("and it stays on its day", (await row(open.json.id))?.date === "2026-12-03");
  const ownerEdit = await ortho(ADMIN, "edit-payment", { id: off.json.id, amount: 900 });
  check("the Owner may edit a payment on a closed day", ownerEdit.status === 200 && (await row(off.json.id))?.paid === 900, ownerEdit);

  // A refund on a closed day: the refund, the stop and the share taken back all move together.
  const b = await caseWith("P31", {}, [["2026-12-03", 2000]]);
  await closeOn(TODAY);
  const TOMORROW = shift(TODAY, 1);
  const r = await ortho(MANAGER, "stop-case", { caseId: b.id, ending: "refund", refundAmount: 500, refundMethod: "Cash", takeBackShare: true, note: "" });
  check("a refund on a closed day is a 200 and says where it went", r.status === 200 && r.json.date === TOMORROW && r.json.movedFromClosedDay === TODAY, r);
  const refundRow = r.json.refundId ? await row(r.json.refundId) : undefined;
  check("the refund row lands on the next open day with movedFromClosedDay", refundRow?.type === "expense" && refundRow?.date === TOMORROW && refundRow?.movedFromClosedDay === TODAY, refundRow);
  check("the case's stop has the same day", (await plan(b.id))?.stop?.date === TOMORROW, (await plan(b.id))?.stop);
  const held = (await settlements.where("staffId", "==", "ortho1").get()).docs.map((d) => d.data()).filter((x) => String(x.note).includes("Patient P31"));
  check("the share taken back is one deduction on the same day, with movedFromClosedDay", held.length === 1 && held[0].date === TOMORROW && held[0].movedFromClosedDay === TODAY, held);

  await dayCloseDoc.delete();
  await db.recursiveDelete(closures);
}

console.log("the activity log");
{
  const logs = (await clinic.collection("system_logs").get()).docs.map((d) => String(d.data().action));
  for (const action of ["Ortho Case Started", "Ortho Payment Received", "Ortho Lab Bill Added", "Ortho Payment Edited", "Ortho Plan Changed", "Ortho Doctor Moved", "Ortho Case Finished", "Ortho Case Reopened", "Ortho Case Stopped", "Ortho Refund Paid", "Staff Deduction Recorded"]) {
    check(`"${action}" is logged`, logs.includes(action), logs);
  }
}

for (const c of [clinic, offClinic]) await db.recursiveDelete(c);
authServer.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
