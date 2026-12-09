// The ortho instalment engine: the table, the order money is applied in, the work done per day,
// lateness, and how a stopped case ends.
//
// The failures that matter: an instalment paid twice over, work counted twice (once when paid
// ahead and again when its month arrives), the opening "already paid" figure counted as work,
// and a stopped case whose lifetime work does not match the money the clinic keeps.
//
// Run with tsx: npm run test:ortho-schedule
import assert from "node:assert/strict";
import { allocateNext, orthoState, orthoTable } from "../src/lib/ortho/schedule";
import type { OrthoCase, OrthoPayment, OrthoState } from "../src/lib/ortho/types";

let checks = 0;
function eq<T>(actual: T, expected: T, message: string) {
  assert.deepEqual(actual, expected, message);
  checks++;
}

const base: OrthoCase = {
  id: "case1", patientId: "p1", patientName: "Mona", doctorId: "d1", doctorName: "Dr Ali",
  doctorHistory: [{ doctorId: "d1", doctorName: "Dr Ali", from: "2026-01-05" }],
  total: 30000, downPayment: 6000, months: 12, dueDay: 5, startDate: "2026-01-05",
  openingPaid: 0, labBills: [], status: "active",
};
let seq = 0;
const pay = (amount: number, date: string): OrthoPayment => ({ id: `pay${++seq}`, date, amount, createdAtMs: seq });

const sumWork = (s: OrthoState) => Object.values(s.workByDay).reduce((a, b) => a + b, 0);
// R1: work done so far + what is still to fall due later = the case's whole value less the opening figure.
const lifetime = (s: OrthoState, today: string) =>
  sumWork(s) + s.instalments.filter((i) => i.due > today && i.status !== "dropped").reduce((a, i) => a + (i.amount - i.paid), 0);
const owner = () => [pay(6000, "2026-01-05"), pay(2000, "2026-02-05"), pay(6000, "2026-03-05")];

// --- 1. The table --------------------------------------------------------------------------------
{
  const t = orthoTable(base);
  eq(t.length, 13, "down payment + 12 instalments");
  eq(t[0], { n: 0, due: "2026-01-05", amount: 6000 }, "the down payment is due on the start date");
  eq(t[1], { n: 1, due: "2026-02-05", amount: 2000 }, "instalment 1 a month later");
  eq(t[12], { n: 12, due: "2027-01-05", amount: 2000 }, "instalment 12 crosses the year");

  const r = orthoTable({ ...base, total: 10000, downPayment: 0, months: 3 });
  eq(r.map((x) => x.amount), [0, 3333, 3333, 3334], "whole pounds; the last one takes the rounding");

  const s = orthoTable({ ...base, dueDay: 31, startDate: "2026-01-31" });
  eq(s[1].due, "2026-02-28", "February has no 31st: its last day");
  eq(s[3].due, "2026-04-30", "April has no 31st: its last day");
}

// --- 2. The owner's example: paying ahead shortens the plan ---------------------------------------
{
  const today = "2026-03-05";
  const s = orthoState(base, owner(), [], today);
  eq(s.instalments[11].status, "paid", "the extra money paid the last instalment...");
  eq(s.instalments[12].status, "paid", "...and the one before it");
  eq(s.instalments[2].status, "paid", "this month's instalment paid first");
  eq(s.workByDay["2026-03-05"], 6000, "work that day: this month's 2000 + 4000 paid ahead");
  eq(s.workByDay["2026-01-05"], 6000, "the down payment's day");
  eq(s.workByDay["2026-02-05"], 2000, "instalment 1's day");
  eq(s.remaining, 16000, "30000 - 14000");
  eq(s.totalPaid, 14000, "everything paid");
  eq(s.lateCount, 0, "nothing late");
  eq(s.flagged, false, "not flagged");
  eq(s.nextDue, { date: "2026-04-05", amount: 2000 }, "next due: instalment 3");
  eq(lifetime(s, today), 30000, "lifetime work = total");

  // A year on: the paid-ahead months add no work when they arrive.
  const later = orthoState(base, owner(), [], "2027-02-01");
  eq(later.workByDay["2026-12-05"] ?? 0, 0, "instalment 11 was paid ahead: no work when it falls due");
  eq(later.workByDay["2027-01-05"] ?? 0, 0, "instalment 12 was paid ahead: no work when it falls due");
  eq(later.workByDay["2026-04-05"], 2000, "an unpaid instalment still counts as work on its date");
  eq(Object.keys(later.workByDay).every((d) => d <= "2027-02-01"), true, "no work after today");
  eq(lifetime(later, "2027-02-01"), 30000, "lifetime work = total, a year on");
  eq(later.lateCount, 8, "instalments 3..10 late");
  eq(later.lateAmount, 16000, "8 x 2000 late");
  eq(later.remaining, 16000, "remaining unchanged");
  eq(later.nextDue, null, "nothing still to fall due");

  // Nothing is projected: before 2026-04-05 there is no work on that day yet.
  eq(s.workByDay["2026-04-05"], undefined, "a future due date has no work yet");
}

// --- 3. Late ----------------------------------------------------------------------------------------
{
  const s = orthoState(base, [pay(6000, "2026-01-05")], [], "2026-02-06");
  eq(s.lateCount, 1, "instalment 1 unpaid a day after its date");
  eq(s.lateAmount, 2000, "its whole amount is late");
  eq(s.flagged, true, "one late instalment flags the case");
  eq(s.instalments[1].status, "late", "marked late");
  eq(s.instalments[2].status, "future", "the next one is in the future");

  const onDay = orthoState(base, [pay(6000, "2026-01-05")], [], "2026-02-05");
  eq(onDay.instalments[1].status, "due", "due today, not yet late");
  eq(onDay.lateCount, 0, "due today is not late");

  const part = orthoState(base, [pay(6000, "2026-01-05"), pay(500, "2026-02-10")], [], "2026-02-11");
  eq(part.instalments[1].status, "late", "part-paid and past its date is late");
  eq(part.lateAmount, 1500, "only the unpaid part is late");
  eq(lifetime(part, "2026-02-11"), 30000, "lifetime work = total");
}

// --- 3b. Paying a few days early (ruling R8) ------------------------------------------------------
{
  const early = [pay(6000, "2026-01-05"), pay(2000, "2026-02-03")];
  const s = orthoState(base, early, [], "2026-02-06");
  eq(s.instalments[1].status, "paid", "early money pays this month's instalment...");
  eq(s.instalments[12].status, "future", "...not the end of the plan");
  eq(s.lateCount, 0, "paying two days early is not late");
  eq(s.flagged, false, "not flagged");
  eq(s.workByDay["2026-02-03"], undefined, "no work on the payment day");
  eq(s.workByDay["2026-02-05"], 2000, "the work counts on its own due date, once");
  eq(lifetime(s, "2026-02-06"), 30000, "lifetime work = total");

  // More than this month's instalment, early: the rest comes off the end.
  const more = orthoState(base, [pay(6000, "2026-01-05"), pay(4000, "2026-02-03")], [], "2026-02-06");
  eq(more.instalments[1].status, "paid", "this month's instalment paid");
  eq(more.instalments[12].status, "paid", "the extra 2000 pays the last instalment");
  eq(more.workByDay["2026-02-03"], 2000, "only the extra is work on the payment day");
  eq(more.workByDay["2026-02-05"], 2000, "this month's instalment is work on its date");
  eq(lifetime(more, "2026-02-06"), 30000, "lifetime work = total");
}

// --- 4. Opening "already paid before"------------------------------------------------------------
{
  const c = { ...base, openingPaid: 8000 };
  const s = orthoState(c, [], [], "2026-03-01");
  eq(s.instalments[0].status, "paid", "the opening figure pays the down payment");
  eq(s.instalments[1].status, "paid", "then instalment 1 (oldest first)");
  eq(s.instalments[12].status, "future", "not the last one");
  eq(s.workByDay["2026-01-05"] ?? 0, 0, "no work from the opening figure on the start date");
  eq(s.workByDay["2026-02-05"] ?? 0, 0, "no work from the opening figure on instalment 1's date");
  eq(s.totalPaid, 8000, "totalPaid includes the opening figure");
  eq(s.remaining, 22000, "30000 - 8000");
  eq(lifetime(s, "2026-03-01"), 22000, "lifetime work = total - openingPaid");

  const later = orthoState(c, [pay(2000, "2026-03-05")], [], "2026-03-05");
  eq(later.workByDay["2026-03-05"], 2000, "the first real instalment counts as work");
  eq(lifetime(later, "2026-03-05"), 22000, "lifetime work = total - openingPaid");
}

// --- 5. Plan change: past payments re-apply ------------------------------------------------------
{
  const c = { ...base, months: 6 };
  const s = orthoState(c, owner(), [], "2026-03-05");
  eq(s.instalments.length, 7, "down + 6");
  eq(s.instalments.every((i) => i.paid <= i.amount), true, "no instalment is paid beyond its amount");
  eq(s.totalPaid, 14000, "totalPaid unchanged by a plan change");
  eq(s.remaining, 16000, "remaining unchanged by a plan change");
  eq(lifetime(s, "2026-03-05"), 30000, "lifetime work = total after the redraw");

  // Opening figure + plan change: the identity still holds.
  const o = { ...base, openingPaid: 8000, months: 6 };
  const os = orthoState(o, [pay(2000, "2026-02-05"), pay(4000, "2026-03-05")], [], "2026-03-05");
  eq(os.instalments.every((i) => i.paid <= i.amount), true, "opening + plan change: nothing over-paid");
  eq(os.instalments.slice(0, 3).map((i) => i.status), ["paid", "paid", "paid"], "opening + plan change: down, 1, 2 paid");
  eq(os.workByDay["2026-01-05"] ?? 0, 0, "opening + plan change: no work from the opening figure");
  eq(os.workByDay["2026-02-05"], 2000, "opening + plan change: only the part the opening did not pay");
  eq(os.totalPaid, 14000, "opening + plan change: totalPaid");
  eq(lifetime(os, "2026-03-05"), 22000, "opening + plan change: lifetime work = total - openingPaid");
}

// --- 6. Payment order: date, then createdAtMs, then id ---------------------------------------------
{
  const a: OrthoPayment = { id: "b", date: "2026-01-05", amount: 6000, createdAtMs: 2 };
  const b: OrthoPayment = { id: "a", date: "2026-01-05", amount: 6000, createdAtMs: 1 };
  const s1 = orthoState(base, [a, b], [], "2026-01-05");
  const s2 = orthoState(base, [b, a], [], "2026-01-05");
  eq(s1, s2, "the input order does not matter");
  eq(s1.workByDay["2026-01-05"], 12000, "down 6000 + 6000 ahead");
}

// --- 7. Stopping a case ---------------------------------------------------------------------------
{
  // keepOwed, nothing paid ahead: what fell due before the stop stays owed; nothing after it.
  const pays = [pay(6000, "2026-01-05"), pay(2000, "2026-02-05")];
  const stop = (ending: "keepOwed" | "writeOff" | "finalAmount" | "refund", extra = {}) => ({
    ...base, status: "stopped" as const, stop: { date: "2026-04-10", ending, note: "", by: "u1", ...extra },
  });
  const today = "2026-06-01";

  const k = orthoState(stop("keepOwed"), pays, [], today);
  eq(k.remaining, 4000, "keepOwed: instalments 2 and 3 still owed");
  eq(k.lateAmount, 4000, "keepOwed: remaining = the late unpaid only");
  eq(k.lateCount, 2, "keepOwed: two late");
  eq(k.instalments.filter((i) => i.status === "dropped").length, 9, "keepOwed: instalments 4..12 dropped");
  eq(sumWork(k), 12000, "keepOwed: work so far = 6000 + 2000 + 2000 + 2000, no adjustment");
  eq(k.workByDay["2026-04-10"], undefined, "keepOwed: no adjustment on the stop date");
  eq(Object.keys(k.workByDay).every((d) => d <= "2026-04-10"), true, "keepOwed: no work after the stop date");
  eq(k.nextDue, null, "keepOwed: nothing still to fall due");

  // keepOwed, then the patient pays some of what is owed after the stop.
  const kp = orthoState(stop("keepOwed"), [...pays, pay(2000, "2026-05-01")], [], today);
  eq(kp.workByDay, k.workByDay, "keepOwed: a payment after the stop changes no work day");
  eq(kp.remaining, 2000, "keepOwed: remaining goes down by the payment");
  eq(kp.lateAmount, 2000, "keepOwed: one instalment still late");
  eq(kp.instalments[2].status, "paid", "keepOwed: the oldest owed instalment is paid first");

  // keepOwed after paying ahead: the ahead money covers what was owed, and work is cut back so it
  // never counts months that will not happen.
  const ka = orthoState(stop("keepOwed"), owner(), [], today);
  eq(ka.remaining, 0, "keepOwed: the 4000 paid ahead covers instalments 3 (and nothing is owed)");
  eq(sumWork(ka), 14000, "keepOwed: lifetime work = money kept + still owed");
  eq(ka.lateCount, 0, "keepOwed: nothing late");

  const w = orthoState(stop("writeOff"), owner(), [], today);
  eq(w.remaining, 0, "writeOff: nothing more owed");
  eq(w.lateCount, 0, "writeOff: nothing late");
  eq(sumWork(w), 14000, "writeOff: lifetime work = payments");
  eq(Object.keys(w.workByDay).every((d) => d <= "2026-04-10"), true, "writeOff: no work after the stop date");

  const f = orthoState(stop("finalAmount", { finalAmount: 20000 }), owner(), [], today);
  eq(f.remaining, 6000, "finalAmount: 20000 - 14000");
  eq(sumWork(f), 20000, "finalAmount: lifetime work = finalAmount - openingPaid");
  const syn = f.instalments[f.instalments.length - 1];
  eq({ n: syn.n, due: syn.due, amount: syn.amount, status: syn.status }, { n: 13, due: "2026-04-10", amount: 6000, status: "late" }, "finalAmount: one closing instalment on the stop date");
  eq(f.lateAmount, 6000, "finalAmount: the closing instalment is late");
  eq(f.lateCount, 1, "finalAmount: one late");
  // Paying it after the stop.
  const f2 = orthoState(stop("finalAmount", { finalAmount: 20000 }), [...owner(), pay(6000, "2026-05-01")], [], today);
  eq(f2.remaining, 0, "finalAmount: paid off after the stop");
  eq(f2.instalments[f2.instalments.length - 1].status, "paid", "finalAmount: closing instalment paid");
  eq(sumWork(f2), 20000, "finalAmount: paying it adds no extra work");

  // A kept instalment part-paid at the stop: its debt moves into the closing instalment.
  const fp = orthoState(stop("finalAmount", { finalAmount: 15000 }), [pay(6000, "2026-01-05"), pay(2000, "2026-02-05"), pay(1000, "2026-03-05")], [], today);
  eq({ status: fp.instalments[2].status, paid: fp.instalments[2].paid }, { status: "dropped", paid: 1000 }, "finalAmount: the part-paid instalment is dropped, keeping what was paid");
  eq(fp.instalments[3].status, "dropped", "finalAmount: the unpaid kept instalment is dropped too");
  eq(fp.instalments[fp.instalments.length - 1].amount, 6000, "finalAmount: closing instalment = 15000 - 9000");
  eq(fp.remaining, 6000, "finalAmount: remaining = 15000 - 9000");
  eq(fp.lateAmount, 6000, "finalAmount: late counts the debt once");
  eq(fp.lateCount, 1, "finalAmount: only the closing instalment is late");
  eq(sumWork(fp), 15000, "finalAmount: lifetime work = finalAmount");

  const fo = orthoState({ ...stop("finalAmount", { finalAmount: 20000 }), openingPaid: 8000 }, [pay(2000, "2026-03-05")], [], today);
  eq(sumWork(fo), 12000, "finalAmount with an opening figure: 20000 - 8000");
  eq(fo.remaining, 10000, "finalAmount with an opening figure: 20000 - 10000");

  const r = orthoState(stop("refund", { refundAmount: 2000 }), owner(), [{ id: "r1", date: "2026-04-10", amount: 2000, createdAtMs: 99 }], today);
  eq(sumWork(r), 12000, "refund: lifetime work = payments - refund");
  eq(r.remaining, 0, "refund: nothing owed");
  eq(r.lateCount, 0, "refund: nothing late");
  eq(r.totalPaid, 14000, "refund: totalPaid is what came in");

  const rr = orthoState(stop("refund"), owner(), [{ id: "r1", date: "2026-04-10", amount: 3000, createdAtMs: 99 }], today);
  eq(sumWork(rr), 11000, "refund with no refundAmount on the stop: the refund rows' sum");
}

// --- 8. allocateNext ------------------------------------------------------------------------------
{
  eq(allocateNext(base, [], 10000, "2026-02-05"), { toDown: 6000, toInstalments: 4000, ahead: 2000 }, "down + instalment 1 + 2000 ahead");
  eq(allocateNext(base, [pay(6000, "2026-01-05"), pay(2000, "2026-02-05")], 6000, "2026-03-05"), { toDown: 0, toInstalments: 6000, ahead: 4000 }, "the owner's third payment");
  eq(allocateNext(base, [pay(6000, "2026-01-05")], 4000, "2026-02-03"), { toDown: 0, toInstalments: 4000, ahead: 2000 }, "paid early: this month's 2000 is not ahead, the rest is");
  eq(allocateNext(base, [], 3000, "2026-01-05"), { toDown: 3000, toInstalments: 0, ahead: 0 }, "a part down payment");
}

// --- 9. A case that starts on a later day (owner 2026-12-09, overturning R21) ---------------------
{
  // Opened on 2026-12-09, starts 2026-12-16; instalments on the 5th from January.
  const fut: OrthoCase = { ...base, startDate: "2026-12-16", doctorHistory: [{ doctorId: "d1", doctorName: "Dr Ali", from: "2026-12-16" }] };
  const today = "2026-12-09";

  const u = orthoState(fut, [], [], today);
  eq(u.instalments[0].status, "future", "unpaid, not started: the down payment is not late before its day");
  eq(u.lateCount, 0, "unpaid, not started: nothing late");
  eq(u.lateAmount, 0, "unpaid, not started: no late amount");
  eq(u.nextDue, { date: "2026-12-16", amount: 6000 }, "unpaid, not started: next is the down payment on the start date");
  eq(u.workByDay, {}, "unpaid, not started: no work yet");
  eq(u.remaining, 30000, "unpaid, not started: the whole total is left");
  const uLate = orthoState(fut, [], [], "2026-12-17");
  eq(uLate.instalments[0].status, "late", "unpaid, a day after the start: the down payment is late");
  eq(uLate.workByDay, { "2026-12-16": 6000 }, "unpaid, after the start: the down payment's work is on the start date");

  const downFirst = [pay(6000, "2026-12-09")];
  eq(allocateNext(fut, [], 6000, "2026-12-09"), { toDown: 6000, toInstalments: 0, ahead: 0 }, "paid before the start: it goes to the down payment");
  const d = orthoState(fut, downFirst, [], today);
  eq(d.instalments[0].status, "paid", "down paid in advance: the down payment is paid");
  eq(d.lateCount, 0, "down paid in advance: nothing late");
  eq(d.nextDue, { date: "2027-01-05", amount: 2000 }, "down paid in advance: next is instalment 1");
  eq(d.workByDay, {}, "down paid in advance: no work before the start");
  eq(d.totalPaid, 6000, "down paid in advance: 6000 in");
  eq(d.remaining, 24000, "down paid in advance: 24000 left");
  eq(orthoState(fut, downFirst, [], "2026-12-16").workByDay, { "2026-12-16": 6000 }, "down paid in advance: its work arrives on the start date");
  eq(lifetime(orthoState(fut, downFirst, [], "2028-01-01"), "2028-01-01"), 30000, "down paid in advance: R1 once every date has passed");

  const extra = [pay(8000, "2026-12-09")];
  eq(allocateNext(fut, [], 8000, "2026-12-09"), { toDown: 6000, toInstalments: 2000, ahead: 2000 }, "down + extra before the start: down first, the rest off the end");
  const e = orthoState(fut, extra, [], today);
  eq(e.instalments[0].status, "paid", "down + extra: the down payment is paid");
  eq(e.instalments[12].status, "paid", "down + extra: the extra paid the last instalment");
  eq(e.instalments[1].status, "future", "down + extra: instalment 1 is still to come");
  eq(e.lateCount, 0, "down + extra: nothing late");
  eq(e.workByDay, {}, "down + extra: no work before the start, not even the money paid ahead");
  eq(orthoState(fut, extra, [], "2026-12-16").workByDay, { "2026-12-16": 8000 }, "down + extra: the down payment and the money ahead are work on the start date");
  eq(e.remaining, 22000, "down + extra: 22000 left");
  const eAll = orthoState(fut, extra, [], "2028-01-01");
  eq(lifetime(eAll, "2028-01-01"), 30000, "down + extra: R1 once every date has passed");
  eq(Object.keys(eAll.workByDay).every((k) => k >= "2026-12-16"), true, "down + extra: no work dated before the start");

  // Stopped before it started (today, a week before the start): nothing falls due, no crash.
  const stopNow = (ending: "keepOwed" | "writeOff", c = fut) => ({ ...c, status: "stopped" as const, stop: { date: today, ending, note: "", by: "Admin" } });
  const kw = orthoState(stopNow("keepOwed"), downFirst, [], today);
  eq(kw.remaining, 0, "stopped before the start, keep owed: nothing was due yet, nothing owed");
  eq(kw.lateCount, 0, "stopped before the start: nothing late");
  eq(kw.nextDue, null, "stopped before the start: nothing falls due");
  const wo = orthoState(stopNow("writeOff"), downFirst, [], today);
  eq(Object.values(wo.workByDay).reduce((a, b) => a + b, 0), 6000, "stopped before the start, written off: lifetime work = the money kept");
}

console.log(`orthoSchedule: ${checks} checks passed`);
