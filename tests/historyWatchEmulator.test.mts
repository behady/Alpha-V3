/**
 * The history watcher on the Firestore + Functions EMULATORS (no production, a demo- project):
 *
 *   (cd functions && npm ci)
 *   npx firebase-tools@14 emulators:exec --project demo-history-watch --only firestore,functions "npx tsx tests/historyWatchEmulator.test.mts"
 *
 * A PROBE, not in CI (it needs functions/node_modules and firebase-tools 14, which needs no Java 21).
 * A signed-in browser write (web SDK, mock user token) and an Admin SDK write, then what landed in
 * clinic_history. Checks the pipeline end to end and prints the authType / authId the emulator
 * delivered; see the note at the end for why it cannot check WHO.
 *
 * Needs WATCH_MODE "record" in functions/historyWatchCore.js: in "observe" (the default) the
 * watcher writes nothing, so this probe finds no rows by design.
 */

import { initializeApp as initAdmin } from "firebase-admin/app";
import { getFirestore as adminFirestore } from "firebase-admin/firestore";
import { initializeApp } from "firebase/app";
import { connectFirestoreEmulator, doc, getFirestore, setDoc, updateDoc } from "firebase/firestore";

const PROJECT = process.env.GCLOUD_PROJECT || "demo-history-watch";
const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080").split(":");
const CLINIC = "C-emu";
const UID = "u-emu-owner";

const adminApp = initAdmin({ projectId: PROJECT });
const admin = adminFirestore(adminApp, "default");
// The rules read the person and the clinic. Seeded in both databases: whether the emulator's rule
// get() looks in the named one is not what this test is about.
for (const store of [admin, adminFirestore(adminApp)]) {
  await store.doc(`users/${UID}`).set({ name: "Emu Owner", clinicRoles: { [CLINIC]: "Owner" } });
  await store.doc(`clinics/${CLINIC}`).set({ name: "Emu clinic", status: "Active" });
}

const web = initializeApp({ projectId: PROJECT, apiKey: "demo-key" }, "web");
const db = getFirestore(web, "default");
connectFirestoreEmulator(db, host, Number(port), { mockUserToken: { user_id: UID, sub: UID } });

// A browser save, then a server save of another record of the same kind.
await setDoc(doc(db, `clinics/${CLINIC}/services/s-web`), { name: "Scaling", price: 300 });
await updateDoc(doc(db, `clinics/${CLINIC}/services/s-web`), { price: 350 });
await admin.doc(`clinics/${CLINIC}/services/s-admin`).set({ name: "Whitening", price: 900 });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let rows: Array<Record<string, unknown>> = [];
// The emulator starts each trigger cold and in turn: wait for the browser's row, then a little more.
let seenAt = -1;
for (let i = 0; i < 90; i++) {
  await sleep(1000);
  rows = (await admin.collection(`clinic_history/${CLINIC}/rows`).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  if (seenAt < 0 && rows.some((r) => r.docId === "s-web")) seenAt = i;
  if (seenAt >= 0 && i >= seenAt + 8) break;
}

console.log(JSON.stringify(rows.map((r) => ({ id: r.id, docId: r.docId, action: r.action, byUid: r.byUid, byName: r.byName, byRole: r.byRole, watch: r.watch && { authType: (r.watch as Record<string, unknown>).authType, authId: (r.watch as Record<string, unknown>).authId } })), null, 2));

const webRows = rows.filter((r) => r.docId === "s-web");
let failed = false;
const expect = (cond: boolean, msg: string) => {
  console.log(`  ${cond ? "ok  " : "FAIL"} ${msg}`);
  if (!cond) failed = true;
};
// What the emulator CAN prove: the triggers bind the database named "default", a create and an
// update by one writer inside two minutes become ONE row, and rows land in clinic_history.
expect(webRows.length === 1, "the browser's create + update made ONE row");
const change = (webRows[0]?.changes as Array<Record<string, unknown>> | undefined)?.find((c) => c.field === "price");
expect(webRows[0]?.action === "create" && change?.from === null && change?.to === 350, "merged: created, price nothing -> 350");
expect(rows.every((r) => String(r.id).startsWith("w_")), "only watcher rows, under clinic_history/{clinicId}/rows");
// What it CANNOT: the emulator (firebase-tools 14.27, Firestore emulator) sends every write, Admin
// SDK or browser, as authType "unknown" with the placeholder authId "fake-auth-id@gmail.com". So it
// cannot show the service-account skip or the person's name; functions/test-historyWatch.js covers
// both on fake events. Printed so a newer emulator that fixes this is noticed.
const types = Array.from(new Set(rows.map((r) => `${(r.watch as Record<string, unknown>)?.authType}/${(r.watch as Record<string, unknown>)?.authId ?? "(resolved)"}`)));
console.log(`  note: the emulator delivered authType/authId = ${types.join(", ")}`);
process.exit(failed ? 1 : 0);
