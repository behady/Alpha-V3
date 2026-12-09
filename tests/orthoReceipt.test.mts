/**
 * The ortho receipt lines.
 *
 *   npx tsx tests/orthoReceipt.test.mts
 *
 * An ortho payment's receipt carries four more lines: paid today, total paid, remaining, next due.
 * Every other receipt must print exactly as it did before them (ruling R3): the sample payment
 * receipt is compared byte for byte with tests/fixtures/receipt-payment-before.html, rendered by
 * the code before this change.
 */

// The printed date is formatted in the machine's zone; the fixture was rendered in UTC.
process.env.TZ = "UTC";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { buildDentalReceiptSrcDoc, buildPaymentReceiptPayload, sampleReceiptPayload } = await import("../src/lib/receiptRender");
const { DEFAULT_RECEIPT_SETTINGS, normalizeReceiptSettings } = await import("../src/lib/receiptSettings");
type Tx = import("../src/lib/receiptRender").ReceiptLedgerTransaction;

let passed = 0;
function ok(cond: unknown, msg: string) {
  assert.ok(cond, msg);
  passed++;
}

const clinic = { clinicName: "Sample Clinic", clinicPhone: "+20 2 1234 5678", clinicAddress: "1 Nile St., Cairo", currency: "EGP" };
const PRINTED = "2026-12-09T10:30:00.000Z";

// --- 1. Without `ortho`, the payment receipt is byte-identical to before -----------------------

{
  const read = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const sample = sampleReceiptPayload("payment", clinic);
  // The sample's payment is dated today; the voucher prints it, so pin it to the fixture's day.
  const p = { ...sample, printedAtIso: PRINTED, payment: { ...sample.payment!, date: "2026-12-09" } };
  ok(p.payment.ortho === undefined, "a normal payment has no ortho block");
  const cases: [string, Parameters<typeof buildDentalReceiptSrcDoc>[1]][] = [
    ["receipt-payment-before.html", DEFAULT_RECEIPT_SETTINGS],
    ["receipt-payment-before-en.html", normalizeReceiptSettings({ language: "en" })],
    ["receipt-payment-before-voucher.html", normalizeReceiptSettings({ template: "voucher" })],
  ];
  for (const [file, settings] of cases) {
    assert.equal(buildDentalReceiptSrcDoc(p, settings), read(file), `${file}: the sample payment receipt prints exactly as before`);
    passed++;
  }
}

// --- 2. buildPaymentReceiptPayload fills `ortho` only for an ortho row ---------------------------

const rows: Tx[] = [
  { id: "c1", date: "2026-11-01", description: "Filling (T: 14)", type: "procedure", cost: 800, paid: 0 },
  { id: "n1", date: "2026-11-02", description: "Payment", type: "payment", cost: 0, paid: 300, method: "Cash", procedureId: "c1", receiptNumber: "R-1" },
  { id: "o1", date: "2026-12-09", description: "Ortho payment", type: "payment", cost: 0, paid: 6000, method: "Cash", procedureId: null, receiptNumber: "R-2", orthoCaseId: "case1" },
];
const base = { ...clinic, patientName: "Mona Ali", patientPhone: "0100", patientId: "pt1", transactions: rows };
const orthoLines = { totalPaid: 12000, remaining: 18000, nextDue: { date: "2027-01-05", amount: 2000 } };

{
  const p = buildPaymentReceiptPayload({ ...base, paymentId: "o1", ortho: orthoLines })!;
  ok(p.payment?.ortho, "an ortho payment carries the ortho lines it was given");
  assert.deepEqual(p.payment!.ortho, orthoLines);
  passed++;

  const plain = buildPaymentReceiptPayload({ ...base, paymentId: "n1", ortho: orthoLines })!;
  ok(plain.payment && plain.payment.ortho === undefined, "a normal payment never takes ortho lines, even when given some");

  const none = buildPaymentReceiptPayload({ ...base, paymentId: "o1" })!;
  ok(none.payment && none.payment.ortho === undefined, "an ortho payment printed without the case state has no ortho block");
}

// --- 3. The four lines print, in English and Arabic --------------------------------------------

{
  const p = { ...buildPaymentReceiptPayload({ ...base, paymentId: "o1", ortho: orthoLines })!, printedAtIso: PRINTED };
  const en = buildDentalReceiptSrcDoc(p, normalizeReceiptSettings({ language: "en" }));
  for (const label of ["Paid today", "Total paid so far", "Remaining on the ortho case", "Next instalment"]) ok(en.includes(label), `EN: "${label}" printed`);
  ok(en.includes("Orthodontic treatment"), "EN: the payment is for the ortho treatment, not 'on account'");
  ok(en.includes("EGP 12,000") && en.includes("EGP 18,000") && en.includes("2027-01-05") && en.includes("EGP 2,000"), "EN: the figures and the next date print");
  ok(!en.includes("Account balance after this payment"), "EN: the normal account balance is not mixed into an ortho receipt");

  const ar = buildDentalReceiptSrcDoc(p, DEFAULT_RECEIPT_SETTINGS);
  for (const label of ["المدفوع اليوم", "إجمالي المدفوع حتى الآن", "المتبقي على التقويم", "القسط القادم"]) ok(ar.includes(label), `AR: "${label}" printed`);

  // Paid up: no next instalment, the remaining reads "paid in full".
  const done = { ...p, payment: { ...p.payment!, ortho: { totalPaid: 30000, remaining: 0, nextDue: null } } };
  const enDone = buildDentalReceiptSrcDoc(done, normalizeReceiptSettings({ language: "en" }));
  ok(enDone.includes("Paid in full") && !enDone.includes("Next instalment"), "EN: a paid-up case prints 'Paid in full' and no next instalment");

  // The cash voucher prints them too.
  const voucher = buildDentalReceiptSrcDoc(p, normalizeReceiptSettings({ language: "en", template: "voucher" }));
  for (const label of ["Total paid so far", "Remaining on the ortho case", "Next instalment", "Orthodontic treatment"]) ok(voucher.includes(label), `voucher: "${label}" printed`);
}

// --- 4. The lines from the case: where it stood right after that payment ----------------------

{
  const { orthoReceiptLines } = await import("../src/lib/ortho/receiptLines");
  const c = {
    id: "case1", patientId: "pt1", patientName: "Mona Ali", doctorId: "d1", doctorName: "Dr Ortho",
    doctorHistory: [{ doctorId: "d1", doctorName: "Dr Ortho", from: "2026-12-05" }],
    total: 30000, downPayment: 6000, months: 12, dueDay: 5, startDate: "2026-12-05",
    openingPaid: 0, labBills: [], status: "active" as const,
  };
  const pays = [
    { id: "a", date: "2026-12-09", amount: 6000, createdAtMs: 1 },
    { id: "b", date: "2026-12-09", amount: 6000, createdAtMs: 2 },
  ];
  assert.deepEqual(orthoReceiptLines(c, pays, [], "a"), { totalPaid: 6000, remaining: 24000, nextDue: { date: "2027-01-05", amount: 2000 } });
  passed++;
  // The second 6000 pays January's own instalment first (R8), then the last two: next due is February's.
  assert.deepEqual(orthoReceiptLines(c, pays, [], "b"), { totalPaid: 12000, remaining: 18000, nextDue: { date: "2027-02-05", amount: 2000 } });
  passed++;
  ok(orthoReceiptLines(c, pays, [], "zzz") === null, "a payment that is not the case's has no lines");

  // A case later stopped: a reprint of a payment from before the stop shows the case as it stood
  // then, not "paid in full" from the write-off or the refund.
  const writtenOff = { ...c, status: "stopped" as const, stop: { date: "2027-03-01", ending: "writeOff" as const, note: "", by: "Admin" } };
  assert.deepEqual(orthoReceiptLines(writtenOff, pays, [], "b"), { totalPaid: 12000, remaining: 18000, nextDue: { date: "2027-02-05", amount: 2000 } });
  passed++;
  const refunded = { ...c, status: "stopped" as const, stop: { date: "2027-03-01", ending: "refund" as const, refundAmount: 2000, note: "", by: "Admin" } };
  const refundRows = [{ id: "r", date: "2027-03-01", amount: 2000, createdAtMs: 9 }];
  assert.deepEqual(orthoReceiptLines(refunded, pays, refundRows, "a"), { totalPaid: 6000, remaining: 24000, nextDue: { date: "2027-01-05", amount: 2000 } });
  passed++;
  // A payment taken on or after the stop (R25, money still owed on a kept-owed stop) keeps the stop.
  const keptOwed = { ...c, status: "stopped" as const, stop: { date: "2027-03-01", ending: "keepOwed" as const, note: "", by: "Admin" } };
  const late = [...pays, { id: "c", date: "2027-03-02", amount: 1000, createdAtMs: 3 }];
  const after = orthoReceiptLines(keptOwed, late, [], "c")!;
  // Kept rows are those due by 1 Mar (down, Jan, Feb — all paid); everything later is dropped.
  ok(after.totalPaid === 13000, "a payment after the stop counts every payment up to it");
  ok(after.nextDue === null, "after a kept-owed stop nothing new falls due");
}

console.log(`orthoReceipt: ${passed} checks passed`);
