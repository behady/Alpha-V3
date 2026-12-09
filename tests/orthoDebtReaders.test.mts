// Ortho money must never look like "paid in advance" against a patient's normal treatments.
//
// An ortho case records its money only as payment rows marked `orthoCaseId` (no charge row), plus
// never-stored `orthoWork` rows that later feed the work totals. Every reader that works out what a
// patient OWES has to leave both out, or a 6,000 ortho payment cancels a 600 debt on a crown and
// shows the patient 5,400 in credit.
//
// The second half of each check runs the same reader on the same rows without the ortho ones and
// demands the identical answer: proof that a row without `orthoCaseId` is read exactly as before.
//
// Run with tsx: npm run test:ortho-debts
import assert from "node:assert/strict";
import { isOrthoRow, withoutOrthoRows } from "../src/lib/ortho/isOrthoRow";
import { receivables } from "../src/lib/reports/receivables";
import { buildRecoveryList } from "../src/lib/paymentRecovery";
import { patientBalanceFromRows, patientLedgerSummary } from "../src/lib/patientLedgerBalance";
import { buildDebts, creditLines } from "../src/lib/sara/debts";
import { owedByMyPatients, owedByPatient, type DentistIdentity } from "../src/lib/dentistHome";
import { patientAccount } from "../src/lib/ledgerInsurer";
import { analyzeRecovery } from "../src/lib/revenueRecovery";
import { buildStaleBalances } from "../src/lib/automation/briefing/operations";
import type { LedgerRow } from "../src/lib/automation/briefing/data";
import { dossierLines, dossierMoney, dossierOrtho, dossierWithoutDoctors, type PatientDossier } from "../src/lib/bot/patientDossier";
import { buildPatientFile, patientFileDigest, patientFilePdfSections } from "../src/lib/sara/patientFile";
import { orthoAnswer, orthoAnswerBlock, orthoCasesWhenOn, patientOrthoSummaries } from "../src/lib/ortho/patientSummary";
import { orthoCaseFromDoc } from "../src/lib/ortho/caseDoc";
import { creditSuggestions } from "../src/lib/creditSuggestions";
import { patientCostPaid, patientHeaderTotals } from "../src/lib/patientLedgerBalance";
import { buildPaymentReceiptPayload, statementRowsAndTotals, type ReceiptLedgerTransaction } from "../src/lib/receiptRender";
import { rollupOwed, rollupPatients } from "../src/lib/reportPatients";
import { patientMoneyTotals } from "../src/lib/patientMoneyTotals";

let checks = 0;
function eq<T>(actual: T, expected: T, message: string) {
  assert.deepEqual(actual, expected, message);
  checks++;
}

const TODAY = "2026-12-09";
const NOW = Date.parse("2026-12-09T09:00:00Z");

// --- the helper ----------------------------------------------------------------------------------
{
  eq(isOrthoRow({ type: "payment", orthoCaseId: "oc1" }), true, "an ortho payment");
  eq(isOrthoRow({ type: "orthoWork" }), true, "a virtual ortho work row, even without a case id");
  eq(isOrthoRow({ type: "expense", orthoCaseId: "oc1" }), true, "an ortho refund");
  eq(isOrthoRow({ type: "payment" }), false, "a normal payment");
  eq(isOrthoRow({ type: "payment", orthoCaseId: "" }), false, "an empty case id is not ortho");
  eq(isOrthoRow({ type: "payment", orthoCaseId: "   " }), false, "a blank case id is not ortho");
  eq(isOrthoRow({ type: "payment", orthoCaseId: null }), false, "a null case id is not ortho");
  eq(isOrthoRow({ type: "payment", orthoCaseId: 5 }), false, "a non-string case id is not ortho");
  eq(withoutOrthoRows([{ id: "a", type: "payment" }, { id: "b", type: "payment", orthoCaseId: "oc1" }]).map((r) => r.id), ["a"], "the filter keeps only normal rows");
}

// --- the fixture ---------------------------------------------------------------------------------
// P1 (Ali): a crown of 1000 with 400 paid on it → owes 600. Plus an ortho case: 6000 paid, 6000 work.
// P2 (Mona): a filling of 300, unpaid → owes 300 (a second debtor, so totals are not one patient).
const NORMAL: Record<string, unknown>[] = [
  { id: "pr1", type: "procedure", patientId: "P1", patientName: "Ali", doctorId: "d1", doctorName: "Dr Nour", cost: 1000, amount: 1000, paid: 400, date: "2026-06-01", description: "Crown" },
  { id: "pay1", type: "payment", patientId: "P1", patientName: "Ali", doctorId: "d1", doctorName: "Dr Nour", procedureId: "pr1", paid: 400, amount: 400, method: "Cash", date: "2026-06-01" },
  { id: "pr2", type: "procedure", patientId: "P2", patientName: "Mona", doctorId: "d1", doctorName: "Dr Nour", cost: 300, amount: 300, paid: 0, date: "2026-07-01", description: "Filling" },
];
const ORTHO: Record<string, unknown>[] = [
  { id: "op1", type: "payment", patientId: "P1", patientName: "Ali", doctorId: "d1", doctorName: "Dr Nour", paid: 6000, amount: 6000, orthoCaseId: "oc1", procedureId: null, payerId: null, payerName: null, method: "Cash", date: "2026-06-05" },
  { id: "ow1", type: "orthoWork", patientId: "P1", patientName: "Ali", amount: 6000, orthoCaseId: "oc1", date: "2026-06-05" },
];
const WITH = [...NORMAL, ...ORTHO];
const PATIENTS = [
  { id: "P1", name: "Ali", phone: "01000000001" },
  { id: "P2", name: "Mona", phone: "01000000002" },
];
const P1_ROWS = WITH.filter((r) => r.patientId === "P1");
const P1_NORMAL = NORMAL.filter((r) => r.patientId === "P1");

// --- Outstanding Balances report -----------------------------------------------------------------
{
  const r = receivables(WITH as never, PATIENTS as never, TODAY);
  eq(r.lines.find((l) => l.patientId === "P1")?.balance, 600, "receivables: P1 owes 600, the ortho payment does not cancel it");
  eq(r.totals.credits, 0, "receivables: nobody is in credit");
  eq(r, receivables(NORMAL as never, PATIENTS as never, TODAY), "receivables: identical to the same ledger without ortho rows");
}

// --- Recover Payments ----------------------------------------------------------------------------
{
  const strip = (x: ReturnType<typeof buildRecoveryList>) => ({ ...x, scannedAt: "" });
  const r = buildRecoveryList("c1", WITH, [], PATIENTS, NOW);
  eq(r.rows.find((x) => x.patientId === "P1")?.balance, 600, "paymentRecovery: P1 owes 600");
  eq(strip(r), strip(buildRecoveryList("c1", NORMAL, [], PATIENTS, NOW)), "paymentRecovery: identical without ortho rows");
}

// --- The patient balance (WhatsApp messages) -----------------------------------------------------
{
  eq(patientBalanceFromRows(P1_ROWS), 600, "computePatientBalance: 600");
  eq(patientBalanceFromRows(P1_ROWS), patientBalanceFromRows(P1_NORMAL), "computePatientBalance: identical without ortho rows");
  const s = patientLedgerSummary(P1_ROWS);
  eq([s.billed, s.paid, s.balance], [1000, 400, 600], "send-patient-message statement: billed 1000, paid 400, still owed 600");
  eq(s.recentRows.some((x) => x.amount === 6000), false, "the statement's recent lines leave the ortho payment out");
  eq(s, patientLedgerSummary(P1_NORMAL), "send-patient-message statement: identical without ortho rows");
}

// --- Sara's debt answers -------------------------------------------------------------------------
{
  const all = buildDebts({ ledger: WITH, patients: PATIENTS, today: TODAY, filter: "all" });
  eq(all.lines.find((l) => l.patientId === "P1")?.amount, 600, "sara debts: P1 owes 600");
  eq(all, buildDebts({ ledger: NORMAL, patients: PATIENTS, today: TODAY, filter: "all" }), "sara debts: identical without ortho rows");
  const one = buildDebts({ ledger: WITH, patients: PATIENTS, today: TODAY, filter: "patient", patientId: "P1" });
  eq(one.total, 600, "sara debts, one patient: 600");
  eq(creditLines(WITH, PATIENTS), [], "sara credit list: the ortho payment is not 'paid in advance'");
  eq(creditLines(WITH, PATIENTS), creditLines(NORMAL, PATIENTS), "sara credit list: identical without ortho rows");
}

// --- Sara's patient file -------------------------------------------------------------------------
{
  const file = (ledger: Record<string, unknown>[]) =>
    buildPatientFile({ patient: { id: "P1", name: "Ali", phone: "01000000001" }, appointments: [], notes: [], ledger, today: TODAY, sees: { appointments: true, clinical: true } });
  const f = file(P1_ROWS);
  eq([f.money.charged, f.money.paid, f.money.owes, f.money.credit], [1000, 400, 600, 0], "sara patient file: charged 1000, paid 400, owes 600, no credit");
  eq(f.money, file(P1_NORMAL).money, "sara patient file: identical without ortho rows");
}

// --- Dentist home --------------------------------------------------------------------------------
{
  const me: DentistIdentity = { staffId: "d1", name: "Dr Nour", commissionPct: 30 };
  eq(owedByMyPatients(WITH, me), 900, "owedByMyPatients: 600 (Ali) + 300 (Mona)");
  eq(owedByMyPatients(WITH, me), owedByMyPatients(NORMAL, me), "owedByMyPatients: identical without ortho rows");
  eq(owedByPatient(WITH, me, "P1"), 600, "owedByPatient: Ali owes 600");
}

// --- The booking pop-up's Payment tab ------------------------------------------------------------
{
  const a = patientAccount(P1_ROWS as never);
  eq([a.cost, a.paid, a.remaining], [1000, 400, 600], "patientAccount: 1000 charged, 400 paid, 600 left");
  eq(a, patientAccount(P1_NORMAL as never), "patientAccount: identical without ortho rows");
}

// --- The AI revenue audit ------------------------------------------------------------------------
{
  const strip = (x: ReturnType<typeof analyzeRecovery>) => ({ ...x, scannedAt: "" });
  const r = analyzeRecovery("c1", WITH, [], []);
  const p1 = r.findings.find((f) => f.kind === "outstanding_balance" && f.patientId === "P1");
  eq(p1?.amount, 600, "revenueRecovery: P1's outstanding balance is 600");
  eq(strip(r), strip(analyzeRecovery("c1", NORMAL, [], [])), "revenueRecovery: identical without ortho rows");
}

// --- The owner's morning briefing ----------------------------------------------------------------
{
  const asBriefing = (r: Record<string, unknown>): LedgerRow => ({
    id: String(r.id), type: String(r.type), date: String(r.date), description: "", category: "General", method: "Cash",
    patientId: String(r.patientId || ""), patientName: String(r.patientName || ""), doctorId: "", doctorName: "",
    amount: Number(r.amount) || 0, paid: Number(r.paid) || 0, cost: Number(r.cost) || 0,
    discountAmount: 0, labFee: 0, doctorCommissionAmount: 0, clinicProfit: 0,
    ...(typeof r.orthoCaseId === "string" ? { orthoCaseId: r.orthoCaseId } : {}),
  });
  const names = new Map([["P1", "Ali"], ["P2", "Mona"]]);
  const b = buildStaleBalances(WITH.map(asBriefing), names, TODAY);
  eq(b.balances.find((x) => x.patientId === "P1")?.balance, 600, "briefing stale balances: P1 owes 600");
  eq(b, buildStaleBalances(NORMAL.map(asBriefing), names, TODAY), "briefing stale balances: identical without ortho rows");
}

// --- The WhatsApp bot's patient file -------------------------------------------------------------
{
  const m = dossierMoney(P1_ROWS);
  eq([m.charged, m.paid], [1000, 400], "bot dossier: charged 1000, paid 400");
  eq(m.lastPayment?.amount, 400, "bot dossier: the last payment is the crown payment");
  eq(m, dossierMoney(P1_NORMAL), "bot dossier: identical without ortho rows");
}

// --- The patient money screen's "apply this credit?" offers -------------------------------------
{
  // A 500 ortho instalment would fit the crown's 600 left, so it is the case that could be offered.
  const instalment = { id: "op2", type: "payment", patientId: "P1", paid: 500, amount: 500, orthoCaseId: "oc1", procedureId: null, method: "Cash", date: "2026-06-10" };
  const rows = [...P1_ROWS, instalment] as never[];
  eq(creditSuggestions(rows), [], "creditSuggestions: an ortho payment is never offered to a normal treatment");
  eq(creditSuggestions(rows), creditSuggestions(P1_NORMAL as never[]), "creditSuggestions: identical without ortho rows");
  // A normal general payment of the same size still is, so the check above is not passing by accident.
  const general = { id: "gp1", type: "payment", patientId: "P1", paid: 500, amount: 500, procedureId: null, method: "Cash", date: "2026-06-10" };
  eq(creditSuggestions([...P1_NORMAL, general] as never[]).map((s) => s.paymentId), ["gp1"], "creditSuggestions: a normal general payment is still offered");
}

// --- Screens that load the patient's rows (PatientFinance, the appointment assistant panel) -----
{
  // Both screens drop ortho rows as they load, with this filter; everything they show is worked out
  // from what is left.
  eq(withoutOrthoRows(P1_ROWS), P1_NORMAL, "the screens' filter leaves exactly the normal rows");
}

// --- Fix round 1: the patient file header, the payment pop-up, the chat side panel ---------------
{
  const h = patientHeaderTotals(P1_ROWS);
  eq([h.billed, h.paid, h.servicesDone, h.balance], [1000, 400, 1, 600], "patient file header: billed 1000, paid 400, 1 treatment, balance 600");
  eq(h, patientHeaderTotals(P1_NORMAL), "patient file header: identical without ortho rows");
  // The pop-up (QuickPaymentModal) and the WhatsApp chat side panel (ChatInfoPanel) share this sum.
  eq(patientCostPaid(P1_ROWS), { totalOwed: 1000, totalPaid: 400, balance: 600 }, "payment pop-up / chat panel: 1000 − 400 = 600");
  eq(patientCostPaid(P1_ROWS), patientCostPaid(P1_NORMAL), "payment pop-up / chat panel: identical without ortho rows");
}

// --- Fix round 1: receipts (ruling R13) ---------------------------------------------------------
{
  const asReceipt = (r: Record<string, unknown>): ReceiptLedgerTransaction => ({
    id: String(r.id), date: String(r.date), description: String(r.description || ""), type: String(r.type),
    cost: Number(r.cost) || 0, paid: Number(r.paid) || 0, method: typeof r.method === "string" ? r.method : undefined,
    procedureId: typeof r.procedureId === "string" ? r.procedureId : null,
    orthoCaseId: typeof r.orthoCaseId === "string" ? r.orthoCaseId : null,
  });
  // The ortho payment dated BEFORE the crown payment, so the crown receipt's balance-after would see it.
  const early = P1_ROWS.map((r) => (r.id === "op1" ? { ...r, date: "2026-05-20" } : r)).map(asReceipt);
  const normal = P1_NORMAL.map(asReceipt);

  const st = statementRowsAndTotals(early);
  eq(st.totals, { totalTreatment: 1000, totalPaid: 400, balance: 600 }, "statement: 1000 − 400 = 600");
  eq(st.rows.map((r) => r.id), ["pr1", "pay1"], "statement: ortho rows are not listed");
  eq(st, statementRowsAndTotals(normal), "statement: identical without ortho rows");

  const base = { clinicName: "C", clinicPhone: "", clinicAddress: "", patientName: "Ali", patientPhone: "", patientId: "P1" };
  const strip = (p: ReturnType<typeof buildPaymentReceiptPayload>) => (p ? { ...p, printedAtIso: "" } : p);
  const rc = buildPaymentReceiptPayload({ ...base, paymentId: "pay1", transactions: early });
  eq([rc?.totalTreatment, rc?.totalPaid, rc?.balance], [1000, 400, 600], "payment receipt: balance after the crown payment is 600");
  eq(strip(rc), strip(buildPaymentReceiptPayload({ ...base, paymentId: "pay1", transactions: normal })), "payment receipt: identical without ortho rows");
  eq(buildPaymentReceiptPayload({ ...base, paymentId: "op1", transactions: early })?.payment?.ledgerId, "op1", "an ortho payment is still found by id (Task 8 prints its receipt)");
}

// --- Fix round 1: the reports' patients-seen table (Owed column) --------------------------------
{
  const procs = WITH.filter((r) => r.type === "procedure") as never[];
  const others = WITH.filter((r) => r.type !== "procedure") as never[];
  const withRoll = rollupPatients(procs, others).find((r) => r.patientId === "P1")!;
  eq(withRoll.paid, 6400, "patients-seen Paid stays cash: the ortho payment counts (the ortho work row does not)");
  eq(withRoll.orthoPaid, 6000, "the ortho part of Paid is carried");
  eq(rollupOwed(withRoll), 600, "patients-seen Owed: 600, not 0");
  const normalRolls = rollupPatients(NORMAL.filter((r) => r.type === "procedure") as never[], NORMAL.filter((r) => r.type !== "procedure") as never[]);
  const normalRoll = normalRolls.find((r) => r.patientId === "P1")!;
  eq("orthoPaid" in normalRoll, false, "a patient with no ortho money gets the same rollup shape as before");
  eq(rollupOwed(normalRoll), rollupOwed(withRoll), "patients-seen Owed: identical without ortho rows");
  // Two 2-decimal figures subtracted can leave float dust (1000.3 − 400.1 = 600.1999…); Owed is to the piastre.
  eq(rollupOwed({ charged: 1000.3, paid: 6400.1, orthoPaid: 6000 }), 600.2, "rollupOwed is rounded to 2 decimals");
  eq(rollupOwed({ charged: 0.3, paid: 0.1 }), 0.2, "rollupOwed rounds without ortho money too (0.3 − 0.1)");
  eq(rollupOwed({ charged: 500, paid: 700 }), 0, "an overpaid patient owes nothing, never a negative Owed");
  // PatientDrilldown.tsx shows −rollupOwed(r) under Paid whenever it is above zero (both the phone
  // card and the table row): the same function the PDF table uses, covered by the checks above.
}

// --- Merge of main: the Money tab / dentist app totals (lib/patientMoneyTotals) ------------------
{
  const t = patientMoneyTotals(P1_ROWS as never);
  eq(t, { cost: 1000, paid: 400, awaitingInsurer: 0, balance: 600 }, "patientMoneyTotals: P1 owes 600, the ortho payment is not credit");
  eq(t, patientMoneyTotals(P1_NORMAL as never), "patientMoneyTotals: identical without ortho rows");
  eq(patientMoneyTotals(ORTHO as never), { cost: 0, paid: 0, awaitingInsurer: 0, balance: 0 }, "patientMoneyTotals: ortho rows alone are no money at all");
}

// --- Round 2 (owner overturned R11): ortho shown as its OWN block in the answers ------------------
// The bot dossier, Sara's patient file, the assistant's finance check and the dentist app's Money
// data all show the ortho case beside the account. The account figures never change; the block is
// absent (and the output identical) with no case; ortho_plans is never read with the add-on off.
{
  // Ali's case: 12,000 over a 2,000 down payment and ten monthly 1,000 instalments due on the 5th.
  const CASE = orthoCaseFromDoc("oc9", { patientId: "P1", patientName: "Ali", doctorId: "d2", doctorName: "Dr Salma", total: 12000, downPayment: 2000, months: 10, dueDay: 5, startDate: "2026-06-05", status: "active" });
  const pay = (id: string, date: string, paid: number) => ({ id, type: "payment", patientId: "P1", category: "Ortho Payment", orthoCaseId: "oc9", paid, amount: paid, method: "Cash", date });
  const ON_TIME = [pay("q0", "2026-06-05", 2000), ...["07", "08", "09", "10", "11", "12"].map((m, i) => pay(`q${i + 1}`, `2026-${m}-05`, 1000))];
  const BEHIND = ON_TIME.slice(0, 4); // nothing since September: Oct, Nov, Dec instalments are late
  const rowsOnTime = [...P1_NORMAL, ...ON_TIME];
  const rowsBehind = [...P1_NORMAL, ...BEHIND];

  // The shared answer shape.
  const onTime = patientOrthoSummaries([CASE], rowsOnTime, TODAY).map(orthoAnswer);
  eq(onTime, [{ status: "active", doctorName: "Dr Salma", startDate: "2026-06-05", total: 12000, paid: 8000, remaining: 4000, nextDue: { date: "2027-01-05", amount: 1000 }, lastPayment: { date: "2026-12-05", amount: 1000 } }], "ortho answer: paid 8,000, 4,000 left, next 1,000 on 5 Jan, no late field when nothing is late");
  const behind = patientOrthoSummaries([CASE], rowsBehind, TODAY).map(orthoAnswer);
  eq(behind[0].late, { amount: 3000, count: 3 }, "ortho answer: three instalments late, 3,000 overdue now");
  eq([behind[0].paid, behind[0].remaining, behind[0].lastPayment], [5000, 7000, { date: "2026-09-05", amount: 1000 }], "ortho answer: paid, remaining and the last ortho payment");
  eq(JSON.stringify(onTime).includes("undefined") || JSON.stringify(onTime).includes("oc9") || JSON.stringify(onTime).includes("q6"), false, "ortho answer: no internal ids, no undefined");
  const noName = orthoAnswer({ ...patientOrthoSummaries([CASE], rowsOnTime, TODAY)[0], doctorName: "" });
  eq("doctorName" in noName, false, "ortho answer: a case with no orthodontist name has no doctorName key");

  // The switch: off means the cases are never read.
  let reads = 0;
  const readCases = async () => { reads++; return [CASE]; };
  eq(await orthoCasesWhenOn({ featureOn: () => false, readCases }), [], "switch off: no cases");
  eq(await orthoCasesWhenOn({ featureOn: async () => false, readCases }), [], "switch off (async): no cases");
  eq(await orthoCasesWhenOn({ featureOn: () => { throw new Error("clinic unreadable"); }, readCases }), [], "switch unreadable: fails closed");
  eq(reads, 0, "switch off or unreadable: ortho_plans is never read");
  eq(await orthoCasesWhenOn({ featureOn: () => true, readCases }), [CASE], "switch on: the cases are read");
  eq(reads, 1, "switch on: one read");
  eq(await orthoCasesWhenOn({ featureOn: () => true, readCases: async () => { throw new Error("denied"); } }), [], "switch on, read fails: treated as no case");

  // 1. WhatsApp bot dossier.
  const base: PatientDossier = {
    finance: { charged: 1000, paid: 400, balance: 600, lastPayment: { date: "2026-06-01", amount: 400, method: "Cash" } },
    treatments: [{ name: "Crown", date: "2026-06-01" }],
    prescriptions: [],
    usualDoctor: "Dr Nour",
    visits: 2,
    lastVisit: "2026-06-01",
  };
  const before = dossierLines(base);
  eq(dossierOrtho([], rowsOnTime, TODAY), undefined, "dossier: no case, no ortho");
  const noCase = dossierOrtho([], rowsOnTime, TODAY);
  eq(dossierLines({ ...base, ...(noCase ? { ortho: noCase } : {}) }), before, "dossier: byte-for-byte the same text with no case");
  eq(before.includes("التقويم"), false, "dossier: the text without a case says nothing about ortho");
  eq(dossierMoney(rowsOnTime).paid, 400, "dossier: the normal paid figure still leaves ortho out");
  eq(dossierMoney(rowsOnTime).lastPayment, { date: "2026-06-01", amount: 400, method: "Cash" }, "dossier: the account's last payment stays the normal one (ortho's is labelled in its own line)");

  const withOrtho = dossierLines({ ...base, ortho: dossierOrtho([CASE], rowsOnTime, TODAY) });
  eq(withOrtho.startsWith(before), true, "dossier: the ortho lines are added after the unchanged text");
  const orthoText = withOrtho.slice(before.length);
  for (const bit of ["Dr Salma", "12,000", "8,000", "4,000", "1,000", "2027-01-05", "2026-12-05", "مش مديونية"]) {
    eq(orthoText.includes(bit), true, `dossier ortho line carries "${bit}"`);
  }
  eq(orthoText.includes("متأخر"), false, "dossier: nothing late, no late sentence");
  eq(withOrtho.includes("المتبقي 600"), true, "dossier: the account still says 600 left on the normal treatment");
  const behindText = dossierLines({ ...base, ortho: dossierOrtho([CASE], rowsBehind, TODAY) });
  eq(behindText.includes("متأخر من أقساط التقويم: 3 قسط بإجمالي 3,000 ج.م"), true, "dossier: late instalments named with their total");
  eq(dossierLines(dossierWithoutDoctors({ ...base, ortho: dossierOrtho([CASE], rowsOnTime, TODAY) })).includes("Dr Salma"), false, "dossier: hide-dentist-names drops the orthodontist too");
  eq(dossierLines(dossierWithoutDoctors(base)), dossierLines({ ...base, usualDoctor: undefined }), "dossier: hide-dentist-names without ortho reads as before");
  // A patient with no normal charges at all: only the ortho line, no account sentence.
  const orthoOnly = dossierLines({ treatments: [], prescriptions: [], visits: 0, ortho: dossierOrtho([CASE], ON_TIME, TODAY) });
  eq(orthoOnly.includes("الحساب:") , false, "dossier: no account sentence for an ortho-only patient");
  eq(orthoOnly.includes("التقويم مع Dr Salma"), true, "dossier: an ortho-only patient still gets the ortho line");

  // 2. Sara's patient file.
  const file = (ledger: Record<string, unknown>[], orthoCases?: ReturnType<typeof orthoCaseFromDoc>[]) =>
    buildPatientFile({ patient: { id: "P1", name: "Ali", phone: "01000000001" }, appointments: [], notes: [], ledger, today: TODAY, sees: { appointments: true, clinical: true }, ...(orthoCases ? { orthoCases } : {}) });
  const plain = file(rowsOnTime);
  eq(file(rowsOnTime, []), plain, "sara file: an empty case list is the same file");
  eq("ortho" in plain, false, "sara file: no ortho key without a case");
  eq(patientFileDigest(file(rowsOnTime, [])), patientFileDigest(plain), "sara digest: identical with no case");
  eq(patientFilePdfSections(file(rowsOnTime, []), true), patientFilePdfSections(plain, true), "sara PDF: identical with no case");
  const sara = file(rowsOnTime, [CASE]);
  eq(sara.money, plain.money, "sara file: the account figures do not move with a case");
  eq([sara.money.charged, sara.money.paid, sara.money.owes, sara.money.credit], [1000, 400, 600, 0], "sara file: still owes 600, no credit");
  eq(sara.ortho, onTime, "sara file: the ortho block is the shared answer");
  const digest = patientFileDigest(sara) as Record<string, unknown>;
  eq(digest.ortho, orthoAnswerBlock(onTime), "sara digest: the ortho block with its rule for the model");
  eq(digest.money, patientFileDigest(plain).money, "sara digest: money unchanged");
  const pdfAr = patientFilePdfSections(sara, true);
  const orthoSection = pdfAr.find((x) => (x.heading || "").startsWith("خطة التقويم"));
  eq(Boolean(orthoSection), true, "sara PDF (AR): an ortho section");
  eq(orthoSection!.rows!.map((r) => r[0]), ["دكتور التقويم", "الحالة", "إجمالي الحالة", "اتدفع لحد دلوقتي", "الباقي على الخطة", "القسط الجاي", "آخر دفعة تقويم"], "sara PDF (AR): the rows, no late row when nothing is late");
  const pdfEnBehind = patientFilePdfSections(file(rowsBehind, [CASE]), false).find((x) => (x.heading || "").startsWith("Ortho plan"))!;
  eq(pdfEnBehind.rows!.find((r) => r[0].startsWith("Late"))!, ["Late (3 instalments)", "3,000"], "sara PDF (EN): the late row when late");
  eq(patientFilePdfSections(sara, true).filter((x) => !(x.heading || "").startsWith("خطة التقويم")), patientFilePdfSections(plain, true), "sara PDF: every other section unchanged");

  // 3 + 4. The assistant's finance check and the dentist app's Money data use the same pieces:
  // patientOrthoSummaries(cases, allRows).map(orthoAnswer), added only when there is a case.
  const tool = (cases: ReturnType<typeof orthoCaseFromDoc>[]) => {
    const list = cases.length > 0 ? patientOrthoSummaries(cases, rowsBehind, TODAY).map(orthoAnswer) : [];
    return { totals: patientMoneyTotals(withoutOrthoRows(rowsBehind) as never), ...(list.length > 0 ? { ortho: list } : {}) };
  };
  eq(tool([]), { totals: patientMoneyTotals(P1_NORMAL as never) }, "route/tool: no case, the same response as before");
  eq(tool([CASE]).totals, patientMoneyTotals(P1_NORMAL as never), "route/tool: totals unchanged with a case");
  eq(tool([CASE]).ortho, behind, "route/tool: the ortho array carries the late figures");
}

console.log(`orthoDebtReaders: ${checks} checks passed`);
