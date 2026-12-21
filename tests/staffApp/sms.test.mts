// The desk app as the clinic's SMS sender: which queued texts a phone may take, and what it writes
// back. Must match the website (src/lib/sms/outbox.ts) and the firestore rule on sms_outbox, which
// lets a clinic phone change only status, sentAt, error, attempts, claimedAt and claimedByDeviceId.
import assert from "node:assert/strict";

import * as sms from "../../apps/staff/src/logic/desk/sms";

const now = Date.parse("2026-12-21T12:00:00.000Z");
const iso = (msAgo: number) => new Date(now - msAgo).toISOString();
const ALLOWED = new Set(["status", "sentAt", "error", "attempts", "claimedAt", "claimedByDeviceId"]);

// Waiting and due → yes. Held for later → no. Out of attempts → no.
assert.equal(sms.claimable({ status: "queued", attempts: 0 }, now), true);
assert.equal(sms.claimable({ status: "queued", sendAfter: iso(-60_000) }, now), false);
assert.equal(sms.claimable({ status: "queued", sendAfter: iso(60_000) }, now), true);
assert.equal(sms.claimable({ status: "queued", attempts: 3 }, now), false);
assert.equal(sms.claimable({ status: "sent" }, now), false);
assert.equal(sms.claimable({ status: "failed" }, now), false);
// Another phone's fresh claim is left alone; an abandoned one (15 min) can be taken over.
assert.equal(sms.claimable({ status: "sending", claimedAt: iso(60_000) }, now), false);
assert.equal(sms.claimable({ status: "sending", claimedAt: iso(16 * 60_000) }, now), true);

// Writes stay inside what the rules allow.
const claim = sms.claimPatch(1, "dev1", now);
assert.deepEqual(claim, { status: "sending", claimedAt: new Date(now).toISOString(), claimedByDeviceId: "dev1", attempts: 2 });
for (const p of [claim, sms.resultPatch(true, 1, "", now), sms.resultPatch(false, 1, "x", now), sms.resultPatch(false, 3, "x", now)]) {
  for (const k of Object.keys(p)) assert.ok(ALLOWED.has(k), `field ${k} is not allowed by the rules`);
}
// A failure goes back in the queue until the third try, then shows as failed.
assert.equal(sms.resultPatch(false, 2, "x", now).status, "queued");
assert.equal(sms.resultPatch(false, 3, "x", now).status, "failed");
assert.equal(sms.resultPatch(true, 3, "", now).status, "sent");

// Words and names.
assert.match(sms.errorWords("generic"), /out of credit/);
assert.match(sms.errorWords("code_99"), /code_99/);
assert.equal(sms.phoneName("samsung", "SM-A065F"), "samsung SM-A065F");
assert.equal(sms.phoneName("Google", "Google Pixel 8"), "Google Pixel 8");
assert.equal(sms.phoneName("", ""), "Clinic phone");
assert.match(sms.lastRunWords("ar", now - 5 * 60_000, 2, 3, "", now), /اتبعت 2 من 3/);
assert.match(sms.lastRunWords("en", now, 0, 0, "", now), /nothing waiting/);

console.log("desk SMS sender: ok");
