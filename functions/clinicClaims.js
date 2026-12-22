/**
 * Keeps each person's sign-in token in step with users/{uid}.clinicRoles.
 *
 * About a dozen routes write clinicRoles (invites, approvals, ownership, removal, repair). Hanging
 * this on the document rather than on each route means none of them can forget it.
 *
 * The user document is read again here instead of trusting the event: events can arrive out of
 * order, and an old one must not hand back a clinic somebody has just been removed from.
 */

const admin = require("firebase-admin");
const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { getFirestore } = require("firebase-admin/firestore");
const { claimsFor, nextClaims } = require("./clinicClaimsCore");

async function stamp(uid) {
  const snap = await getFirestore(admin.app(), "default").collection("users").doc(uid).get();
  let account;
  try {
    account = await admin.auth().getUser(uid);
  } catch (e) {
    // A user document with no login behind it has no token to stamp.
    if (e && e.code === "auth/user-not-found") return;
    throw e;
  }
  const claims = nextClaims(account.customClaims, snap.exists ? snap.data() : null);
  if (claims) await admin.auth().setCustomUserClaims(uid, claims);
}

exports.syncClinicClaims = onDocumentWritten(
  { document: "users/{uid}", database: "default", timeoutSeconds: 60, maxInstances: 10 },
  async (event) => {
    const before = event.data && event.data.before.exists ? claimsFor(event.data.before.data()) : null;
    const after = event.data && event.data.after.exists ? claimsFor(event.data.after.data()) : null;
    // Most writes to a user document are a language or a last-seen stamp.
    if (before && after && JSON.stringify(before) === JSON.stringify(after)) return;

    // Retried here rather than with the platform's `retry` option: deploying that needs --force,
    // which the deploy workflow withholds because it also permits deleting functions.
    for (let attempt = 1; ; attempt++) {
      try {
        await stamp(event.params.uid);
        return;
      } catch (e) {
        if (attempt === 4) throw e;
        await new Promise((r) => setTimeout(r, attempt * 2000));
      }
    }
  },
);
