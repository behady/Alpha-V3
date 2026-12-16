// What is kept on the phone for a day with no signal must survive JSON, and a time read back from it
// must mean the same instant as the Firestore Timestamp it came from.
import assert from "node:assert/strict";
import { msOf, toPlain } from "../../apps/staff/src/logic/plain";

const ts = { toMillis: () => 123, seconds: 0 };
const out = toPlain({ a: ts, b: [ts, new Date(5)], c: undefined, d: "x", e: { f: null }, g: 0, h: false });
// `seconds` rides along so the website's own time readers (noteLines.toMs) read a saved copy too.
assert.deepEqual(out, { a: { __ms: 123, seconds: 0.123 }, b: [{ __ms: 123, seconds: 0.123 }, { __ms: 5, seconds: 0.005 }], d: "x", e: { f: null }, g: 0, h: false });
assert.deepEqual(JSON.parse(JSON.stringify(out)), out);
assert.equal(msOf(ts), 123);
assert.equal(msOf({ __ms: 9 }), 9);
assert.equal(msOf(new Date(5)), 5);
assert.equal(msOf(7), 7);
assert.equal(msOf({ seconds: 2, nanoseconds: 500_000_000 }), 2500);
for (const n of [null, undefined, "x", {}, NaN, { __ms: "1" }]) assert.equal(msOf(n), null);
console.log("staff app plain: ok");
