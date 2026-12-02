/**
 * The cash voucher ("إيصال استلام نقدية"): the booklet-style slip a clinic can pick as its receipt.
 *
 *   npx tsx tests/receiptVoucher.test.mts
 *
 * Pins three things: the amount is written out in words correctly, the number can be printed the
 * way a paper booklet prints it (0001285), and a clinic that never picked the voucher prints
 * exactly what it printed before.
 */

import assert from "node:assert/strict";
import { amountInArabicWords, amountInEnglishWords } from "../src/lib/amountWords";
import { DEFAULT_RECEIPT_SETTINGS, formatReceiptNumber, normalizeReceiptSettings, receiptCounterBase } from "../src/lib/receiptSettings";
import { buildDentalReceiptSrcDoc, sampleReceiptPayload } from "../src/lib/receiptRender";

let passed = 0;
function eq<T>(a: T, b: T, msg: string) {
  assert.deepEqual(a, b, msg);
  passed++;
}
function ok(cond: unknown, msg: string) {
  assert.ok(cond, msg);
  passed++;
}

// --- 1. The amount in words ---------------------------------------------------------------------

{
  const ar = (n: number) => amountInArabicWords(n, "EGP");
  eq(ar(12500), "فقط اثنا عشر ألفاً وخمسمائة جنيه لا غير", "the amount on the clinic's own sample slip");
  eq(ar(1), "فقط واحد جنيه لا غير", "one");
  eq(ar(10), "فقط عشرة جنيه لا غير", "ten");
  eq(ar(11), "فقط أحد عشر جنيه لا غير", "eleven");
  eq(ar(21), "فقط واحد وعشرون جنيه لا غير", "units before tens");
  eq(ar(100), "فقط مائة جنيه لا غير", "one hundred");
  eq(ar(200), "فقط مائتان جنيه لا غير", "two hundred");
  eq(ar(350), "فقط ثلاثمائة وخمسون جنيه لا غير", "hundreds and tens");
  eq(ar(1000), "فقط ألف جنيه لا غير", "one thousand has no 'one'");
  eq(ar(2000), "فقط ألفان جنيه لا غير", "two thousand is the dual");
  eq(ar(3000), "فقط ثلاثة آلاف جنيه لا غير", "three to ten take the plural");
  eq(ar(4000), "فقط أربعة آلاف جنيه لا غير", "four thousand");
  eq(ar(15000), "فقط خمسة عشر ألفاً جنيه لا غير", "eleven and up take the singular");
  eq(ar(100000), "فقط مائة ألف جنيه لا غير", "a hundred thousand");
  eq(ar(200000), "فقط مائتا ألف جنيه لا غير", "two hundred drops its nun before the noun");
  eq(ar(1250000), "فقط مليون ومائتان وخمسون ألفاً جنيه لا غير", "a million and change");
  eq(ar(2500.5), "فقط ألفان وخمسمائة جنيه وخمسون قرشاً لا غير", "piastres");
  eq(ar(0), "فقط صفر جنيه لا غير", "zero");
  eq(amountInArabicWords(300, "SAR"), "فقط ثلاثمائة ريال لا غير", "another currency");
  eq(amountInEnglishWords(12500, "EGP"), "Twelve thousand five hundred pounds only", "English words");
  eq(amountInEnglishWords(21, "EGP"), "Twenty-one pounds only", "English hyphenates tens");
  eq(amountInEnglishWords(1001.25, "EGP"), "One thousand one pounds and twenty-five piastres only", "English piastres");
}

// --- 2. The number, the way a booklet prints it --------------------------------------------------

{
  const booklet = normalizeReceiptSettings({ numberPrefix: "", numberIncludesYear: false, numberDigits: 7 });
  eq(formatReceiptNumber(booklet, 1285, "2026-11-29"), "0001285", "seven digits, no prefix, no year");
  eq(normalizeReceiptSettings(null).numberDigits, 4, "the default is still four digits");
  eq(formatReceiptNumber(DEFAULT_RECEIPT_SETTINGS, 12, "2026-11-29"), "R-2026-0012", "the default number is unchanged");
  eq(formatReceiptNumber({ numberPrefix: "R-", numberIncludesYear: false }, 5, "2026-11-29"), "R-0005", "callers that pass no digit count get four");
  eq(normalizeReceiptSettings({ numberDigits: 99 }).numberDigits, 9, "the digit count is capped");
  eq(normalizeReceiptSettings({ numberDigits: 1 }).numberDigits, 4, "and never drops below four");
  eq(normalizeReceiptSettings({ template: "voucher" }).template, "voucher", "the voucher is a template a clinic can store");

  // Carrying on from a paper booklet: the start number is a floor under the counter.
  const fresh = normalizeReceiptSettings(null);
  eq(fresh.numberStartAt, 1, "a clinic that set nothing starts at 1");
  eq(receiptCounterBase(0, fresh) + 1, 1, "its first receipt is 1, as before");
  eq(receiptCounterBase(41, fresh) + 1, 42, "and its next is the stored counter plus one, as before");
  eq(receiptCounterBase(undefined, fresh) + 1, 1, "a missing counter counts from nothing");
  eq(receiptCounterBase(41, booklet) + 1, 42, "the booklet settings above set no start number");
  const from1285 = normalizeReceiptSettings({ numberStartAt: 1285 });
  eq(receiptCounterBase(41, from1285) + 1, 1285, "the booklet's next number is the next receipt");
  eq(receiptCounterBase(1285, from1285) + 1, 1286, "then it counts on");
  eq(receiptCounterBase(1300, from1285) + 1, 1301, "a start number never rewinds a counter already past it");
  eq(normalizeReceiptSettings({ numberStartAt: -5 }).numberStartAt, 1, "nonsense start numbers fall back to 1");
  eq(normalizeReceiptSettings({ numberStartAt: "abc" }).numberStartAt, 1, "so does text");
}

// --- 3. The voucher itself ----------------------------------------------------------------------

const letterhead = {
  clinicName: "DENT INN",
  clinicPhone: "01093888153",
  clinicAddress: "برج القاهرة للمبيعات - ميدان السبع عمارات - مصر الجديدة",
  leadDoctorName: "Ahmed Roshdy",
};

{
  const voucher = normalizeReceiptSettings({ template: "voucher", paper: "a5", headerNote: "B.D.S, M.D.S · Cairo University" });
  const payload = sampleReceiptPayload("payment", letterhead);
  const html = buildDentalReceiptSrcDoc(payload, voucher);

  ok(html.includes('class="r voucher"'), "the voucher layout is used");
  ok(html.includes("إيصال استلام نقدية"), "its title");
  ok(html.includes("استلمت من السيد/السادة"), "the 'received from' line");
  ok(html.includes("Ahmed Mahmoud"), "the patient's name on it");
  ok(html.includes("مبلغ وقدره") && html.includes("فقط ألف جنيه لا غير"), "the amount in words");
  ok(html.includes("وذلك عن") && html.includes("Root canal treatment"), "what the payment is for");
  ok(html.includes("ملف رقم") && html.includes("PT-1042"), "the file number");
  ok(html.includes(">فيزا<") && !html.includes(">Visa<"), "the method prints in the slip's language");
  ok(html.includes("R-2026-0042"), "the payment's own number");
  ok(html.includes("مسؤول التحصيل") && html.includes("المدير المالي"), "both signature spots");
  ok(html.includes("B.D.S, M.D.S · Cairo University"), "the header note prints as the doctor's credentials");
  ok(html.includes("ميدان السبع عمارات") && html.includes("01093888153"), "address and phone at the foot");
  ok(html.includes("A5 landscape"), "A5 prints lying down, like the booklet");
  ok(!html.includes("لا تتطلب توقيع"), "never claims no signature is needed above two signature lines");

  const onAccount = buildDentalReceiptSrcDoc({ ...payload, payment: { ...payload.payment!, charge: undefined } }, voucher);
  ok(onAccount.includes("دفعة تحت الحساب"), "a payment tied to no treatment says so");

  const hidden = buildDentalReceiptSrcDoc(payload, { ...voucher, show: { ...voucher.show, patientFileNumber: false, collectedBy: false, clinicPhone: false } });
  ok(!hidden.includes("PT-1042") && !hidden.includes("01093888153") && !hidden.includes(">Mona<"), "the content switches still apply");

  const a4 = buildDentalReceiptSrcDoc(payload, { ...voucher, paper: "a4" });
  ok(a4.includes("A4 portrait"), "on A4 the slip sits at the top of an upright sheet");

  const english = buildDentalReceiptSrcDoc(payload, { ...voucher, language: "en" });
  ok(english.includes("Received from") && english.includes("One thousand pounds only") && english.includes('dir="ltr"'), "an English voucher");
  ok(english.includes(">Visa<"), "and its method in English");
  const cash = buildDentalReceiptSrcDoc({ ...payload, payment: { ...payload.payment!, method: "" } }, voucher);
  ok(cash.includes(">كاش<"), "a payment with no method recorded prints as cash");

  const both = buildDentalReceiptSrcDoc(payload, { ...voucher, language: "both" });
  ok(both.includes("Received from") && both.includes("استلمت من السيد/السادة"), "both languages label each line, like the paper booklet");

  // A statement is a table of everything on the account — a slip cannot hold it.
  const statement = buildDentalReceiptSrcDoc(sampleReceiptPayload("statement", letterhead), voucher);
  ok(!statement.includes('class="r voucher"') && statement.includes("كشف حساب"), "the statement keeps the classic layout");
}

// --- 4. Nobody else's paper changes ---------------------------------------------------------------

{
  const payload = sampleReceiptPayload("payment", letterhead);
  for (const template of ["classic", "modern", "minimal", "thermal"] as const) {
    const html = buildDentalReceiptSrcDoc(payload, normalizeReceiptSettings({ template }));
    ok(!html.includes("voucher") && !html.includes("مبلغ وقدره"), `${template} carries nothing of the voucher`);
  }
}

console.log(`receiptVoucher: ${passed} checks passed`);
