/**
 * The patient phone index against a real Firestore (the emulator), not an in-memory list.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npx tsx tests/patientPhoneStore.test.mts
 *
 * tests/patientPhoneLookup.test.mts proves the logic on a fake store. This file proves the four
 * real queries behind it behave the way that fake assumes: `array-contains` on `phoneKeys` with no
 * index file, the two count queries, document-id order, and the one small write, which must touch
 * only the two index fields and must not overwrite a file somebody saved in the meantime.
 */

import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-phone-index";
const CLINIC = "C1";

const { privateKey: PEM } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
process.env.FIREBASE_PROJECT_ID = PROJECT;
process.env.FIREBASE_CLIENT_EMAIL = `sa@${PROJECT}.iam.gserviceaccount.com`;
process.env.FIREBASE_PRIVATE_KEY = PEM;
process.env.FIRESTORE_EMULATOR_HOST ||= "127.0.0.1:8085";

const { adminDb } = await import("../src/lib/firebaseAdmin");
const { PHONE_KEYS_VERSION, phoneIndexFields, phoneKeysCurrent, phoneMatchKey } = await import("../src/lib/patientPhone");
const { firestorePatientStore, patientWithMainPhone, patientsWithPhone } = await import("../src/lib/patientPhoneLookup");

const db = adminDb();
const patients = db.collection("clinics").doc(CLINIC).collection("patients");
const store = firestorePatientStore(CLINIC);

let failures = 0;
async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    console.log(`ok - ${name}`);
  } catch (e) {
    failures++;
    console.error(`FAIL - ${name}\n       ${(e as Error).message}`);
  }
}

async function wipe() {
  const snap = await patients.get();
  await Promise.all(snap.docs.map((d) => d.ref.delete()));
}
async function stampAll() {
  const snap = await patients.get();
  await Promise.all(snap.docs.map((d) => d.ref.update(phoneIndexFields(d.data()))));
}
const ids = (list: Array<{ id: string }>) => list.map((d) => d.id);

const SENDER = "201001234567";
const FILES: Record<string, Record<string, unknown>> = {
  "a-local": { name: "Mona", phone: "01001234567", notes: "keep me" },
  "b-intl": { name: "Karim", phone: "+201001234567" },
  "c-spaced": { name: "Zeina", phone: "+20 100 123 4567" },
  "d-arabic": { name: "Hoda", phone: "٠١٠٠١٢٣٤٥٦٧" },
  "e-whatsapp": { name: "Omar", phone: "01119999999", whatsapp: "0100 123 4567" },
  "f-only-wa": { name: "Laila", phone: "", whatsapp: "01229998887" },
  "x-other": { name: "Other", phone: "+201118887776" },
  "y-none": { name: "No phone" },
};

await wipe();
await Promise.all(Object.entries(FILES).map(([id, data]) => patients.doc(id).set(data)));

let scanAll: string[] = [];
let scanMain = "";

await test("files with no keys: the full read answers, as it always did", async () => {
  const all = await patientsWithPhone({ ...store, stamp: undefined }, SENDER);
  assert.equal(all.via, "scan");
  assert.equal(all.failed, false);
  scanAll = ids(all.patients);
  assert.deepEqual(scanAll, ["b-intl", "a-local", "c-spaced", "d-arabic", "e-whatsapp"]);
  scanMain = (await patientWithMainPhone({ ...store, stamp: undefined }, SENDER))?.id ?? "";
  assert.equal(scanMain, "b-intl");
  assert.deepEqual(await store.counts(), { all: 8, keyed: 0 });
});

await test("a clinic nobody backfilled is not tagged by a reply", async () => {
  await patientsWithPhone(store, SENDER);
  assert.deepEqual(await store.counts(), { all: 8, keyed: 0 });
});

await test("once every file is stamped the real index names the same patients, in the same order", async () => {
  await stampAll();
  assert.deepEqual(await store.counts(), { all: 8, keyed: 8 });

  const all = await patientsWithPhone(store, SENDER);
  assert.equal(all.via, "index");
  assert.deepEqual(ids(all.patients), scanAll);
  assert.equal((await patientWithMainPhone(store, SENDER))?.id, scanMain);

  // The raw query: document-id order, and only files that hold the key.
  assert.deepEqual(ids(await store.byKey(phoneMatchKey(SENDER))), ["a-local", "b-intl", "c-spaced", "d-arabic", "e-whatsapp"]);
  // A number saved only in the whatsapp field.
  assert.deepEqual(ids((await patientsWithPhone(store, "201229998887")).patients), ["f-only-wa"]);
  assert.equal((await patientWithMainPhone(store, "201229998887"))?.id, "f-only-wa");
  // A stranger.
  const stranger = await patientsWithPhone(store, "201555000111");
  assert.equal(stranger.via, "index");
  assert.deepEqual(stranger.patients, []);
  assert.equal(await patientWithMainPhone(store, "201555000111"), null);
});

await test("a file added without keys: found by the full read, tagged, and the index answers next time", async () => {
  await patients.doc("g-new").set({ name: "Nour", phone: "0155 500 0111", balance: 250 });
  assert.deepEqual(await store.counts(), { all: 9, keyed: 8 });

  const first = await patientsWithPhone(store, "201555000111");
  assert.equal(first.via, "scan");
  assert.deepEqual(ids(first.patients), ["g-new"]);

  const saved = (await patients.doc("g-new").get()).data() || {};
  assert.equal(phoneKeysCurrent(saved), true, "the reply tagged the straggler");
  // Only the two index fields were added: everything else on the file is as it was.
  assert.deepEqual(saved, { name: "Nour", phone: "0155 500 0111", balance: 250, ...phoneIndexFields(saved) });

  const second = await patientsWithPhone(store, "201555000111");
  assert.equal(second.via, "index");
  assert.deepEqual(ids(second.patients), ["g-new"]);
});

await test("the repair never overwrites a file saved after it was read", async () => {
  const before = await patients.doc("a-local").get();
  // Reception changes the number (and its keys) after the bot read the file.
  const changed = { phone: "+201007776665" };
  await patients.doc("a-local").update({ ...changed, ...phoneIndexFields({ ...before.data(), ...changed }) });

  await store.stamp!([{ id: "a-local", fields: { phoneKeys: ["stale"], phoneKeysV: PHONE_KEYS_VERSION }, updateTime: before.updateTime }]);
  const after = (await patients.doc("a-local").get()).data() || {};
  assert.deepEqual(after.phoneKeys, [phoneMatchKey("+201007776665")], "her save stands; the stale repair was refused");
  assert.equal(after.notes, "keep me");

  // A file deleted after it was read fails alone and quietly, and is never brought back.
  await patients.doc("z-gone").set({ name: "Gone", phone: "01000000001" });
  const gone = await patients.doc("z-gone").get();
  await patients.doc("z-gone").delete();
  await store.stamp!([
    { id: "z-gone", fields: phoneIndexFields(gone.data()), updateTime: gone.updateTime },
    { id: "never-read", fields: phoneIndexFields({ phone: "01000000002" }) },
  ]);
  assert.equal((await patients.doc("z-gone").get()).exists, false, "a repair never recreates a deleted file");
  assert.equal((await patients.doc("never-read").get()).exists, false, "a repair never creates a file");
});

await test("a number changed without its keys (saved as +digits) is still found, then repaired", async () => {
  // An old copy of the app saves the number only.
  await patients.doc("x-other").update({ phone: "+201234500099" });
  const all = await patientsWithPhone(store, "201234500099");
  assert.equal(all.via, "scan");
  assert.deepEqual(ids(all.patients), ["x-other"]);
  assert.equal((await patientsWithPhone(store, "201234500099")).via, "index");
});

await wipe();
if (failures) {
  console.error(`\n${failures} failing`);
  process.exit(1);
}
console.log("\nall passing");
process.exit(0);
