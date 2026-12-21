/**
 * The booking link's readable name, through the real route, against the Firestore emulator:
 * claim a name, refuse one another clinic holds, rename (the old name is released), remove.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8195 npx tsx tests/bookingLinkRoute.test.mts
 *
 * (Header of the owner-card test follows, kept for its scaffolding notes.)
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

const PROJECT = "demo-booking-link";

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
const route = await import("../src/app/api/clinic/booking-link/route");
const assert = (await import("node:assert/strict")).default;

const db = adminDb();
for (const id of ["c1", "c2"]) await db.collection("clinics").doc(id).set({ name: id, ownerId: `u-${id}`, status: "Active" });
await db.collection("users").doc("u-c1").set({ clinicRoles: { c1: "Owner" }, clinicId: "c1" });
await db.collection("users").doc("u-c2").set({ clinicRoles: { c2: "Owner" }, clinicId: "c2" });
await db.collection("users").doc("u-rec").set({ clinicRoles: { c1: "Receptionist" }, clinicId: "c1" });

const call = async (uid: string, clinicId: string, slug: string) => {
  const res = await route.POST(new Request("http://x/api/clinic/booking-link", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${idToken(uid)}` },
    body: JSON.stringify({ clinicId, slug }),
  }));
  return { status: res.status, body: await res.json() };
};
const link = async (slug: string) => (await db.collection("booking_links").doc(slug).get()).data()?.clinicId;
const slugOf = async (id: string) => (await db.collection("clinics").doc(id).get()).data()?.bookingSlug;

let r = await call("u-c1", "c1", "Alpha Dental");
assert.equal(r.status, 200, JSON.stringify(r.body));
assert.equal(r.body.slug, "alpha-dental");
assert.equal(await link("alpha-dental"), "c1");
assert.equal(await slugOf("c1"), "alpha-dental");

r = await call("u-c2", "c2", "alpha-dental");
assert.equal(r.status, 409, "another clinic cannot take a held name");
assert.equal(r.body.code, "taken");

r = await call("u-rec", "c1", "other-name");
assert.equal(r.status, 403, "only admins rename the link");

r = await call("u-c1", "c1", "ab");
assert.equal(r.status, 400);
assert.equal(r.body.code, "short");

r = await call("u-c1", "c1", "alpha-dental-nasr-city");
assert.equal(r.status, 200);
assert.equal(await link("alpha-dental"), undefined, "the old name is released");
assert.equal(await link("alpha-dental-nasr-city"), "c1");

r = await call("u-c2", "c2", "alpha-dental");
assert.equal(r.status, 200, "a released name is free again");

r = await call("u-c1", "c1", "");
assert.equal(r.status, 200);
assert.equal(await slugOf("c1"), undefined, "an empty name removes it");
assert.equal(await link("alpha-dental-nasr-city"), undefined);

// The public lookup resolves a name to the clinic id.
await db.collection("clinics").doc("c2").collection("settings").doc("onlineBooking").set({ enabled: true });
const pub = await import("../src/app/api/public/clinic/route");
const res = await pub.GET(new Request("http://x/api/public/clinic?clinicId=alpha-dental"));
const data = await res.json();
assert.equal(res.status, 200, JSON.stringify(data));
assert.equal(data.clinic.clinicId, "c2");

console.log("bookingLinkRoute: all checks passed");
authServer.close();
process.exit(0);
