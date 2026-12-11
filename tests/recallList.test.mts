// The Recalls work-list: the pure rules (lib/recalls/recallList) the list route runs.
//
// The failures that matter: a patient who no-showed three days ago already nagged; one who
// rebooked still on the list; a "Not interested" hiding the patient from every group instead of
// the one it was said on; a branch view showing another branch's patients or money; the money
// group leaking to someone without finance; and an undefined value in a write, which Firestore
// rejects.
//
// Run with tsx: npm run test:recall-list
import assert from "node:assert/strict";
import {
  buildRecallList,
  isHidden,
  outcomeDocId,
  outcomeWrite,
  recallMonths,
  type OutcomeDoc,
  type RecallCard,
  type RecallGroup,
} from "../src/lib/recalls/recallList";

let checks = 0;
function eq<T>(actual: T, expected: T, message: string) {
  assert.deepEqual(actual, expected, message);
  checks += 1;
}

const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
const TODAY = "2026-12-10";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** The date key `n` days before today (negative = after). */
const ago = (n: number) => new Date(Date.UTC(2026, 11, 10) - n * DAY).toISOString().slice(0, 10);

type Row = { id: string; [k: string]: unknown };
const BY = { uid: "u1", name: "Mona" };

function run(over: Partial<Parameters<typeof buildRecallList>[0]> = {}) {
  return buildRecallList({
    patients: [],
    appointments: [],
    notes: [],
    plans: [],
    ledger: [],
    outcomes: {},
    settings: { intervalMonths: 6 },
    todayKey: TODAY,
    nowMs: NOW,
    branchId: "",
    includeMoney: true,
    clinicId: "c1",
    ...over,
  });
}
const ids = (cards: RecallCard[]) => cards.map((c) => c.patientId);

// ---------------------------------------------------------------- recallMonths

eq(recallMonths(undefined, undefined), 6, "nothing set: 6 months");
eq(recallMonths(null, null), 6, "null settings: 6 months");
eq(recallMonths({ intervalMonths: 4 }, { recallAfterMonths: 9 }), 4, "recall setting wins");
eq(recallMonths({}, { recallAfterMonths: 9 }), 9, "else the WhatsApp recall setting");
eq(recallMonths({ intervalMonths: 0 }, { recallAfterMonths: 0 }), 6, "zero is unset");
eq(recallMonths({ intervalMonths: "x" }, { recallAfterMonths: "3" }), 3, "junk skipped, a numeric string read");

// ---------------------------------------------------------------- the main fixture

const patients: Row[] = [
  { id: "p_c59", name: "Five Nine", phone: "01000000001" },
  { id: "p_c61", name: "Six One", phone: "01000000002", whatsappOptOut: true },
  { id: "p_arrived", name: "Legacy Arrived", phone: "01000000003" },
  { id: "p_never", name: "Never Came", phone: "01000000004" },
  { id: "p_upc_cancel", name: "Upcoming Cancelled", phone: "01000000005" },
  { id: "p_upc_real", name: "Upcoming Real", phone: "01000000006" },
  { id: "p_upc_resched", name: "Upcoming Rescheduled", phone: "01000000007" },
  { id: "p_plan_acc", name: "Plan Accepted" },
  { id: "p_plan_pres", name: "Plan Presented" },
  { id: "p_plan_fin", name: "Plan Finished" },
  { id: "p_plan_v2act", name: "Plan V2 Active" },
  { id: "p_plan_multi", name: "Plan Multi" },
  { id: "p_plan_del", name: "Plan Deleted" },
  { id: "p_plan_booked", name: "Plan Booked" },
  { id: "p_ns3", name: "No Show 3" },
  { id: "p_ns8", name: "No Show 8" },
  { id: "p_ns8_future", name: "No Show 8 Rebooked Ahead" },
  { id: "p_ns10_came", name: "No Show 10 Came Back" },
  { id: "p_cx_resched", name: "Cancelled Then Rescheduled" },
  { id: "p_ns100", name: "No Show 100" },
  { id: "p_two_missed", name: "Two Missed" },
  { id: "p_both", name: "Checkup And Plan", mobile: "01000000099" },
  { id: "p_owes", name: "Owes" },
];

const appointments: Row[] = [
  // check-up: 6 months = 183 days
  { id: "a1", patientId: "p_c59", date: ago(180), status: "Completed" },
  { id: "a2", patientId: "p_arrived", date: ago(200), status: "Arrived" },
  { id: "a3", patientId: "p_never", date: ago(300), status: "Cancelled" },
  { id: "a4", patientId: "p_upc_cancel", date: ago(200), status: "Checking Out" },
  { id: "a5", patientId: "p_upc_cancel", date: ago(-1), status: "Cancelled" },
  { id: "a6", patientId: "p_upc_real", date: ago(200), status: "Completed" },
  { id: "a7", patientId: "p_upc_real", date: ago(-1), status: "Scheduled" },
  { id: "a8", patientId: "p_upc_resched", date: ago(200), status: "Completed" },
  { id: "a9", patientId: "p_upc_resched", date: ago(-3), status: "Rescheduled" },
  // plans
  { id: "a10", patientId: "p_plan_booked", date: TODAY, status: "Confirmed" },
  // missed
  { id: "a11", patientId: "p_ns3", date: ago(3), status: "No Show" },
  { id: "a12", patientId: "p_ns8", date: ago(8), status: "No Show" },
  { id: "a13", patientId: "p_ns8_future", date: ago(8), status: "No Show" },
  { id: "a14", patientId: "p_ns8_future", date: ago(-5), status: "Scheduled" },
  { id: "a15", patientId: "p_ns10_came", date: ago(10), status: "No Show" },
  { id: "a16", patientId: "p_ns10_came", date: ago(5), status: "Completed" },
  { id: "a17", patientId: "p_cx_resched", date: ago(20), status: "Cancelled" },
  { id: "a18", patientId: "p_cx_resched", date: ago(15), status: "Rescheduled" },
  { id: "a19", patientId: "p_ns100", date: ago(100), status: "No Show" },
  { id: "a20", patientId: "p_two_missed", date: ago(30), status: "No Show" },
  { id: "a21", patientId: "p_two_missed", date: ago(12), status: "Cancelled" },
  // both groups
  { id: "a22", patientId: "p_both", date: ago(400), status: "In Chair" },
];

const notes: Row[] = [
  { id: "n1", patientId: "p_c61", date: new Date(Date.UTC(2026, 11, 10) - 186 * DAY).toISOString() },
];

const plans: Row[] = [
  { id: "pl1", patientId: "p_plan_acc", status: "accepted", title: "Crowns", total: 5000 },
  { id: "pl2", patientId: "p_plan_pres", status: "presented", title: "Shown only", total: 9000 },
  { id: "pl3", patientId: "p_plan_fin", planVersion: 2, planStatus: "finished", status: "accepted", title: "Done", total: 7000 },
  { id: "pl4", patientId: "p_plan_v2act", planVersion: 2, planStatus: "active", status: "accepted", title: "Implants", total: 8000 },
  { id: "pl5", patientId: "p_plan_multi", status: "accepted", title: "Small", total: 1000 },
  { id: "pl6", patientId: "p_plan_multi", status: "accepted", title: "Big", total: 3000 },
  { id: "pl7", patientId: "p_plan_del", status: "deleted", title: "Gone", total: 4000 },
  { id: "pl8", patientId: "p_plan_del", status: "accepted", title: "Gone too", total: 4000, deleted: true },
  { id: "pl9", patientId: "p_plan_booked", status: "accepted", title: "Booked already", total: 6000 },
  { id: "pl10", patientId: "p_both", status: "accepted", title: "Bridge", total: 2000 },
];

const ledger: Row[] = [
  { id: "L1", patientId: "p_owes", type: "procedure", amount: 1000, date: ago(40) },
  { id: "L2", patientId: "p_owes", type: "payment", paid: 400, date: ago(30) },
  { id: "L3", patientId: "p_both", type: "procedure", amount: 300, date: ago(400) },
  // owed only by an unknown patient: not a card (no record to call or answer on)
  { id: "L4", patientId: "p_gone", type: "procedure", amount: 999, date: ago(10) },
];

const base = { patients, appointments, notes, plans, ledger };
const r = run(base);

// --- check-up due ---
const checkup = ids(r.groups.checkup);
eq(checkup.includes("p_c59"), false, "5.9 months since the visit: not due");
eq(checkup.includes("p_c61"), true, "6.1 months since a clinical note: due");
eq(checkup.includes("p_arrived"), true, "a legacy Arrived counts as attended");
eq(checkup.includes("p_never"), false, "never visited (only a Cancelled): skipped");
eq(checkup.includes("p_upc_cancel"), true, "an upcoming Cancelled booking does not hide");
eq(checkup.includes("p_upc_real"), false, "an upcoming Scheduled booking hides");
eq(checkup.includes("p_upc_resched"), true, "an upcoming Rescheduled marker does not hide");
eq(checkup[0], "p_both", "most overdue first");
const c61 = r.groups.checkup.find((c) => c.patientId === "p_c61")!;
eq(c61.detail, { lastVisitDate: ago(186), daysOverdue: 3 }, "check-up detail: last visit and days overdue");
eq(c61.phone, "01000000002", "phone");
eq(c61.whatsappOptOut, true, "opt-out carried to the card");
eq(c61.group, "checkup", "group on the card");
eq(c61.name, "Six One", "name");
eq("answer" in c61, false, "no answer key when nobody answered");
eq(r.groups.checkup.find((c) => c.patientId === "p_both")!.phone, "01000000099", "phone from another phone field");

// --- unfinished plan ---
eq(ids(r.groups.plan), ["p_plan_v2act", "p_plan_acc", "p_plan_multi", "p_both"], "agreed plans only, biggest total first");
const multi = r.groups.plan.find((c) => c.patientId === "p_plan_multi")!;
eq(multi.detail, { planId: "pl6", planTitle: "Big", planTotal: 3000 }, "several agreed plans: one card, the largest");

// --- missed, not rebooked (Review Focus 2) ---
const missed = ids(r.groups.missed);
eq(missed.includes("p_ns3"), false, "no-show 3 days ago: not yet");
eq(missed.includes("p_ns8"), true, "no-show 8 days ago: in");
eq(missed.includes("p_ns8_future"), false, "8 days ago with a new booking ahead: out");
eq(missed.includes("p_ns10_came"), false, "10 days ago and came in 5 days ago: out");
eq(missed.includes("p_cx_resched"), true, "a Rescheduled marker after it is not a rebooking");
eq(missed.includes("p_ns100"), false, "older than 90 days: out");
eq(missed.includes("p_two_missed"), true, "two misses: in");
const two = r.groups.missed.find((c) => c.patientId === "p_two_missed")!;
eq(two.detail, { missedDate: ago(12), missedStatus: "Cancelled" }, "the latest miss is the detail");
eq(missed, ["p_cx_resched", "p_two_missed", "p_ns8"], "missed: the longest waiting first (20, 12, 8 days ago)");

// --- owes money ---
eq(ids(r.groups.owes), ["p_owes", "p_both"], "owes: biggest balance first, unknown patients left out");
eq(r.groups.owes[0].detail, { balance: 600 }, "owes detail: the Recover Payments balance");

// --- counts ---
for (const g of ["checkup", "plan", "missed", "owes"] as RecallGroup[]) {
  eq(r.counts[g], r.groups[g].length, `count matches cards: ${g}`);
}

// --- includeMoney false ---
const noMoney = run({ ...base, includeMoney: false });
eq(noMoney.groups.owes, [], "no money: owes empty");
eq(noMoney.counts.owes, 0, "no money: owes count 0");
eq(ids(noMoney.groups.checkup), checkup, "no money: other groups unchanged");

// ---------------------------------------------------------------- answers (Review Focus 3)

// not_interested on check-up for a patient who is also in the plan group
const ni = outcomeWrite(null, "not_interested", { nowMs: NOW, reason: "  moved away  ", by: BY, branchId: "" });
eq(ni, { outcome: "not_interested", tries: 0, atMs: NOW, by: BY, branchId: null, reason: "moved away" }, "not interested write");
const withNi = run({ ...base, outcomes: { [outcomeDocId("checkup", "p_both")]: ni } });
eq(ids(withNi.groups.checkup).includes("p_both"), false, "not interested: hidden from check-up");
eq(ids(withNi.groups.plan).includes("p_both"), true, "not interested: still in its other group");
eq(withNi.counts.checkup, r.counts.checkup - 1, "count drops by one");
const back = run({ ...base, outcomes: { [outcomeDocId("checkup", "p_both")]: ni }, nowMs: NOW + 90 * DAY + 1 });
const backCard = back.groups.checkup.find((c) => c.patientId === "p_both");
eq(Boolean(backCard), true, "not interested: back after 90 days");
eq(backCard!.answer, { outcome: "not_interested", tries: 0, atMs: NOW, byName: "Mona" }, "and shows the old answer");
eq(ids(run({ ...base, outcomes: {} }).groups.checkup).includes("p_both"), true, "undo (doc deleted): back at once");
eq(isHidden(ni, NOW + 89 * DAY), true, "hidden on day 89");

// no_answer twice → tries 2, hidden 2 hours
const na1 = outcomeWrite(null, "no_answer", { nowMs: NOW, by: BY, branchId: "b1" });
const na2 = outcomeWrite(na1, "no_answer", { nowMs: NOW + 3 * HOUR, by: BY, branchId: "b1" });
eq(na1.tries, 1, "no answer once: 1");
eq(na2.tries, 2, "no answer twice: 2");
eq(na2.branchId, "b1", "branch kept");
eq(isHidden(na2, NOW + 4 * HOUR), true, "no answer: hidden for 2 hours");
eq(isHidden(na2, NOW + 5 * HOUR), false, "no answer: back after 2 hours");
const naList = run({ ...base, outcomes: { [outcomeDocId("missed", "p_ns8")]: na2 }, nowMs: NOW + 5 * HOUR });
eq(naList.groups.missed.find((c) => c.patientId === "p_ns8")!.answer, { outcome: "no_answer", tries: 2, atMs: NOW + 3 * HOUR, byName: "Mona" }, "card shows No answer ×2");
eq(ids(run({ ...base, outcomes: { [outcomeDocId("missed", "p_ns8")]: na2 }, nowMs: NOW + 4 * HOUR }).groups.missed).includes("p_ns8"), false, "hidden inside the 2 hours");

// call_later hidden until its time, then back
const later = outcomeWrite(na2, "call_later", { nowMs: NOW, laterUntilMs: NOW + DAY, by: BY, branchId: "" });
eq(later.laterUntilMs, NOW + DAY, "call later keeps its time");
eq(later.tries, 2, "call later keeps the no-answer count");
eq(isHidden(later, NOW + DAY - 1), true, "call later: hidden before its time");
eq(isHidden(later, NOW + DAY), false, "call later: back at its time");
const laterKey = { [outcomeDocId("plan", "p_plan_acc")]: later };
eq(ids(run({ ...base, outcomes: laterKey, nowMs: NOW + HOUR }).groups.plan).includes("p_plan_acc"), false, "call later: off the list");
eq(ids(run({ ...base, outcomes: laterKey, nowMs: NOW + DAY + 1 }).groups.plan).includes("p_plan_acc"), true, "call later: back on the list");

// booked never hides by itself
const booked = outcomeWrite(null, "booked", { nowMs: NOW, by: BY, branchId: "" });
eq(isHidden(booked, NOW), false, "booked does not hide");
eq(isHidden(null, NOW), false, "no doc: not hidden");

// no undefined in any write
const writes: OutcomeDoc[] = [
  outcomeWrite(null, "booked", { nowMs: NOW, by: BY, branchId: "" }),
  outcomeWrite(null, "no_answer", { nowMs: NOW, by: BY, branchId: "" }),
  outcomeWrite(null, "not_interested", { nowMs: NOW, by: BY, branchId: "" }),
  outcomeWrite(null, "not_interested", { nowMs: NOW, reason: undefined, by: BY, branchId: "b2" }),
  outcomeWrite(null, "call_later", { nowMs: NOW, laterUntilMs: NOW + HOUR, by: BY, branchId: "" }),
  outcomeWrite(ni, "booked", { nowMs: NOW, reason: "ignored", laterUntilMs: NOW + HOUR, by: BY, branchId: "" }),
];
const hasUndefined = (v: unknown): boolean =>
  v === undefined || (v !== null && typeof v === "object" && Object.values(v as object).some(hasUndefined));
for (const w of writes) eq(hasUndefined(w), false, `no undefined in ${w.outcome}`);
eq("reason" in writes[2], false, "no reason given: no reason key");
eq("laterUntilMs" in writes[1], false, "no answer: no laterUntilMs key");
eq("reason" in writes[5], false, "booked drops the old reason");
eq("laterUntilMs" in writes[5], false, "booked carries no later time");
eq(outcomeWrite(null, "not_interested", { nowMs: NOW, reason: "x".repeat(300), by: BY, branchId: "" }).reason!.length, 200, "reason capped at 200");

// ---------------------------------------------------------------- branches (Review Focus 4)

const bPatients: Row[] = [
  { id: "pA", name: "A patient" },
  { id: "pB", name: "B patient" },
  { id: "pDocB", name: "B by patient doc", branchId: "B" },
  { id: "pMoved", name: "Moved to A" },
];
const bAppts: Row[] = [
  { id: "x1", patientId: "pA", date: ago(200), status: "Completed", branchId: "A" },
  { id: "x2", patientId: "pB", date: ago(200), status: "Completed", branchId: "B" },
  { id: "x3", patientId: "pMoved", date: ago(300), status: "Completed", branchId: "B" },
  { id: "x4", patientId: "pMoved", date: ago(250), status: "Completed", branchId: "A" },
];
const bNotes: Row[] = [{ id: "y1", patientId: "pDocB", date: ago(220) }];
const bLedger: Row[] = [
  { id: "z1", patientId: "pA", type: "procedure", amount: 600, date: ago(10), branchId: "A" },
  { id: "z2", patientId: "pB", type: "procedure", amount: 900, date: ago(10), branchId: "B" },
  { id: "z3", patientId: "pMoved", type: "procedure", amount: 1000, date: ago(10), branchId: "A" },
  { id: "z4", patientId: "pMoved", type: "procedure", amount: 500, date: ago(10), branchId: "B" },
];
const bBase = { patients: bPatients, appointments: bAppts, notes: bNotes, ledger: bLedger };
const all = run({ ...bBase, branchId: "" });
eq(ids(all.groups.checkup).sort(), ["pA", "pB", "pDocB", "pMoved"], "all branches: every patient");
eq(all.groups.owes.find((c) => c.patientId === "pMoved")!.detail.balance, 1500, "all branches: all the money");
const a = run({ ...bBase, branchId: "A" });
eq(ids(a.groups.checkup).sort(), ["pA", "pMoved"], "branch A: its patients only (latest appointment decides)");
eq(ids(a.groups.owes), ["pMoved", "pA"], "branch A: its own patients only (pB is not listed)");
eq(a.groups.owes.find((c) => c.patientId === "pMoved")!.detail.balance, 1500, "branch A: the clinic-wide balance, charges at B included");
const b = run({ ...bBase, branchId: "B" });
eq(ids(b.groups.checkup).sort(), ["pB", "pDocB"], "branch B: patient doc branch when no appointment carries one");
eq(ids(b.groups.owes), ["pB"], "branch B: only B's patients (pMoved now belongs to A)");

// Owes: the balance is clinic-wide; the branch only picks who is listed.
{
  const paidElsewhere = {
    patients: [{ id: "pX", name: "Paid At B" }],
    appointments: [{ id: "q1", patientId: "pX", date: ago(40), status: "Completed", branchId: "A" }],
    ledger: [
      { id: "m1", patientId: "pX", type: "procedure", amount: 1000, date: ago(40), branchId: "A" },
      { id: "m2", patientId: "pX", type: "payment", paid: 1000, date: ago(20), branchId: "B" },
    ],
  };
  eq(ids(run({ ...paidElsewhere, branchId: "A" }).groups.owes), [], "charged at A, paid at B: no card in A");
  eq(ids(run({ ...paidElsewhere, branchId: "B" }).groups.owes), [], "charged at A, paid at B: no card in B");
  eq(ids(run({ ...paidElsewhere, branchId: "" }).groups.owes), [], "charged at A, paid at B: no card in All");

  const oldDebt = {
    patients: [{ id: "pY", name: "Old Debt" }],
    appointments: [{ id: "q2", patientId: "pY", date: ago(10), status: "Completed", branchId: "A" }],
    ledger: [
      { id: "m3", patientId: "pY", type: "procedure", amount: 1000, date: ago(400) },
      { id: "m4", patientId: "pY", type: "payment", paid: 1000, date: ago(30), branchId: "A" },
      { id: "m5", patientId: "pY", type: "procedure", amount: 500, date: ago(10), branchId: "A" },
    ],
  };
  const yA = run({ ...oldDebt, branchId: "A" });
  eq(ids(yA.groups.owes), ["pY"], "old branchless charge paid at A + new unpaid A charge: listed in A");
  eq(yA.groups.owes[0].detail, { balance: 500 }, "and owes what is really left (500)");
  eq(ids(run({ ...oldDebt, branchId: "B" }).groups.owes), [], "and not listed in B");

  const bOnly = {
    patients: [{ id: "pZ", name: "Branch B Only", branchId: "B" }],
    ledger: [{ id: "m6", patientId: "pZ", type: "procedure", amount: 700, date: ago(10), branchId: "A" }],
  };
  eq(ids(run({ ...bOnly, branchId: "A" }).groups.owes), [], "a branch-B patient never appears in A's view, even with an A-stamped charge");
  eq(ids(run({ ...bOnly, branchId: "B" }).groups.owes), ["pZ"], "the branch-B patient is listed in B");
  eq(ids(run({ ...bOnly, branchId: "" }).groups.owes), ["pZ"], "and in All");
}

// Tries: an answer over 30 days old is an earlier round.
{
  const old = outcomeWrite(null, "no_answer", { nowMs: NOW - 31 * DAY, by: BY, branchId: "" });
  const old3: OutcomeDoc = { ...old, tries: 3 };
  eq(outcomeWrite(old3, "no_answer", { nowMs: NOW, by: BY, branchId: "" }).tries, 1, "no answer after 31 days: a new round, tries 1");
  eq(outcomeWrite(old3, "call_later", { nowMs: NOW, laterUntilMs: NOW + HOUR, by: BY, branchId: "" }).tries, 0, "any answer after 31 days: the old count is not carried");
  const recent3: OutcomeDoc = { ...old3, atMs: NOW - 29 * DAY };
  eq(outcomeWrite(recent3, "no_answer", { nowMs: NOW, by: BY, branchId: "" }).tries, 4, "no answer within 30 days: counts on (4)");
  const edge: OutcomeDoc = { ...old3, atMs: NOW - 30 * DAY };
  eq(outcomeWrite(edge, "no_answer", { nowMs: NOW, by: BY, branchId: "" }).tries, 4, "exactly 30 days: still the same round");

  // The card's tag: an old answer shows no "No answer ×N".
  const oldCard = run({ ...base, outcomes: { [outcomeDocId("missed", "p_ns8")]: { ...old3, atMs: NOW - 31 * DAY } } })
    .groups.missed.find((c) => c.patientId === "p_ns8")!;
  eq(oldCard.answer!.tries, 0, "answer over 30 days old: no tries on the card");
  eq(oldCard.answer!.outcome, "no_answer", "the answer itself is still there");
  const freshCard = run({ ...base, outcomes: { [outcomeDocId("missed", "p_ns8")]: { ...old3, atMs: NOW - 3 * DAY } } })
    .groups.missed.find((c) => c.patientId === "p_ns8")!;
  eq(freshCard.answer!.tries, 3, "answer 3 days old: No answer ×3");
}

// ---------------------------------------------------------------- Task 2 follow-ups

// A future slot already marked Cancelled is not a miss yet: it must not hide an earlier no-show.
{
  const r = run({
    patients: [{ id: "pf", name: "Future Cancel" }],
    appointments: [
      { id: "f1", patientId: "pf", date: ago(10), status: "No Show" },
      { id: "f2", patientId: "pf", date: ago(-5), status: "Cancelled" },
    ],
  });
  eq(ids(r.groups.missed), ["pf"], "missed: a future Cancelled slot does not hide a real no-show 10 days ago");
  eq(r.groups.missed[0].detail, { missedDate: ago(10), missedStatus: "No Show" }, "missed: the detail is the real miss, not the future slot");
  const onlyFuture = run({
    patients: [{ id: "pf2", name: "Only Future" }],
    appointments: [{ id: "f3", patientId: "pf2", date: ago(-8), status: "Cancelled" }],
  });
  eq(ids(onlyFuture.groups.missed), [], "missed: only a future Cancelled slot is no miss at all");
}

// A Planned clinical note (an insurance approval's not-yet-done line, a plan line) is not a visit.
{
  const r = run({
    patients: [
      { id: "pp", name: "Planned Approval" },
      { id: "po", name: "Ongoing Note" },
      { id: "pn", name: "Only Planned" },
    ],
    notes: [
      { id: "n1", patientId: "pp", date: ago(200), status: "Completed" },
      { id: "n2", patientId: "pp", date: ago(5), status: "Planned", claimId: "cl1" },
      { id: "n3", patientId: "po", date: ago(200), status: "Completed" },
      { id: "n4", patientId: "po", date: ago(5), status: "Ongoing" },
      { id: "n5", patientId: "pn", date: ago(300), status: "Planned" },
    ],
  });
  eq(ids(r.groups.checkup), ["pp"], "checkup: a Planned note does not reset the clock; Ongoing does; Planned alone is never-visited");
  eq(r.groups.checkup[0].detail.lastVisitDate, ago(200), "checkup: the last visit is the Completed note");
}

console.log(`recall list: ${checks} checks passed`);
