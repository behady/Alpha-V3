/**
 * Stamp every existing login with the clinics it belongs to (see functions/clinicClaims.js).
 * New changes are handled by that function; this is for the people who were here before it.
 *
 *   npx tsx scripts/backfill-clinic-claims.mts            count what would change, write nothing
 *   npx tsx scripts/backfill-clinic-claims.mts --write    write it
 *
 * Touches sign-in accounts only, never a clinic's records. Prints counts, never names.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
}
const { nextClaims } = createRequire(import.meta.url)("../functions/clinicClaimsCore.js");
const { adminDb } = await import("../src/lib/firebaseAdmin");
const { getAuth } = await import("firebase-admin/auth");

const write = process.argv.includes("--write");
const db = adminDb();
const auth = getAuth();
const users = new Map((await db.collection("users").get()).docs.map((d) => [d.id, d.data()]));
let logins = 0, change = 0, failed = 0;
let page: string | undefined;
do {
  const res = await auth.listUsers(1000, page);
  for (const account of res.users) {
    logins++;
    const claims = nextClaims(account.customClaims, users.get(account.uid) ?? null);
    if (!claims) continue;
    change++;
    if (!write) continue;
    try {
      await auth.setCustomUserClaims(account.uid, claims);
    } catch (e) {
      failed++;
      console.error("failed for one login:", e instanceof Error ? e.message : e);
    }
  }
  page = res.pageToken;
} while (page);
console.log({ mode: write ? "WRITTEN" : "dry run", logins, change, failed });
process.exit(failed ? 1 : 0);
