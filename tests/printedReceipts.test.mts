/**
 * Printed receipts (lib/printedReceipts): what a pick covers, when it gets a new number, the money
 * on it, and which payments and services are already on a saved receipt. Made-up rows only.
 *
 * Run: npx tsx tests/printedReceipts.test.mts
 */
import assert from "node:assert/strict";
import {
  earlierReceiptsForPick,
  expandReceiptPick,
  needsNewNumber,
  paymentRowMoney,
  printedByPayment,
  printedNumbersOf,
  printedReceiptFromDoc,
  samePaymentSet,
  servicePrintStatus,
  sortReceiptsNewestFirst,
  validReceiptDate,
  type PrintedReceipt,
  type ReceiptLedgerRow,
} from "../src/lib/printedReceipts";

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

const P = "pat-sample";
const rows: ReceiptLedgerRow[] = [
  { id: "t1", type: "procedure", date: "2026-11-01", patientId: P },
  { id: "t2", type: "procedure", date: "2026-11-05", patientId: P },
  { id: "p1", type: "payment", date: "2026-11-02", paid: 300, procedureId: "t1", receiptNumber: "R-0001", patientId: P },
  // One payment split over two services and money on account: one receipt, one number.
  { id: "g1", type: "payment", date: "2026-12-10", paid: 2000, procedureId: "t1", receiptNumber: "R-0007", receiptGroupId: "G", patientId: P },
  { id: "g2", type: "payment", date: "2026-12-10", paid: 200, procedureId: "t2", receiptNumber: "R-0007", receiptGroupId: "G", patientId: P },
  { id: "g3", type: "payment", date: "2026-12-10", paid: 50.25, receiptNumber: "R-0007", receiptGroupId: "G", patientId: P },
  { id: "old", type: "payment", date: "2026-10-01", amount: 99, patientId: P },
  { id: "gone", type: "payment", date: "2026-12-11", paid: 9, status: "deleted", patientId: P },
  { id: "x1", type: "payment", date: "2026-12-11", paid: 5, patientId: "someone-else" },
];

test("one plain payment: one receipt, no new number, its own money", () => {
  const pick = expandReceiptPick(rows, ["p1"], P);
  assert.ok(pick.ok);
  assert.deepEqual(pick.paymentIds, ["p1"]);
  assert.equal(pick.receiptCount, 1);
  assert.equal(needsNewNumber(pick.receiptCount), false);
  assert.equal(pick.amount, 300);
  assert.deepEqual(pick.procedureIds, ["t1"]);
});

test("one part of a split payment ticked: the whole split payment, still ONE receipt", () => {
  const pick = expandReceiptPick(rows, ["g2"], P);
  assert.ok(pick.ok);
  assert.deepEqual([...pick.paymentIds].sort(), ["g1", "g2", "g3"]);
  assert.equal(pick.receiptCount, 1);
  assert.equal(needsNewNumber(pick.receiptCount), false);
  assert.equal(pick.amount, 2250.25);
});

test("a split payment plus another payment: two receipts, a new number, the sum of every row", () => {
  const pick = expandReceiptPick(rows, ["p1", "g1", "g1"], P);
  assert.ok(pick.ok);
  assert.equal(pick.receiptCount, 2);
  assert.equal(needsNewNumber(pick.receiptCount), true);
  assert.equal(pick.amount, 2550.25);
  assert.deepEqual(pick.paymentIds, ["p1", "g1", "g2", "g3"], "oldest first, then id");
  assert.deepEqual(pick.procedureIds, ["t1", "t2"]);
});

test("an old row's money is read from `amount` when `paid` is missing", () => {
  assert.equal(paymentRowMoney({ paid: null, amount: 99 }), 99);
  assert.equal(paymentRowMoney({ paid: 10.005, amount: 99 }), 10.01);
  const pick = expandReceiptPick(rows, ["old", "p1"], P);
  assert.ok(pick.ok && pick.amount === 399);
});

test("refused: a treatment, a deleted payment, an unknown row, another patient's payment, nothing", () => {
  assert.deepEqual(expandReceiptPick(rows, ["t1"], P), { ok: false, code: "NOT_A_PAYMENT", id: "t1" });
  assert.deepEqual(expandReceiptPick(rows, ["p1", "gone"], P), { ok: false, code: "NOT_A_PAYMENT", id: "gone" });
  assert.deepEqual(expandReceiptPick(rows, ["nope"], P), { ok: false, code: "NOT_A_PAYMENT", id: "nope" });
  assert.deepEqual(expandReceiptPick(rows, ["x1"], P), { ok: false, code: "WRONG_PATIENT", id: "x1" });
  assert.deepEqual(expandReceiptPick(rows, [], P), { ok: false, code: "EMPTY" });
  assert.deepEqual(expandReceiptPick(rows, ["  "], P), { ok: false, code: "EMPTY" });
});

test("a deleted part of a split payment is left off the receipt", () => {
  const withGone = rows.map((r) => (r.id === "g3" ? { ...r, status: "deleted" } : r));
  const pick = expandReceiptPick(withGone, ["g1"], P);
  assert.ok(pick.ok);
  assert.deepEqual(pick.paymentIds, ["g1", "g2"]);
  assert.equal(pick.amount, 2200);
});

const saved: PrintedReceipt[] = [
  { id: "r1", receiptNumber: "R-0001", mintedNew: false, date: "2026-11-02", amount: 300, paymentIds: ["p1"], procedureIds: ["t1"], patientId: P, createdAt: 1 },
  { id: "r2", receiptNumber: "R-0100", mintedNew: true, date: "2026-12-12", amount: 2300, paymentIds: ["p1", "g1", "g2", "g3"], procedureIds: ["t1", "t2"], patientId: P, createdAt: 2 },
  { id: "r3", receiptNumber: "R-0999", mintedNew: true, date: "2026-12-13", amount: 1, paymentIds: ["old"], procedureIds: [], patientId: P, status: "void", createdAt: 3 },
];

test("printed marks: each payment names the receipts it is on, oldest first; a void one does not count", () => {
  const marks = printedByPayment(saved);
  assert.deepEqual(printedNumbersOf(marks, "p1"), ["R-0001", "R-0100"]);
  assert.deepEqual(printedNumbersOf(marks, "g2"), ["R-0100"]);
  assert.deepEqual(printedNumbersOf(marks, "old"), [], "void");
  assert.deepEqual(printedNumbersOf(marks, "never"), []);
});

test("the warning names every earlier receipt a pick would print again", () => {
  const marks = printedByPayment(saved);
  assert.deepEqual(earlierReceiptsForPick(rows, ["g3"], marks, P), ["R-0100"], "a part of the split ticked: the whole split counts");
  assert.deepEqual(earlierReceiptsForPick(rows, ["p1", "old"], marks, P), ["R-0001", "R-0100"]);
  assert.deepEqual(earlierReceiptsForPick(rows, ["old"], marks, P), []);
});

test("a service is printed / partly printed / not printed from its payments", () => {
  const marks = printedByPayment([saved[0]]);
  assert.equal(servicePrintStatus("t1", rows, marks), "partly", "p1 printed, g1 not");
  assert.equal(servicePrintStatus("t2", rows, marks), "none");
  const all = printedByPayment(saved);
  assert.equal(servicePrintStatus("t1", rows, all), "printed");
  assert.equal(servicePrintStatus("t2", rows, all), "printed");
  assert.equal(servicePrintStatus("t-unpaid", rows, all), "none", "nothing paid: nothing to print");
  const deletedOnly = rows.map((r) => (r.id === "g2" ? { ...r, status: "deleted" } : r));
  assert.equal(servicePrintStatus("t2", deletedOnly, marks), "none", "a deleted payment does not count");
});

test("same set of rows, any order; newest first; dates", () => {
  assert.equal(samePaymentSet(["a", "b"], ["b", "a"]), true);
  assert.equal(samePaymentSet(["a", "b"], ["a"]), false);
  assert.equal(samePaymentSet(["a", "b"], ["a", "c"]), false);
  assert.deepEqual(sortReceiptsNewestFirst(saved).map((r) => r.id), ["r3", "r2", "r1"]);
  assert.equal(validReceiptDate("2026-12-13"), "2026-12-13");
  assert.equal(validReceiptDate("2026-02-30"), "");
  assert.equal(validReceiptDate("13/12/2026"), "");
  assert.equal(validReceiptDate(undefined), "");
});

test("a stored record reads back defensively", () => {
  const r = printedReceiptFromDoc("x", { receiptNumber: "R-1", amount: "12.345", paymentIds: ["a", 3, "b"], mintedNew: true, createdBy: { uid: "u", name: "Desk" } });
  assert.equal(r.amount, 12.35);
  assert.deepEqual(r.paymentIds, ["a", "b"]);
  assert.equal(r.status, "active");
  assert.equal(r.reprints, 0);
  assert.equal(r.createdBy?.name, "Desk");
});

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall passed");
