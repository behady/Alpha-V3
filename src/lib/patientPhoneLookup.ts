/**
 * Who has this phone number: one indexed query instead of reading every patient file.
 *
 * The WhatsApp bot asks this on every message. Numbers are saved in many shapes (`0101…`,
 * `+20 101…`, Arabic digits) and under ten field names, so an equality query on `phone` finds only
 * one spelling, and the answer used to come from reading up to 3,000 patient files per reply.
 *
 * Now every patient file carries `phoneKeys` (lib/patientPhone.ts `phoneIndexFields`): the match
 * key of each phone field. `array-contains` on it returns the same patients in one read.
 *
 * The safety rule: the index is trusted only when EVERY patient file in the clinic carries the
 * current stamp (two cheap count queries, a handful of reads). A clinic not yet backfilled, a
 * restored backup, or a patient saved by something that does not write the keys, all make the
 * counts differ, and the lookup falls back to the old full read. A known patient is never treated
 * as a stranger because a file was missing its keys; the cost is only that this one reply is as
 * slow and expensive as it used to be. A few stragglers are tagged on the spot (`repairStragglers`);
 * a whole untagged clinic waits for `scripts/backfill-phone-keys.mts`.
 *
 * Hits are re-checked against the file's real phone fields, so a key left behind by an old number
 * cannot name the wrong person. And the old `phone == +digits` query still runs beside the index:
 * a file it finds that the index did not is proof the keys are behind, and the full read answers.
 *
 * Pure over `PatientPhoneStore`, so tests run it on an in-memory list (tests/patientPhoneLookup.test.mts).
 */
import { adminClinicCollection } from "@/lib/adminClinicDb";
import {
  PHONE_KEYS_VERSION,
  phoneIndexFields,
  phoneKeysCurrent,
  phoneKeysOf,
  phoneMatchKey,
  pickPatientPhone,
} from "@/lib/patientPhone";

/** `updateTime` is Firestore's own last-write stamp, carried only so a repair cannot overwrite a newer save. */
export type PatientDoc = { id: string; data: Record<string, unknown>; updateTime?: unknown };

export type PhoneKeyRepair = { id: string; fields: { phoneKeys: string[]; phoneKeysV: number }; updateTime?: unknown };

/** A key shorter than this is a fragment, not a number (same bar as samePhone). */
const MIN_KEY = 7;
/** The old scan's cap, kept for the fallback and as the ceiling on one number's matches. */
const SCAN_CAP = 3000;
/** The most files a reply will tag on its own. More than this is a backfill, and that is a person's decision. */
const REPAIR_MAX = 25;

/** The four reads a lookup can make, and the one small write. Firestore in production, a plain list in tests. */
export interface PatientPhoneStore {
  /** Patient files whose `phoneKeys` holds this key, in document-id order. */
  byKey(key: string): Promise<PatientDoc[]>;
  /** How many patient files exist, and how many carry the current `phoneKeysV` stamp. */
  counts(): Promise<{ all: number; keyed: number }>;
  /** Files whose `phone` field is exactly this text, in document-id order. */
  byPhone(value: string, limit: number): Promise<PatientDoc[]>;
  /** The old way: the first 3,000 patient files, in document-id order. */
  scan(): Promise<PatientDoc[]>;
  /**
   * Write `phoneKeys` + `phoneKeysV` (nothing else) on a few files that are missing them. A file
   * saved again since it was read is skipped, never overwritten. Optional: without it nothing is repaired.
   */
  stamp?(repairs: PhoneKeyRepair[]): Promise<void>;
}

export function firestorePatientStore(clinicId: string): PatientPhoneStore {
  const col = () => adminClinicCollection(clinicId, "patients");
  const docs = (snap: FirebaseFirestore.QuerySnapshot): PatientDoc[] =>
    snap.docs.map((d) => ({ id: d.id, data: (d.data() || {}) as Record<string, unknown>, updateTime: d.updateTime }));
  return {
    stamp: async (repairs) => {
      // One by one, not a batch: a file deleted or saved in the meantime fails alone and is left alone.
      // Always under "unchanged since it was read". A repair with no read stamp is not written at
      // all: an update given an empty precondition would CREATE a missing file (seen on the emulator).
      await Promise.allSettled(
        repairs
          .filter((r) => r.updateTime)
          .map((r) =>
            col()
              .doc(r.id)
              .update(r.fields, { lastUpdateTime: r.updateTime as FirebaseFirestore.Timestamp })
          )
      );
    },
    byKey: async (key) => docs(await col().where("phoneKeys", "array-contains", key).limit(SCAN_CAP).get()),
    counts: async () => {
      const [all, keyed] = await Promise.all([
        col().count().get(),
        col().where("phoneKeysV", "==", PHONE_KEYS_VERSION).count().get(),
      ]);
      return { all: all.data().count, keyed: keyed.data().count };
    },
    byPhone: async (value, limit) => docs(await col().where("phone", "==", value).limit(limit).get()),
    scan: async () => docs(await col().limit(SCAN_CAP).get()),
  };
}

/** The sender's number in the one spelling the old fast path asked for: `+<digits>`. */
function plusDigits(phone: string): string {
  const digits = String(phone || "").replace(/\D/g, "");
  return digits ? `+${digits}` : "";
}

/**
 * The indexed answer, or null when the index cannot be trusted right now. Null always means "do it
 * the old way". Three things make it null:
 *   - some patient file in the clinic lacks the current stamp (not backfilled, restored, or saved
 *     by something that does not write the keys);
 *   - a file is saved under exactly `+<digits>` but its keys do not hold this number: the number
 *     was changed by something that did not rewrite the keys (an old copy of the app still open in
 *     a browser during a release does exactly this);
 *   - any of the reads failed.
 */
async function indexedHits(store: PatientPhoneStore, key: string, exact: string): Promise<PatientDoc[] | null> {
  try {
    const [hits, counts, direct] = await Promise.all([
      store.byKey(key),
      store.counts(),
      exact ? store.byPhone(exact, 20) : Promise.resolve([] as PatientDoc[]),
    ]);
    if (counts.all !== counts.keyed) return null;
    const indexed = new Set(hits.map((d) => d.id));
    if (direct.some((d) => !indexed.has(d.id))) return null;
    // A key left behind by an old number is dropped here: the file's own phone fields decide,
    // exactly as the scan did.
    return hits.filter((d) => phoneKeysOf(d.data).includes(key));
  } catch {
    return null;
  }
}

/**
 * After a full read: if only a few files are behind (a patient added from a copy of the app that
 * was open before the release, a file restored from the bin), tag them now, so the next message
 * is answered from the index again without anyone having to rerun the backfill.
 *
 * Deliberately small. It acts only when the untagged files are few AND the minority, which is
 * never true of a clinic that has not been backfilled; that first pass over a whole patient list
 * stays a person's decision (scripts/backfill-phone-keys.mts). And only when the read saw every
 * file, so "few" is the truth. Never throws: a repair that fails just leaves the slow path on.
 */
async function repairStragglers(store: PatientPhoneStore, scanned: PatientDoc[]): Promise<void> {
  if (!store.stamp || scanned.length >= SCAN_CAP) return;
  const behind = scanned.filter((d) => !phoneKeysCurrent(d.data));
  if (behind.length === 0 || behind.length > REPAIR_MAX || behind.length >= scanned.length - behind.length) return;
  try {
    await store.stamp(behind.map((d) => ({ id: d.id, fields: phoneIndexFields(d.data), updateTime: d.updateTime })));
  } catch {
    /* the slow path keeps answering */
  }
}

/**
 * Everyone with this number in ANY phone field. Family shares a phone, so all of them, never just
 * the first. Files whose `phone` is exactly `+<digits>` come first, as they always did.
 *
 * Never throws: `failed` says a read went wrong, so an empty list means "unknown", not "nobody".
 */
export async function patientsWithPhone(
  store: PatientPhoneStore,
  phone: string
): Promise<{ patients: PatientDoc[]; via: "index" | "scan"; failed: boolean }> {
  const key = phoneMatchKey(phone);
  if (key.length < MIN_KEY) return { patients: [], via: "index", failed: false };
  const exact = plusDigits(phone);

  const hits = await indexedHits(store, key, exact);
  if (hits) {
    const first = exact ? hits.filter((d) => d.data.phone === exact).slice(0, 20) : [];
    const rest = hits.filter((d) => !first.includes(d));
    return { patients: [...first, ...rest], via: "index", failed: false };
  }

  let failed = false;
  const found = new Map<string, PatientDoc>();
  if (exact) {
    try {
      for (const d of await store.byPhone(exact, 20)) found.set(d.id, d);
    } catch {
      failed = true;
    }
  }
  try {
    const scanned = await store.scan();
    for (const d of scanned) if (phoneKeysOf(d.data).includes(key)) found.set(d.id, d);
    await repairStragglers(store, scanned);
  } catch {
    failed = true;
  }
  return { patients: [...found.values()], via: "scan", failed };
}

/**
 * Of several files on one number, the person whose phone it is. A relative the assistant booked
 * carries `bookedBy`; the ids are random, so without this a wife's new file could become "the
 * patient" of her husband's chat. With no such mark anywhere, the first file, as always.
 */
const owner = (docs: PatientDoc[]): PatientDoc | null => docs.find((d) => !d.data.bookedBy) ?? docs[0] ?? null;

/**
 * The ONE patient the standard reply path answers as: the file whose `phone` is exactly
 * `+<digits>`, else the first file whose main phone (`pickPatientPhone`) is this number.
 * A read that fails on the old path throws, as it always did.
 */
export async function patientWithMainPhone(store: PatientPhoneStore, phone: string): Promise<PatientDoc | null> {
  const key = phoneMatchKey(phone);
  if (key.length < MIN_KEY) return null;
  const exact = plusDigits(phone);
  const isMain = (d: PatientDoc) => phoneMatchKey(pickPatientPhone(d.data)) === key;

  const hits = await indexedHits(store, key, exact);
  if (hits) return owner(exact ? hits.filter((d) => d.data.phone === exact) : []) ?? owner(hits.filter(isMain));

  if (exact) {
    const direct = owner(await store.byPhone(exact, 20));
    if (direct) return direct;
  }
  const scanned = await store.scan();
  await repairStragglers(store, scanned);
  return owner(scanned.filter(isMain));
}
