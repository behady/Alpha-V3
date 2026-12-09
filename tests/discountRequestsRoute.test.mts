/**
 * W7: a discount above the saving person's limit becomes a request, through the two real save
 * doors (/api/clinical/procedures, /api/finance/ledger update), against the Firestore emulator.
 *
 *   npx firebase-tools@13 emulators:exec --only firestore --project demo-prepush "npm run --silent test:discount-requests-route"
 *
 * Same harness as punchAlertRoute.test.mts: only the login check is stood in for.
 *
 * The owner's top rule is tested first-class: "the most important thing is to not affect the old
 * records". An old row whose discount is not being raised saves exactly as before — never stripped,
 * never a request — even when that old discount is above the person's limit today.
 */

import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-discount-requests";
const CLINIC = "C1";
const OWNER = "owner-1";
const ADMIN = "admin-1";
const DESK = "desk-1"; // Receptionist, no own limit → the clinic's 20%
const DESK35 = "desk-2"; // Receptionist with an own limit of 35%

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
const clinical = await import("../src/app/api/clinical/procedures/route");
const ledgerRoute = await import("../src/app/api/finance/ledger/route");
const { discountRequestTestHooks } = await import("../src/lib/server/discountRequests");

const db = adminDb();
const clinic = db.collection("clinics").doc(CLINIC);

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
async function post(route: { POST: (r: Request) => Promise<Response> }, as: string, body: Json) {
  const res = await route.POST(
    new Request("http://localhost/api", {
      method: "POST",
      headers: { authorization: `Bearer ${idToken(as)}`, "content-type": "application/json" },
      body: JSON.stringify({ clinicId: CLINIC, ...body }),
    }),
  );
  return { status: res.status, json: (await res.json()) as Json };
}
const createTreatment = (as: string, discount: Json = {}) =>
  post(clinical, as, {
    action: "create", patientId: "P1", procedures: ["Crown"], selectedTeeth: ["11"], doctorId: "st-dr",
    status: "Completed", date: "2026-12-01", ...discount,
  });
const ledgerUpdate = (as: string, id: string, patch: Json) => post(ledgerRoute, as, { action: "update", id, patch });
const row = async (id: string) => (await clinic.collection("ledger").doc(id).get()).data() as Json;
const note = async (id: string) => (await clinic.collection("clinical_notes").doc(id).get()).data() as Json;
const requests = async (): Promise<Json[]> => (await clinic.collection("discount_requests").get()).docs.map((d) => ({ id: d.id, ...(d.data() as Json) }));
const pendingFor = async (ledgerId: string) => (await requests()).filter((r) => r.ledgerId === ledgerId && r.status === "pending");

/** An old charge written before W7, with its note, as the clinical route stores them. */
async function seedOldTreatment(id: string, discount: { percent: number; reason: string }, extra: Json = {}) {
  const amount = (1000 * discount.percent) / 100;
  const cost = 1000 - amount;
  const commission = Number((cost * 0.3).toFixed(2));
  const priced = {
    listPrice: 1000, discountMode: "percent", discountValue: discount.percent, discountAmount: amount,
    discountReason: discount.reason, cost, procedures: ["Crown"], procedure: "Crown", tooth: "11",
    doctorId: "st-dr", doctor: "Dr Omar", priceListId: "standard", payerId: "private", payerName: "Private",
    date: "2026-10-01", status: "Completed", unitCost: 1000, unitsCount: 1, pricingMode: "per_tooth",
  };
  await clinic.collection("clinical_notes").doc(`N-${id}`).set({ patientId: "P1", ...priced, ledgerId: id, ...extra.note });
  await clinic.collection("ledger").doc(id).set({
    patientId: "P1", patientName: "Mona Ali", type: "procedure", category: "Treatment", amount: cost,
    description: "Crown (T: 11)", doctorName: "Dr Omar", doctorCommissionPercentage: 30,
    doctorCommissionAmount: commission, clinicProfit: Number((cost - commission).toFixed(2)), labFee: 0, paid: 0,
    clinicalNoteId: `N-${id}`, ...priced, ...extra.row,
  });
}

// --- seed -------------------------------------------------------------------------------------
await db.recursiveDelete(clinic);
await clinic.set({ name: "Discount Test", status: "Active", subscriptionTier: "Premium", ownerId: OWNER });
const deskPerms = { [CLINIC]: ["clinical.edit", "finance.edit", "access.clinical", "access.finance"] };
await db.collection("users").doc(OWNER).set({ name: "Owner", clinicRoles: { [CLINIC]: "Owner" } });
await db.collection("users").doc(ADMIN).set({ name: "Admin", clinicRoles: { [CLINIC]: "Admin" } });
await db.collection("users").doc(DESK).set({ name: "Faten", clinicRoles: { [CLINIC]: "Receptionist" }, clinicPermissions: deskPerms });
await db.collection("users").doc(DESK35).set({ name: "Sohila", clinicRoles: { [CLINIC]: "Receptionist" }, clinicPermissions: deskPerms });
await clinic.collection("staff").doc("st-dr").set({ name: "Dr Omar", role: "Dentist", commissionPercentage: 30 });
await clinic.collection("staff").doc("st-desk1").set({ name: "Faten", role: "Receptionist", uid: DESK });
await clinic.collection("staff").doc("st-desk2").set({ name: "Sohila", role: "Receptionist", uid: DESK35, discountLimitPercent: 35 });
await clinic.collection("services").doc("S1").set({ name: "Crown", price: 1000, pricingMode: "per_tooth" });
await clinic.collection("services").doc("S2").set({ name: "Filling", price: 250, pricingMode: "per_tooth" });
await clinic.collection("services").doc("S3").set({ name: "Onlay", price: 800, pricingMode: "per_tooth" });
await clinic.collection("patients").doc("P1").set({ name: "Mona Ali" });
const staffBefore = (await clinic.collection("staff").get()).docs.map((d) => JSON.stringify(d.data())).sort();

console.log("creating a treatment");
{
  const over = await createTreatment(DESK, { discountMode: "percent", discountValue: 30, discountReason: "Promotion" });
  check("30% by reception (limit 20) saves: 200, flagged as requested", over.status === 200 && over.json.discountRequested === true && !!over.json.discountRequestId, over.json);
  const r = await row(over.json.ledgerId);
  check("the charge is the full list price, no discount", r.cost === 1000 && r.amount === 1000 && r.discountAmount === 0 && r.discountMode === "none", r);
  check("the commission is on the full price", r.doctorCommissionAmount === 300, r.doctorCommissionAmount);
  const n = await note(over.json.noteId);
  check("the treatment note carries no discount either", n.cost === 1000 && n.discountAmount === 0, n);
  const reqs = await pendingFor(over.json.ledgerId);
  const q = reqs[0] ?? {};
  check("one pending request: 30% asked, limit 20", reqs.length === 1 && q.percent === 30 && q.limit === 20 && q.id === over.json.discountRequestId, reqs);
  check("the request records what was asked and who asked", q.discount?.mode === "percent" && q.discount?.value === 30 && q.discount?.reason === "Promotion" && q.requestedByUid === DESK && q.requestedByRole === "Receptionist" && q.clinicalNoteId === over.json.noteId && q.listPrice === 1000 && q.patientName === "Mona Ali", q);

  const at = await createTreatment(DESK, { discountMode: "percent", discountValue: 20, discountReason: "Promotion" });
  check("exactly at the limit (20%): discount applied, no request", at.status === 200 && !at.json.discountRequested && (await row(at.json.ledgerId)).cost === 800 && (await pendingFor(at.json.ledgerId)).length === 0, at.json);

  const own = await createTreatment(DESK35, { discountMode: "percent", discountValue: 30, discountReason: "Promotion" });
  check("a person's own limit (35) beats the clinic's: 30% applied", own.status === 200 && !own.json.discountRequested && (await row(own.json.ledgerId)).cost === 700, own.json);

  const admin = await createTreatment(ADMIN, { discountMode: "percent", discountValue: 90, discountReason: "Promotion" });
  check("an Admin at 90%: applied, no request", admin.status === 200 && !admin.json.discountRequested && (await row(admin.json.ledgerId)).cost === 100, admin.json);

  const before = (await requests()).length;
  const unknown = await createTreatment(DESK, { discountMode: "percent", discountValue: 30, discountReason: "Made up" });
  check("an unknown reason is still refused, as today", unknown.status === 403 && /not one this clinic offers/.test(unknown.json.error), unknown.json);
  const none = await createTreatment(DESK, { discountMode: "percent", discountValue: 30, discountReason: "" });
  check("no reason is still refused, as today", none.status === 403 && /Choose a reason/.test(none.json.error), none.json);
  check("neither refusal made a request", (await requests()).length === before);

  const unbilled = await createTreatment(DESK, { discountMode: "percent", discountValue: 30, discountReason: "Promotion", addToLedger: false });
  check("over the limit on an unbilled treatment: today's refusal (no charge to request on)", unbilled.status === 403 && (await requests()).length === before, unbilled.json);
}

console.log("old records are not affected");
{
  // 40% given months ago, above reception's 20% today.
  await seedOldTreatment("OLD1", { percent: 40, reason: "Promotion" });
  const rowBefore = await row("OLD1");
  const viaLedger = await ledgerUpdate(DESK, "OLD1", {
    date: "2026-10-05", description: "Crown (T: 11)",
    // The patient finance screen re-sends the discount already on the row.
    listPrice: 1000, discountMode: "percent", discountPercent: 40, discountFixed: null, discountReason: "Promotion",
  });
  const after1 = await row("OLD1");
  check("ledger: reception edits only the date of a 40% row → 200, no request", viaLedger.status === 200 && !viaLedger.json.discountRequested, viaLedger.json);
  check("ledger: the row keeps its 40%, cost and commission exactly", after1.discountAmount === 400 && after1.cost === 600 && after1.doctorCommissionAmount === rowBefore.doctorCommissionAmount && after1.discountReason === "Promotion" && after1.date === "2026-10-05", after1);

  await seedOldTreatment("OLD2", { percent: 40, reason: "Promotion" });
  const viaClinical = await post(clinical, DESK, {
    action: "update", noteId: "N-OLD2", procedures: ["Crown"], selectedTeeth: ["11"], doctorId: "st-dr",
    status: "Completed", date: "2026-10-07", priceListId: "standard", payerId: "private",
    discountMode: "percent", discountValue: 40, discountReason: "Promotion",
  });
  const after2 = await row("OLD2");
  check("clinical: reception edits only the date of a 40% treatment → 200, no request (today this was refused)", viaClinical.status === 200 && !viaClinical.json.discountRequested, viaClinical.json);
  check("clinical: the row keeps its 40%", after2.discountAmount === 400 && after2.cost === 600 && after2.date === "2026-10-07" && (await note("N-OLD2")).discountValue === 40, after2);

  // A reason the clinic has since removed from its list, on an untouched old discount.
  await seedOldTreatment("OLD3", { percent: 40, reason: "Old reason" });
  const oldReason = await post(clinical, DESK, {
    action: "update", noteId: "N-OLD3", procedures: ["Crown"], selectedTeeth: ["11"], doctorId: "st-dr",
    status: "Completed", date: "2026-10-08", discountMode: "percent", discountValue: 40, discountReason: "Old reason",
  });
  check("clinical: an old discount under a retired reason still saves unchanged", oldReason.status === 200 && (await row("OLD3")).discountAmount === 400 && (await row("OLD3")).discountReason === "Old reason", oldReason.json);

  await seedOldTreatment("OLD4", { percent: 40, reason: "Promotion" });
  const lower = await ledgerUpdate(DESK, "OLD4", { listPrice: 1000, discountMode: "percent", discountPercent: 30, discountReason: "Promotion" });
  check("lowering an old over-limit discount (40 → 30) applies, no request", lower.status === 200 && !lower.json.discountRequested && (await row("OLD4")).cost === 700, lower.json);

  check("none of these old-row edits made a request", (await requests()).every((r) => !String(r.ledgerId).startsWith("OLD")), await requests());
}

console.log("raising a discount on a saved charge");
{
  await seedOldTreatment("R1", { percent: 10, reason: "Promotion" });
  await clinic.collection("ledger").doc("PAY1").set({ type: "payment", patientId: "P1", procedureId: "R1", paid: 300, amount: 300, date: "2026-10-02", doctorId: "st-dr", doctorCommissionPercentage: 30, doctorCommissionAmount: 90, clinicProfit: 210, labFee: 0 });
  const rowBefore = await row("R1");
  const payBefore = JSON.stringify(await row("PAY1"));
  const raise = await ledgerUpdate(DESK, "R1", { listPrice: 1000, discountMode: "percent", discountPercent: 40, discountReason: "Promotion" });
  const r = await row("R1");
  check("ledger 10% → 40% by reception: 200, requested", raise.status === 200 && raise.json.discountRequested === true, raise.json);
  check("the row keeps its 10%, its cost and its commission", r.discountAmount === 100 && r.cost === 900 && r.doctorCommissionAmount === rowBefore.doctorCommissionAmount && r.clinicProfit === rowBefore.clinicProfit, r);
  check("the payment against it is untouched", JSON.stringify(await row("PAY1")) === payBefore);
  check("the note keeps its 10%", (await note("N-R1")).discountValue === 10);
  const first = await pendingFor("R1");
  check("one pending request, 40% asked", first.length === 1 && first[0].percent === 40 && first[0].discount.value === 40 && first[0].clinicalNoteId === "N-R1", first);

  const again = await ledgerUpdate(DESK, "R1", { listPrice: 1000, discountMode: "percent", discountPercent: 45, discountReason: "Promotion" });
  const all = (await requests()).filter((q) => q.ledgerId === "R1");
  check("a second request on the same charge: still exactly one pending", again.status === 200 && (await pendingFor("R1")).length === 1 && (await pendingFor("R1"))[0].percent === 45, all);
  check("the first one is marked stale", all.find((q) => q.id === first[0].id)?.status === "stale", all);

  const atLimit = await ledgerUpdate(DESK, "R1", { listPrice: 1000, discountMode: "percent", discountPercent: 20, discountReason: "Promotion" });
  check("10% → 20% (exactly the limit): applied, no request", atLimit.status === 200 && !atLimit.json.discountRequested && (await row("R1")).cost === 800, atLimit.json);

  await seedOldTreatment("R2", { percent: 10, reason: "Promotion" });
  const viaClinical = await post(clinical, DESK, {
    action: "update", noteId: "N-R2", procedures: ["Crown"], selectedTeeth: ["11"], doctorId: "st-dr",
    status: "Completed", date: "2026-10-01", discountMode: "percent", discountValue: 50, discountReason: "Promotion",
  });
  const r2 = await row("R2");
  check("clinical 10% → 50%: 200, requested, the row keeps 10%", viaClinical.status === 200 && viaClinical.json.discountRequested === true && r2.discountAmount === 100 && r2.cost === 900 && (await pendingFor("R2")).length === 1, { json: viaClinical.json, r2 });
}

console.log("review B: a cheaper service cannot carry an old fixed discount past the limit");
{
  const made = await createTreatment(DESK, { discountMode: "fixed", discountValue: 200, discountReason: "Promotion" });
  check("(200 off a 1,000 crown = 20%, exactly reception's limit: applied)", made.status === 200 && !made.json.discountRequested && (await row(made.json.ledgerId)).cost === 800, made.json);
  const cheaper = await post(clinical, DESK, {
    action: "update", noteId: made.json.noteId, procedures: ["Filling"], selectedTeeth: ["11"], doctorId: "st-dr",
    status: "Completed", date: "2026-12-01", discountMode: "fixed", discountValue: 200, discountReason: "Promotion",
  });
  const r = await row(made.json.ledgerId);
  check("clinical: the same 200 off a 250 filling (80%) is a request", cheaper.status === 200 && cheaper.json.discountRequested === true, cheaper.json);
  check("clinical: the filling saves at its full price, no discount", r.listPrice === 250 && r.cost === 250 && r.discountAmount === 0, r);
  const q = (await pendingFor(made.json.ledgerId))[0] ?? {};
  check("clinical: the request asks for 80% on 250", q.percent === 80 && q.listPrice === 250 && q.discount?.mode === "fixed" && q.discount?.value === 200, q);

  const small = await createTreatment(DESK, { discountMode: "fixed", discountValue: 100, discountReason: "Promotion" });
  const onlay = await post(clinical, DESK, {
    action: "update", noteId: small.json.noteId, procedures: ["Onlay"], selectedTeeth: ["11"], doctorId: "st-dr",
    status: "Completed", date: "2026-12-01", discountMode: "fixed", discountValue: 100, discountReason: "Promotion",
  });
  check("clinical: 100 off an 800 onlay (12.5%, within 20%) saves as asked", onlay.status === 200 && !onlay.json.discountRequested && (await row(small.json.ledgerId)).cost === 700, onlay.json);

  const fixedRow = { discountMode: "fixed", discountValue: 200, discountFixed: 200, discountReason: "Promotion" };
  await seedOldTreatment("B1", { percent: 20, reason: "Promotion" }, { row: fixedRow, note: fixedRow });
  const viaLedger = await ledgerUpdate(DESK, "B1", { listPrice: 250 });
  const b1 = await row("B1");
  check("ledger: a 200-off row re-priced to 250 (80%) is a request", viaLedger.status === 200 && viaLedger.json.discountRequested === true, viaLedger.json);
  check("ledger: the row saves at the new full price, no discount", b1.listPrice === 250 && b1.cost === 250 && b1.discountAmount === 0, b1);
}

console.log("old over-limit rows: description-only and reason-only edits stay untouched");
{
  await seedOldTreatment("OLD5", { percent: 40, reason: "Promotion" });
  const desc = await ledgerUpdate(DESK, "OLD5", { description: "Crown upper right", listPrice: 1000, discountMode: "percent", discountPercent: 40, discountReason: "Promotion" });
  check("description-only edit of a 40% row: 200, no request, 40% kept", desc.status === 200 && !desc.json.discountRequested && (await row("OLD5")).discountAmount === 400 && (await row("OLD5")).description === "Crown upper right", desc.json);
  const reason = await ledgerUpdate(DESK, "OLD5", { listPrice: 1000, discountMode: "percent", discountPercent: 40, discountReason: "Family & friends" });
  check("reason-only edit of a 40% row: 200, no request, 40% kept, reason changed", reason.status === 200 && !reason.json.discountRequested && (await row("OLD5")).discountAmount === 400 && (await row("OLD5")).discountReason === "Family & friends", reason.json);
  const clinicalReason = await post(clinical, DESK, {
    action: "update", noteId: "N-OLD5", procedures: ["Crown"], selectedTeeth: ["11"], doctorId: "st-dr",
    status: "Completed", date: "2026-10-01", discountMode: "percent", discountValue: 40, discountReason: "Staff",
  });
  check("clinical reason-only edit of a 40% row: 200, no request, 40% kept", clinicalReason.status === 200 && !clinicalReason.json.discountRequested && (await row("OLD5")).discountAmount === 400, clinicalReason.json);
}

console.log("review D: a request that fails to write never fails the save");
{
  const before = (await requests()).length;
  discountRequestTestHooks.failNext = true;
  const made = await createTreatment(DESK, { discountMode: "percent", discountValue: 30, discountReason: "Promotion" });
  check("clinical: the save still answers 200, flagged as not requested", made.status === 200 && made.json.discountRequested === false && made.json.discountRequestFailed === true, made.json);
  check("clinical: the charge saved once, at full price", (await row(made.json.ledgerId)).cost === 1000 && (await requests()).length === before, made.json);

  await seedOldTreatment("D1", { percent: 10, reason: "Promotion" });
  discountRequestTestHooks.failNext = true;
  const viaLedger = await ledgerUpdate(DESK, "D1", { listPrice: 1000, discountMode: "percent", discountPercent: 40, discountReason: "Promotion" });
  check("ledger: the save still answers 200, flagged as not requested", viaLedger.status === 200 && viaLedger.json.discountRequested === false && viaLedger.json.discountRequestFailed === true, viaLedger.json);
  check("ledger: the row keeps its 10%, no request written", (await row("D1")).cost === 900 && (await requests()).length === before);
}

console.log("review E: a request from a clinical edit carries the charge's branch");
{
  await seedOldTreatment("BR1", { percent: 10, reason: "Promotion" }, { row: { branchId: "b1" } });
  const edit = await post(clinical, DESK, {
    action: "update", noteId: "N-BR1", procedures: ["Crown"], selectedTeeth: ["11"], doctorId: "st-dr",
    status: "Completed", date: "2026-10-01", discountMode: "percent", discountValue: 50, discountReason: "Promotion",
  });
  const q = (await pendingFor("BR1"))[0] ?? {};
  check("the request names the charge's own branch", edit.json.discountRequested === true && q.branchId === "b1", q);
  check("(the charge's branch is unchanged)", (await row("BR1")).branchId === "b1");
}

console.log("insurance approval rows stay locked");
{
  await seedOldTreatment("INS1", { percent: 0, reason: "" }, { row: { claimId: "CL1", payerId: "axa" } });
  const before = (await requests()).length;
  const locked = await ledgerUpdate(DESK, "INS1", { listPrice: 1000, discountMode: "percent", discountPercent: 40, discountReason: "Promotion" });
  check("an approval row refuses a discount as today (400), no request", locked.status === 400 && /insurance approval/.test(locked.json.error) && (await requests()).length === before, locked.json);
}

const staffAfter = (await clinic.collection("staff").get()).docs.map((d) => JSON.stringify(d.data())).sort();
check("no staff document was written", JSON.stringify(staffAfter) === JSON.stringify(staffBefore));

await db.recursiveDelete(clinic);
authServer.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
