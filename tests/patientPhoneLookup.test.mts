/**
 * Finding a patient by phone: the indexed lookup must name exactly the patients the old read of the
 * whole list named, in the same order, and must fall back to that read whenever the index cannot be
 * trusted. A known patient treated as a stranger is the failure this file exists to prevent.
 *
 * Every case runs the same patient list twice: once as it is saved today (no `phoneKeys`, so the
 * old scan answers) and once stamped (the index answers), and compares the two.
 *
 * No network, no emulator. Run: npm run test:phone-lookup
 */
import assert from "node:assert/strict";
import { PHONE_KEYS_VERSION, phoneIndexFields, phoneMatchKey } from "../src/lib/patientPhone";
import {
  patientWithMainPhone,
  patientsWithPhone,
  type PatientDoc,
  type PatientPhoneStore,
} from "../src/lib/patientPhoneLookup";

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

/** A patient list that answers the four reads the way Firestore does: document-id order, exact matches. */
type Read = "byKey" | "counts" | "byPhone" | "scan";
function memoryStore(docs: PatientDoc[], opts: { fail?: Read[]; canRepair?: boolean } = {}) {
  const sorted = docs.map((d) => ({ ...d })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const calls = { byKey: 0, counts: 0, byPhone: 0, scan: 0 };
  /** Ids the lookup tagged by itself, in the order it did. */
  const repaired: string[] = [];
  const guard = (name: Read) => {
    calls[name]++;
    if (opts.fail?.includes(name)) throw new Error(`${name} unavailable`);
  };
  const store: PatientPhoneStore = {
    async byKey(key) {
      guard("byKey");
      return sorted.filter((d) => Array.isArray(d.data.phoneKeys) && (d.data.phoneKeys as unknown[]).includes(key));
    },
    async counts() {
      guard("counts");
      return { all: sorted.length, keyed: sorted.filter((d) => d.data.phoneKeysV === PHONE_KEYS_VERSION).length };
    },
    async byPhone(value, limit) {
      guard("byPhone");
      return sorted.filter((d) => d.data.phone === value).slice(0, limit);
    },
    async scan() {
      guard("scan");
      return sorted.slice(0, 3000);
    },
  };
  if (opts.canRepair) {
    store.stamp = async (repairs) => {
      for (const r of repairs) {
        const doc = sorted.find((d) => d.id === r.id);
        if (!doc) continue;
        // Only the two index fields are ever written.
        assert.deepEqual(Object.keys(r.fields).sort(), ["phoneKeys", "phoneKeysV"]);
        doc.data = { ...doc.data, ...r.fields };
        repaired.push(r.id);
      }
    };
  }
  return { store, calls, repaired };
}

const pt = (id: string, data: Record<string, unknown>): PatientDoc => ({ id, data: { name: id, ...data } });
/** The same file as a save through the app leaves it: with its keys and the stamp. */
const stamped = (d: PatientDoc): PatientDoc => ({ id: d.id, data: { ...d.data, ...phoneIndexFields(d.data) } });
const ids = (list: PatientDoc[]) => list.map((d) => d.id);

/** Both lookups, old way then new way, on one list. Asserts the two agree and returns the answer. */
async function bothWays(docs: PatientDoc[], sender: string) {
  const old = memoryStore(docs);
  const oldAll = await patientsWithPhone(old.store, sender);
  const oldMain = await patientWithMainPhone(old.store, sender);
  assert.equal(oldAll.via, "scan", "unstamped files must be answered by the scan");

  const fresh = memoryStore(docs.map(stamped));
  const newAll = await patientsWithPhone(fresh.store, sender);
  const newMain = await patientWithMainPhone(fresh.store, sender);
  assert.equal(newAll.via, "index", "stamped files must be answered by the index");
  assert.equal(fresh.calls.scan, 0, "the index path must never read the whole list");

  assert.deepEqual(ids(newAll.patients), ids(oldAll.patients), "everyone on the number: index vs scan");
  assert.equal(newMain?.id ?? null, oldMain?.id ?? null, "the one patient: index vs scan");
  return { all: ids(newAll.patients), main: newMain?.id ?? null };
}

const SENDER = "201001234567"; // how WhatsApp names the sender: digits, no plus

await test("local, international, spaced, 00-prefixed and Arabic-digit shapes all match", async () => {
  const docs = [
    pt("a-local", { phone: "01001234567" }),
    pt("b-intl", { phone: "+201001234567" }),
    pt("c-spaced", { phone: "+20 100 123 4567" }),
    pt("d-dashes", { phone: "0100-123-4567" }),
    pt("e-00", { phone: "00201001234567" }),
    pt("f-arabic", { phone: "٠١٠٠١٢٣٤٥٦٧" }),
    pt("g-persian", { phone: "۰۱۰۰۱۲۳۴۵۶۷" }),
    pt("h-noplus", { phone: "201001234567" }),
    pt("x-other", { phone: "01119999999" }),
    pt("y-nophone", { phone: "" }),
  ];
  const { all, main } = await bothWays(docs, SENDER);
  // The file saved exactly as +<digits> leads, the rest follow in document order.
  assert.deepEqual(all, ["b-intl", "a-local", "c-spaced", "d-dashes", "e-00", "f-arabic", "g-persian", "h-noplus"]);
  assert.equal(main, "b-intl");
});

await test("a sender written in other shapes finds the same people", async () => {
  const docs = [pt("m", { phone: "01001234567" }), pt("k", { phone: "+20 100 123 4567" })];
  for (const sender of ["201001234567", "+201001234567", "01001234567", "00201001234567", "٠١٠٠١٢٣٤٥٦٧"]) {
    const { all } = await bothWays(docs, sender);
    assert.deepEqual(all, ["k", "m"], `sender ${sender}`);
  }
});

await test("a number saved only in the whatsapp field", async () => {
  const docs = [
    pt("only-wa", { phone: "", whatsapp: "01001234567" }),
    pt("other-main", { phone: "01119999999", whatsapp: "+201001234567" }),
    pt("mobile", { mobile: "0100 123 4567" }),
  ];
  const { all, main } = await bothWays(docs, SENDER);
  assert.deepEqual(all, ["mobile", "only-wa", "other-main"]);
  // The standard path answers as the first file whose MAIN number this is; a file that only lists
  // it as a second number is on the number but is not "the" patient.
  assert.equal(main, "mobile");
});

await test("two patients on one number (family) are both returned", async () => {
  const docs = [
    pt("karim", { phone: "+201001234567" }),
    pt("mona", { phone: "01001234567" }),
    pt("zeina", { phone: "+201001234567" }),
    pt("stranger", { phone: "01229998887" }),
  ];
  const { all, main } = await bothWays(docs, SENDER);
  assert.deepEqual(all, ["karim", "zeina", "mona"]);
  assert.equal(main, "karim");
});

await test("nobody on the number: a stranger, without reading the whole list", async () => {
  const docs = [pt("a", { phone: "01119999999" }), pt("b", { phone: "+201229998887" })];
  const { all, main } = await bothWays(docs, SENDER);
  assert.deepEqual(all, []);
  assert.equal(main, null);
});

await test("a fragment is never a number", async () => {
  const { store, calls } = memoryStore([pt("a", { phone: "12345" })].map(stamped));
  assert.deepEqual((await patientsWithPhone(store, "12345")).patients, []);
  assert.equal(await patientWithMainPhone(store, "12345"), null);
  assert.deepEqual(calls, { byKey: 0, counts: 0, byPhone: 0, scan: 0 });
});

await test("one patient with no keys yet: the whole clinic falls back to the scan, and she is found", async () => {
  const docs = [
    stamped(pt("a", { phone: "01119999999" })),
    stamped(pt("b", { phone: "+201229998887" })),
    pt("new-no-keys", { phone: "0100 123 4567" }), // saved by something that does not write keys
  ];
  const { store, calls } = memoryStore(docs);
  const all = await patientsWithPhone(store, SENDER);
  assert.equal(all.via, "scan");
  assert.deepEqual(ids(all.patients), ["new-no-keys"]);
  assert.equal((await patientWithMainPhone(store, SENDER))?.id, "new-no-keys");
  assert.equal(calls.scan, 2);
});

await test("a clinic that was never backfilled behaves exactly as before", async () => {
  const docs = [pt("m", { phone: "01001234567" }), pt("x", { phone: "01119999999" })];
  const { store } = memoryStore(docs);
  const all = await patientsWithPhone(store, SENDER);
  assert.equal(all.via, "scan");
  assert.deepEqual(ids(all.patients), ["m"]);
});

await test("keys stamped by an older version do not count as indexed", async () => {
  const docs = [pt("m", { phone: "01001234567", phoneKeys: ["wrong-shape"], phoneKeysV: PHONE_KEYS_VERSION - 1 })];
  const { store } = memoryStore(docs);
  const all = await patientsWithPhone(store, SENDER);
  assert.equal(all.via, "scan");
  assert.deepEqual(ids(all.patients), ["m"]);
});

await test("a key left behind by an old number does not name the wrong person", async () => {
  // Her number was changed without the keys being rewritten: the old key still points at her.
  const docs = [
    { id: "moved", data: { name: "moved", phone: "+201229998887", phoneKeys: [phoneMatchKey(SENDER)], phoneKeysV: PHONE_KEYS_VERSION } },
    stamped(pt("real", { phone: "01001234567" })),
  ];
  const { store } = memoryStore(docs);
  const all = await patientsWithPhone(store, SENDER);
  assert.equal(all.via, "index");
  assert.deepEqual(ids(all.patients), ["real"]);
  assert.equal((await patientWithMainPhone(store, SENDER))?.id, "real");
});

await test("a number changed without rewriting the keys is still found (the +digits check falls back)", async () => {
  // An old copy of the app, still open in a browser, saved the new number but not its keys.
  const docs = [
    { id: "edited", data: { name: "edited", phone: "+201001234567", phoneKeys: [phoneMatchKey("01229998887")], phoneKeysV: PHONE_KEYS_VERSION } },
    stamped(pt("other", { phone: "01119999999" })),
  ];
  const { store } = memoryStore(docs);
  const all = await patientsWithPhone(store, SENDER);
  assert.equal(all.via, "scan");
  assert.deepEqual(ids(all.patients), ["edited"]);
  assert.equal((await patientWithMainPhone(store, SENDER))?.id, "edited");
});

await test("an index read that fails falls back to the scan instead of calling her a stranger", async () => {
  const docs = [pt("m", { phone: "01001234567" }), pt("x", { phone: "01119999999" })].map(stamped);
  for (const broken of ["byKey", "counts"] as const) {
    const { store } = memoryStore(docs, { fail: [broken] });
    const all = await patientsWithPhone(store, SENDER);
    assert.equal(all.via, "scan", `${broken} down`);
    assert.equal(all.failed, false);
    assert.deepEqual(ids(all.patients), ["m"]);
    assert.equal((await patientWithMainPhone(store, SENDER))?.id, "m");
  }
});

await test("when the scan itself fails: 'unknown', not 'nobody'", async () => {
  const docs = [pt("m", { phone: "+201001234567" })];
  const { store } = memoryStore(docs, { fail: ["scan"] });
  const all = await patientsWithPhone(store, SENDER);
  assert.equal(all.failed, true);
  assert.deepEqual(ids(all.patients), ["m"]); // the +digits hit still counts
  // The standard path's old behaviour: the +digits hit answers before the scan is ever needed.
  assert.equal((await patientWithMainPhone(store, SENDER))?.id, "m");
});

await test("a few untagged files in a tagged clinic are repaired on the spot; the next message uses the index", async () => {
  const docs = [
    ...Array.from({ length: 30 }, (_, i) => stamped(pt(`old-${String(i).padStart(2, "0")}`, { phone: `+2011100000${String(i).padStart(2, "0")}` }))),
    pt("new-from-old-tab", { phone: "0100 123 4567" }), // added from a copy of the app opened before the release
    pt("restored", { phone: "01229998887" }),
  ];
  const { store, calls, repaired } = memoryStore(docs, { canRepair: true });

  const first = await patientsWithPhone(store, SENDER);
  assert.equal(first.via, "scan");
  assert.deepEqual(ids(first.patients), ["new-from-old-tab"]);
  assert.deepEqual(repaired, ["new-from-old-tab", "restored"]);

  const second = await patientsWithPhone(store, SENDER);
  assert.equal(second.via, "index");
  assert.deepEqual(ids(second.patients), ["new-from-old-tab"]);
  assert.equal(calls.scan, 1, "one full read, then never again");
});

await test("a clinic that was never backfilled is not tagged by a reply", async () => {
  const docs = Array.from({ length: 12 }, (_, i) => pt(`p${i}`, { phone: `010012345${String(i).padStart(2, "0")}` }));
  const { store, repaired } = memoryStore(docs, { canRepair: true });
  assert.equal((await patientsWithPhone(store, "01001234503")).via, "scan");
  assert.equal((await patientWithMainPhone(store, "01001234503"))?.id, "p3");
  assert.deepEqual(repaired, []);
});

await test("a clinic that is mostly untagged is left for the backfill, even with a few tagged files", async () => {
  const docs = [
    ...Array.from({ length: 10 }, (_, i) => pt(`old${i}`, { phone: `010012345${String(i).padStart(2, "0")}` })),
    ...Array.from({ length: 3 }, (_, i) => stamped(pt(`new${i}`, { phone: `011122233${String(i).padStart(2, "0")}` }))),
  ];
  const { store, repaired } = memoryStore(docs, { canRepair: true });
  await patientsWithPhone(store, SENDER);
  assert.deepEqual(repaired, []);
});

await test("more than 25 untagged files is a backfill, not a repair", async () => {
  const docs = [
    ...Array.from({ length: 100 }, (_, i) => stamped(pt(`ok${i}`, { phone: `+20111000${String(i).padStart(4, "0")}` }))),
    ...Array.from({ length: 26 }, (_, i) => pt(`behind${i}`, { phone: `+20122000${String(i).padStart(4, "0")}` })),
  ];
  const { store, repaired } = memoryStore(docs, { canRepair: true });
  await patientsWithPhone(store, SENDER);
  assert.deepEqual(repaired, []);
});

await test("a number changed without its keys is repaired after the fallback finds it", async () => {
  const docs = [
    { id: "edited", data: { name: "edited", phone: "+201001234567", phoneKeys: [phoneMatchKey("01229998887")], phoneKeysV: PHONE_KEYS_VERSION } },
    stamped(pt("a", { phone: "01119999999" })),
    stamped(pt("b", { phone: "01118888888" })),
  ];
  // The standard path never needed a full read for a +digits file, and still does not.
  const standard = memoryStore(docs, { canRepair: true });
  assert.equal((await patientWithMainPhone(standard.store, SENDER))?.id, "edited");
  assert.equal(standard.calls.scan, 0);

  const { store, repaired } = memoryStore(docs, { canRepair: true });
  const first = await patientsWithPhone(store, SENDER);
  assert.equal(first.via, "scan");
  assert.deepEqual(ids(first.patients), ["edited"]);
  assert.deepEqual(repaired, ["edited"]);
  const again = await patientsWithPhone(store, SENDER);
  assert.equal(again.via, "index");
  assert.deepEqual(ids(again.patients), ["edited"]);
});

await test("a repair that fails changes nothing about the answer", async () => {
  const docs = [stamped(pt("a", { phone: "01119999999" })), stamped(pt("b", { phone: "01118888888" })), pt("new", { phone: "01001234567" })];
  const { store } = memoryStore(docs);
  store.stamp = async () => {
    throw new Error("write refused");
  };
  const all = await patientsWithPhone(store, SENDER);
  assert.equal(all.failed, false);
  assert.deepEqual(ids(all.patients), ["new"]);
  assert.equal((await patientWithMainPhone(store, SENDER))?.id, "new");
});

await test("the keys saved on a file are exactly what the scan compared", async () => {
  const file = { phone: "01001234567", whatsapp: "+20 111 222 3334", mobile: "", telephone: "٠١٠٠١٢٣٤٥٦٧", extra: 5 };
  assert.deepEqual(phoneIndexFields(file), {
    phoneKeys: [phoneMatchKey("01001234567"), phoneMatchKey("01112223334")],
    phoneKeysV: PHONE_KEYS_VERSION,
  });
  assert.deepEqual(phoneIndexFields({ name: "no phone" }), { phoneKeys: [], phoneKeysV: PHONE_KEYS_VERSION });
  assert.deepEqual(phoneIndexFields(null), { phoneKeys: [], phoneKeysV: PHONE_KEYS_VERSION });
});

if (failures) {
  console.error(`\n${failures} failing`);
  process.exit(1);
}
console.log("\nall passing");
