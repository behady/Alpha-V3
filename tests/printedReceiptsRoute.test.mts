/**
 * Printed receipts through the real /api/finance/receipts handler, against the Firestore emulator:
 * one receipt keeps its own number, two or more get a NEW number from the clinic's (branch's)
 * counter, the amount is the server's sum, the same print twice is one record, reprints count,
 * and another branch's, another patient's or another clinic's money is refused. Made-up data only.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npm run test:printed-receipts-route
 *
 * Same harness as branchMoneyRoutes.test.mts: only the login check is stood in for.
 */

import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-printed-receipts";
const CLINIC = "PR1";
const PLAIN = "PR2";
const OWNER = "pr-owner";
const DESK = "pr-desk";
const NO_MONEY = "pr-nomoney";
const STRANGER = "pr-stranger";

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
const route = await import("../src/app/api/finance/receipts/route");

const db = adminDb();
const clinic = db.collection("clinics").doc(CLINIC);
const plain = db.collection("clinics").doc(PLAIN);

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
async function post(uid: string, body: Json, clinicId = CLINIC) {
  const res = await route.POST(
    new Request("http://localhost/api/finance/receipts", {
      method: "POST",
      headers: { authorization: `Bearer ${idToken(uid)}`, "content-type": "application/json" },
      body: JSON.stringify({ clinicId, ...body }),
    }),
  );
  return { status: res.status, json: (await res.json()) as Json };
}
const create = (uid: string, paymentIds: string[], extra: Json = {}, clinicId = CLINIC) =>
  post(uid, { action: "create", patientId: "PAT1", paymentIds, ...extra }, clinicId);

for (const c of [clinic, plain]) {
  await db.recursiveDelete(c);
  await c.set({ name: "Receipts Test", status: "Active", subscriptionTier: "Premium" });
}
await db.collection("users").doc(OWNER).set({ name: "Owner Sample", clinicRoles: { [CLINIC]: "Owner", [PLAIN]: "Owner" } });
await db.collection("users").doc(DESK).set({
  name: "Desk Sample",
  clinicRoles: { [CLINIC]: "Receptionist" },
  clinicPermissions: { [CLINIC]: ["finance.see", "finance.add", "access.patients"] },
});
await db.collection("users").doc(NO_MONEY).set({
  name: "No Money",
  clinicRoles: { [CLINIC]: "Receptionist" },
  clinicPermissions: { [CLINIC]: ["access.patients", "no:finance.see"] },
});
await db.collection("users").doc(STRANGER).set({ name: "Other Clinic", clinicRoles: { [PLAIN]: "Owner" } });
await clinic.collection("settings").doc("locations").set({
  branches: [
    { id: "hel", name: "Heliopolis", rooms: [], receiptPrefix: "HEL" },
    { id: "tag", name: "Tagamoa", rooms: [], receiptPrefix: "TAG" },
  ],
});
await clinic.collection("staff").doc("desk-staff").set({ uid: DESK, name: "Desk Sample", role: "Receptionist", branchIds: ["hel"] });
// No year in the number, so the sequence reads plainly: HEL-0011.
await clinic.collection("settings").doc("receipt").set({ numberPrefix: "R-", numberIncludesYear: false });
await clinic.collection("settings").doc("receipt_counter_hel").set({ last: 10 });
await plain.collection("settings").doc("receipt").set({ numberPrefix: "R-", numberIncludesYear: false });
await plain.collection("settings").doc("receipt_counter").set({ last: 41 });

const ledger = clinic.collection("ledger");
const seed: [string, Json][] = [
  ["t1", { type: "procedure", patientId: "PAT1", date: "2026-11-01", cost: 3000, description: "Endo (T: 36)", branchId: "hel" }],
  ["p1", { type: "payment", patientId: "PAT1", date: "2026-11-02", paid: 300, procedureId: "t1", receiptNumber: "HEL-0003", receiptSeq: 3, branchId: "hel" }],
  ["p2", { type: "payment", patientId: "PAT1", date: "2026-12-01", paid: 450.5, procedureId: "t1", receiptNumber: "HEL-0007", receiptSeq: 7, branchId: "hel" }],
  ["g1", { type: "payment", patientId: "PAT1", date: "2026-12-05", paid: 1000, procedureId: "t1", receiptNumber: "HEL-0009", receiptGroupId: "GRP", branchId: "hel" }],
  ["g2", { type: "payment", patientId: "PAT1", date: "2026-12-05", paid: 250, receiptNumber: "HEL-0009", receiptGroupId: "GRP", branchId: "hel" }],
  ["tagPay", { type: "payment", patientId: "PAT1", date: "2026-12-06", paid: 80, receiptNumber: "TAG-0001", branchId: "tag" }],
  ["gone", { type: "payment", patientId: "PAT1", date: "2026-12-07", paid: 70, status: "deleted", branchId: "hel" }],
  ["other", { type: "payment", patientId: "PAT2", date: "2026-12-07", paid: 60, branchId: "hel" }],
];
for (const [id, data] of seed) await ledger.doc(id).set(data);
await plain.collection("ledger").doc("q1").set({ type: "payment", patientId: "PAT1", date: "2026-12-01", paid: 100, receiptNumber: "R-0040" });
await plain.collection("ledger").doc("q2").set({ type: "payment", patientId: "PAT1", date: "2026-12-02", paid: 25 });

const records = (c = clinic) => c.collection("printed_receipts");
const counter = async (doc: string, c = clinic) => (await c.collection("settings").doc(doc).get()).data()?.last;

console.log("one receipt keeps its own number");
{
  const r = await create(DESK, ["p1"], { date: "2026-11-02" });
  check("one payment: saved", r.status === 200 && r.json.ok === true, r);
  check("its own number, nothing minted", r.json.receipt?.receiptNumber === "HEL-0003" && r.json.receipt?.mintedNew === false && r.json.receipt?.receiptSeq === 3, r.json.receipt);
  check("the amount is the row's", r.json.receipt?.amount === 300);
  check("who printed it", r.json.receipt?.createdBy?.name === "Desk Sample" && r.json.receipt?.createdBy?.uid === DESK);
  check("the counter did not move", (await counter("receipt_counter_hel")) === 10);
  const again = await create(DESK, ["p1"], { date: "2026-11-02" });
  check("the same print again is the same record (a reprint), not a new one", again.status === 200 && again.json.reused === true && again.json.receipt?.id === r.json.receipt?.id && again.json.receipt?.reprints === 1, again.json);
  check("still one record", (await records().where("patientId", "==", "PAT1").get()).size === 1);

  const split = await create(DESK, ["g2"], { date: "2026-12-05" });
  check("one part of a split payment ticked: the whole payment, one receipt, its own number", split.status === 200 && split.json.receipt?.mintedNew === false && split.json.receipt?.receiptNumber === "HEL-0009", split.json.receipt);
  check("both parts are on it and summed", [...(split.json.receipt?.paymentIds ?? [])].sort().join() === "g1,g2" && split.json.receipt?.amount === 1250, split.json.receipt);
}

console.log("two or more receipts combined get a new number");
{
  const r = await create(OWNER, ["p2", "g1"], { date: "2026-12-12", amount: 1 });
  check("combined: saved", r.status === 200, r);
  check("a NEW number from the branch's counter", r.json.receipt?.mintedNew === true && r.json.receipt?.receiptNumber === "HEL-0011" && r.json.receipt?.receiptSeq === 11, r.json.receipt);
  check("the counter moved once", (await counter("receipt_counter_hel")) === 11);
  check("the amount is the server's sum (a sent amount is ignored)", r.json.receipt?.amount === 1700.5, r.json.receipt?.amount);
  check("every row on it, the split's parts included, oldest first", (r.json.receipt?.paymentIds ?? []).join() === "p2,g1,g2", r.json.receipt?.paymentIds);
  check("the chosen date", r.json.receipt?.date === "2026-12-12");
  check("its branch and services", r.json.receipt?.branchId === "hel" && (r.json.receipt?.procedureIds ?? []).join() === "t1");
  const stored = (await records().doc(r.json.receipt.id).get()).data() as Json;
  check("stored with no undefined fields and status active", stored && stored.status === "active" && stored.reprints === 0 && stored.receiptCount === 2 && !Object.values(stored).includes(undefined), stored);

  const same = await create(OWNER, ["g2", "p2"], { date: "2026-12-12" });
  check("the same rows on the same date again: the same receipt, no second number", same.json.reused === true && same.json.receipt?.receiptNumber === "HEL-0011" && (await counter("receipt_counter_hel")) === 11, same.json);
  const otherDay = await create(OWNER, ["p2", "g1"], { date: "2026-12-13" });
  check("a different date is a new receipt with the next number (allowed, the screen warns)", otherDay.json.receipt?.receiptNumber === "HEL-0012", otherDay.json.receipt);

  const reprint = await post(OWNER, { action: "reprint", id: r.json.receipt.id });
  check("reprint: counted, same number, nothing minted", reprint.status === 200 && reprint.json.receipt?.receiptNumber === "HEL-0011" && reprint.json.receipt?.reprints === 2 && (await counter("receipt_counter_hel")) === 12, reprint.json);
  const after = (await records().doc(r.json.receipt.id).get()).data() as Json;
  check("reprint left the amount and date alone", after.amount === 1700.5 && after.date === "2026-12-12" && after.reprints === 2);
}

console.log("a clinic without branches numbers on its one counter");
{
  const r = await create(OWNER, ["q1", "q2"], { date: "2026-12-12" }, PLAIN);
  check("combined: the clinic's next number", r.status === 200 && r.json.receipt?.receiptNumber === "R-0042" && r.json.receipt?.branchId === null, r.json);
  const old = await create(OWNER, ["q2"], { date: "2026-12-02" }, PLAIN);
  check("an old unnumbered payment alone keeps its P-… fallback", old.json.receipt?.receiptNumber === "P-Q2" && old.json.receipt?.mintedNew === false, old.json.receipt);
}

console.log("refusals");
{
  const before = (await records().get()).size;
  const deleted = await create(OWNER, ["p1", "gone"]);
  check("a deleted payment: refused", deleted.status === 409, deleted);
  const treatment = await create(OWNER, ["t1"]);
  check("a treatment is not a payment: refused", treatment.status === 409, treatment);
  const otherPatient = await create(OWNER, ["p1", "other"]);
  check("another patient's payment: refused", otherPatient.status === 409, otherPatient);
  const badDate = await create(OWNER, ["p1"], { date: "2026-02-30" });
  check("an impossible date: refused", badDate.status === 400, badDate);
  const nothing = await create(OWNER, []);
  check("nothing ticked: refused", nothing.status === 400, nothing);
  const branch = await create(DESK, ["p1", "tagPay"], { date: "2026-12-12" });
  check("a desk limited to Heliopolis cannot print Tagamoa's payment", branch.status === 403, branch);
  const noMoney = await create(NO_MONEY, ["p1"]);
  check("someone with 'see patient money' switched off: refused", noMoney.status === 403, noMoney);
  const stranger = await create(STRANGER, ["p1"]);
  check("another clinic's owner cannot print this clinic's payments", stranger.status === 403, stranger);
  check("nothing was written by any refusal", (await records().get()).size === before);
  check("and no number was used", (await counter("receipt_counter_hel")) === 12);
}

for (const c of [clinic, plain]) await db.recursiveDelete(c);
authServer.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
