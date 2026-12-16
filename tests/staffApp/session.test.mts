// Which screen the app is on. The one that matters most: a dentist removed from a clinic while the
// app is open is taken out of it at once, even though that clinic is still the one they "chose".
import assert from "node:assert/strict";
import { sessionFor } from "../../apps/staff/src/logic/session";

const dr = { staffId: "s1", name: "Dr Mona", isDentist: false, commissionPct: 0 };
const acc = [{ clinicId: "a", clinicName: "Alpha", role: "Dentist", staff: dr }];
const base = { authReady: true, uid: "u1" as string | null, userDoc: {} as Record<string, unknown> | null | undefined, access: acc as typeof acc | null, lastClinicId: null as string | null, chosenClinicId: null as string | null };

assert.deepEqual(sessionFor({ ...base, authReady: false }), { phase: "loading" });
assert.deepEqual(sessionFor({ ...base, uid: null }), { phase: "signedOut" });
assert.deepEqual(sessionFor({ ...base, userDoc: undefined }), { phase: "loading" });
assert.deepEqual(sessionFor({ ...base, access: null }), { phase: "loading" });
assert.deepEqual(sessionFor(base), { phase: "in", uid: "u1", clinicId: "a", clinicName: "Alpha", me: dr, canSwitch: false });
// A signed-in account with no profile document is nobody's dentist.
assert.deepEqual(sessionFor({ ...base, userDoc: null, access: [] }), { phase: "gate", gate: { kind: "none", role: "", clinicName: "" } });
// Membership removed while the app is open, with the old clinic still "chosen".
assert.deepEqual(sessionFor({ ...base, access: [], chosenClinicId: "a" }), { phase: "gate", gate: { kind: "none", role: "", clinicName: "" } });
assert.equal(sessionFor({ ...base, access: [{ ...acc[0], role: "Receptionist" }], chosenClinicId: "a" }).phase, "gate");

const two = [...acc, { clinicId: "b", clinicName: "Beta", role: "Dentist", staff: dr }];
const pick = sessionFor({ ...base, access: two });
assert.equal(pick.phase, "gate");
assert.equal(pick.phase === "gate" && pick.gate.kind, "pick");
assert.deepEqual(sessionFor({ ...base, access: two, chosenClinicId: "b" }), { phase: "in", uid: "u1", clinicId: "b", clinicName: "Beta", me: dr, canSwitch: true });
assert.equal(sessionFor({ ...base, access: two, chosenClinicId: "gone" }).phase, "gate");
// "Last time" marks a clinic; it never chooses it.
assert.equal(sessionFor({ ...base, access: two, lastClinicId: "b" }).phase, "gate");
// No signal on a cold start: the user document and the Team rows never answer. The last session that
// was entered stands in, so the saved day list can be shown — and only until live data answers.
const saved = { clinicId: "a", clinicName: "Alpha", me: dr, canSwitch: false };
assert.deepEqual(sessionFor({ ...base, userDoc: undefined, access: null, saved }), { phase: "in", uid: "u1", ...saved });
assert.deepEqual(sessionFor({ ...base, access: null, saved }), { phase: "in", uid: "u1", ...saved });
assert.deepEqual(sessionFor({ ...base, userDoc: undefined, access: null, saved: null }), { phase: "loading" });
// Live data wins the moment it arrives: a removed dentist is out, whatever was saved.
assert.equal(sessionFor({ ...base, access: [], saved }).phase, "gate");
// Signed out is signed out; a saved session never signs anyone in.
assert.deepEqual(sessionFor({ ...base, uid: null, saved }), { phase: "signedOut" });
assert.deepEqual(sessionFor({ ...base, authReady: false, saved }), { phase: "loading" });
console.log("staff app session: ok");
