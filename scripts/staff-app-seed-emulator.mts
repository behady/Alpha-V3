/**
 * Writes the made-up clinics of `staff-app-seed-data.ts` to the local emulators — EMULATOR ONLY.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8096 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9096 \
 *   GCLOUD_PROJECT=demo-alpha STAFF_APP_CREDS_FILE=<a path outside the repo> \
 *   npx tsx scripts/staff-app-seed-emulator.mts
 */
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { seedData } from "./staff-app-seed-data";

type Row = Record<string, unknown>;

async function main() {
  // Three locks: this can only ever write to an emulator.
  if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error("Refusing: FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST must both be set.");
  if (process.env.GCLOUD_PROJECT !== "demo-alpha") throw new Error('Refusing: GCLOUD_PROJECT must be "demo-alpha".');
  const credsFile = process.env.STAFF_APP_CREDS_FILE;
  if (!credsFile) throw new Error("STAFF_APP_CREDS_FILE (a path outside the repo) is needed for the test password.");

  const { initializeApp } = await import("firebase-admin/app");
  const { getAuth } = await import("firebase-admin/auth");
  const { getFirestore, Timestamp } = await import("firebase-admin/firestore");
  const app = initializeApp({ projectId: "demo-alpha" });
  const db = getFirestore(app, "default");
  const auth = getAuth(app);

  const live = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(live);
    if (v && typeof v === "object") {
      const o = v as Row;
      if (typeof o.__ms === "number") return Timestamp.fromMillis(o.__ms);
      return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, live(x)]));
    }
    return v;
  };

  const p = (n: number) => String(n).padStart(2, "0");
  const ymd = (d: Date) => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  const nowDate = new Date();
  const next = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() + 1, 12);
  const seed = seedData(ymd(nowDate), ymd(next), nowDate.getTime());

  const password = randomBytes(18).toString("base64url");
  for (const u of seed.users) {
    await auth.deleteUser(u.uid).catch(() => {});
    await auth.createUser({ uid: u.uid, email: u.email, password, displayName: String(u.doc.name) });
    await db.doc(`users/${u.uid}`).set(live(u.doc) as Row);
  }
  for (const c of seed.clinics) await db.doc(`clinics/${c.id}`).set(live(c.doc) as Row);
  for (const s of seed.staff) await db.doc(`clinics/${s.clinicId}/staff/${s.id}`).set(live(s.doc) as Row);
  for (const a of seed.appointments) await db.doc(`clinics/${a.clinicId}/appointments/${a.id}`).set(live(a.doc) as Row);
  for (const n of seed.notes) await db.doc(`clinics/${n.clinicId}/call_reminders/${n.id}`).set(live(n.doc) as Row);
  for (const s of seed.settings) await db.doc(`clinics/${s.clinicId}/settings/${s.id}`).set(live(s.doc) as Row);
  // A fresh seed is a fresh day: nobody has clocked in yet today (the month's earlier days come with the file data).
  for (const c of seed.clinics) for (const row of (await db.collection(`clinics/${c.id}/attendance`).get()).docs) await row.ref.delete();
  for (const f of seed.file) await db.doc(`clinics/${f.clinicId}/${f.path}`).set(live(f.doc) as Row);

  writeFileSync(credsFile, JSON.stringify({ password, emails: seed.users.map((u) => u.email) }));
  console.log(`seeded ${seed.users.length} logins, ${seed.clinics.length} clinics, ${seed.appointments.length} bookings; password written to the creds file`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    () => process.exit(0),
    (e) => {
      console.error(e instanceof Error ? e.message : e);
      process.exit(1);
    }
  );
}
