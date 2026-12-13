process.env.TZ = "UTC"; // the receipt prints its date in local time; pinned bytes need one zone

/**
 * The «طباعة إيصال» button beside «طباعة كشف الحساب» on a patient's Finance tab.
 *
 * Dec 2026: an owner chose the cash-voucher receipt, pressed Print statement and got the classic
 * sheet, because a statement never uses the voucher. The per-payment receipt was only behind a
 * small printer icon on each payment row. The button opens a list of the receipts.
 *
 * Dec 2026, the owner's rule: a receipt is ONE payment received — one number, one date, one
 * amount. One payment may cover several services (rows sharing a receiptGroupId, one number); it
 * is listed once and prints once with its one number.
 *
 * Dec 2026, later (the owner's final decisions): the tick-several pop-up is back. Staff tick ANY
 * receipts of one patient (a split payment is one tick) and print ONE receipt; one ticked keeps
 * its own number, two or more get a NEW number minted by the server; the date can be chosen; every
 * print is saved (lib/printedReceipts, /api/finance/receipts) and listed in the Receipts tab.
 *
 * Run: npx tsx tests/receiptPick.test.mts
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { preTickedPayments, printablePayments, receiptList } from "../src/lib/receiptPick";
import { receiptServicesShort, receiptSummaryOf, receiptWhatsAppText } from "../src/lib/receiptShare";
import {
  buildDentalReceiptSrcDoc,
  buildPaymentReceiptPayload,
  buildPaymentsReceiptPayload,
  joinReceiptList,
  receiptGroupRowIds,
  withReceiptOverrides,
  type ReceiptLedgerTransaction,
} from "../src/lib/receiptRender";
import { normalizeReceiptSettings } from "../src/lib/receiptSettings";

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

const ms = (n: number) => ({ toMillis: () => n });

test("payments come back newest first by date", () => {
  const rows = [
    { id: "p1", type: "payment" as const, date: "2026-11-02", paid: 300 },
    { id: "p3", type: "payment" as const, date: "2026-12-05", paid: 500 },
    { id: "p2", type: "payment" as const, date: "2026-11-20", paid: 200 },
  ];
  assert.deepEqual(printablePayments(rows).map((r) => r.id), ["p3", "p2", "p1"]);
});

test("same date: the later-created payment comes first", () => {
  const rows = [
    { id: "early", type: "payment" as const, date: "2026-12-01", createdAt: ms(1000) },
    { id: "late", type: "payment" as const, date: "2026-12-01", createdAt: ms(5000) },
    { id: "none", type: "payment" as const, date: "2026-12-01" },
  ];
  assert.deepEqual(printablePayments(rows).map((r) => r.id), ["late", "early", "none"]);
});

test("treatments are never offered for a receipt", () => {
  const rows = [
    { id: "t1", type: "procedure" as const, date: "2026-12-05" },
    { id: "p1", type: "payment" as const, date: "2026-12-01" },
  ];
  assert.deepEqual(printablePayments(rows).map((r) => r.id), ["p1"]);
});

test("deleted and cancelled payments are left out", () => {
  const rows = [
    { id: "gone", type: "payment" as const, date: "2026-12-05", status: "deleted" },
    { id: "void", type: "payment" as const, date: "2026-12-04", status: "cancelled" },
    { id: "ok", type: "payment" as const, date: "2026-12-03", status: "paid" },
  ];
  assert.deepEqual(printablePayments(rows).map((r) => r.id), ["ok"]);
});

test("an empty account gives an empty list, and the input is not reordered", () => {
  assert.deepEqual(printablePayments([]), []);
  const rows = [
    { id: "a", type: "payment" as const, date: "2026-01-01" },
    { id: "b", type: "payment" as const, date: "2026-02-01" },
  ];
  printablePayments(rows);
  assert.deepEqual(rows.map((r) => r.id), ["a", "b"]);
});

test("receipt list: a split payment is ONE receipt; others stand alone; newest first", () => {
  const rows = [
    { id: "t1", type: "procedure", date: "2026-11-01", description: "Endo (T: 36)" },
    { id: "t2", type: "procedure", date: "2026-11-05", description: "Composite (T: 14)" },
    { id: "old", type: "payment", date: "2026-11-02", paid: 300, procedureId: "t1" },
    { id: "g1", type: "payment", date: "2026-12-10", paid: 2000, procedureId: "t1", receiptNumber: "R-0007", receiptGroupId: "G" },
    { id: "g2", type: "payment", date: "2026-12-10", paid: 200, procedureId: "t2", receiptNumber: "R-0007", receiptGroupId: "G" },
    { id: "g3", type: "payment", date: "2026-12-10", paid: 50, procedureId: null, receiptNumber: "R-0007", receiptGroupId: "G" },
    { id: "gone", type: "payment", date: "2026-12-11", paid: 9, status: "deleted" },
  ];
  const list = receiptList(rows);
  assert.deepEqual(list.map((x) => x.key), ["G", "old"]);
  assert.equal(list[0].amount, 2250);
  assert.equal(list[0].receiptNumber, "R-0007");
  assert.equal(list[0].rows.length, 3);
  assert.equal(list[1].receiptNumber, null, "an old row with no number");
  const card = receiptSummaryOf(list[0], rows.filter((r) => r.type === "procedure"));
  assert.deepEqual(card.lines, [
    { service: "Endo", teeth: "36", amount: 2000 },
    { service: "Composite", teeth: "14", amount: 200 },
    { service: "", amount: 50 },
  ]);
  assert.equal(receiptServicesShort(card.lines, false), "Endo (36), Composite (14), On account");
  assert.equal(receiptSummaryOf(list[1], []).receiptNumber, "P-OLD", "no stored number: the fallback the paper prints");
});

test("receipt list: one row of a split deleted leaves the receipt with fewer parts", () => {
  const rows = [
    { id: "g1", type: "payment", date: "2026-12-10", paid: 100, receiptGroupId: "G", receiptNumber: "R-1" },
    { id: "g2", type: "payment", date: "2026-12-10", paid: 200, receiptGroupId: "G", receiptNumber: "R-1", status: "deleted" },
  ];
  const list = receiptList(rows);
  assert.equal(list.length, 1);
  assert.equal(list[0].amount, 100);
});

test("WhatsApp receipt text: clinic, number, date, amount and each service with its share", () => {
  const r = { paymentId: "g1", receiptNumber: "R-0007", date: "2026-12-10", amount: 2250, method: "Cash", lines: [{ service: "Endo", teeth: "36", amount: 2000 }, { service: "", amount: 250 }] };
  const en = receiptWhatsAppText(r, { clinicName: "Sample Clinic", patientName: "Sample Patient", ar: false, currencyLabel: "EGP" });
  for (const bit of ["Sample Clinic", "R-0007", "10/12/2026", "2,250 EGP", "Endo (tooth 36)", "2,000 EGP", "Payment on account", "250 EGP"]) assert.ok(en.includes(bit), bit);
  const ar = receiptWhatsAppText(r, { clinicName: "عيادة تجربة", patientName: "مريض تجربة", ar: true, currencyLabel: "ج.م" });
  for (const bit of ["عيادة تجربة", "R-0007", "١٠/١٢/٢٠٢٦", "٢,٢٥٠ ج.م", "سن 36", "دفعة تحت الحساب"]) assert.ok(ar.includes(bit), bit);
  assert.ok(!/رصيد|balance/i.test(ar + en), "no balance: it is the receipt for this payment only");
});

test("pre-ticked: every receipt dated today; else the newest alone; none for none", () => {
  const choices = [
    { id: "c", date: "2026-12-10" },
    { id: "b", date: "2026-12-10" },
    { id: "a", date: "2026-12-01" },
  ];
  assert.deepEqual(preTickedPayments(choices, "2026-12-10"), ["c", "b"]);
  assert.deepEqual(preTickedPayments(choices, "2026-12-11"), ["c"]);
  assert.deepEqual(preTickedPayments([], "2026-12-10"), []);
});

test("the Finance tab and the booking pop-up tick several receipts and print through the one helper", () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
  const src = read("../src/components/PatientFinance.tsx");
  assert.ok(src.includes("txt.printPaymentReceiptButton"), "button label key in use");
  assert.ok(src.includes("receiptList(transactions)"), "one row per receipt (a split payment is one tick)");
  assert.ok(src.includes("<PrintReceiptPicker"), "opens the tick-several pop-up");
  assert.ok(src.includes("preTickedPayments(receiptChoices, localYmd())"), "today's receipts are pre-ticked");
  assert.ok(src.includes("receiptCount: picked.length"), "how many receipts are combined decides the new number");
  const money = read("../src/components/appointments/AppointmentMoneyTab.tsx");
  assert.ok(money.includes("<PrintReceiptPicker") && money.includes("receiptList(rows)"), "the booking pop-up has the same pop-up");
  assert.ok(!/for \(const row of rows\) \{\s*const placed = await createPayment/.test(money), "collect writes one payment, not one per treatment");
  // Every print path records first: none of them calls the printer directly any more.
  for (const [name, text] of [
    ["PatientFinance", src],
    ["AppointmentMoneyTab", money],
    ["ReceiptSheet", read("../src/components/finance/ReceiptSheet.tsx")],
    ["PatientReceiptsTab", read("../src/components/finance/PatientReceiptsTab.tsx")],
  ] as const) {
    assert.ok(!/printPaymentReceipt\(|printPaymentsReceipt\(/.test(text), `${name} prints only through lib/receiptRecordClient`);
    assert.ok(text.includes("@/lib/receiptRecordClient"), `${name} uses the record-then-print helper`);
  }
});

// --- The combined receipt -----------------------------------------------------------------------

const clinic = { clinicName: "Sample Clinic", clinicPhone: "0100000000", clinicAddress: "1 Sample St", patientName: "Sample Patient", patientPhone: "0111111111", patientId: "pat1" };
const ledger: ReceiptLedgerTransaction[] = [
  { id: "t1", date: "2026-11-01", description: "Crown (T: 26)", type: "procedure", cost: 4000, paid: 0, doctorName: "Dr. Test Doctor" },
  { id: "t2", date: "2026-11-20", description: "Filling (T: 14)", type: "procedure", cost: 900, paid: 0 },
  { id: "a1", date: "2026-11-01", description: "First part", type: "payment", cost: 0, paid: 1500, method: "Cash", procedureId: "t1", receiptNumber: "R-2026-0101", addedBy: "Desk One" },
  { id: "a2", date: "2026-12-10", description: "Second part", type: "payment", cost: 0, paid: 1000, method: "Visa", procedureId: "t1", receiptNumber: "R-2026-0102", addedBy: "Desk Two" },
  { id: "a3", date: "2026-11-20", description: "Filling paid", type: "payment", cost: 0, paid: 900.5, method: "Cash", procedureId: "t2", addedBy: "Desk One" },
  { id: "a9", date: "2026-12-12", description: "Later one", type: "payment", cost: 0, paid: 300, method: "Cash" },
];
/** The sheet as read, without its markup (lists are wrapped in no-break spans). */
const textOf = (html: string) => html.replace(/<[^>]+>/g, "");
const fixed = <T extends { printedAtIso: string }>(p: T): T => ({ ...p, printedAtIso: "2026-12-10T10:00:00.000Z" });

test("combined: sum, oldest-first parts, newest date, joined number and methods", () => {
  const p = buildPaymentsReceiptPayload({ ...clinic, transactions: ledger, paymentIds: ["a2", "a1", "a3"], language: "ar" })!;
  assert.ok(p && p.payment && p.payment.parts);
  assert.equal(p.kind, "payment");
  assert.equal(p.payment.amount, 3400.5);
  assert.deepEqual(p.payment.parts.map((x) => x.ledgerId), ["a1", "a3", "a2"]);
  assert.equal(p.payment.date, "2026-12-10");
  assert.equal(p.payment.method, "Cash + Visa");
  assert.equal(p.receiptSerial, "R-2026-0101 ، P-A3 ، R-2026-0102");
  assert.equal(p.payment.collectedBy, "Desk One ، Desk Two");
  assert.equal(p.payment.charge, undefined);
  const en = buildPaymentsReceiptPayload({ ...clinic, transactions: ledger, paymentIds: ["a2", "a1"], language: "en" })!;
  assert.equal(en.receiptSerial, "R-2026-0101, R-2026-0102");
  assert.equal(joinReceiptList(["X", "Y"], "both"), "X ، Y");
});

test("combined: the balance is the one after the newest selected payment, as a single receipt says", () => {
  const p = buildPaymentsReceiptPayload({ ...clinic, transactions: ledger, paymentIds: ["a1", "a3"], language: "ar" })!;
  const single = buildPaymentReceiptPayload({ ...clinic, transactions: ledger, paymentId: "a3" })!;
  assert.equal(p.balance, single.balance);
  assert.equal(p.balance, 4900 - 1500 - 900.5);
});

test("combined: one id is the single receipt; an unknown id refuses", () => {
  const one = buildPaymentsReceiptPayload({ ...clinic, transactions: ledger, paymentIds: ["a2"] })!;
  assert.equal(one.payment?.parts, undefined);
  assert.equal(one.receiptSerial, "R-2026-0102");
  assert.equal(buildPaymentsReceiptPayload({ ...clinic, transactions: ledger, paymentIds: ["a1", "nope"] }), null);
});

test("combined: the ortho aside only when no part is ortho; never the ortho lines", () => {
  const aside = { totalPaid: 5000, remaining: 7000, nextDue: { date: "2027-01-01", amount: 1000 } };
  const p = buildPaymentsReceiptPayload({ ...clinic, transactions: ledger, paymentIds: ["a1", "a2"], orthoAside: aside })!;
  assert.deepEqual(p.payment?.orthoAside, aside);
  assert.equal(p.payment?.ortho, undefined);
  const withOrtho = [...ledger, { id: "o1", date: "2026-12-01", description: "Ortho", type: "payment", cost: 0, paid: 500, orthoCaseId: "case1" } as ReceiptLedgerTransaction];
  const q = buildPaymentsReceiptPayload({ ...clinic, transactions: withOrtho, paymentIds: ["a1", "o1"], orthoAside: aside })!;
  assert.equal(q.payment?.orthoAside, undefined);
  assert.equal(q.payment?.ortho, undefined);
});

test("combined: classic sheet has the parts table, the total and no progress block", () => {
  const p = fixed(buildPaymentsReceiptPayload({ ...clinic, transactions: ledger, paymentIds: ["a1", "a2", "a3"], language: "ar" })!);
  const html = buildDentalReceiptSrcDoc(p, normalizeReceiptSettings({ template: "classic", language: "ar" }));
  assert.ok(html.includes("الدفعات المشمولة في هذا الإيصال"), "parts heading");
  assert.ok(html.includes("إجمالي المستلم"), "total line");
  for (const d of ["First part", "Second part", "Filling paid"]) assert.ok(html.includes(d), d);
  assert.ok(html.indexOf("First part") < html.indexOf("Filling paid") && html.indexOf("Filling paid") < html.indexOf("Second part"), "oldest first");
  assert.ok(!html.includes("قيمة العلاج"), "no single-charge progress");
  assert.ok(html.includes("رصيد الحساب بعد آخر دفعة"), "balance after the last payment");
  assert.ok(textOf(html).includes("R-2026-0101 ، P-A3 ، R-2026-0102"), "joined number (wraps only between numbers)");
  const noMethod = buildDentalReceiptSrcDoc(p, normalizeReceiptSettings({ template: "classic", show: { paymentMethod: false } as never }));
  assert.ok(!noMethod.includes("Cash + Visa"), "method switch respected");
  const en = buildDentalReceiptSrcDoc(fixed(buildPaymentsReceiptPayload({ ...clinic, transactions: ledger, paymentIds: ["a1", "a2"], language: "en" })!), normalizeReceiptSettings({ template: "modern", language: "en" }));
  assert.ok(en.includes("Payments on this receipt") && en.includes("Total received"), "English labels");
});

test("combined: voucher slip carries the sum, its words, the parts and the joined methods", () => {
  const p = fixed(buildPaymentsReceiptPayload({ ...clinic, transactions: ledger, paymentIds: ["a1", "a2"], language: "ar" })!);
  const html = buildDentalReceiptSrcDoc(p, normalizeReceiptSettings({ template: "voucher", language: "ar" }));
  assert.ok(html.includes('class="r voucher"'));
  assert.ok(html.includes("فقط ألفان وخمسمائة جنيه لا غير"), "amount in words = the sum");
  const forLine = textOf(html.split("وذلك عن")[1].split("</div>")[0]);
  assert.ok(forLine.includes("Crown") && forLine.includes("26"), "the treatment and its tooth on the 'being for' line");
  assert.equal(forLine.split("Crown").length - 1, 1, "two payments for one crown name it once");
  assert.ok(!forLine.includes("First part") && !forLine.includes("ج.م"), "no payment notes or per-payment amounts there");
  assert.ok(textOf(html).includes("كاش + فيزا"), "methods joined in the slip's language");
  assert.ok(textOf(html).includes("R-2026-0101 ، R-2026-0102"), "joined number in the box");
  assert.ok(html.includes("رصيد الحساب بعد آخر دفعة"));
});

/** The «وذلك عن» line of a voucher, as text. */
const voucherFor = (p: Parameters<typeof buildDentalReceiptSrcDoc>[0], show?: Record<string, boolean>) =>
  textOf(buildDentalReceiptSrcDoc(fixed(p as never), normalizeReceiptSettings({ template: "voucher", language: "ar", ...(show ? { show: show as never } : {}) })).split("وذلك عن")[1].split("</div>")[0]);

test("combined: parts carry the linked treatment's name and tooth; unlinked parts carry neither", () => {
  const p = buildPaymentsReceiptPayload({ ...clinic, transactions: ledger, paymentIds: ["a1", "a3", "a9"], language: "ar" })!;
  const byId = Object.fromEntries(p.payment!.parts!.map((x) => [x.ledgerId, x]));
  assert.equal(byId.a1.service, "Crown");
  assert.equal(byId.a1.teeth, "26");
  assert.equal(byId.a3.service, "Filling");
  assert.equal(byId.a3.teeth, "14");
  assert.equal(byId.a9.service, undefined);
  assert.equal(byId.a9.teeth, undefined);
});

test("combined voucher: two treatments with teeth, then an unlinked payment's own words", () => {
  const line = voucherFor(buildPaymentsReceiptPayload({ ...clinic, transactions: ledger, paymentIds: ["a1", "a2", "a3", "a9"], language: "ar" })!);
  assert.ok(line.includes("Crown") && line.includes("26") && line.includes("Filling") && line.includes("14"), line);
  assert.ok(line.includes("Later one"), "unlinked: its description");
  assert.ok(line.indexOf("Crown") < line.indexOf("Filling") && line.indexOf("Filling") < line.indexOf("Later one"), "in the parts' order");
});

test("combined voucher: the teeth switch off hides the tooth", () => {
  const line = voucherFor(buildPaymentsReceiptPayload({ ...clinic, transactions: ledger, paymentIds: ["a1", "a3"], language: "ar" })!, { teeth: false });
  assert.ok(line.includes("Crown") && !line.includes("26") && !line.includes("الأسنان"), line);
});

test("combined voucher: nothing nameable says how many payments and when; never an empty line", () => {
  const bare: ReceiptLedgerTransaction[] = [
    { id: "n1", date: "2026-11-28", description: "", type: "payment", cost: 0, paid: 100, method: "Cash" },
    { id: "n2", date: "2026-12-10", description: "  ", type: "payment", cost: 0, paid: 200, method: "Cash" },
  ];
  const line = voucherFor(buildPaymentsReceiptPayload({ ...clinic, transactions: bare, paymentIds: ["n1", "n2"], language: "ar" })!);
  assert.ok(line.includes("عدد 2 دفعات") && line.includes("28/11/2026") && line.includes("10/12/2026"), line);
});

test("combined voucher: a long list names what fits and ends with «وأخرى»", () => {
  const rows: ReceiptLedgerTransaction[] = [];
  for (let i = 1; i <= 12; i++) {
    rows.push({ id: `tt${i}`, date: `2026-11-${String(i).padStart(2, "0")}`, description: `Long sample treatment number ${i} (T: ${10 + i})`, type: "procedure", cost: 1000, paid: 0 });
    rows.push({ id: `pp${i}`, date: `2026-11-${String(i).padStart(2, "0")}`, description: "", type: "payment", cost: 0, paid: 100, method: "Cash", procedureId: `tt${i}` });
  }
  const line = voucherFor(buildPaymentsReceiptPayload({ ...clinic, transactions: rows, paymentIds: rows.filter((r) => r.type === "payment").map((r) => r.id), language: "ar" })!);
  assert.ok(line.trim().endsWith("وأخرى"), line);
  assert.ok(line.includes("number 1") && !line.includes("number 12"), "the first ones named, the rest folded");
});

test("combined classic table: service and tooth lead, the payment's own note follows only when it adds something", () => {
  const p = fixed(buildPaymentsReceiptPayload({ ...clinic, transactions: ledger, paymentIds: ["a1", "a3", "a9"], language: "ar" })!);
  const text = textOf(buildDentalReceiptSrcDoc(p, normalizeReceiptSettings({ template: "classic", language: "ar" })));
  assert.ok(text.includes("Crown (الأسنان: 26)"), "service + tooth");
  assert.ok(text.includes("First part"), "the payment's own note kept small under it");
  assert.ok(text.includes("Later one"), "an unlinked part prints as before");
  const noTeeth = textOf(buildDentalReceiptSrcDoc(p, normalizeReceiptSettings({ template: "classic", language: "ar", show: { teeth: false } as never })));
  assert.ok(noTeeth.includes("Crown") && !noTeeth.includes("(الأسنان: 26)"), "teeth switch respected");
  const same: ReceiptLedgerTransaction[] = [
    { id: "s1", date: "2026-11-01", description: "Cleaning", type: "procedure", cost: 500, paid: 0 },
    { id: "s2", date: "2026-11-01", description: "Cleaning", type: "payment", cost: 0, paid: 200, method: "Cash", procedureId: "s1" },
    { id: "s3", date: "2026-11-02", description: "Cleaning", type: "payment", cost: 0, paid: 300, method: "Cash", procedureId: "s1" },
  ];
  const sameText = textOf(buildDentalReceiptSrcDoc(fixed(buildPaymentsReceiptPayload({ ...clinic, transactions: same, paymentIds: ["s2", "s3"], language: "ar" })!), normalizeReceiptSettings({ template: "classic", language: "ar" })));
  assert.equal(sameText.split("Cleaning").length - 1, 2, "a note equal to the service name is not repeated under it");
});

// --- One payment over several services (one receipt number) ----------------------------------

const split: ReceiptLedgerTransaction[] = [
  { id: "s1", date: "2026-10-01", description: "Endo (T: 36)", type: "procedure", cost: 2000, paid: 2000, doctorName: "Dr. Test Doctor" },
  { id: "s2", date: "2026-10-02", description: "Endo (T: 46)", type: "procedure", cost: 2000, paid: 2000 },
  { id: "s3", date: "2026-10-03", description: "Composite (T: 14)", type: "procedure", cost: 1000, paid: 200 },
  // Written in one transaction; ids in no particular order. Shares: 2000 + 2000 + 200 = 4200.
  { id: "zz", date: "2026-10-05", description: "Payment for Endo (T: 36)", type: "payment", cost: 0, paid: 2000, method: "Cash", procedureId: "s1", receiptNumber: "R-2026-0042", receiptGroupId: "GRP", addedBy: "Desk One" },
  { id: "aa", date: "2026-10-05", description: "Payment for Composite (T: 14)", type: "payment", cost: 0, paid: 200, method: "Cash", procedureId: "s3", receiptNumber: "R-2026-0042", receiptGroupId: "GRP", addedBy: "Desk One" },
  { id: "mm", date: "2026-10-05", description: "Payment for Endo (T: 46)", type: "payment", cost: 0, paid: 2000, method: "Cash", procedureId: "s2", receiptNumber: "R-2026-0042", receiptGroupId: "GRP", addedBy: "Desk One" },
];

test("split: any row of it finds the whole receipt; a plain payment finds itself", () => {
  assert.deepEqual(receiptGroupRowIds(split, "aa").sort(), ["aa", "mm", "zz"]);
  assert.deepEqual(receiptGroupRowIds(ledger, "a1"), ["a1"]);
  assert.deepEqual(receiptGroupRowIds(split, "s1"), [], "a treatment is not a receipt");
  const oneGone = split.map((t) => (t.id === "mm" ? { ...t, status: "deleted" } : t));
  assert.deepEqual(receiptGroupRowIds(oneGone, "zz").sort(), ["aa", "zz"], "a deleted part drops out");
});

test("split: ONE number (not a list), one date, the total, services oldest first", () => {
  const p = buildPaymentsReceiptPayload({ ...clinic, transactions: split, paymentIds: receiptGroupRowIds(split, "aa"), language: "ar" })!;
  assert.equal(p.receiptSerial, "R-2026-0042");
  assert.equal(p.payment?.grouped, true);
  assert.equal(p.payment?.amount, 4200);
  assert.equal(p.payment?.date, "2026-10-05");
  assert.equal(p.payment?.method, "Cash");
  assert.equal(p.payment?.collectedBy, "Desk One");
  assert.deepEqual(p.payment?.parts?.map((x) => [x.service, x.teeth, x.amount]), [["Endo", "36", 2000], ["Endo", "46", 2000], ["Composite", "14", 200]]);
});

test("split classic sheet: one number, 'services' wording, each service with tooth and share", () => {
  const p = fixed(buildPaymentsReceiptPayload({ ...clinic, transactions: split, paymentIds: ["zz", "aa", "mm"], language: "ar" })!);
  const html = buildDentalReceiptSrcDoc(p, normalizeReceiptSettings({ template: "classic", language: "ar" }));
  const text = textOf(html);
  assert.ok(html.includes("الخدمات المسددة بهذا الإيصال") && html.includes("عدد الخدمات"), "services wording");
  assert.ok(!html.includes("الدفعات المشمولة"), "not 'payments'");
  assert.equal(text.split("R-2026-0042").length - 1, 1, "the number printed once");
  assert.ok(text.includes("Endo (الأسنان: 36)") && text.includes("Composite (الأسنان: 14)"));
  assert.ok(!text.includes("Payment for"), "the server's row names add nothing under the service");
  assert.ok(html.includes("رصيد الحساب بعد الدفعة"), "balance after this payment");
  const en = buildDentalReceiptSrcDoc(fixed(buildPaymentsReceiptPayload({ ...clinic, transactions: split, paymentIds: ["zz", "aa", "mm"], language: "en" })!), normalizeReceiptSettings({ template: "modern", language: "en" }));
  assert.ok(en.includes("Services paid on this receipt") && en.includes("Number of services"));
});

test("split voucher: the one number in the box, each service with its share on the 'being for' line", () => {
  const p = fixed(buildPaymentsReceiptPayload({ ...clinic, transactions: split, paymentIds: ["zz", "aa", "mm"], language: "ar" })!);
  const html = buildDentalReceiptSrcDoc(p, normalizeReceiptSettings({ template: "voucher", language: "ar" }));
  const line = voucherFor(p);
  assert.equal(line.split("Endo").length - 1, 2, "two endos on two teeth are two services");
  assert.ok(line.includes("36") && line.includes("46") && line.includes("14"), line);
  assert.ok(line.includes("٢٠٠") || line.includes("200"), "shares shown");
  assert.ok(!html.includes("رصيد الحساب بعد آخر دفعة"), "no 'last payment' wording");
  assert.equal(textOf(html).split("R-2026-0042").length - 1, 1, "one number");
});

// --- A saved receipt printed from its record (its new number, its chosen date) -----------------

test("overrides: the payment's own date and no number leave the payload untouched (byte for byte)", () => {
  const p = fixed(buildPaymentReceiptPayload({ ...clinic, transactions: ledger, paymentId: "a2" })!);
  assert.equal(withReceiptOverrides(p, { date: "2026-12-10" }), p, "same object: nothing changed");
  assert.equal(withReceiptOverrides(p, {}), p);
  assert.equal(withReceiptOverrides(p, { date: "not a date" }), p);
  for (const template of ["classic", "voucher", "thermal"] as const) {
    const s = normalizeReceiptSettings({ template, language: "ar" });
    assert.equal(buildDentalReceiptSrcDoc(withReceiptOverrides(p, { date: "2026-12-10" }), s), buildDentalReceiptSrcDoc(p, s), template);
  }
});

test("overrides: a chosen date moves the sheet's date and the voucher's date line; money untouched", () => {
  const p = fixed(buildPaymentReceiptPayload({ ...clinic, transactions: ledger, paymentId: "a2" })!);
  const q = withReceiptOverrides(p, { date: "2026-12-15" }, new Date(2026, 11, 20, 9, 30, 0));
  assert.equal(q.payment?.date, "2026-12-15");
  assert.equal(q.printedAtIso, new Date(2026, 11, 15, 9, 30, 0).toISOString(), "the chosen day, at the time of printing");
  assert.equal(q.payment?.amount, p.payment?.amount);
  assert.equal(q.balance, p.balance);
  assert.equal(q.receiptSerial, p.receiptSerial, "one receipt keeps its own number");
  const v = buildDentalReceiptSrcDoc(q, normalizeReceiptSettings({ template: "voucher", language: "ar" }));
  assert.ok(v.includes("15/12/2026"), "voucher date line");
  assert.equal(p.payment?.date, "2026-12-10", "the original payload is not changed");
});

test("combined with its own new number: one number on the sheet, each payment's own number in the list", () => {
  const p = fixed(buildPaymentsReceiptPayload({ ...clinic, transactions: ledger, paymentIds: ["a2", "a1", "a3"], language: "ar" })!);
  const q = withReceiptOverrides(p, { receiptNumber: "R-2026-0500", date: "2026-12-12" });
  assert.equal(q.receiptSerial, "R-2026-0500");
  assert.equal(q.payment?.amount, 3400.5, "the sum of the ticked payments");
  assert.equal(q.payment?.date, "2026-12-12");
  const html = buildDentalReceiptSrcDoc(q, normalizeReceiptSettings({ template: "classic", language: "ar" }));
  const text = textOf(html);
  assert.equal(text.split("R-2026-0500").length - 1, 1, "the new number printed once");
  for (const own of ["R-2026-0101", "R-2026-0102", "P-A3"]) assert.ok(text.includes(own), `part ${own} listed`);
  const voucher = buildDentalReceiptSrcDoc(q, normalizeReceiptSettings({ template: "voucher", language: "ar" }));
  assert.ok(textOf(voucher).includes("R-2026-0500") && voucher.includes("12/12/2026"));
});

test("a single payment's receipt is byte-for-byte what it was (every template, language, paper)", () => {
  const pinned: Record<string, string> = {
    "classic/ar/a4": "58e9206dedcebc44",
    "classic/ar/a5": "a8a31f03665e3e2a",
    "classic/en/a4": "f7d77c108ffbaed8",
    "classic/en/a5": "b9ea096f68e0b70c",
    "classic/both/a4": "4801141297b276e2",
    "classic/both/a5": "5243329b90c4a2d3",
    "modern/ar/a4": "155d450a24955e21",
    "modern/ar/a5": "97742bb0e85c0c56",
    "modern/en/a4": "8b02fe4a6afd0e2a",
    "modern/en/a5": "6ddb90a519a998fd",
    "modern/both/a4": "fe1716af215c3482",
    "modern/both/a5": "67ffcd90db9b2a1b",
    "minimal/ar/a4": "b15eeea01207b7ba",
    "minimal/ar/a5": "327d5e52503e77d0",
    "minimal/en/a4": "e45ba56c9335890a",
    "minimal/en/a5": "b06f0595c6b706af",
    "minimal/both/a4": "49471b6670862702",
    "minimal/both/a5": "9aa7d2b7067e8fb0",
    "thermal/ar/a4": "1d23add514d77b75",
    "thermal/ar/a5": "1d23add514d77b75",
    "thermal/en/a4": "90c5317075ad77d5",
    "thermal/en/a5": "90c5317075ad77d5",
    "thermal/both/a4": "cf286ca8cf921f69",
    "thermal/both/a5": "cf286ca8cf921f69",
    "voucher/ar/a4": "c229860225b4fd4d",
    "voucher/ar/a5": "66db2131d5184cfd",
    "voucher/en/a4": "dce1c7d136fccc5c",
    "voucher/en/a5": "8685ab280eada7f2",
    "voucher/both/a4": "b156b344949f31bf",
    "voucher/both/a5": "8a8d6c1915143c8c",
  };
  const p = fixed(buildPaymentReceiptPayload({ ...clinic, transactions: ledger.filter((t) => ["t1", "a1", "a2"].includes(t.id)), paymentId: "a2" })!);
  for (const [key, want] of Object.entries(pinned)) {
    const [template, language, paper] = key.split("/") as ["classic", "ar", "a4"];
    const got = createHash("sha256").update(buildDentalReceiptSrcDoc(p, normalizeReceiptSettings({ template, language, paper }))).digest("hex").slice(0, 16);
    assert.equal(got, want, key);
  }
});

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall passed");
