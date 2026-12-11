/**
 * History, part 2: the watcher's triggers. One trigger per line of WATCH_TABLE
 * (functions/historyWatchCore.js), exported as the group `historyWatch`, so each deploys as
 * `historyWatch-<key>` and the whole set can be named at once: `--only functions:historyWatch`.
 *
 * Built on `onDocumentWrittenWithAuthContext`: every event says who wrote (`authType`, `authId`).
 * Writes by our own server (service_account, system) are skipped, because part 1's routes record
 * themselves. Everything else is a person on the web app or the phone app, and becomes one row of
 * `clinic_history/{clinicId}/rows`.
 *
 * MODE: historyWatchCore WATCH_MODE. While it is "observe" (the default) the triggers write NOTHING:
 * each event reads users/{authId} at most once and logs one line with no personal data,
 * {"msg":"history-watch-observe", key, authType, idKind, idLen, resolved, roleKind, server, op,
 * wouldRecord}, so what production really sends as authType / authId can be checked first.
 * Switching to "record" is a one-word change and a redeploy.
 *
 * What this file may touch in "record" mode: it READS `users/{uid}` (who wrote) and `clinics/{c}/patients/{p}` (a
 * patient's name, when the record does not carry it). It WRITES only under
 * `clinic_history/{clinicId}/`: the row, and in `watch_empty/{rowId}` a small marker for a merge
 * that left nothing to show. It never writes, updates or deletes any other document. Retries are
 * off (the default), and the handler never throws.
 */

const admin = require("firebase-admin");
const { onDocumentWrittenWithAuthContext } = require("firebase-functions/v2/firestore");
const { getFirestore, Timestamp } = require("firebase-admin/firestore");
const { WATCH_TABLE, HISTORY_ROOT, HISTORY_ROWS, handleWatchEvent, planMerge } = require("./historyWatchCore");

if (!admin.apps.length) admin.initializeApp();

/** This project's database is literally named "default" — see firebase.json. */
const db = () => getFirestore(admin.app(), "default");

const EMPTY = "watch_empty";
const CACHE_MS = 60 * 1000;
const userCache = new Map();
const patientCache = new Map();

function cached(map, key, load) {
  const hit = map.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return Promise.resolve(hit.value);
  return load().then((value) => {
    if (map.size > 2000) map.clear();
    map.set(key, { at: Date.now(), value });
    return value;
  });
}

const deps = {
  readUser: (uid) =>
    cached(userCache, uid, async () => {
      const snap = await db().collection("users").doc(uid).get();
      return snap.exists ? snap.data() || null : null;
    }),
  readPatientName: (clinicId, patientId) =>
    cached(patientCache, `${clinicId}/${patientId}`, async () => {
      const snap = await db().collection("clinics").doc(clinicId).collection("patients").doc(patientId).get();
      const name = snap.exists ? snap.get("name") : null;
      return typeof name === "string" && name.trim() ? name.trim() : null;
    }),
  mergeInto: (clinicId, rowId, decide) => {
    const base = db().collection(HISTORY_ROOT).doc(clinicId);
    const rowRef = base.collection(HISTORY_ROWS).doc(rowId);
    const emptyRef = base.collection(EMPTY).doc(rowId);
    return db().runTransaction(async (tx) => {
      const [rowSnap, emptySnap] = await Promise.all([tx.get(rowRef), tx.get(emptyRef)]);
      const plan = planMerge(rowSnap.exists ? rowSnap.data() : null, emptySnap.exists ? emptySnap.data() : null, decide);
      for (const step of plan.ops) {
        // Only ever this row or its own marker: planMerge cannot name any other document.
        const ref = step.target === "row" ? rowRef : emptyRef;
        if (step.op === "delete") tx.delete(ref);
        // `at` is when the latest merged write happened, so the row sorts by it like part 1's.
        else tx.set(ref, { ...step.data, at: Timestamp.fromMillis(Number(step.data.watch && step.data.watch.lastAt) || Date.now()) });
      }
      return plan.outcome;
    });
  },
  log: (message, extra) => console.error(message, extra || {}),
  // Observe mode's one line per event. The object carries no personal data (historyWatchCore).
  observe: (obj) => console.log(JSON.stringify({ msg: "history-watch-observe", ...obj })),
};

const triggers = {};
for (const entry of WATCH_TABLE) {
  triggers[entry.key] = onDocumentWrittenWithAuthContext(
    {
      document: entry.path,
      database: "default",
      timeoutSeconds: 60,
      // A bound on cost if something writes in a loop; one instance handles many events.
      maxInstances: 10,
    },
    async (event) => {
      await handleWatchEvent(entry, event, deps);
    },
  );
}

exports.historyWatch = triggers;
