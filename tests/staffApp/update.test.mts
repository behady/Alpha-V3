/** The "new version" bar's decision (apps/staff/src/logic/update.ts). */
import assert from "node:assert/strict";

import { downloadPage, LATER_MS, newerBuild, putOff } from "../../apps/staff/src/logic/update.ts";

const file = { dentist: { code: 14 }, desk: { code: 25 } };
assert.equal(newerBuild(file, "dentist", "13"), 14, "a newer build is out");
assert.equal(newerBuild(file, "dentist", "14"), 0, "this is the newest");
assert.equal(newerBuild(file, "dentist", "15"), 0, "a newer build than the site knows is not 'behind'");
assert.equal(newerBuild(file, "desk", 13), 25, "each app reads its own number");
assert.equal(newerBuild(file, "dentist", null), 0, "a build that does not know its number stays quiet");
for (const broken of [null, "x", [], {}, { dentist: null }, { dentist: { code: "new" } }, { dentist: { code: -3 } }, { dentist: { code: 14.5 } }])
  assert.equal(newerBuild(broken, "dentist", "13"), 0, `a broken file stays quiet: ${JSON.stringify(broken)}`);

const now = 1_800_000_000_000;
const later = { code: 14, until: now + LATER_MS };
assert.equal(putOff(later, 14, now), true, "Later holds");
assert.equal(putOff(later, 14, now + LATER_MS), false, "for one day");
assert.equal(putOff(later, 15, now), false, "an even newer build asks again");
assert.equal(putOff({ code: 14, until: now + 400 * LATER_MS }, 14, now), false, "a phone whose clock was wrong is not muted for a year");
assert.equal(putOff(null, 14, now), false);

assert.equal(downloadPage("dentist", "ar"), "https://home.alphadental.app/download#dentist");
assert.equal(downloadPage("desk", "en"), "https://home.alphadental.app/en/download#desk");
console.log("ok: app update");
