// Sara's ready-made answers and the limits around them.
//
// What these pin, each one a way the assistant could quietly do the wrong thing:
//
//   1. Telling someone money they cannot see on their own screens (the read policy).
//   2. Pulling hundreds of full records into the model for one question (the read budget).
//   3. Returning an empty reply, charging for it, and feeding the "…" back as history.
//   4. A money summary that disagrees with the Finance page (placeholder zeros, treatment rows).
//   5. A debt list that disagrees with the Outstanding Balances report.
//   6. A report digest that carries the whole table instead of its first rows.
//   7. A schedule or patient-file answer that counts a cancelled visit, or shows a screen the asker lacks.
//   8. A reminder round reported as sent when it was not.
//   9. A booking written on a guess: a past day, no dentist, or a clash nobody was shown.
//
// Run with tsx: npm run test:sara
import assert from "node:assert/strict";
import { readDenial, seesMoney, withoutPayFields } from "../src/lib/sara/readPolicy";
import { NORMAL_LIMITS, DEEP_LIMITS, DEEP_SEARCH_CREDITS, ReadBudget, rowsFor, slimDoc } from "../src/lib/sara/readBudget";
import { isEmptyReply, needsRescue, noAnswerText, withoutEmptyTurns } from "../src/lib/sara/turnOutcome";
import { buildMoneyDay, moneyDayDigest, moneyDayPdfSections } from "../src/lib/sara/cashAnswer";
import { buildDebts, creditLines, debtsDigest, debtsPdfSections } from "../src/lib/sara/debts";
import { digestReportDoc, docToPdfSections } from "../src/lib/sara/reportDigest";
import type { ReportDoc } from "../src/lib/reports/documents";
import { paymentChanges, paymentChangesDigest, paymentChangesPdfSections } from "../src/lib/sara/paymentChanges";
import { outcomeOf } from "../src/lib/sara/turnOutcome";
import { reportHtml } from "../src/lib/sara/printTables";
import { buildSchedule, isUnconfirmed, sameDentist, scheduleDigest, schedulePdfSections } from "../src/lib/sara/schedule";
import { buildPatientFile, findLookalikes, matchPatients, patientFileDigest, patientFilePdfSections } from "../src/lib/sara/patientFile";
import { reminderSummary, tallyReminder, type ReminderTally } from "../src/lib/sara/sendReminders";
import { bookingWarnings, checkBookingAsk } from "../src/lib/sara/bookingCheck";

let checks = 0;
function ok(condition: unknown, message: string) {
  assert.ok(condition, message);
  checks++;
}
function eq<T>(actual: T, expected: T, message: string) {
  assert.deepEqual(actual, expected, message);
  checks++;
}

// --- 1. Who may read what ---------------------------------------------------------------------------

// A person whose finance tick is off: a dentist by default, or anyone an admin removed it from.
// (A receptionist holds finance and reports by default, so her screens already show the money.)
const NO_FINANCE = ["access.patients", "access.appointments", "finance.add"];
const ACCOUNTANT = ["access.finance", "access.reports"];

ok(readDenial("ledger", undefined, "Dentist", NO_FINANCE) !== null, "someone without finance access cannot read the clinic's ledger");
ok(readDenial("expenses", undefined, "Dentist", NO_FINANCE) !== null, "nor its expenses");
eq(readDenial("ledger", { whereField: "patientId", whereOperator: "==", whereValue: "p1" }, "Dentist", NO_FINANCE), null, "one patient's account is the patient file, which they can open");
ok(readDenial("ledger", { whereField: "patientId", whereOperator: ">", whereValue: "" }, "Dentist", NO_FINANCE) !== null, "a patientId filter that is not an exact match is still the whole ledger");
ok(readDenial("ledger", { whereField: "patientId", whereOperator: "==", whereValue: "  " }, "Dentist", NO_FINANCE) !== null, "an empty patient id is not a patient");
eq(readDenial("ledger", undefined, "Accountant", ACCOUNTANT), null, "finance access reads the ledger");
eq(readDenial("ledger", undefined, "Admin", []), null, "an admin reads everything");
eq(readDenial("staff", undefined, "Owner", []), null, "and so does the owner");
eq(readDenial("patients", undefined, "Dentist", NO_FINANCE), null, "they read patients");
ok(readDenial("clinical_notes", undefined, "Dentist", NO_FINANCE) !== null, "but not clinical notes");
ok(readDenial("inventory", undefined, "Dentist", NO_FINANCE) !== null, "nor stock");
ok(readDenial("patients", undefined, "Accountant", ACCOUNTANT) !== null, "an accountant without the patients tick cannot read patients");
eq(readDenial("services", undefined, "Receptionist", []), null, "the price list is open to all staff");
eq(readDenial("staff", undefined, "Dentist", NO_FINANCE), null, "staff names are open; pay is stripped separately");
eq(readDenial("clinical_notes", undefined, "Receptionist", NO_FINANCE, "reception"), null, "the appointment panel keeps its own hand-made allowlist");
ok(readDenial("ledger", undefined, "Receptionist", NO_FINANCE, "reception") !== null, "but even there the whole ledger needs finance access");
eq(readDenial("ledger", { whereField: "patientId", whereOperator: "==", whereValue: "p1" }, "Receptionist", [], "reception"), null, "the panel reads the account of the patient on screen");
ok(/money/.test(readDenial("ledger", undefined, "Dentist", NO_FINANCE) || ""), "the refusal tells the model what to say");

ok(seesMoney("Admin", []) && seesMoney("Accountant", ACCOUNTANT) && !seesMoney("Dentist", NO_FINANCE), "seesMoney is the Finance page's permission");

eq(
  withoutPayFields({ name: "Dr Omar", role: "Dentist", baseSalary: 9000, commissionPercentage: 40, overtimeMultiplier: 1.5, paidDaily: true, phone: "0100" }),
  { name: "Dr Omar", role: "Dentist", phone: "0100" },
  "a staff row loses every pay field",
);

// --- 2. How much may be read ----------------------------------------------------------------------

eq(rowsFor(undefined, NORMAL_LIMITS), 20, "no number asked: twenty rows, not a hundred");
eq(rowsFor(1000, NORMAL_LIMITS), 50, "a big number is capped");
eq(rowsFor(5, NORMAL_LIMITS), 5, "a small number is honoured");
eq(rowsFor("abc", NORMAL_LIMITS), 20, "nonsense falls back to the default");
eq(rowsFor(1000, DEEP_LIMITS), 200, "a deep search reads more, still capped");
ok(DEEP_LIMITS.ceilingChars > NORMAL_LIMITS.ceilingChars && DEEP_LIMITS.maxRounds > NORMAL_LIMITS.maxRounds, "deep raises the ceilings");
eq(DEEP_SEARCH_CREDITS, 10, "the owner set the deep search at ten credits");

const fat = {
  id: "p1",
  name: "Mariam",
  teethData: { 11: { status: "crown" }, 12: { status: "filling" } },
  photos: ["a", "b"],
  avatar: "data:image/png;base64,AAAA",
  notes: "x".repeat(900),
  visits: Array.from({ length: 30 }, (_, i) => i),
  address: { city: "Cairo" },
  nested: { deep: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`k${i}`, "v".repeat(50)])) },
};
const slim = slimDoc(fat);
ok(!("teethData" in slim) && !("photos" in slim), "the tooth chart and photos never reach the model");
ok(!("avatar" in slim), "an inline image is dropped");
ok(String(slim.notes).length <= 401, "a long text is cut");
eq((slim.visits as unknown[]).length, 21, "a long list keeps twenty items and a count of the rest");
eq(slim.address, { city: "Cairo" }, "small nested objects survive");
eq((slim.nested as Record<string, unknown>).deep, "[left out: too large]", "a large nested blob is replaced by a marker");
eq(slim.name, "Mariam", "ordinary fields are untouched");

const budget = new ReadBudget({ defaultRows: 20, maxRows: 50, ceilingChars: 100, maxRounds: 5 });
const small = { id: "a", n: 1 }; // 16 characters
const first = budget.fit([small, small, small]);
eq(first.docs.length, 3, "rows under the ceiling all fit");
ok(!budget.hit, "and the ceiling is not hit");
const second = budget.fit(Array.from({ length: 10 }, () => small));
eq(second.docs.length, 3, "only what still fits is returned");
eq(second.leftOut, 7, "the rest is counted");
ok(budget.hit, "leaving anything out marks the ceiling as hit");
eq(budget.fit([small]).docs.length, 0, "once full, nothing more fits");

// --- 3. Never an empty answer ---------------------------------------------------------------------

ok(isEmptyReply("") && isEmptyReply("   ") && isEmptyReply("...") && isEmptyReply("…") && isEmptyReply(null), "nothing, spaces and dots are all empty");
ok(!isEmptyReply("42 patients owe 61,300."), "a sentence is not");
ok(needsRescue("", false), "an empty reply needs the last call");
ok(needsRescue("Let me check", true), "so does a turn still asking for a tool");
ok(!needsRescue("Done.", false), "a finished answer does not");
ok(/[؀-ۿ]/.test(noAnswerText("مين عليه فلوس؟")), "an Arabic question gets an Arabic apology");
ok(/not charged/.test(noAnswerText("Who owes us?")), "an English one says it was not charged");

const history = [
  { role: "user", content: "How much today?" },
  { role: "assistant", content: "4,200 EGP." },
  { role: "user", content: "Who owes us money?" },
  { role: "assistant", content: "..." },
  { role: "user", content: "??" },
  { role: "assistant", content: "…" },
];
eq(
  withoutEmptyTurns(history),
  [
    { role: "user", content: "How much today?" },
    { role: "assistant", content: "4,200 EGP." },
  ],
  "a silent answer leaves the history together with its question",
);
eq(withoutEmptyTurns([{ role: "model", parts: [{ text: "..." }] }]).length, 0, "the Gemini turn shape is understood too");
eq(withoutEmptyTurns(history.slice(0, 2)).length, 2, "a clean history is unchanged");

// --- 4. Money for a period -----------------------------------------------------------------------

const ledger = [
  // The inline-payment shape: placeholder amount 0, the money in `paid`.
  { id: "1", type: "payment", date: "2026-11-28", patientName: "Mariam", amount: 0, paid: 1500, method: "cash", addedBy: "Nour", doctorCommissionAmount: 600, labFee: 100, branchId: "b1" },
  { id: "2", type: "payment", date: "2026-11-28", patientName: "Omar", paid: 800, method: "Visa", receivedBy: "Salma", branchId: "b2" },
  { id: "3", type: "payment", date: "2026-11-28", patientName: "Hana", paid: 400, method: "Instapay", addedBy: "Nour", branchId: "b1" },
  { id: "4", type: "income", date: "2026-11-28", description: "Sold a kit", paid: 100, method: "" },
  // A treatment is a plan, not cash, even with something paid on it.
  { id: "5", type: "procedure", date: "2026-11-28", patientName: "Mariam", cost: 5000, paid: 1500 },
  // The manual-expense shape: placeholder paid 0, the money in `cost`.
  { id: "6", type: "expense", date: "2026-11-28", category: "Supplies", description: "Gloves", paid: 0, cost: 300, method: "Cash", addedBy: "Salma", branchId: "b1" },
  { id: "7", type: "expense", date: "2026-11-28", category: "Rent", description: "November", cost: 2000, method: "Bank transfer" },
  { id: "8", type: "payment", date: "2026-11-28", patientName: "Deleted", paid: 999, status: "deleted" },
  { id: "9", type: "payment", date: "2026-11-27", patientName: "Yesterday", paid: 50 },
];
const day = buildMoneyDay({ rows: ledger, startDate: "2026-11-28", endDate: "2026-11-28", branches: [{ id: "b1", name: "Nasr City" }, { id: "b2", name: "Maadi" }] });
eq(day.collected, 2800, "collected = payments and other income, read from the non-zero field");
eq(day.expenses, 2300, "expenses read from cost when paid is a placeholder zero");
eq(day.dentistShare, 600, "the dentist's share rides on the payment");
eq(day.labFees, 100, "and so does the lab fee");
eq(day.net, -200, "net = collected - expenses - dentist share - lab");
eq(day.byMethod.map((m) => [m.name, m.total]), [["Cash", 1600], ["Card", 800], ["InstaPay", 400]], "methods are folded into the report's buckets");
eq(day.byCollector.map((c) => [c.name, c.total]), [["Nour", 1900], ["Salma", 800], ["Not recorded", 100]], "who collected, from addedBy or receivedBy");
eq(day.byBranch.find((b) => b.name === "Nasr City"), { name: "Nasr City", collected: 1900, expenses: 300 }, "branches by their names");
eq(day.drawer, { cashIn: 1600, cashOut: 300, left: 1300 }, "the drawer is cash in minus cash out");
eq(day.payments.length, 4, "every payment line is kept (not the deleted one, not yesterday's, not the treatment)");
eq(day.expenseLines.map((l) => l.who), ["Rent", "Supplies"], "expense lines carry their category, biggest first within a day");

const digest = moneyDayDigest(day, 2);
eq(digest.payments.lines.length, 2, "the model sees the first lines only");
eq(digest.payments.count, 4, "and how many there are");
ok(digest.moreInPdf, "and that the rest is in the PDF");
ok("byBranch" in digest, "branches appear when there is more than one");
const oneBranch = buildMoneyDay({ rows: ledger.filter((r) => r.branchId === "b1"), startDate: "2026-11-28", endDate: "2026-11-28", branches: [{ id: "b1", name: "Nasr City" }] });
ok(!("byBranch" in moneyDayDigest(oneBranch)) && "branches" in moneyDayDigest(oneBranch), "a clinic with no branches is told so in words");
ok("byBranch" in moneyDayDigest(oneBranch, 12, true), "a clinic WITH branches gets the split even when only one took money");

const pdf = moneyDayPdfSections(day, false);
eq(pdf.find((s) => s.heading === "Payments")?.rows?.length, 4, "the PDF has every payment");
ok(moneyDayPdfSections(day, true).some((s) => s.heading === "المدفوعات"), "and Arabic headings in Arabic");

// --- 5. Who owes --------------------------------------------------------------------------------

const TODAY = "2026-11-28";
const patients = [
  { id: "p1", name: "Mariam Adel", phone: "+201000000001" },
  { id: "p2", name: "Omar Said", phone: "+201000000002" },
  { id: "p3", name: "Hana Fathy", phone: "+201000000003" },
  { id: "p4", name: "Karim Nabil", phone: "+201000000004" },
];
const book = [
  { id: "a", type: "procedure", patientId: "p1", patientName: "Mariam", cost: 5000, date: "2026-06-01" },
  { id: "b", type: "payment", patientId: "p1", amount: 0, paid: 1000, date: "2026-06-01" },
  { id: "c", type: "procedure", patientId: "p2", cost: 900, date: "2026-11-20" },
  { id: "d", type: "payment", patientId: "p2", paid: 400, date: "2026-11-20" },
  { id: "e", type: "procedure", patientId: "p3", cost: 300, date: "2026-11-01" },
  { id: "f", type: "payment", patientId: "p3", paid: 1000, date: "2026-11-01" },
  { id: "g", type: "procedure", patientId: "p4", cost: 700, date: "2026-11-10" },
  { id: "h", type: "payment", patientId: "p4", paid: 700, date: "2026-11-10" },
  { id: "i", type: "expense", cost: 9999, date: "2026-11-10" },
];
const base = { ledger: book, patients, today: TODAY };

const everyone = buildDebts({ ...base, filter: "all" });
eq(everyone.lines.map((l) => [l.name, l.amount]), [["Mariam Adel", 4000], ["Omar Said", 500]], "who owes, biggest first, with the name from the patient file");
eq(everyone.total, 4500, "and the total");
eq(everyone.clinic, { owed: 4500, patients: 2, credit: 700, creditPatients: 1 }, "the clinic-wide sums include the credit held");

eq(buildDebts({ ...base, filter: "top", limit: 1 }).lines.map((l) => l.name), ["Mariam Adel"], "top N");
eq(buildDebts({ ...base, filter: "older", days: 90 }).lines.map((l) => l.name), ["Mariam Adel"], "older than three months, by the oldest unpaid treatment");
eq(buildDebts({ ...base, filter: "today", todayPatientIds: new Set(["p2", "p4"]) }).lines.map((l) => l.name), ["Omar Said"], "of today's patients, only the ones who owe");
eq(buildDebts({ ...base, filter: "patient", patientId: "p2" }).total, 500, "one patient");
ok(/owes nothing/.test(buildDebts({ ...base, filter: "patient", patientId: "p4" }).note), "a settled patient is said to owe nothing");
ok(/holds 700/.test(buildDebts({ ...base, filter: "patient", patientId: "p3" }).note), "a patient in credit is told what the clinic holds");
eq(buildDebts({ ...base, filter: "credit" }).lines.map((l) => [l.name, l.amount]), [["Hana Fathy", 700]], "paid in advance");
eq(creditLines(book, patients).length, 1, "creditLines alone agrees");
eq(buildDebts({ ...base, filter: "finished", openTreatmentPatientIds: new Set(["p1"]) }).lines.map((l) => l.name), ["Omar Said"], "finished = owes, and nothing planned or ongoing");

const debtDigest = debtsDigest(buildDebts({ ...base, filter: "all" }), 1);
eq(debtDigest.lines.length, 1, "the model sees the first names only");
ok(debtDigest.moreInPdf && debtDigest.patients === 2, "and is told there are more");
eq(debtsPdfSections(everyone, false).find((s) => s.heading === "Who owes")?.rows?.length, 2, "the PDF lists everyone");
ok(debtsPdfSections(buildDebts({ ...base, filter: "patient", patientId: "p4" }), false).some((s) => /owes nothing/.test(s.note || "")), "an empty list prints its reason");

// --- 6. A report, digested -----------------------------------------------------------------------

const doc: ReportDoc = {
  id: "discounts",
  title: "Discounts",
  hint: "",
  range: { start: "2026-11-01", end: "2026-11-28", label: "1–28 Nov 2026" },
  allTime: false,
  figures: [{ label: "Given away", value: "12,400 EGP", delta: { pct: 20, text: "▲ 20% (+2,000)", bad: true } }],
  sections: [
    {
      type: "table",
      title: "Every discount",
      columns: [
        { key: "patient", label: "Patient" },
        { key: "discount", label: "Discount", kind: "money" },
        { key: "pct", label: "Share", kind: "pct" },
      ],
      rows: Array.from({ length: 25 }, (_, i) => ({ _patientId: `p${i}`, patient: `Patient ${i}`, discount: 1000.4 + i, pct: 12.345 })),
      total: { patient: "25", discount: 25310 },
    },
    { type: "bars", title: "By dentist", rows: [{ label: "Dr Omar", value: 9000, text: "9,000" }] },
    { type: "statement", title: "P&L", lines: [{ label: "Income", value: 1000, kind: "plus" }, { label: "Costs", value: 400, kind: "minus" }] },
    { type: "note", text: "  " },
  ],
};
const d = digestReportDoc(doc, 10);
eq(d.figures, [{ label: "Given away", value: "12,400 EGP", change: "▲ 20% (+2,000)" }], "figures carry their change");
const table = d.sections[0] as { rows: string[][]; rowCount: number; shown: number; total?: string[]; columns: string[] };
eq(table.rows.length, 10, "ten rows of a table, not twenty-five");
eq([table.rowCount, table.shown], [25, 10], "with the true count beside them");
eq(table.rows[0], ["Patient 0", "1,000", "12.3%"], "cells are formatted by kind, and the hidden patient id is gone");
eq(table.total, ["25", "25,310", ""], "the total row comes along");
ok(d.moreInPdf, "more rows than shown is flagged");
eq(d.sections.length, 3, "an empty note is dropped");
eq((d.sections[2] as { lines: { value: string }[] }).lines.map((l) => l.value), ["1,000", "−400"], "a statement keeps its minus signs");
ok(JSON.stringify(d).length < 1500, "the whole digest stays small");

const sections = docToPdfSections(doc);
eq(sections[0].rows?.[0], ["Given away", "12,400 EGP  (▲ 20% (+2,000))"], "the PDF opens with the figures");
eq(sections[1].rows?.length, 26, "then every row of the table plus its total");

// --- 7. Payments deleted or changed -----------------------------------------------------------------

const audit = [
  { collection: "ledger", action: "delete", date: "2026-11-27", byName: "Salma", before: { type: "payment", patientName: "Mariam", amount: 0, paid: 1500, method: "Cash" } },
  { collection: "ledger", action: "update", date: "2026-11-28", byName: "Nour", before: { type: "payment", patientName: "Omar", paid: 800, method: "Cash" }, after: { paid: 500, method: "Visa" } },
  // A commission recalculation touches the row but not the money taken.
  { collection: "ledger", action: "update", date: "2026-11-28", byName: "System", before: { type: "payment", patientName: "Hana", paid: 400, doctorCommissionAmount: 100 }, after: { doctorCommissionAmount: 160 } },
  { collection: "ledger", action: "create", date: "2026-11-28", byName: "Nour", after: { type: "payment", paid: 100 } },
  { collection: "ledger", action: "delete", date: "2026-11-28", byName: "Nour", before: { type: "procedure", patientName: "Plan", cost: 9000 } },
  { collection: "appointments", action: "delete", date: "2026-11-28", byName: "Nour", before: { type: "payment", paid: 1 } },
  { collection: "ledger", action: "delete", date: "2026-11-26", before: { type: "expense", category: "Supplies", paid: 0, cost: 300 } },
];
const changes = paymentChanges(audit);
eq(changes.map((c) => [c.date, c.action, c.patient]), [["2026-11-28", "changed", "Omar"], ["2026-11-27", "deleted", "Mariam"], ["2026-11-26", "deleted", "Supplies"]], "only deleted or edited money rows, newest first");
eq(changes[0].what, ["amount 800 → 500", "method Cash → Visa"], "an edit says what moved, read over the old row");
eq(changes[1].before, 1500, "a deleted payment's amount is read from the non-zero field");
eq(changes[2].by, "Unknown", "a missing actor is said to be unknown, not blank");
const changeDigest = paymentChangesDigest(changes, 1);
eq([changeDigest.deleted.count, changeDigest.deleted.total, changeDigest.changed.count], [2, 1800, 1], "the digest counts both kinds");
ok(changeDigest.moreInPdf && changeDigest.lines.length === 1, "and shows the first lines only");
ok(/No payment/.test(paymentChangesPdfSections([], false)[0].note || ""), "nothing changed is said in words");
eq(paymentChangesPdfSections(changes, false)[0].rows?.length, 3, "the PDF lists every change");

// --- 8. How a turn is recorded ---------------------------------------------------------------------

eq(outcomeOf({ tools: ["who_owes"], noAnswer: false, deep: false, acted: false }), "ready", "a ready-made answer");
eq(outcomeOf({ tools: ["find_patient", "db_read"], noAnswer: false, deep: false, acted: false }), "read", "a raw read is what we want to see less of");
eq(outcomeOf({ tools: ["db_read", "who_owes"], noAnswer: false, deep: false, acted: false }), "read", "one raw read marks the whole turn");
eq(outcomeOf({ tools: ["db_read"], noAnswer: false, deep: true, acted: false }), "deep", "a deep search is its own outcome");
eq(outcomeOf({ tools: ["db_read"], noAnswer: true, deep: true, acted: false }), "none", "no answer outranks everything");
eq(outcomeOf({ tools: ["record_payment"], noAnswer: false, deep: false, acted: true }), "action", "a staged action");
eq(outcomeOf({ tools: [], noAnswer: false, deep: false, acted: false }), "talk", "no tools at all is just conversation");

// --- 9. The printed page ---------------------------------------------------------------------------

const html = reportHtml({ title: "Who owes <b>", subtitle: "2026-11-28", language: "ar", sections: [{ heading: "List", columns: ["Patient", "EGP"], rows: [["<script>alert(1)</script>", "4,000"]], note: "a & b" }] }, "Alpha \"Dental\"");
ok(!html.includes("<script>alert(1)</script>") && html.includes("&lt;script&gt;"), "a patient name is never markup");
ok(html.includes("Who owes &lt;b&gt;") && html.includes("a &amp; b") && html.includes("Alpha &quot;Dental&quot;"), "title, note and clinic name are escaped too");
ok(html.includes('dir="rtl"') && html.includes('class="num">4,000'), "Arabic pages read right to left and figures are set as figures");

// --- 10. The schedule ---------------------------------------------------------------------------------

const APPTS = [
  { id: "a1", date: "2026-11-29", time: "09:00", patientId: "p1", patientName: "Mona", doctor: "Dr. Omar Sherif", serviceName: "Filling", status: "Confirmed" },
  { id: "a2", date: "2026-11-29", time: "10:00 AM", patientId: "p2", patientName: "Hany", doctor: "Dr. Omar Sherif", serviceName: "Crown", status: "Scheduled" },
  { id: "a3", date: "2026-11-29", time: "11:00", patientId: "p3", patientName: "Rana", doctor: "Dr. Youssef Kamal", serviceName: "Scaling", status: "Cancelled" },
  { id: "a4", date: "2026-11-29", time: "12:00 PM", patientId: "p4", patientName: "Laila", doctor: "Dr. Youssef Kamal", services: [{ serviceName: "Consultation" }, { serviceName: "X-ray" }], status: "" },
  { id: "a5", date: "2026-11-28", time: "09:30", patientId: "p5", patientName: "Tarek", doctor: "Dr. Omar Sherif", status: "No Show" },
  { id: "a6", date: "2026-11-28", time: "02:00 PM", patientId: "p6", patientName: "Dina", doctor: "Dr. Omar Sherif", status: "Checked In" },
  { id: "a7", date: "2026-11-28", time: "04:00 PM", patientId: "p7", patientName: "Ahmed", doctor: "Dr. Omar Sherif", status: "Confirmed" },
  { id: "a8", date: "2026-11-28", time: "17:00", patientId: "p8", patientName: "Sara", doctor: "Dr. Youssef Kamal", status: "Completed" },
  { id: "a9", date: "2026-12-05", time: "10:00", patientId: "p1", patientName: "Mona", doctor: "Dr. Omar Sherif", status: "Scheduled" },
];

const tomorrow = buildSchedule({ appointments: APPTS, startDate: "2026-11-29", endDate: "2026-11-29", filter: "all" });
eq(tomorrow.counts, { booked: 3, confirmed: 1, notConfirmed: 2, inClinic: 0, completed: 0, cancelled: 1, noShow: 0 }, "a cancelled appointment is counted as cancelled, never as booked");
eq(tomorrow.lines.map((l) => l.patient), ["Mona", "Hany", "Laila"], "the day's list is in time order and leaves the cancelled one out");
eq(tomorrow.lines[2].service, "Consultation, X-ray", "an appointment with several services names them all");
eq(buildSchedule({ appointments: APPTS, startDate: "2026-11-29", endDate: "2026-11-29", filter: "unconfirmed" }).lines.map((l) => l.id), ["a2", "a4"], "not confirmed = Scheduled or no status; confirmed and cancelled are left out");
eq(buildSchedule({ appointments: APPTS, startDate: "2026-11-23", endDate: "2026-11-29", filter: "no_show" }).lines.map((l) => l.patient), ["Tarek"], "who did not show up this week");
eq(buildSchedule({ appointments: APPTS, startDate: "2026-11-23", endDate: "2026-11-29", filter: "cancelled" }).lines.map((l) => l.patient), ["Rana"], "who cancelled this week");
eq(buildSchedule({ appointments: APPTS, startDate: "2026-11-23", endDate: "2026-11-29", filter: "all" }).counts.booked, 7, "the week's count leaves out next week's appointment and the cancelled one");
eq(buildSchedule({ appointments: APPTS, startDate: "2026-11-29", endDate: "2026-11-29", filter: "all", dentist: "omar" }).lines.map((l) => l.patient), ["Mona", "Hany"], "'omar' finds Dr. Omar Sherif's appointments only");
ok(sameDentist("Dr. Omar Sherif", "د. Omar Sherif") && !sameDentist("Dr. Omar Sherif", "Youssef") && !sameDentist("", "omar"), "dentist names match without the title, and an empty name matches nobody");

const next = buildSchedule({ appointments: APPTS, startDate: "2026-11-28", endDate: "2026-11-28", filter: "next", dentist: "Dr. Omar Sherif", today: "2026-11-28", nowTime: "15:00" });
eq(next.lines.map((l) => l.patient), ["Dina", "Ahmed"], "next patient: the one already waiting comes first, then the next booked; the no-show is not next");
eq(buildSchedule({ appointments: APPTS, startDate: "2026-11-28", endDate: "2026-11-28", filter: "next", today: "2026-11-28", nowTime: "18:00" }).lines.filter((l) => l.status !== "Checked In").length, 0, "after the last appointment nobody new is next");
// The app stores "02:00 PM"; older and imported rows hold "14:00". As text, "02:00 PM" sorts before "09:00 AM".
const mixed = buildSchedule({ appointments: [
  { id: "t1", date: "2026-12-01", time: "02:00 PM", patientName: "Afternoon", status: "Scheduled" },
  { id: "t2", date: "2026-12-01", time: "09:00 AM", patientName: "Morning", status: "Scheduled" },
  { id: "t3", date: "2026-12-01", time: "12:30 PM", patientName: "Noon", status: "Scheduled" },
  { id: "t4", date: "2026-12-01", time: "17:15", patientName: "Evening", status: "Scheduled" },
  { id: "t5", date: "2026-12-01", time: "12:05 AM", patientName: "Midnight", status: "Scheduled" },
], startDate: "2026-12-01", endDate: "2026-12-01", filter: "all" });
eq(mixed.lines.map((l) => l.patient), ["Midnight", "Morning", "Noon", "Afternoon", "Evening"], "a day is listed in clock order whichever way its times were stored");
eq(mixed.lines.map((l) => l.time), ["12:05 AM", "09:00 AM", "12:30 PM", "02:00 PM", "05:15 PM"], "and every time is shown the way the calendar shows it");
eq(buildSchedule({ appointments: [{ id: "n1", date: "2026-12-01", time: "09:00 AM", patientName: "Gone", status: "Scheduled" }, { id: "n2", date: "2026-12-01", time: "02:00 PM", patientName: "Coming", status: "Confirmed" }], startDate: "2026-12-01", endDate: "2026-12-01", filter: "next", today: "2026-12-01", nowTime: "13:10" }).lines.map((l) => l.patient), ["Coming"], "at 1:10 pm the next patient is the 2 pm one, not the 9 am one");
ok(isUnconfirmed("Scheduled") && isUnconfirmed("") && !isUnconfirmed("Confirmed") && !isUnconfirmed("Checked In") && !isUnconfirmed("Cancelled"), "what counts as not confirmed");

const manyAppts = Array.from({ length: 40 }, (_, i) => ({ id: `m${i}`, date: "2026-11-30", time: `${String(8 + Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}`, patientName: `Patient ${i}`, doctor: "Dr. A", status: "Scheduled" }));
const bigDay = buildSchedule({ appointments: manyAppts, startDate: "2026-11-30", endDate: "2026-11-30", filter: "all" });
const bigDigest = scheduleDigest(bigDay);
ok(bigDigest.lines.length === 15 && bigDigest.matching === 40 && bigDigest.moreInPdf === true, "the model sees 15 lines of a 40-appointment day and is told the rest is in the PDF");
ok(JSON.stringify(bigDigest).length < 4000, "a full day's digest stays small");
eq(schedulePdfSections(bigDay, false)[1].rows?.length, 40, "the PDF carries every appointment");
ok(schedulePdfSections(bigDay, true)[1].heading === "المواعيد", "Arabic headings on an Arabic PDF");

// --- 11. One patient's file -------------------------------------------------------------------------

const PATIENT = { id: "p1", name: "Hany Wagdy", fileId: "PT-1019", phone: "+201000000119", gender: "Male", dateOfBirth: "1959-12-14", allergies: "Penicillin", medicalHistory: "Hypertension", source: "Google", defaultPayerId: "axa", insurance: { "metlife-egypt": { memberNumber: "ML-1234" } }, teethData: { "36": { statuses: ["filling"], notes: "old amalgam" } } };
const P_APPTS = [
  { id: "x1", patientId: "p1", date: "2026-11-20", time: "16:00", doctor: "Dr. Omar Sherif", serviceName: "Root Canal", status: "Completed" },
  { id: "x2", patientId: "p1", date: "2026-12-03", time: "05:30 PM", doctor: "Dr. Omar Sherif", serviceName: "Crown", status: "Scheduled" },
  { id: "x3", patientId: "p1", date: "2026-12-10", time: "12:00", doctor: "Dr. Omar Sherif", serviceName: "Check", status: "Cancelled" },
  { id: "x4", patientId: "p1", date: "2026-10-01", time: "10:00", doctor: "Dr. Youssef Kamal", serviceName: "Consultation", status: "No Show" },
];
const P_NOTES = [
  { patientId: "p1", date: "2026-11-20", completedDate: "2026-11-20", procedure: "Root Canal", tooth: "36", doctor: "Dr. Omar Sherif", status: "Completed", cost: 3000, payerId: "metlife-egypt", payerName: "MetLife Egypt" },
  { patientId: "p1", date: "2026-11-20", procedure: "Zirconia Crown", tooth: "36", doctor: "Dr. Omar Sherif", status: "Planned", cost: 5000 },
  { patientId: "p1", date: "2026-11-01", procedures: ["Scaling", "Polishing"], doctor: "Dr. Youssef Kamal", status: "Completed", cost: 600 },
  { patientId: "p1", date: "2026-11-02", procedure: "Whitening", doctor: "Dr. Omar Sherif", status: "Cancelled", cost: 2000 },
];
const P_LEDGER = [
  { type: "procedure", patientId: "p1", patientName: "Hany Wagdy", date: "2026-11-20", cost: 3000, amount: 0 },
  { type: "procedure", patientId: "p1", patientName: "Hany Wagdy", date: "2026-11-01", cost: 600, amount: 0 },
  { type: "payment", patientId: "p1", date: "2026-11-20", amount: 2000, method: "cash", addedBy: "Mariam" },
  { type: "payment", patientId: "p1", date: "2026-11-01", amount: 600, method: "visa", addedBy: "Mariam" },
];
const ALL_SCREENS = { appointments: true, clinical: true };

const file = buildPatientFile({ patient: PATIENT, appointments: P_APPTS, notes: P_NOTES, ledger: P_LEDGER, today: "2026-11-28", sees: ALL_SCREENS, tooth: "36" });
eq(file.lastVisit?.date, "2026-11-20", "last visit is the latest day they were seen, not the no-show");
eq(file.lastVisit?.done, ["Root Canal (tooth 36)"], "and what was done that day, with the tooth");
eq([file.nextAppointment?.date, file.nextAppointment?.time], ["2026-12-03", "05:30 PM"], "next appointment skips the cancelled one");
const sameDay = buildPatientFile({ patient: PATIENT, appointments: [{ patientId: "p1", date: "2026-12-03", time: "02:00 PM", doctor: "A", status: "Scheduled" }, { patientId: "p1", date: "2026-12-03", time: "09:00 AM", doctor: "B", status: "Scheduled" }], notes: [], ledger: [], today: "2026-11-28", sees: ALL_SCREENS });
eq(sameDay.nextAppointment?.time, "09:00 AM", "two appointments on one day: the morning one is next");
eq(file.treatmentLeft.map((t) => t.procedure), ["Zirconia Crown"], "treatment left = planned or ongoing; a cancelled plan is not left");
eq(file.treatmentDone.map((t) => t.procedure), ["Root Canal", "Scaling, Polishing"], "treatment done, newest first");
eq([file.money.charged, file.money.paid, file.money.owes], [3600, 2600, 1000], "charged, paid and still owed");
eq(file.money.payments.map((p) => p.method), ["Cash", "Card"], "payments carry their method in the Finance page's words");
eq(file.age, 66, "age counts whether the birthday has passed this year");
eq(file.insurance, [{ payer: "MetLife Egypt", memberNumber: "ML-1234" }, { payer: "axa", memberNumber: "" }], "insurance cards and the default payer, named where the file knows the name");
eq(file.dentist.usual, "Dr. Omar Sherif", "the dentist on most of their treatments and visits");
eq([file.tooth?.chart, file.tooth?.treatments.length], ["filling — old amalgam", 2], "one tooth: the chart mark and every treatment on it");
eq(file.missing, [], "a complete file has nothing missing");
eq(file.lookalikes, null, "duplicates are only looked for when asked");

const blankFile = buildPatientFile({ patient: { id: "p9", name: "New Patient" }, appointments: [], notes: [], ledger: [], today: "2026-11-28", sees: ALL_SCREENS });
ok(blankFile.missing.length === 5 && blankFile.lastVisit === null && blankFile.nextAppointment === null && blankFile.money.owes === 0, "an empty file says what is missing and invents nothing");
const blankDigest = patientFileDigest(blankFile);
ok(blankDigest.lastVisit === "No visit on file" && blankDigest.allergies === "Nothing recorded" && blankDigest.insurance === "No insurance on file", "the model is told 'nothing recorded', never left to guess");

const hidden = buildPatientFile({ patient: PATIENT, appointments: P_APPTS, notes: P_NOTES, ledger: P_LEDGER, today: "2026-11-28", sees: { appointments: false, clinical: false }, tooth: "36" });
ok(hidden.visits.length === 0 && hidden.treatmentLeft.length === 0 && hidden.treatmentDone.length === 0 && hidden.tooth === null && hidden.leftOut.length === 2, "screens the asker does not have are left out and named");
eq(hidden.money.owes, 1000, "the patient's balance is on the patient file itself");

const others = [
  { id: "p1", name: "Hany Wagdy", phone: "+201000000119" },
  { id: "p2", name: "hany  wagdy", phone: "01111111111", fileId: "PT-2" },
  { id: "p3", name: "Someone Else", phone: "01000000119", fileId: "PT-3" },
  { id: "p4", name: "Unrelated", phone: "01222222222" },
];
eq(findLookalikes(PATIENT, others).map((l) => [l.id, l.why]), [["p2", "same name"], ["p3", "same phone"]], "registered twice: same name, or the same phone with or without the country code; never the file itself");

const longFile = buildPatientFile({ patient: PATIENT, appointments: [], notes: Array.from({ length: 30 }, (_, i) => ({ patientId: "p1", date: `2026-10-${String(1 + (i % 28)).padStart(2, "0")}`, procedure: `Filling ${i}`, status: "Completed", cost: 500, teethData: "x".repeat(5000) })), ledger: [], today: "2026-11-28", sees: ALL_SCREENS });
const longDigest = patientFileDigest(longFile);
ok(longDigest.treatmentDone.lines.length === 8 && longDigest.treatmentDone.count === 30 && longDigest.moreInPdf === true, "a long history reaches the model as its first 8 lines");
ok(JSON.stringify(longDigest).length < 4000 && !JSON.stringify(patientFileDigest(file)).includes("teethData"), "the digest stays small and never carries the tooth chart");
ok(patientFilePdfSections(longFile, false).some((s) => s.heading === "Treatment done" && s.rows?.length === 30), "the statement PDF carries every treatment");
ok(patientFilePdfSections(file, true)[0].heading === "المريض", "Arabic statement headings");

const BOOK = [
  { id: "p1", name: "Mona Ali", phone: "+201551554471", fileId: "PT-1" },
  { id: "p2", name: "Mona Ali Hassan", phone: "01000000119", fileId: "PT-2" },
  { id: "p3", name: "Hany Wagdy", phone: "+201000004471", fileId: "PT-3" },
];
eq(matchPatients(BOOK, "mona ali").map((p) => p.id), ["p1"], "an exact name is not left ambiguous by a longer one");
eq(matchPatients(BOOK, "mona").map((p) => p.id), ["p1", "p2"], "a first name alone returns everyone it could be");
eq(matchPatients(BOOK, "4471").map((p) => p.id), ["p1", "p3"], "'number ends in 4471' finds both such numbers");
eq(matchPatients(BOOK, "01551554471").map((p) => p.id), ["p1"], "0155… finds the number stored as +20155…");
eq(matchPatients(BOOK, "0119").map((p) => p.id), ["p2"], "digits are matched as typed before the leading zero is dropped");
eq(matchPatients(BOOK, "pt-3").map((p) => p.id), ["p3"], "a file number finds its patient");
eq(matchPatients(BOOK, "nobody").length + matchPatients(BOOK, "12").length + matchPatients(BOOK, " ").length, 0, "no match, two digits and a blank find nobody");
eq(matchPatients(BOOK, "هاني وجدي|Hany Wagdy").map((p) => p.id), ["p3"], "a name typed in Arabic finds a file kept in Latin letters through its second spelling");
eq(matchPatients([{ id: "a", name: "أحمد فتحى", phone: "", fileId: "" }, { id: "b", name: "هبة الله", phone: "", fileId: "" }], "احمد فتحي").map((p) => p.id), ["a"], "hamza and final ya do not hide an Arabic name");
eq(matchPatients([{ id: "b", name: "هبة الله", phone: "", fileId: "" }], "هبه").map((p) => p.id), ["b"], "nor does ta marbuta");
ok(JSON.stringify(scheduleDigest(tomorrow)).includes("Do not look them up again"), "a schedule answer says it is complete, so it is not counted twice");
ok(JSON.stringify(patientFileDigest(hidden)).includes("Do not try to read it another way"), "a hidden part of the file is not fetched another way");

// --- 12. The reminder card ---------------------------------------------------------------------------

let tally: ReminderTally = { sent: 0, queued: 0, failed: 0, skipped: {} };
for (const r of [{ status: "sent" }, { status: "sent" }, { status: "skipped", reason: "already_sent" }, { status: "skipped", reason: "patient_opted_out" }, { status: "failed", reason: "missing_phone" }, { status: "queued" }, { status: "failed" }, null]) {
  tally = tallyReminder(tally, r);
}
eq(tally, { sent: 2, queued: 1, failed: 2, skipped: { already_sent: 1, patient_opted_out: 1, missing_phone: 1 } }, "each appointment's outcome is counted once; a lost request counts as failed");
const said = reminderSummary(tally, false);
ok(said.includes("sent to 2 of 8") && said.includes("already reminded") && said.includes("no phone number") && said.includes("2 failed"), "the summary says exactly how many went and why the others did not");
ok(reminderSummary({ sent: 0, queued: 0, failed: 0, skipped: { patient_automation_disabled: 3 } }, false).startsWith("No reminder was sent"), "nothing sent is never reported as sent");
ok(reminderSummary(tally, true).includes("اتبعت التذكير لـ 2 من 8"), "and in Arabic");
eq(outcomeOf({ tools: ["find_patient", "patient_file"], noAnswer: false, deep: false, acted: false }), "ready", "a patient-file answer is logged as a ready answer");
eq(outcomeOf({ tools: ["schedule"], noAnswer: false, deep: false, acted: false }), "ready", "a schedule answer is logged as a ready answer");

// --- 13. A booking is prepared, never guessed --------------------------------------------------------

eq(checkBookingAsk({ date: "2026-12-01", time: "5:30 pm", doctorName: "Omar" }, "2026-11-28"), { ok: true, time: "05:30 PM", duration: 30 }, "a time is stored the calendar's way, and a visit is 30 minutes unless said");
eq(checkBookingAsk({ date: "2026-12-01", time: "17:30", doctorName: "Omar", durationMinutes: 45 }, "2026-11-28"), { ok: true, time: "05:30 PM", duration: 45 }, "24-hour input lands in the same stored form");
ok(!checkBookingAsk({ date: "2026-11-27", time: "05:30 PM", doctorName: "Omar" }, "2026-11-28").ok, "a day that has passed is refused");
ok(!checkBookingAsk({ date: "next sunday", time: "05:30 PM", doctorName: "Omar" }, "2026-11-28").ok, "a date that is not a date is refused");
ok(!checkBookingAsk({ date: "2026-12-01", time: "evening", doctorName: "Omar" }, "2026-11-28").ok, "a time that is not a clock time is refused");
ok(!checkBookingAsk({ date: "2026-12-01", time: "05:30 PM", doctorName: " " }, "2026-11-28").ok, "no dentist named: the assistant must ask, never choose");
ok(!checkBookingAsk({ date: "2026-12-01", time: "05:30 PM", doctorName: "Omar", durationMinutes: 0 }, "2026-11-28").ok, "a zero-minute visit is refused");

const DAY = [
  { id: "d1", time: "05:00 PM", duration: 60, status: "Scheduled", doctor: "Dr. Omar Sherif", doctorId: "omar", patientId: "p7", patientName: "Ahmed" },
  { id: "d2", time: "05:30 PM", duration: 30, status: "Cancelled", doctor: "Dr. Omar Sherif", doctorId: "omar", patientId: "p8", patientName: "Sara" },
  { id: "d3", time: "10:00 AM", duration: 30, status: "Confirmed", doctor: "Dr. Hana Mostafa", doctorId: "hana", patientId: "p1", patientName: "Mona" },
];
const clash = bookingWarnings({ sameDay: DAY, patientId: "p1", doctorId: "omar", doctorName: "Dr. Omar Sherif", time: "05:30 PM", duration: 30 });
ok(clash.length === 2 && clash[0].includes("already has an appointment at that time (Ahmed)") && clash[1].includes("already has an appointment that day at 10:00 AM"), "the card says the dentist is busy, and that the patient is already booked that day; a cancelled slot blocks nothing");
eq(bookingWarnings({ sameDay: DAY, patientId: "p9", doctorId: "omar", doctorName: "Dr. Omar Sherif", time: "07:00 PM", duration: 30 }), [], "a free time for a patient with no other visit has no warning");

console.log(`sara: ${checks} checks passed`);
