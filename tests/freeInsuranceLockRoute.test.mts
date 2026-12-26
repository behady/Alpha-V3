/**
 * A Free clinic's insurance closes once its ten readings are used (owner, 2026-12-26): no new
 * approval goes in, except one of the ten that was read and not saved yet. Approvals already saved
 * still take the patient's share and follow their visit. No other plan is touched.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npx tsx tests/freeInsuranceLockRoute.test.mts
 *
 * Same harness as sameCardRoute.test.mts: only the login check is stood in for.
 */

import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-free-insurance-lock";
const UID = "admin-1";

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
const route = await import("../src/app/api/insurance/claims/route");

const db = adminDb();
const sheetRoute = await import("../src/app/api/insurance/company-sheet/route");
const as = idToken(UID);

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
const LINES = [{ code: "D0120", description: "EXAMINATION / ORAL EVALUATION", unitsRequested: 1, grossPerUnit: 60, grossTotal: 60, unitsApproved: 1, patientShare: 0, approvedAmount: 60, comment: "", confidence: 1 }];

async function call(handler: (r: Request) => Promise<Response>, method: string, body: Json): Promise<{ status: number; json: Json }> {
  const res = await handler(new Request("http://localhost/api/insurance", { method, headers: { authorization: `Bearer ${as}`, "content-type": "application/json" }, body: JSON.stringify(body) }));
  return { status: res.status, json: (await res.json()) as Json };
}

/** Saves one paper from document `docId`. */
const save = (clinicId: string, docId: string, approvalNumber: string) =>
  call(route.POST, "POST", {
    clinicId, docId, payerId: "metlife", status: "approved", patient: { create: { name: "مي حسن" } },
    extraction: {
      header: {
        approvalNumber, approvalDate: "2026-10-18", policyNumber: "6480600000", employer: "", certificateNumber: approvalNumber, dependentCode: "1",
        paperPatientName: "MAI HASSAN", paperPatientNameAr: "مي حسن", requestedTotal: 60, approvedTotal: 60, patientShareTotal: 0, confidence: 1,
      },
      lines: LINES,
    },
  });

/** A fresh clinic per case: the plan check is cached for a minute, as in production. */
async function newClinic(id: string, tier: string, reads: number, features?: Json) {
  const ref = db.collection("clinics").doc(id);
  await db.recursiveDelete(ref);
  await ref.set({ name: id, status: "Active", subscriptionTier: tier, ...(features ? { features } : {}) });
  await db.collection("users").doc(UID).set({ name: "Faten", clinicRoles: { [id]: "Admin" } }, { merge: true });
  await ref.collection("settings").doc("payers").set({ payers: [{ id: "metlife", name: "MetLife", format: "metlife", active: true }, { id: "co", name: "Company", active: true }] });
  await ref.collection("ai_usage").doc("free_plan").set({ insuranceReads: reads });
  return ref;
}
const refused = (r: { status: number; json: Json }) => r.status === 403 && r.json.reason === "plan-insurance-used";

console.log("readings left");
{
  await newClinic("L1", "Free", 9);
  const typed = await save("L1", "typed", "D7200001");
  check("an approval typed by hand is saved", typed.status === 201, typed.json);
}

console.log("all ten used");
{
  const ref = await newClinic("L2", "Free", 10);
  // What the read route leaves behind for a paper it read.
  await ref.collection("insurance_docs").doc("tenth").set({ path: "p", contentType: "image/png", bytes: 1, pages: null, payerId: "metlife", claimId: null });
  const tenth = await save("L2", "tenth", "D7200010");
  check("the tenth reading can still be saved", tenth.status === 201, tenth.json);
  const again = await save("L2", "tenth", "D7200011");
  check("but one paper is one approval", again.status !== 201, again.json);
  const typed = await save("L2", "typed", "D7200012");
  check("a new one typed by hand is refused, with the reason", refused(typed), typed);
  check("and nothing of it is saved", !(await ref.collection("insurance_claims").doc("metlife_d7200012").get()).exists);

  const patch = await call(route.PATCH, "PATCH", { clinicId: "L2", claimId: tenth.json.claimId, patch: { status: "treated" } });
  check("a saved approval still follows its patient", patch.status === 200, patch.json);

  const sheet = await call(sheetRoute.POST, "POST", { clinicId: "L2", action: "send", payerId: "co", month: "2026-11" });
  check("the company's monthly sheet is closed", refused(sheet), sheet);
}

console.log("everyone else");
{
  for (const [id, tier, features] of [["L3", "Premium", undefined], ["L4", "Growth", undefined], ["L5", "Free", { insurance: true }]] as const) {
    await newClinic(id, tier, 10, features);
    const r = await save(id, "typed", "D7200020");
    check(`${tier}${features ? " switched on from the panel" : ""} saves as before`, r.status === 201, r.json);
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
authServer.close();
process.exit(failed ? 1 : 0);
