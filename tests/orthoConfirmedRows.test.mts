import assert from "node:assert/strict";
import { NOT_LOADED, readConfirmed, takeSnapshot, type ConfirmedRows } from "../src/lib/ortho/confirmedRows.ts";

const start: ConfirmedRows<number> = NOT_LOADED;

// Before the server answers: an empty or half-known list is "still loading", never "nothing paid".
let s = takeSnapshot(start, "p1", [], true);
assert.equal(readConfirmed(s, "p1").rows, null);
s = takeSnapshot(s, "p1", [1500], true);
assert.equal(readConfirmed(s, "p1").rows, null);

// The server's answer is shown, and a patient who truly paid nothing is an empty list, not null.
s = takeSnapshot(s, "p1", [6000, 1500, 1500], false);
assert.deepEqual(readConfirmed(s, "p1").rows, [6000, 1500, 1500]);
assert.deepEqual(readConfirmed(takeSnapshot(start, "p1", [], false), "p1").rows, []);

// Once confirmed, later changes are taken even while the line is down.
s = takeSnapshot(s, "p1", [6000, 1500, 1500, 1500], true);
assert.equal(readConfirmed(s, "p1").rows?.length, 4);

// Another patient never sees this one's money, and starts from "loading" again.
assert.equal(readConfirmed(s, "p2").rows, null);
s = takeSnapshot(s, "p2", [], true);
assert.equal(readConfirmed(s, "p2").rows, null);

// A failed read clears when the server answers.
const failed: ConfirmedRows<number> = { key: "p1", rows: null, failed: true };
assert.equal(readConfirmed(failed, "p1").failed, true);
assert.equal(readConfirmed(takeSnapshot(failed, "p1", [10], false), "p1").failed, false);

console.log("orthoConfirmedRows: all passed");
