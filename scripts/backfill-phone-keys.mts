/**
 * Stamps every patient file with `phoneKeys` + `phoneKeysV`, so the WhatsApp bot can find who is
 * writing with one indexed query instead of reading the whole patient list on every reply
 * (src/lib/patientPhoneLookup.ts).
 *
 *   npx tsx scripts/backfill-phone-keys.mts                    # dry run: counts per clinic, writes nothing
 *   npx tsx scripts/backfill-phone-keys.mts --clinic-id=abc    # one clinic instead of all
 *   npx tsx scripts/backfill-phone-keys.mts --clinic-id=abc --apply   # writes
 *   npx tsx scripts/backfill-phone-keys.mts --clinic-id=abc --verify  # stamped clinic: ask the real index
 *                                                                     # and compare with the full read
 *   npx tsx scripts/backfill-phone-keys.mts --env=C:\path\.env.local  # credentials kept elsewhere
 *
 * It writes those two fields and nothing else: no name, no number, no `updatedAt`. The keys are
 * derived from the phone fields already on the file (lib/patientPhone.ts `phoneIndexFields`), so
 * running it twice changes nothing the second time, and it is safe to run again whenever the dry
 * run reports files that are missing keys or carry stale ones.
 *
 * Until a clinic's files are ALL stamped the bot keeps reading the whole list for that clinic,
 * exactly as before. The "index ready" line says which clinics have crossed over.
 *
 * Uses the .env.local admin credentials and the named "default" database, like every script here.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/);
    return m ? [m[1], m[2] ?? true] : [a, true];
  }),
);
const APPLY = args.apply === true;
const ONLY_CLINIC = typeof args["clinic-id"] === "string" ? args["clinic-id"] : "";
const ENV_FILE = typeof args.env === "string" ? args.env : path.join(ROOT, ".env.local");
const VERIFY = args.verify !== undefined;
/** `--verify` asks up to 200 numbers per clinic; `--verify=all` (or a number) changes that. */
const VERIFY_MAX = args.verify === "all" ? Infinity : Number(args.verify) > 0 ? Number(args.verify) : 200;

for (const line of fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) continue;
  const eq = trimmed.indexOf("=");
  if (eq === -1) continue;
  const key = trimmed.slice(0, eq).trim();
  if (!process.env[key]) process.env[key] = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
}

const { adminDb } = await import("../src/lib/firebaseAdmin");
const { PATIENT_PHONE_FIELDS, PHONE_KEYS_VERSION, phoneIndexFields, phoneKeysCurrent } = await import("../src/lib/patientPhone");

const db = adminDb();
const clinics = ONLY_CLINIC
  ? [await db.collection("clinics").doc(ONLY_CLINIC).get()]
  : (await db.collection("clinics").get()).docs;

const { firestorePatientStore, patientWithMainPhone, patientsWithPhone } = await import("../src/lib/patientPhoneLookup");

const totals = { clinics: 0, patients: 0, current: 0, missing: 0, stale: 0, written: 0, skipped: 0, ready: 0, wrong: 0 };

for (const clinic of clinics) {
  if (!clinic.exists) {
    console.log(`${clinic.id}: no such clinic`);
    continue;
  }
  const name = String(clinic.data()?.name || "").trim() || "(no name)";
  // Only the phone fields and the two index fields are fetched: nothing else is needed or looked at.
  const snap = await clinic.ref
    .collection("patients")
    .select(...PATIENT_PHONE_FIELDS, "phoneKeys", "phoneKeysV")
    .get();

  let current = 0;
  let missing = 0;
  let stale = 0;
  let noPhone = 0;
  let otherShape = 0;
  const perKey = new Map<string, number>();
  const todo: Array<{
    ref: FirebaseFirestore.DocumentReference;
    fields: { phoneKeys: string[]; phoneKeysV: number };
    readAt: FirebaseFirestore.Timestamp;
  }> = [];

  for (const doc of snap.docs) {
    const data = (doc.data() || {}) as Record<string, unknown>;
    const want = phoneIndexFields(data);
    if (want.phoneKeys.length === 0) noPhone += 1;
    for (const k of want.phoneKeys) perKey.set(k, (perKey.get(k) || 0) + 1);
    // Saved in a shape the old `phone == +digits` shortcut could not find: these are the patients
    // the full read existed for.
    if (want.phoneKeys.length > 0 && !(typeof data.phone === "string" && /^\+\d+$/.test(data.phone))) otherShape += 1;

    if (phoneKeysCurrent(data)) {
      current += 1;
      continue;
    }
    if (data.phoneKeys === undefined && data.phoneKeysV === undefined) missing += 1;
    else stale += 1;
    todo.push({ ref: doc.ref, fields: want, readAt: doc.updateTime });
  }

  // Each file is written only if nobody saved it since it was read here: a receptionist changing a
  // number while this runs keeps her change (and its keys), and that file is counted as skipped.
  let written = 0;
  let skipped = 0;
  if (APPLY && todo.length) {
    const writer = db.bulkWriter();
    writer.onWriteError(() => false);
    for (const t of todo) {
      writer
        .update(t.ref, t.fields, { lastUpdateTime: t.readAt })
        .then(() => {
          written += 1;
        })
        .catch(() => {
          skipped += 1;
        });
    }
    await writer.close();
  }

  const shared = [...perKey.values()].filter((n) => n > 1).length;
  const ready = snap.size === current + written;
  totals.skipped += skipped;
  totals.clinics += 1;
  totals.patients += snap.size;
  totals.current += current;
  totals.missing += missing;
  totals.stale += stale;
  totals.written += written;
  if (ready) totals.ready += 1;

  console.log(
    `${clinic.id}  ${name}\n` +
      `   patients ${snap.size} | already stamped ${current} | no keys yet ${missing} | stale keys ${stale}` +
      ` | ${APPLY ? `written ${written}${skipped ? `, skipped ${skipped} (saved by someone meanwhile: run again)` : ""}` : `would write ${todo.length}`}\n` +
      `   no phone at all ${noPhone} | saved in a shape the old shortcut missed ${otherShape} | numbers shared by 2+ files ${shared}\n` +
      `   index ready (bot stops reading the whole list): ${ready ? "YES" : "no"}`,
  );

  // --verify: ask the real index about this clinic's numbers and compare each answer with what the
  // old read of the whole list gives for the same number. Reads only.
  if (VERIFY && ready && perKey.size) {
    const files = snap.docs.map((d) => ({ id: d.id, data: (d.data() || {}) as Record<string, unknown> }));
    const oldWay = {
      byKey: async () => [],
      counts: async () => ({ all: 1, keyed: 0 }), // never "ready": always the full read
      byPhone: async (value: string, limit: number) => files.filter((f) => f.data.phone === value).slice(0, limit),
      scan: async () => files.slice(0, 3000),
    };
    // The real store, minus its one write: a check must never repair anything.
    const live = { ...firestorePatientStore(clinic.id), stamp: undefined };
    const keys = [...perKey.keys()].filter((k) => k.length >= 7);
    const step = Math.max(1, Math.ceil(keys.length / VERIFY_MAX));
    let checked = 0;
    let viaIndex = 0;
    const wrong: string[] = [];
    for (let i = 0; i < keys.length; i += step) {
      // How WhatsApp names an Egyptian mobile: 20 + 1 + the last nine digits.
      const sender = `201${keys[i]}`;
      const [was, now, wasMain, nowMain] = await Promise.all([
        patientsWithPhone(oldWay, sender),
        patientsWithPhone(live, sender),
        patientWithMainPhone(oldWay, sender),
        patientWithMainPhone(live, sender),
      ]);
      checked += 1;
      if (now.via === "index") viaIndex += 1;
      const a = was.patients.map((p) => p.id).join(",");
      const b = now.patients.map((p) => p.id).join(",");
      if (a !== b || (wasMain?.id ?? "") !== (nowMain?.id ?? "")) wrong.push(`${sender}: full read [${a}] main ${wasMain?.id ?? "-"} | index [${b}] main ${nowMain?.id ?? "-"}`);
    }
    console.log(
      `   verify: ${checked} of ${keys.length} numbers asked, ${viaIndex} answered from the index, ` +
        `${wrong.length ? `${wrong.length} DIFFERENT from the full read:` : "all identical to the full read"}`,
    );
    for (const line of wrong.slice(0, 20)) console.log(`      ${line}`);
    totals.wrong += wrong.length;
  }
}

console.log(
  `\n${totals.clinics} clinics, ${totals.patients} patient files (keys version ${PHONE_KEYS_VERSION}): ` +
    `${totals.current} already stamped, ${totals.missing} with no keys, ${totals.stale} stale, ` +
    `${APPLY ? `${totals.written} written, ${totals.skipped} skipped` : `${totals.missing + totals.stale} would be written`}. ` +
    `Index ready in ${totals.ready} of ${totals.clinics} clinics.` +
    (VERIFY ? ` Verify: ${totals.wrong} numbers answered differently by the index.` : "") +
    (APPLY ? "" : "\n(dry run: nothing was written; add --apply to write)"),
);
process.exit(totals.wrong ? 1 : 0);
