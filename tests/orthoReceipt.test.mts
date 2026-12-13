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
  ok(en.includes("EGP 12,000") && en.includes("EGP 18,000") && en.includes("5 January 2027") && en.includes("EGP 2,000"), "EN: the figures and the next date print");
  ok(!en.includes("2027-01-05"), "EN: the next date prints in words, not as a raw 2027-01-05");
  ok(!en.includes("Late instalments"), "EN: no late line when nothing is late");
  ok(!en.includes("Account balance after this payment"), "EN: the normal account balance is not mixed into an ortho receipt");

  const ar = buildDentalReceiptSrcDoc(p, DEFAULT_RECEIPT_SETTINGS);
  for (const label of ["المدفوع اليوم", "إجمالي المدفوع حتى الآن", "المتبقي على التقويم", "القسط القادم"]) ok(ar.includes(label), `AR: "${label}" printed`);
  ok(ar.includes("يناير") && !ar.includes("2027-01-05"), "AR: the next date prints with the month's name");
  ok(!ar.includes("أقساط متأخرة"), "AR: no late line when nothing is late");

  // Money late as the receipt stands: one more line, in both languages and on the voucher.
  const late = { ...p, payment: { ...p.payment!, ortho: { ...orthoLines, lateAmount: 4000, lateCount: 2 } } };
  const enLate = buildDentalReceiptSrcDoc(late, normalizeReceiptSettings({ language: "en" }));
  ok(enLate.includes("Late instalments (2)") && enLate.includes("EGP 4,000"), "EN: the late line prints with its count and amount");
  const arLate = buildDentalReceiptSrcDoc(late, DEFAULT_RECEIPT_SETTINGS);
  ok(arLate.includes("أقساط متأخرة (2)"), "AR: the late line prints");
  const vLate = buildDentalReceiptSrcDoc(late, normalizeReceiptSettings({ language: "en", template: "voucher" }));
  ok(vLate.includes("Late instalments (2)") && vLate.includes("4,000"), "voucher: the late line prints as a note");
  const vOnTime = buildDentalReceiptSrcDoc(p, normalizeReceiptSettings({ language: "en", template: "voucher" }));
  ok(!vOnTime.includes("Late instalments"), "voucher: no late note when nothing is late");
  const zero = { ...p, payment: { ...p.payment!, ortho: { ...orthoLines, lateAmount: 0, lateCount: 0 } } };
  assert.equal(buildDentalReceiptSrcDoc(zero, normalizeReceiptSettings({ language: "en" })), en, "a late amount of 0 prints exactly as no late figure at all");
  passed++;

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

  // Late money as the case stood on the payment's day. A payment on 10 Feb 2027 of 1000 after the
  // first two: "b" paid January (and the last two months), February (due 5 Feb) gets 1000 of its 2000 — 1000 late.
  const laterPays = [...pays, { id: "d", date: "2027-02-10", amount: 1000, createdAtMs: 4 }];
  const onD = orthoReceiptLines(c, laterPays, [], "d")!;
  ok(onD.lateAmount === 1000 && onD.lateCount === 1, "a payment that leaves an instalment part-paid past its day carries the late figure");
  // The earlier receipt is unchanged by a later late instalment (state as of its own day).
  ok(!("lateAmount" in orthoReceiptLines(c, laterPays, [], "b")!), "an earlier on-time payment has no late figure");
}

// --- 5. The statement: byte-identical with no ortho case; its own block with one ----------------
// Owner, 2026-12-09 (overturning R13 in part): the statement shows the ortho case after the normal
// account, whose figures stay ortho-free.

{
  const { buildDentalReceiptPayloadFromLedger } = await import("../src/lib/receiptRender");
  const { fixedStatement } = await import("./fixtures/receiptStatementSample");
  const read = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const settingsFor: [string, Parameters<typeof buildDentalReceiptSrcDoc>[1]][] = [
    ["receipt-statement-before.html", DEFAULT_RECEIPT_SETTINGS],
    ["receipt-statement-before-en.html", normalizeReceiptSettings({ language: "en" })],
    ["receipt-statement-before-thermal.html", normalizeReceiptSettings({ template: "thermal" })],
  ];
  const plain = fixedStatement(buildDentalReceiptPayloadFromLedger);
  ok(plain.ortho === undefined, "a statement built without an ortho case has no ortho block");
  for (const [file, settings] of settingsFor) {
    assert.equal(buildDentalReceiptSrcDoc(plain, settings), read(file), `${file}: a statement with no ortho case prints exactly as before`);
    passed++;
  }

  const block = {
    doctorName: "Dr Ortho",
    total: 30000, totalPaid: 12000, remaining: 18000,
    nextDue: { date: "2027-01-05", amount: 2000 },
    lateAmount: 2000, lateCount: 1,
    payments: [{ date: "2026-12-09", amount: 6000 }, { date: "2026-11-05", amount: 6000 }],
  };
  const withOrtho = fixedStatement(buildDentalReceiptPayloadFromLedger, { ortho: block });
  ok(withOrtho.totalTreatment === plain.totalTreatment && withOrtho.totalPaid === plain.totalPaid && withOrtho.balance === plain.balance, "the account's own figures are unchanged by the ortho block");
  const strip = (html: string) => html.replace(/<div class="tt"><div class="box" style="background:#eff4fa[\s\S]*?<\/div><\/div>/, "");
  for (const [file, settings] of settingsFor) {
    const html = buildDentalReceiptSrcDoc(withOrtho, settings);
    assert.equal(strip(html), read(file), `${file}: with an ortho case, everything outside the ortho block is exactly as before`);
    passed++;
    ok(html.includes("border:1.5px solid #7f9cc4") && html.includes("background:#eff4fa"), `${file}: the ortho block is boxed and tinted`);
  }
  const en = buildDentalReceiptSrcDoc(withOrtho, normalizeReceiptSettings({ language: "en" }));
  ok(en.includes(">Ortho · Dr Ortho<"), "EN: the block is headed 'Ortho · Dr Ortho'");
  for (const label of ["Ortho case total", "Total paid so far", "Remaining on the ortho case", "Next instalment", "Late (1)", "Ortho payments"]) ok(en.includes(label), `EN statement: "${label}" printed`);
  ok(en.includes("EGP 30,000") && en.includes("EGP 12,000") && en.includes("EGP 18,000") && en.includes("5 January 2027") && en.includes("5 November 2026"), "EN statement: the ortho figures, the next date and the payments print");
  ok(!en.includes("2027-01-05") && !en.includes("2026-11-05"), "EN statement: ortho dates print in words, not raw");
  ok(en.indexOf("9 December 2026</span></span><span>EGP 6,000") < en.indexOf("5 November 2026"), "EN statement: ortho payments newest first");
  const ar = buildDentalReceiptSrcDoc(withOrtho, DEFAULT_RECEIPT_SETTINGS);
  for (const label of ["التقويم", "إجمالي حالة التقويم", "إجمالي المدفوع حتى الآن", "المتبقي على التقويم", "القسط القادم", "متأخر", "دفعات التقويم"]) ok(ar.includes(label), `AR statement: "${label}" printed`);

  const onTime = fixedStatement(buildDentalReceiptPayloadFromLedger, { ortho: { ...block, lateAmount: 0, lateCount: 0, payments: [] } });
  const enOnTime = buildDentalReceiptSrcDoc(onTime, normalizeReceiptSettings({ language: "en" }));
  ok(!enOnTime.includes("Late (") && !enOnTime.includes("Ortho payments"), "EN statement: no late line when nothing is late, no payments list when there are none");
  const paidUp = fixedStatement(buildDentalReceiptPayloadFromLedger, { ortho: { ...block, remaining: 0, nextDue: null, lateAmount: 0, lateCount: 0 } });
  const enPaidUp = buildDentalReceiptSrcDoc(paidUp, normalizeReceiptSettings({ language: "en" }));
  ok(strip(enPaidUp) !== enPaidUp && !enPaidUp.includes("Next instalment"), "EN statement: a paid-up case still shows its block, without a next instalment");
}

// --- 6. A NORMAL payment's receipt: one line for an ortho case still running --------------------

{
  const aside = { totalPaid: 12000, remaining: 18000, nextDue: { date: "2027-01-05", amount: 2000 } };
  const p = buildPaymentReceiptPayload({ ...base, paymentId: "n1", orthoAside: aside })!;
  assert.deepEqual(p.payment!.orthoAside, aside);
  passed++;
  ok(p.payment!.ortho === undefined, "a normal payment never takes the four ortho-payment lines");
  ok(p.balance === buildPaymentReceiptPayload({ ...base, paymentId: "n1" })!.balance, "the account balance after it is unchanged");
  const onOrtho = buildPaymentReceiptPayload({ ...base, paymentId: "o1", ortho: orthoLines, orthoAside: aside })!;
  ok(onOrtho.payment!.orthoAside === undefined, "an ortho payment never takes the extra line (it has its own four)");
  const settled = buildPaymentReceiptPayload({ ...base, paymentId: "n1", orthoAside: { ...aside, remaining: 0, nextDue: null } })!;
  ok(settled.payment!.orthoAside === undefined, "a paid-up ortho case adds no line");

  const printed = { ...p, printedAtIso: PRINTED };
  const en = buildDentalReceiptSrcDoc(printed, normalizeReceiptSettings({ language: "en" }));
  ok(en.includes("Account balance after this payment"), "EN: the account balance still prints");
  ok(en.includes("Remaining on the ortho case") && en.includes("EGP 18,000"), "EN: the ortho remaining prints beside it");
  ok(en.includes("Next instalment") && en.includes("5 January 2027") && en.includes("EGP 2,000"), "EN: and the next instalment");
  ok(!en.includes("Late instalments"), "EN: no late line when nothing is late");
  const lateAside = buildDentalReceiptSrcDoc({ ...printed, payment: { ...printed.payment!, orthoAside: { ...aside, lateAmount: 2000, lateCount: 1 } } }, normalizeReceiptSettings({ language: "en" }));
  ok(lateAside.includes("Late instalments (1)") && lateAside.indexOf("Remaining on the ortho case") < lateAside.indexOf("Late instalments (1)"), "EN: a late ortho case adds its late line after the ortho remaining");
  const lateAsideV = buildDentalReceiptSrcDoc({ ...printed, payment: { ...printed.payment!, orthoAside: { ...aside, lateAmount: 2000, lateCount: 1 } } }, normalizeReceiptSettings({ language: "en", template: "voucher" }));
  ok(lateAsideV.includes("Late instalments (1)"), "voucher: the aside's late line prints as a note");
  ok(en.indexOf("Account balance after this payment") < en.indexOf("Remaining on the ortho case"), "EN: the ortho line comes after the balance");
  ok(!en.includes("Orthodontic treatment") && !en.includes("Paid today"), "EN: it is still a normal receipt, not an ortho one");
  const ar = buildDentalReceiptSrcDoc(printed, DEFAULT_RECEIPT_SETTINGS);
  ok(ar.includes("المتبقي على التقويم") && ar.includes("القسط القادم"), "AR: the ortho line prints");
  const voucher = buildDentalReceiptSrcDoc(printed, normalizeReceiptSettings({ language: "en", template: "voucher" }));
  ok(voucher.includes("Remaining on the ortho case") && voucher.includes("Next instalment"), "voucher: the ortho line prints as a note");
  const noNext = buildDentalReceiptSrcDoc({ ...printed, payment: { ...printed.payment!, orthoAside: { ...aside, nextDue: null } } }, normalizeReceiptSettings({ language: "en" }));
  ok(noNext.includes("Remaining on the ortho case") && !noNext.includes("Next instalment"), "EN: no next instalment line when there is none");

  // The clinic's own switch: «تذكير بباقي التقويم» off hides the line on every template.
  for (const template of ["classic", "voucher", "modern", "minimal", "thermal"] as const) {
    const off = buildDentalReceiptSrcDoc(printed, normalizeReceiptSettings({ language: "en", template, show: { orthoReminder: false } }));
    ok(!off.includes("Remaining on the ortho case") && !off.includes("Next instalment"), `${template}: the switch off hides the ortho reminder`);
  }
  const offAr = buildDentalReceiptSrcDoc(printed, normalizeReceiptSettings({ template: "voucher", show: { orthoReminder: false } }));
  ok(!offAr.includes("المتبقي على التقويم"), "AR voucher: the switch off hides the ortho reminder");
  ok(normalizeReceiptSettings({}).show.orthoReminder === true, "an old settings doc keeps the reminder on");
  const orthoOff = buildDentalReceiptSrcDoc({ ...onOrtho, printedAtIso: PRINTED }, normalizeReceiptSettings({ language: "en", show: { orthoReminder: false } }));
  ok(orthoOff.includes("Orthodontic treatment"), "a braces payment keeps its own lines with the switch off");
}

// --- 7. The figures from the patient's case --------------------------------------------------

{
  const { orthoStatementBlock, orthoAsideLines } = await import("../src/lib/ortho/receiptLines");
  const summary = {
    caseId: "case1", status: "active" as const, doctorName: " Dr Ortho ", startDate: "2026-11-05",
    total: 30000, totalPaid: 12000, remaining: 18000, lateAmount: 0, lateCount: 0,
    nextDue: { date: "2027-01-05", amount: 2000 },
    payments: [{ id: "b", date: "2026-12-09", amount: 6000, createdAtMs: 2 }, { id: "a", date: "2026-11-05", amount: 6000, createdAtMs: 1 }],
    refunded: 0,
  };
  assert.deepEqual(orthoStatementBlock(summary), {
    doctorName: "Dr Ortho", total: 30000, totalPaid: 12000, remaining: 18000,
    nextDue: { date: "2027-01-05", amount: 2000 }, lateAmount: 0, lateCount: 0,
    payments: [{ date: "2026-12-09", amount: 6000 }, { date: "2026-11-05", amount: 6000 }],
  });
  passed++;
  ok(!("doctorName" in orthoStatementBlock({ ...summary, doctorName: "" })), "no doctor name: the field is left out, never undefined");
  assert.deepEqual(orthoAsideLines(summary), { totalPaid: 12000, remaining: 18000, nextDue: { date: "2027-01-05", amount: 2000 } });
  passed++;
  ok(orthoAsideLines({ ...summary, remaining: 0 }) === null, "a paid-up case gives no aside line");
  assert.deepEqual(orthoAsideLines({ ...summary, lateAmount: 2000, lateCount: 1 }), { totalPaid: 12000, remaining: 18000, nextDue: { date: "2027-01-05", amount: 2000 }, lateAmount: 2000, lateCount: 1 });
  passed++;
  ok(orthoAsideLines(null) === null, "no case gives no aside line");
}

console.log(`orthoReceipt: ${passed} checks passed`);
