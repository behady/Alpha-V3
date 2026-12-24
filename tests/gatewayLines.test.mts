/** Who is on our WhatsApp server, until when, and the owner's word at ten numbers (owner, 2026-12-24). */
import assert from "node:assert/strict";
import { gatewayRows, lineEnd, ROOM_ALERT_AT, takesRoom } from "../src/lib/gatewayLines";
import { planRoom, stateFromDoc } from "../src/lib/gatewayWatch";
import { tierChangeUpdate } from "../src/components/superadmin/clinicMath";
import type { GatewayInstanceStatus } from "../src/lib/waGateway";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 24, 12);
const line = (p: Partial<GatewayInstanceStatus>): GatewayInstanceStatus => ({
  instanceId: "clinic_A", label: "A", state: "open", phone: "201000000000", connectedAt: NOW - DAY,
  firstConnectedAt: NOW - 20 * DAY, qrAt: null, lastError: null, webhookUrl: "", qr: null, ...p,
});

// A number takes room while its phone is linked, also in the minute it reconnects.
assert.equal(takesRoom(line({})), true);
assert.equal(takesRoom(line({ state: "connecting" })), true);
assert.equal(takesRoom(line({ state: "closed" })), true);
for (const state of ["logged_out", "qr", "qr_expired"] as const) assert.equal(takesRoom(line({ state })), false, state);
assert.equal(takesRoom(line({ state: "connecting", phone: null, firstConnectedAt: null })), false, "never linked");

// When it will be disconnected.
const paid = { subscriptionTier: "Pro", status: "Active" };
assert.deepEqual(lineEnd({ ...paid, expiresAt: new Date(NOW + 9 * DAY) }, null, NOW), { at: NOW + 9 * DAY, why: "plan" });
assert.deepEqual(lineEnd(paid, null, NOW), { at: null, why: "none" });
assert.deepEqual(lineEnd({ ...paid, expiresAt: "2026-01-01" }, null, NOW), { at: null, why: "none" }, "text is not a date, as in the rules: a typo never cuts a clinic off");
assert.deepEqual(lineEnd({ ...paid, status: "Expired" }, null, NOW), { at: NOW, why: "plan" });
assert.deepEqual(lineEnd({ ...paid, status: "Suspended" }, null, NOW), { at: null, why: "none" }, "suspended by hand is not an expired plan");
const free = { subscriptionTier: "Free", status: "Active" };
assert.deepEqual(lineEnd(free, { whatsappLinkedAt: NOW - 10 * DAY }, NOW), { at: NOW + 20 * DAY, why: "free" });
assert.deepEqual(lineEnd(free, { whatsappLinkedAt: NOW - DAY, reminders: 50, botReplies: 100 }, NOW), { at: NOW, why: "free" }, "both gifts used: now");

// The list: soonest end first, no end last, unlinked ones left out.
const rows = gatewayRows(
  [line({ instanceId: "platform_alerts" }), line({ instanceId: "clinic_A" }), line({ instanceId: "clinic_B", state: "closed" }), line({ instanceId: "clinic_C", state: "qr" })],
  new Map([
    ["A", { clinic: { name: "Clinic A", ...paid, expiresAt: new Date(NOW + 9 * DAY) }, usage: null }],
    ["B", { clinic: { name: "Clinic B", ...free }, usage: { whatsappLinkedAt: NOW - 28 * DAY } }],
  ]),
  NOW,
);
assert.deepEqual(rows.map((r) => [r.name, r.plan, r.connected, r.since, r.endsAt]), [
  ["Clinic B", "Free", false, NOW - 20 * DAY, NOW + 2 * DAY],
  ["Clinic A", "Pro (old)", true, NOW - 20 * DAY, NOW + 9 * DAY],
  ["Alpha alerts line", "", true, NOW - 20 * DAY, null],
]);

// Ten numbers: told once, and again only after the count has dropped below ten.
const many = (n: number) => Array.from({ length: n }, (_, i) => line({ instanceId: `clinic_${i}` }));
assert.equal(ROOM_ALERT_AT, 10);
assert.equal(planRoom(many(9), false).message, null);
const at10 = planRoom(many(10), false);
assert.ok(at10.message?.text.includes("10") && at10.told);
assert.equal(planRoom(many(11), true).message, null, "not every five minutes");
assert.equal(planRoom(many(9), true).told, false);
const restarting = many(10).map((l) => ({ ...l, state: "connecting" as const }));
assert.deepEqual(planRoom(restarting, true), { message: null, told: true }, "a server restart is not a new tenth number");
assert.equal(stateFromDoc({ roomTold: true }).roomTold, true);
assert.equal(stateFromDoc({}).roomTold, false);

// Free has no end date: a finished trial moved to Free by hand must not stay locked.
const clinic = { id: "x", ...paid, expiresAt: new Date(NOW - DAY) } as never;
assert.equal(tierChangeUpdate(clinic, "Free").expiresAt, null);
assert.ok(!("expiresAt" in tierChangeUpdate(clinic, "Pro")));
console.log("gatewayLines: ok");
