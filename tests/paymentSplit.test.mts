/**
 * One payment, several services: the money fills the oldest ticked service first, and what the
 * server accepts as a split (lib/paymentSplit).
 *
 * Run: npx tsx tests/paymentSplit.test.mts
 */
import assert from "node:assert/strict";
import { allocationsOf, checkAllocations, MAX_SPLIT_PARTS, splitPaymentOldestFirst } from "../src/lib/paymentSplit";

let failed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed++;
    console.log(`not ok - ${name}`);
    console.error(error);
  }
}

const endoOld = { id: "endo1", date: "2026-11-02", remaining: 2000 };
const endo = { id: "endo2", date: "2026-11-10", remaining: 2000 };
const composite = { id: "comp", date: "2026-12-01", remaining: 1000 };

test("the owner's example: 5000 ticked, 4200 paid → 2000 + 2000 + 200, oldest first", () => {
  const s = splitPaymentOldestFirst([composite, endo, endoOld], 4200);
  assert.equal(s.tickedTotal, 5000);
  assert.deepEqual(s.parts, [
    { procedureId: "endo1", amount: 2000 },
    { procedureId: "endo2", amount: 2000 },
    { procedureId: "comp", amount: 200 },
  ]);
  assert.equal(s.extra, 0);
});

test("a service the money does not reach is left out", () => {
  const s = splitPaymentOldestFirst([endoOld, endo, composite], 2500);
  assert.deepEqual(s.parts.map((p) => [p.procedureId, p.amount]), [["endo1", 2000], ["endo2", 500]]);
});

test("paid exactly the ticked total: every service settled, no extra", () => {
  const s = splitPaymentOldestFirst([endoOld, endo, composite], 5000);
  assert.equal(s.parts.reduce((t, p) => t + p.amount, 0), 5000);
  assert.equal(s.extra, 0);
});

test("paid more than ticked: the rest is an unlinked part of the same payment", () => {
  const s = splitPaymentOldestFirst([endo, composite], 3500);
  assert.equal(s.extra, 500);
  assert.deepEqual(allocationsOf(s), [
    { procedureId: "endo2", amount: 2000 },
    { procedureId: "comp", amount: 1000 },
    { procedureId: null, amount: 500 },
  ]);
});

test("same date keeps the order the services were listed in", () => {
  const a = { id: "a", date: "2026-11-01", remaining: 100 };
  const b = { id: "b", date: "2026-11-01", remaining: 100 };
  assert.deepEqual(splitPaymentOldestFirst([b, a], 150).parts, [{ procedureId: "b", amount: 100 }, { procedureId: "a", amount: 50 }]);
});

test("cents: shares keep two decimals and add up to the amount", () => {
  const s = splitPaymentOldestFirst([{ id: "x", date: "2026-01-01", remaining: 100.35 }, { id: "y", date: "2026-01-02", remaining: 99.99 }], 150.5);
  assert.deepEqual(s.parts, [{ procedureId: "x", amount: 100.35 }, { procedureId: "y", amount: 50.15 }]);
});

test("nothing ticked: the whole amount is the unlinked part (a general payment)", () => {
  const s = splitPaymentOldestFirst([], 300);
  assert.deepEqual(s.parts, []);
  assert.equal(s.extra, 300);
  assert.equal(s.tickedTotal, 0);
});

test("a settled service (nothing left) takes nothing", () => {
  const s = splitPaymentOldestFirst([{ id: "paid", date: "2026-01-01", remaining: 0 }, composite], 400);
  assert.deepEqual(s.parts, [{ procedureId: "comp", amount: 400 }]);
});

test("server check: a good split passes, normalised", () => {
  const ok = checkAllocations(4200, [
    { procedureId: " endo1 ", amount: 2000 },
    { procedureId: "endo2", amount: "2000" },
    { procedureId: "comp", amount: 200 },
  ]);
  assert.ok(ok.ok);
  assert.deepEqual(ok.ok && ok.allocations.map((a) => a.procedureId), ["endo1", "endo2", "comp"]);
});

test("server check: shares must add up to the amount received", () => {
  const r = checkAllocations(4200, [{ procedureId: "a", amount: 2000 }, { procedureId: "b", amount: 2000 }]);
  assert.equal(r.ok, false);
});

test("server check: no zero or negative share, no treatment twice, one on-account part at most", () => {
  assert.equal(checkAllocations(100, [{ procedureId: "a", amount: 100 }, { procedureId: "b", amount: 0 }]).ok, false);
  assert.equal(checkAllocations(100, [{ procedureId: "a", amount: 150 }, { procedureId: "b", amount: -50 }]).ok, false);
  assert.equal(checkAllocations(200, [{ procedureId: "a", amount: 100 }, { procedureId: "a", amount: 100 }]).ok, false);
  assert.equal(checkAllocations(200, [{ procedureId: null, amount: 100 }, { amount: 100 }]).ok, false);
  assert.equal(checkAllocations(200, [{ procedureId: "a", amount: 100 }, { procedureId: null, amount: 100 }]).ok, true);
});

test("server check: an empty or oversized list is refused", () => {
  assert.equal(checkAllocations(100, []).ok, false);
  assert.equal(checkAllocations(100, "x").ok, false);
  const many = Array.from({ length: MAX_SPLIT_PARTS + 1 }, (_, i) => ({ procedureId: `p${i}`, amount: 1 }));
  assert.equal(checkAllocations(MAX_SPLIT_PARTS + 1, many).ok, false);
});

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall passed");
