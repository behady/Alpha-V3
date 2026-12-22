/**
 * The owner's home asks for several periods at once. They must be built from ONE read of the big
 * collections, and every figure must be exactly what separate, uncached briefs would have said.
 *
 *   npx firebase-tools@13 emulators:exec --only firestore "npm run --silent test:briefing-shared"
 */
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "alpha-dental-briefing-shared-test";
process.env.FIRESTORE_EMULATOR_HOST ||= "127.0.0.1:8085";
process.env.GCLOUD_PROJECT = PROJECT;
process.env.GOOGLE_CLOUD_PROJECT = PROJECT;
process.env.FIREBASE_PROJECT_ID = PROJECT;
process.env.FIREBASE_CLIENT_EMAIL = `sa@${PROJECT}.iam.gserviceaccount.com`;
process.env.FIREBASE_PRIVATE_KEY = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
}).privateKey;

const { adminDb } = await import("../src/lib/firebaseAdmin");
const { buildBriefing } = await import("../src/lib/automation/briefing/build");
const { createSharedReads } = await import("../src/lib/server/sharedReads");

const CLINIC = "shared-brief-clinic";
const TODAY = "2026-10-20";
const db = adminDb();
const clinic = db.collection("clinics").doc(CLINIC);
await db.recursiveDelete(clinic);

const day = (delta: number) => {
  const d = new Date(`${TODAY}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
};
const STATUSES = ["Completed", "Scheduled", "Confirmed", "No Show", "Cancelled", "Delayed"];
const batch = db.batch();
for (let i = 0; i < 240; i++) {
  const branchId = i % 3 === 0 ? "hel" : i % 3 === 1 ? "tag" : undefined;
  const date = day((i % 100) - 80);
  const branch = branchId ? { branchId } : {};
  batch.set(clinic.collection("appointments").doc(`a${i}`), {
    date, time: `${10 + (i % 8)}:00`, patientId: `p${i % 40}`, patientName: `Patient ${i % 40}`,
    doctorName: `Dr. ${i % 4}`, status: STATUSES[i % STATUSES.length], duration: 30, ...branch,
  });
  batch.set(clinic.collection("ledger").doc(`l${i}`), {
    type: ["payment", "procedure", "expense"][i % 3], date, amount: 100 + i, paid: i % 3 === 0 ? 100 + i : 0,
    cost: i % 3 === 1 ? 300 + i : 0, patientId: `p${i % 40}`, patientName: `Patient ${i % 40}`,
    doctorName: `Dr. ${i % 4}`, description: `Filling ${i % 5}`, ...branch,
  });
}
for (let i = 0; i < 40; i++) {
  batch.set(clinic.collection("patients").doc(`p${i}`), { name: `Patient ${i}`, createdAt: new Date(`${day(-i * 2)}T10:00:00Z`) });
  batch.set(clinic.collection("leads").doc(`d${i}`), { name: `Lead ${i}`, source: i % 2 ? "Facebook" : "Google", stage: "new", createdAt: new Date(`${day(-i)}T10:00:00Z`) });
}
batch.set(clinic.collection("appointments").doc("undated"), { patientName: "No date", status: "Scheduled" });
batch.set(clinic.collection("inventory").doc("i1"), { name: "Gloves", stock: 1, minStock: 5 });
batch.set(clinic.collection("staff").doc("s1"), { name: "Nour", role: "Receptionist", uid: "u1", baseSalary: 5000 });
batch.set(clinic.collection("attendance").doc("t1"), { userId: "u1", date: TODAY, checkIn: new Date(`${TODAY}T08:00:00Z`) });
await batch.commit();

const PERIODS = ["day", "week", "month"] as const;
const same = (a: unknown, b: unknown, label: string) => {
  const plain = (v: unknown) => {
    const copy = JSON.parse(JSON.stringify(v));
    delete copy.generatedAt;
    return copy;
  };
  assert.deepEqual(plain(a), plain(b), label);
};

let checks = 0;
for (const access of [{ money: true, hr: true }, { money: false, hr: false }]) {
  for (const branchId of ["", "hel"]) {
    const shared = createSharedReads({ ttlMs: 60_000 }).reader();
    for (const period of PERIODS) {
      const args = { clinicId: CLINIC, period, endDate: TODAY, access, ...(branchId ? { branchId } : {}) };
      same(await buildBriefing({ ...args, share: shared }), await buildBriefing(args), `${period} ${branchId || "all"} money:${access.money}`);
      checks++;
    }
  }
}

// One read of each big collection for all three periods.
const loads: string[] = [];
const shared = createSharedReads({ ttlMs: 60_000 }).reader();
const counting = <T,>(key: string, load: () => Promise<T>) => shared(key, () => (loads.push(key), load()));
await Promise.all(PERIODS.map((period) => buildBriefing({ clinicId: CLINIC, period, endDate: TODAY, access: { money: true, hr: true }, share: counting })));
assert.equal(new Set(loads).size, loads.length, `nothing is loaded twice: ${loads.join(", ")}`);
assert.ok(loads.every((key) => key.startsWith(`${CLINIC}|`)), "every shared key names its clinic");
for (const name of ["patients", "ledger", "leads", "inventory", "appointments"]) {
  assert.equal(loads.filter((key) => key === `${CLINIC}|${name}`).length, 1, `${name} is read once for all three periods`);
}
checks++;

await db.recursiveDelete(clinic);
console.log(`briefingSharedLoad: ${checks} checks passed`);
process.exit(0);
