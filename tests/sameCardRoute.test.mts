/**
 * Two approval papers of the same new patient, read together and saved one after the other, must not
 * make two patient files: the second save is refused with the file that already holds the card, and
 * the desk says who it is (DENT INN, 18 Oct 2026: three people got two files each this way).
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npx tsx tests/sameCardRoute.test.mts
 *
 * Same harness as approvalTeethRoute.test.mts: only the login check is stood in for.
 */

import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-same-card";
const CLINIC = "C1";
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
const clinic = db.collection("clinics").doc(CLINIC);
const patients = clinic.collection("patients");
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

async function post(body: Json): Promise<{ status: number; json: Json }> {
  const res = await route.POST(
    new Request("http://localhost/api/insurance/claims", {
      method: "POST",
      headers: { authorization: `Bearer ${as}`, "content-type": "application/json" },
      body: JSON.stringify({ clinicId: CLINIC, payerId: "metlife", status: "approved", ...body }),
    }),
  );
  return { status: res.status, json: (await res.json()) as Json };
}

/** Saves one MetLife paper: certificate 555 (or `card`), dependent `dep`, for `patient`. */
function save(approvalNumber: string, dep: string, patient: Json, card = "555") {
  return post({
    docId: `doc-${approvalNumber}`,
    patient,
    extraction: {
      header: {
        approvalNumber, approvalDate: "2026-10-18", policyNumber: "6480600000", employer: "", certificateNumber: card, dependentCode: dep,
        paperPatientName: "MAI HASSAN", paperPatientNameAr: "مي حسن", requestedTotal: 60, approvedTotal: 60, patientShareTotal: 0, confidence: 1,
      },
      lines: LINES,
    },
  });
}
const files = async () => (await patients.get()).size;

await db.recursiveDelete(clinic);
await clinic.set({ name: "Same Card Test", status: "Active", subscriptionTier: "Premium", features: { insurance: true } });
await db.collection("users").doc(UID).set({ name: "Faten", clinicRoles: { [CLINIC]: "Admin" } });
await clinic.collection("settings").doc("payers").set({ payers: [{ id: "metlife", name: "MetLife", format: "metlife", active: true }] });

console.log("two papers of the same new patient, read together, saved one after the other");
{
  const first = await save("D7100001", "1", { create: { name: "مي حسن" } });
  check("the first paper makes her file", first.status === 201, first.json);
  const owner = String(first.json.patientId);
  check("one file", (await files()) === 1);

  const second = await save("D7100002", "1", { create: { name: "مي حسن" } });
  check("the second, still saying 'new patient', is refused", second.status === 409 && second.json.reason === "card_taken", second.json);
  check("it names her file", second.json.owners?.[0]?.id === owner && second.json.owners?.[0]?.name === "مي حسن", second.json.owners);
  check("no second file was made", (await files()) === 1);
  check("and no approval was saved", !(await clinic.collection("insurance_claims").doc("metlife_d7100002").get()).exists);

  const toHer = await save("D7100002", "1", { id: owner });
  check("the desk says it is her: saved to her file", toHer.status === 201 && toHer.json.patientId === owner, toHer.json);
  check("still one file", (await files()) === 1);
}

console.log("a family member on the same MetLife certificate is someone else");
{
  const child = await save("D7100003", "2", { create: { name: "ابن مي" } });
  check("another dependent code makes a new file without asking", child.status === 201, child.json);
  check("two files now", (await files()) === 2);
}

console.log("the desk says it is someone else");
{
  const refused = await save("D7100004", "1", { create: { name: "مي حسن" } });
  check("asked again", refused.status === 409 && refused.json.reason === "card_taken", refused.json);
  const other = await save("D7100004", "1", { create: { name: "مي حسن", allowSameCard: true } });
  check("confirmed: a new file is made", other.status === 201, other.json);
  check("three files", (await files()) === 3);
}

console.log("another card is never asked about");
{
  const stranger = await save("D7100005", "1", { create: { name: "سارة" } }, "777");
  check("a different card makes its file straight away", stranger.status === 201, stranger.json);
  check("four files", (await files()) === 4);
}

authServer.close();
console.log(`\nsameCardRoute: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
