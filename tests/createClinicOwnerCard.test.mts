/**
 * Sign-up gives the owner a card on their own team, through the real create-clinic route, against
 * the Firestore emulator.
 *
 * A new owner used to be on nobody's team: the booking pop-up had no doctor to pick, "Confirm
 * booking" stayed locked, and setup said "no dentists registered". Sign-up now asks "do you treat
 * patients yourself?" and writes the owner's staff card with that answer:
 *   - yes            → Owner card with isDentist true, so the owner shows up as a doctor
 *   - no             → Owner card with isDentist false, so they can still flip it later
 *   - not sent (old page) → counts as yes
 *   - pressing Create again on the same signup → still exactly one card
 *
 *   npx firebase-tools@13 emulators:exec --only firestore "npx tsx tests/createClinicOwnerCard.test.mts"
 */

import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-create-clinic-owner";

const { privateKey: PEM } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

// Stands in for the Auth service: answers token checks and the route's own profile lookup.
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
    res.end(
      JSON.stringify({
        users: ids.map((localId) => ({
          localId,
          disabled: false,
          validSince: "0",
          email: `${localId}@example.test`,
          displayName: `Dr ${localId}`,
        })),
      }),
    );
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
const { isDentistStaff } = await import("../src/lib/staffRoles");
const route = await import("../src/app/api/onboarding/create-clinic/route");

const db = adminDb();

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

async function signUp(uid: string, body: Record<string, unknown>) {
  const res = await route.POST(
    new Request("http://localhost/api/onboarding/create-clinic", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${idToken(uid)}` },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, json: (await res.json()) as { ok?: boolean; clinicId?: string; existing?: boolean } };
}
const staffOf = async (clinicId: string) =>
  (await db.collection("clinics").doc(clinicId).collection("staff").get()).docs.map((d) => d.data());

// Start clean: these owners and anything they own.
for (const uid of ["owner-yes", "owner-no", "owner-old"]) {
  const owned = await db.collection("clinics").where("ownerId", "==", uid).get();
  for (const c of owned.docs) await db.recursiveDelete(c.ref);
  await db.collection("users").doc(uid).delete();
}
// One owner already has a profile (email sign-up); the others only exist in Auth (first Google sign-in).
await db.collection("users").doc("owner-yes").set({ name: "Mona Salah", email: "Mona@Example.test" });

console.log("Owner who treats patients");
{
  const r = await signUp("owner-yes", { clinicName: "Smile Yes", signupKey: "key-yes-0001", ownerTreats: true });
  check("clinic created", r.status === 200 && r.json.ok === true && !!r.json.clinicId, r);
  const staff = await staffOf(r.json.clinicId!);
  check("exactly one team card", staff.length === 1, staff.length);
  const card = staff[0] || {};
  check("card is the owner's", card.uid === "owner-yes" && card.role === "Owner", card);
  check("marked as a dentist", card.isDentist === true, card.isDentist);
  check("counts as a dentist in the booking pop-up", isDentistStaff(card as never));
  check("name from the profile", card.name === "Mona Salah", card.name);
  check("email lower-cased", card.email === "mona@example.test", card.email);
  check("no undefined fields", Object.values(card).every((v) => v !== undefined));

  const again = await signUp("owner-yes", { clinicName: "Smile Yes", signupKey: "key-yes-0001", ownerTreats: true });
  check("pressing Create again hands back the same clinic", again.json.existing === true && again.json.clinicId === r.json.clinicId, again);
  check("…and still one team card", (await staffOf(r.json.clinicId!)).length === 1);
}

console.log("Owner who only runs the clinic");
{
  const r = await signUp("owner-no", { clinicName: "Smile No", signupKey: "key-no-00001", ownerTreats: false });
  const staff = await staffOf(r.json.clinicId!);
  const card = staff[0] || {};
  check("still gets an Owner card", staff.length === 1 && card.role === "Owner" && card.uid === "owner-no", staff);
  check("not marked as a dentist", card.isDentist === false && !isDentistStaff(card as never), card.isDentist);
  check("name falls back to the sign-in account", card.name === "Dr owner-no", card.name);
}

console.log("Older page that never asks");
{
  const r = await signUp("owner-old", { clinicName: "Smile Old", signupKey: "key-old-0001" });
  const card = (await staffOf(r.json.clinicId!))[0] || {};
  check("treated as yes", card.isDentist === true, card.isDentist);
}

authServer.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
