/**
 * Move what each person is paid off the Team row and into staff_pay (see src/lib/staffPay.ts).
 *
 *   npx tsx scripts/move-staff-pay.mts                  count what would move, write nothing
 *   npx tsx scripts/move-staff-pay.mts --copy           write the pay records (Team rows untouched)
 *   npx tsx scripts/move-staff-pay.mts --strip          take the pay fields off the Team rows
 *   npx tsx scripts/move-staff-pay.mts --strip --keep=commissionPercentage
 *                                                       the same, leaving the named fields where they are
 *   npx tsx scripts/move-staff-pay.mts --restore=FILE   put back what a --strip removed
 *
 * --copy is safe to run at any time and as often as needed: the app reads the pay record first and
 * the Team row second, and a figure already in a pay record is never overwritten.
 * --strip is the step that closes the hole, and the one that old phone apps notice: an app that
 * still reads the Team row shows a dentist's share as 0 from then on. It first saves everything it
 * removes to a file outside the repository, and skips any row whose pay record is not complete.
 * The phone apps read nothing but commissionPercentage off the Team row, so --keep of that one
 * field hides salaries and every other rate at once and leaves the phones as they are.
 *
 * Prints counts, never names or figures.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
}
const { adminDb } = await import("../src/lib/firebaseAdmin");
const { FieldValue } = await import("firebase-admin/firestore");
const { PAY_FIELDS, STAFF_PAY_COLLECTION, pickPay } = await import("../src/lib/staffPay");
const { readOrthoPay } = await import("../src/lib/ortho/share");

const copy = process.argv.includes("--copy");
const strip = process.argv.includes("--strip");
const restoreArg = process.argv.find((a) => a.startsWith("--restore="));
const keep = (process.argv.find((a) => a.startsWith("--keep="))?.slice("--keep=".length) ?? "").split(",").filter(Boolean);
const unknown = keep.filter((k) => !(PAY_FIELDS as readonly string[]).includes(k));
if (unknown.length) throw new Error(`--keep names a field that is not pay: ${unknown.join(", ")}`);
const backupDir = process.env.ALPHA_BACKUP_DIR || "C:/Users/PC/alpha-backups";
const db = adminDb();

type Data = Record<string, unknown>;

if (restoreArg) {
  const rows = JSON.parse(readFileSync(restoreArg.slice("--restore=".length), "utf8")) as { clinicId: string; staffId: string; pay: Data }[];
  let put = 0;
  for (const r of rows) {
    const ref = db.doc(`clinics/${r.clinicId}/staff/${r.staffId}`);
    if (!(await ref.get()).exists) continue;
    await ref.update(r.pay);
    put++;
  }
  console.log({ mode: "RESTORED", rows: rows.length, put });
  process.exit(0);
}

const clinics = await db.collection("clinics").select().get();
let staffRows = 0, withPay = 0, copied = 0, alreadyThere = 0, flagged = 0, stripped = 0, skipped = 0, failed = 0;
const removed: { clinicId: string; staffId: string; pay: Data }[] = [];

for (const clinic of clinics.docs) {
  const [staffSnap, paySnap] = await Promise.all([
    db.collection(`clinics/${clinic.id}/staff`).get(),
    db.collection(`clinics/${clinic.id}/${STAFF_PAY_COLLECTION}`).get(),
  ]);
  const payById = new Map(paySnap.docs.map((d) => [d.id, d.data() as Data]));
  for (const row of staffSnap.docs) {
    staffRows++;
    const data = row.data() as Data;
    const onRow = pickPay(data) as Data;
    if (Object.keys(onRow).length === 0) continue;
    withPay++;
    const existing = payById.get(row.id) ?? {};
    // A figure already in the pay record was set after the move began: it wins.
    const missing = Object.fromEntries(Object.entries(onRow).filter(([k]) => existing[k] === undefined));
    const needsFlag = readOrthoPay({ ...onRow, ...pickPay(existing) }) !== null && data.hasOrthoPay !== true;
    try {
      if (Object.keys(missing).length === 0) alreadyThere++;
      else if (copy) {
        await db.doc(`clinics/${clinic.id}/${STAFF_PAY_COLLECTION}/${row.id}`).set({ ...missing, movedAt: FieldValue.serverTimestamp() }, { merge: true });
        copied++;
      }
      if (needsFlag) {
        if (copy || strip) await row.ref.update({ hasOrthoPay: true });
        flagged++;
      }
      if (strip) {
        // Only when the pay record really holds everything this row is about to lose.
        const now = (await db.doc(`clinics/${clinic.id}/${STAFF_PAY_COLLECTION}/${row.id}`).get()).data() ?? {};
        const going = Object.fromEntries(Object.entries(onRow).filter(([k]) => !keep.includes(k)));
        if (Object.keys(going).length === 0) continue;
        const complete = Object.entries(going).every(([k, v]) => now[k] !== undefined && (existing[k] !== undefined || isDeepStrictEqual(now[k], v)));
        if (!complete) { skipped++; continue; }
        removed.push({ clinicId: clinic.id, staffId: row.id, pay: going });
      }
    } catch (e) {
      failed++;
      console.error("failed on one row:", (e as Error).message);
    }
  }
}

if (strip && removed.length) {
  mkdirSync(backupDir, { recursive: true });
  const file = `${backupDir}/staff-pay-removed-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  writeFileSync(file, JSON.stringify(removed));
  console.log("saved what is being removed to", file);
  for (const r of removed) {
    try {
      const gone = Object.fromEntries(Object.keys(r.pay).map((k) => [k, FieldValue.delete()]));
      await db.doc(`clinics/${r.clinicId}/staff/${r.staffId}`).update(gone);
      stripped++;
    } catch (e) {
      failed++;
      console.error("failed on one row:", (e as Error).message);
    }
  }
}

console.log({
  mode: strip ? "STRIP" : copy ? "COPY" : "dry run",
  kept: keep.join(",") || "nothing",
  clinics: clinics.size,
  staffRows,
  rowsStillCarryingPay: withPay,
  payRecordAlreadyComplete: alreadyThere,
  [copy ? "copied" : "wouldCopy"]: copy ? copied : withPay - alreadyThere,
  orthoFlag: flagged,
  stripped,
  skippedIncomplete: skipped,
  failed,
});
process.exit(failed ? 1 : 0);
