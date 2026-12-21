/**
 * Phone alerts (part 8): where a tap on an alert lands, the Android channels, and when the phone's
 * token is sent to the website. Run: npx tsx tests/staffApp/push.test.mts
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import { CHANNELS, DEFAULT_CHANNEL, alertTarget, alertsBlockedLine, channelRows, needsRegister, REGISTER_EVERY_MS } from "../../apps/staff/src/logic/push";

// --- where a tap lands -------------------------------------------------------------------------
// An arrival, a booking change, a note line, the morning brief: Today, in the clinic that sent it.
assert.deepEqual(alertTarget({ screen: "day", appointmentId: "a1", patientId: "p1", url: "/appointments?clinic=c-one", event: "patientArrived", channel: "alpha_arrivals" }), { clinicId: "c-one", pathname: "/", params: {} });
// A lab alert: the case itself.
assert.deepEqual(alertTarget({ screen: "lab", labCaseId: "lc1", patientId: "p1", url: "/lab?clinic=c-one" }), { clinicId: "c-one", pathname: "/lab-order", params: { patientId: "p1", caseId: "lc1" } });
// A lab alert that does not say which case: "My lab cases" on Me.
assert.deepEqual(alertTarget({ screen: "lab", labCaseId: "lc1", url: "/lab?clinic=c-one" }), { clinicId: "c-one", pathname: "/me", params: {} });
// A follow-up note that is due: Me, with that note open.
assert.deepEqual(alertTarget({ screen: "calls", noteId: "req_ab-12", patientId: "p1", url: "/notes?id=req_ab-12&clinic=c-two" }), { clinicId: "c-two", pathname: "/me", params: { note: "req_ab-12" } });
assert.deepEqual(alertTarget({ screen: "calls" }), { clinicId: "", pathname: "/me", params: {} });
// A clock-in reminder: Me (the clock card is at the top).
assert.deepEqual(alertTarget({ screen: "me", url: "/attendance?clinic=c-one" }), { clinicId: "c-one", pathname: "/me", params: {} });
// A discount answer: the patient's file.
assert.deepEqual(alertTarget({ screen: "discount", requestId: "r1", patientId: "p9", url: "/patients/p9?clinic=c-one" }), { clinicId: "c-one", pathname: "/patient/[id]", params: { id: "p9" } });
assert.deepEqual(alertTarget({ screen: "discount", requestId: "r1" }), { clinicId: "", pathname: "/", params: {} });
// A desk alert (a dentist who is also an admin gets them): the app has no such page, so Today.
assert.deepEqual(alertTarget({ screen: "chats", url: "/chats?clinic=c-one" }), { clinicId: "c-one", pathname: "/", params: {} });
assert.deepEqual(alertTarget({}), { clinicId: "", pathname: "/", params: {} });
assert.deepEqual(alertTarget(null), { clinicId: "", pathname: "/", params: {} });
// `clinicId` given outright wins over the link.
assert.equal(alertTarget({ screen: "day", clinicId: "c-two", url: "/appointments?clinic=c-one" }).clinicId, "c-two");
// What arrives is not trusted: an id is letters, digits, "_" and "-" only, or it is no id at all.
assert.deepEqual(alertTarget({ screen: "lab", labCaseId: "a/b", patientId: "p1" }), { clinicId: "", pathname: "/me", params: {} });
assert.deepEqual(alertTarget({ screen: "discount", patientId: "../x" }), { clinicId: "", pathname: "/", params: {} });
assert.equal(alertTarget({ screen: "day", url: "/appointments?clinic=c%2F..%2Fx" }).clinicId, "");
assert.equal(alertTarget({ screen: "day", url: 7 }).clinicId, "");
assert.deepEqual(alertTarget({ screen: "calls", noteId: "x".repeat(200) }).params, {});

// --- channels ----------------------------------------------------------------------------------
// Every channel the website names when it sends must exist on the phone, or Android files the
// alert under its catch-all with the wrong sound.
const ROOT = path.resolve(import.meta.dirname, "../..");
const named = new Set<string>();
const walk = (dir: string) => {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else if (/\.(ts|tsx|js)$/.test(name)) for (const m of readFileSync(full, "utf8").matchAll(/channel:\s*"(alpha_[a-z_]+)"/g)) named.add(m[1]);
  }
};
walk(path.join(ROOT, "src"));
walk(path.join(ROOT, "functions"));
assert.ok(named.size >= 5, "the website's channel names were found");
const ids = CHANNELS.map((c) => c.id);
for (const id of named) assert.ok(ids.includes(id), `channel ${id} is missing on the phone`);
assert.equal(new Set(ids).size, ids.length, "no channel twice");
assert.ok(ids.includes(DEFAULT_CHANNEL), "the catch-all channel exists");
assert.ok(!named.has(DEFAULT_CHANNEL), "the catch-all is the phone's own");
// A patient in the chair's doorway is the one that must make a sound over everything else.
assert.equal(CHANNELS.find((c) => c.id === "alpha_arrivals")!.loud, true);
assert.deepEqual(channelRows("en").find((c) => c.id === "alpha_arrivals"), { id: "alpha_arrivals", name: "Patient arrived", loud: true });
assert.equal(channelRows("ar").find((c) => c.id === "alpha_arrivals")!.name, "المريض وصل");
for (const c of [...channelRows("en"), ...channelRows("ar")]) assert.ok(c.name.trim().length > 0);

// --- sending the phone's token to the website -----------------------------------------------------
const NOW = 1_800_000_000_000;
assert.equal(needsRegister("u1", "tok", null, NOW), true, "never sent");
assert.equal(needsRegister("u1", "tok", { uid: "u1", token: "tok", atMs: NOW - 1000 }, NOW), false, "sent a moment ago");
assert.equal(needsRegister("u1", "tok2", { uid: "u1", token: "tok", atMs: NOW - 1000 }, NOW), true, "the phone got a new token");
assert.equal(needsRegister("u2", "tok", { uid: "u1", token: "tok", atMs: NOW - 1000 }, NOW), true, "another person signed in on this phone");
assert.equal(needsRegister("u1", "tok", { uid: "u1", token: "tok", atMs: NOW - REGISTER_EVERY_MS - 1 }, NOW), true, "sent long ago: the website may have dropped it");
assert.equal(needsRegister("", "tok", null, NOW), false);
assert.equal(needsRegister("u1", "", null, NOW), false);

// --- the line on Me when the phone itself blocks alerts ----------------------------------------------
assert.equal(alertsBlockedLine("granted", "en"), "");
assert.equal(alertsBlockedLine("undetermined", "en"), "");
assert.equal(alertsBlockedLine("denied", "en"), "Alerts are switched off for this app in the phone's settings.");
assert.equal(alertsBlockedLine("denied", "ar"), "التنبيهات مقفولة للتطبيق ده من إعدادات الموبايل.");

console.log("staff app push: ok");
