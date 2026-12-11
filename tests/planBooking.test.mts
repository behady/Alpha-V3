/**
 * Dentist web part 9, Task 1: which plan jobs can be booked, and which are booked.
 *
 *   npm run test:plan-booking
 *
 * A booking holds plan jobs in `planItems` on the appointment. Nothing is written to the plan or
 * the ledger: "booked" is read from the live appointments, so a cancelled / no-show / rescheduled
 * appointment (or one whose day has passed) gives its jobs back by itself. Pure: no Firestore.
 */
import assert from "node:assert/strict";
import {
  PLAN_ITEMS_FIELD,
  agreedWorkOffer,
  bookedWords,
  bookingMinutes,
  holdsJobs,
  liveBookings,
  planItemKey,
  planItemsPayload,
  toPlanItems,
  upcomingPlanVisits,
  type PlanItem,
} from "../src/lib/planBooking";
import { blankLine, type PlanLine, type PlanV2 } from "../src/lib/plansV2";
import type { ClinicalNoteLite } from "../src/lib/planProgress";

let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

const L = (id: string, o: Partial<PlanLine> = {}): PlanLine =>
  blankLine({ id, serviceId: `s-${id}`, serviceName: `Svc ${id}`, teeth: [16], unitPrice: 1000, minutes: 30, ...o });
const plan = (lines: PlanLine[], o: Partial<PlanV2> = {}): PlanV2 => ({
  planVersion: 2,
  title: "Upper work",
  planStatus: "active",
  options: [{ id: "A", letter: "A", name: "", lines }],
  chosenOptionId: "A",
  dentistId: "dr",
  dentistName: "Ali",
  planDiscount: { value: 0, mode: "pct" },
  ...o,
});
const N = (id: string, lineId: string, visit: number, status: string): ClinicalNoteLite => ({
  id, planId: "P", planOptionId: "A", planLineId: lineId, planVisit: visit, status,
});
const item = (lineId: string, visit = 1, o: Partial<PlanItem> = {}): PlanItem => ({
  planId: "P", optionId: "A", lineId, visit, serviceName: `Svc ${lineId}`, teeth: [16], minutes: 30, ...o,
});
const appt = (id: string, date: string, status: string, items: PlanItem[] | undefined) => ({
  id, date, status, ...(items ? { planItems: items } : {}),
});
const TODAY = "2026-12-10";

// ---------------------------------------------------------------------------------------- parsing

check("toPlanItems: tolerant — junk, missing ids, bad visits dropped; teeth/minutes cleaned; repeats once", () => {
  assert.deepEqual(toPlanItems(undefined), []);
  assert.deepEqual(toPlanItems("x"), []);
  const out = toPlanItems([
    null,
    { planId: "P", lineId: "a" },
    { planId: "P", optionId: "A", lineId: "b", visit: 2, serviceName: "Crown", teeth: [16, "x", 99, 17], minutes: "45" },
    { planId: "P", optionId: "A", lineId: "b", visit: 2, serviceName: "Crown again" },
    { planId: "P", optionId: "A", lineId: "c", visit: 0 },
    { planId: "", optionId: "A", lineId: "d", visit: 1 },
  ]);
  assert.deepEqual(out, [
    { planId: "P", optionId: "", lineId: "a", visit: 1, serviceName: "", teeth: [], minutes: 0 },
    { planId: "P", optionId: "A", lineId: "b", visit: 2, serviceName: "Crown", teeth: [16, 17], minutes: 45 },
  ]);
  assert.equal(planItemKey(out[1]), "b:2");
});

check("planItemsPayload: never undefined; only the seven fields", () => {
  const p = planItemsPayload([{ ...item("a"), extra: "no" } as unknown as PlanItem]);
  assert.deepEqual(p, [{ planId: "P", optionId: "A", lineId: "a", visit: 1, serviceName: "Svc a", teeth: [16], minutes: 30 }]);
  assert.equal(JSON.stringify(p).includes("undefined"), false);
  assert.equal(PLAN_ITEMS_FIELD, "planItems");
});

// ---------------------------------------------------------------------------------------- booked

check("holdsJobs: cancelled / no-show / rescheduled / a past day release the jobs", () => {
  assert.equal(holdsJobs({ id: "x", date: "2026-12-14", status: "Scheduled" }, TODAY), true);
  assert.equal(holdsJobs({ id: "x", date: TODAY, status: "Completed" }, TODAY), true);
  for (const s of ["Cancelled", "Canceled", "No Show", "no-show", "Rescheduled"]) {
    assert.equal(holdsJobs({ id: "x", date: "2026-12-14", status: s }, TODAY), false, s);
  }
  assert.equal(holdsJobs({ id: "x", date: "2026-12-09", status: "Confirmed" }, TODAY), false);
  // No `today` given: the day is not looked at.
  assert.equal(holdsJobs({ id: "x", date: "2026-12-09", status: "Confirmed" }), true);
});

check("liveBookings: line+visit → the earliest live appointment holding it; own appointment can be left out", () => {
  const appts = [
    appt("a1", "2026-12-20", "Scheduled", [item("x"), item("y", 2)]),
    appt("a2", "2026-12-14", "Confirmed", [item("x")]),
    appt("a3", "2026-12-12", "Cancelled", [item("z")]),
    appt("a4", "2026-12-12", "Scheduled", undefined),
  ];
  const m = liveBookings(appts, { today: TODAY });
  assert.deepEqual(m.get("x:1"), { appointmentId: "a2", date: "2026-12-14" });
  assert.deepEqual(m.get("y:2"), { appointmentId: "a1", date: "2026-12-20" });
  assert.equal(m.has("z:1"), false);
  const own = liveBookings(appts, { today: TODAY, excludeAppointmentId: "a2" });
  assert.deepEqual(own.get("x:1"), { appointmentId: "a1", date: "2026-12-20" });
});

// ---------------------------------------------------------------------------------------- the offer

const lines = [
  L("planned"),
  L("charged"),
  L("started"),
  L("done"),
  L("cancelled", { cancelled: true }),
  L("rct", { visits: 3, teeth: [36], minutes: 60 }),
  L("join", { teeth: [11], joinPrev: true, minutes: 20 }),
];
const P = plan(lines);
const notes = [
  N("n-ch", "charged", 1, "Planned"),
  N("n-st", "started", 1, "Ongoing"),
  N("n-dn", "done", 1, "Completed"),
  N("n-r1", "rct", 1, "Completed"),
];

check("offer: done, cancelled and started jobs are not offered; planned and charged-not-started are", () => {
  const offer = agreedWorkOffer([{ id: "P", plan: P }], notes, [], TODAY);
  const keys = offer.flatMap((g) => g.items.map(planItemKey));
  assert.ok(keys.includes("planned:1"));
  assert.ok(keys.includes("charged:1"), "charged but not started still needs a visit");
  for (const k of ["started:1", "done:1", "cancelled:1", "rct:1"]) assert.equal(keys.includes(k), false, k);
  // The root canal's first visit is done: its visits 2 and 3 are still to book.
  assert.ok(keys.includes("rct:2") && keys.includes("rct:3"));
});

check("offer: grouped by plan visit, in order; the first group is pre-ticked, the rest are not", () => {
  const offer = agreedWorkOffer([{ id: "P", plan: P }], notes, [], TODAY);
  assert.ok(offer.length >= 2);
  const visits = offer.map((g) => g.visit);
  assert.deepEqual(visits, visits.slice().sort((a, b) => a - b));
  assert.equal(offer[0].preTicked, true);
  assert.ok(offer.slice(1).every((g) => !g.preTicked));
  assert.ok(offer.every((g) => g.title === "Upper work" && g.planId === "P"));
  // "Same visit as above" rides in the root canal's last visit.
  const withJoin = offer.find((g) => g.items.some((i) => i.lineId === "join"));
  assert.ok(withJoin && withJoin.items.some((i) => i.lineId === "rct" && i.visit === 3));
  // Items carry what the appointment shows even if the plan changes later.
  const rct2 = offer.flatMap((g) => g.items).find((i) => i.lineId === "rct" && i.visit === 2)!;
  assert.deepEqual(rct2, { planId: "P", optionId: "A", lineId: "rct", visit: 2, serviceName: "Svc rct", teeth: [36], minutes: 60 });
});

check("Review Focus 2: a job booked in a live appointment is not offered; cancelled, it is offered again", () => {
  const first = appt("a1", "2026-12-14", "Scheduled", [item("planned")]);
  const held = agreedWorkOffer([{ id: "P", plan: P }], notes, [first], TODAY).flatMap((g) => g.items.map(planItemKey));
  assert.equal(held.includes("planned:1"), false);
  for (const s of ["Cancelled", "No Show"]) {
    const back = agreedWorkOffer([{ id: "P", plan: P }], notes, [{ ...first, status: s }], TODAY).flatMap((g) => g.items.map(planItemKey));
    assert.ok(back.includes("planned:1"), s);
  }
  // Editing that same appointment: its own jobs stay on offer (so they show ticked).
  const own = agreedWorkOffer([{ id: "P", plan: P }], notes, [first], TODAY, { excludeAppointmentId: "a1" }).flatMap((g) => g.items.map(planItemKey));
  assert.ok(own.includes("planned:1"));
});

check("next unbooked plan visit is the one pre-ticked", () => {
  const first = agreedWorkOffer([{ id: "P", plan: P }], notes, [], TODAY)[0];
  const booked = appt("a1", "2026-12-14", "Scheduled", first.items);
  const after = agreedWorkOffer([{ id: "P", plan: P }], notes, [booked], TODAY);
  assert.notEqual(after[0].visit, first.visit);
  assert.equal(after[0].preTicked, true);
});

check("only Active plans, only the chosen option; drafts, finished and old plans offer nothing", () => {
  assert.deepEqual(agreedWorkOffer([{ id: "P", plan: plan(lines, { planStatus: "draft" }) }], [], [], TODAY), []);
  assert.deepEqual(agreedWorkOffer([{ id: "P", plan: plan(lines, { planStatus: "finished" }) }], [], [], TODAY), []);
  const two = plan(lines, { options: [{ id: "A", letter: "A", name: "", lines }, { id: "B", letter: "B", name: "", lines: [L("other")] }], chosenOptionId: "B" });
  const keys = agreedWorkOffer([{ id: "P", plan: two }], [], [], TODAY).flatMap((g) => g.items.map((i) => `${i.optionId}:${i.lineId}`));
  assert.deepEqual(keys, ["B:other"]);
  assert.deepEqual(agreedWorkOffer([], [], [], TODAY), []);
});

check("Review Focus 4: a plan edited after booking — a deleted line simply is not offered, nothing throws", () => {
  const booked = appt("a1", "2026-12-14", "Scheduled", [item("gone"), item("planned")]);
  const offer = agreedWorkOffer([{ id: "P", plan: plan([L("planned")]) }], [], [booked], TODAY);
  assert.deepEqual(offer, []);
  const own = agreedWorkOffer([{ id: "P", plan: plan([L("planned")]) }], [], [booked], TODAY, { excludeAppointmentId: "a1" });
  assert.deepEqual(own.flatMap((g) => g.items.map(planItemKey)), ["planned:1"]);
});

check("bookingMinutes: the ticked jobs' minutes, at least 15; none ticked = 0", () => {
  assert.equal(bookingMinutes([]), 0);
  assert.equal(bookingMinutes([item("a", 1, { minutes: 30 }), item("b", 1, { minutes: 45 })]), 75);
  assert.equal(bookingMinutes([item("a", 1, { minutes: 5 })]), 15);
  assert.equal(bookingMinutes([item("a", 1, { minutes: 0 })]), 15);
});

// ---------------------------------------------------------------------------------------- notes tab

check("upcomingPlanVisits: every plan visit still to do, with its booking (or not booked yet)", () => {
  const offer = agreedWorkOffer([{ id: "P", plan: P }], notes, [], TODAY);
  const booked = appt("a1", "2026-12-14", "Scheduled", offer[0].items);
  const up = upcomingPlanVisits([{ id: "P", plan: P }], notes, [booked], TODAY);
  assert.equal(up.length, offer.length);
  assert.deepEqual(up[0].booked, { appointmentId: "a1", date: "2026-12-14" });
  assert.ok(up.slice(1).every((v) => v.booked === null));
  assert.equal(up[0].visit, offer[0].visit);
});

check("bookedWords: Western digits in Arabic (spec section 9)", () => {
  assert.equal(bookedWords("2026-12-14", "en"), "Booked · Mon 14 Dec");
  assert.equal(bookedWords("2026-12-14", "ar"), "محجوز · الاثنين 14 ديسمبر");
  assert.equal(bookedWords("", "en"), "Booked");
});

console.log(`\nplan booking: ${passed} passed`);
