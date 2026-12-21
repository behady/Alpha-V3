// Me → "My month": days worked, hours, late minutes and the dentist's own share, from the clinic's
// own clock-ins and payments. The late rule is the website's (dayLateMinutes): the day's first
// clock-in, past a five-minute grace, on a day the roster holds. The share is the website's shareOf.
import assert from "node:assert/strict";
import { dayLateMinutes } from "../../src/lib/automation/briefing/hr";
import { monthDays, monthName, monthTiles, myMonth, myShare } from "../../apps/staff/src/logic/month";
import type { Punch } from "../../apps/staff/src/logic/clock";

const TODAY = "2026-12-16"; // a Wednesday
const at = (ymd: string, h: number, m: number) => { const [y, mo, d] = ymd.split("-").map(Number); return new Date(y, mo - 1, d, h, m).getTime(); };
const punch = (id: string, date: string, inAt: [number, number], outAt: [number, number] | null): Punch => ({
  id, status: outAt ? "completed" : "active", date, checkInMs: at(date, ...inAt), checkOutMs: outAt ? at(date, ...outAt) : null,
  durationMinutes: outAt ? outAt[0] * 60 + outAt[1] - (inAt[0] * 60 + inAt[1]) : 0, distanceM: 20,
});
// Sunday to Thursday 10:00–18:00; Friday and Saturday off.
const week = Object.fromEntries([0, 1, 2, 3, 4].map((d) => [String(d), { active: true, start: "10:00", end: "18:00" }]));

// --- the days of the month so far ------------------------------------------------------------
assert.equal(monthDays(TODAY).length, 16);
assert.equal(monthDays(TODAY)[0], "2026-12-01");
assert.equal(monthDays(TODAY)[15], TODAY);
assert.deepEqual(monthDays("2026-03-01"), ["2026-03-01"]);
assert.equal(monthName(TODAY, "en"), "December");
assert.equal(monthName(TODAY, "ar"), "ديسمبر");

// --- days, hours, late -----------------------------------------------------------------------
const rows = [
  punch("a", "2026-12-13", [10, 4], [18, 0]), // Sunday, inside the grace
  punch("b", "2026-12-14", [10, 12], [14, 0]), // Monday, 12 minutes late
  punch("c", "2026-12-14", [15, 0], [18, 0]), // the same Monday again: one day, never late twice
  punch("d", "2026-12-12", [11, 0], [13, 0]), // Saturday: a day off is never late
  punch("e", TODAY, [10, 30], null), // still in, 30 minutes late
  punch("old", "2026-11-30", [12, 0], [18, 0]), // last month
];
const now = at(TODAY, 12, 0);
const m = myMonth(rows, week, TODAY, now, "en");
assert.equal(m.days, 4, "four different days");
assert.equal(m.minutes, 476 + 228 + 180 + 120 + 90);
assert.equal(m.lateMinutes, 42);
assert.equal(m.lateDays, 2);
assert.deepEqual(m.rows.map((r) => r.ymd), [TODAY, "2026-12-14", "2026-12-13", "2026-12-12"], "newest first");
assert.deepEqual(m.rows[0], { ymd: TODAY, day: "Wed 16 Dec", times: "10:30 AM – now", hours: "1 h 30 m", late: "30 min late" });
assert.deepEqual(m.rows[1], { ymd: "2026-12-14", day: "Mon 14 Dec", times: "10:12 AM – 6:00 PM", hours: "6 h 48 m", late: "12 min late" });
assert.equal(m.rows[2].late, "");
assert.equal(m.rows[3].late, "");
// The website's own rule gives the same minutes for each first clock-in.
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
for (const [ymd, hm, want] of [["2026-12-13", [10, 4], 0], ["2026-12-14", [10, 12], 12], ["2026-12-12", [11, 0], 0], [TODAY, [10, 30], 30], ["2026-12-15", [10, 5], 0], ["2026-12-15", [10, 6], 6]] as Array<[string, [number, number], number]>) {
  assert.equal(dayLateMinutes(new Date(at(ymd, ...hm)), ymd, week as never, zone), want, `website ${ymd}`);
  assert.equal(myMonth([punch("x", ymd, hm, [18, 0])], week, TODAY, now, "en").lateMinutes, want, `phone ${ymd}`);
}
// Nobody set this person's hours: nothing is called late.
assert.equal(myMonth(rows, null, TODAY, now, "en").lateMinutes, 0);
assert.equal(myMonth([], week, TODAY, now, "en").days, 0);
assert.equal(myMonth(rows, week, TODAY, now, "ar").rows[1].late, "متأخر 12 د");

// --- my share ----------------------------------------------------------------------------------
const me = { staffId: "s-ali", name: "Dr Ali Samir", commissionPct: 30 };
const ledger = [
  { id: "p1", type: "payment", date: "2026-12-02", doctorId: "s-ali", paid: 1000, doctorCommissionAmount: 300 },
  { id: "p2", type: "payment", date: "2026-12-10", doctorId: "s-ali", paid: 2000 }, // no stored share: 30% of it
  { id: "p3", type: "payment", date: "2026-12-10", doctorId: "s-other", paid: 5000, doctorCommissionAmount: 1500 },
  { id: "p4", type: "payment", date: "2026-11-30", doctorId: "s-ali", paid: 900, doctorCommissionAmount: 270 },
  { id: "c1", type: "procedure", date: "2026-12-10", doctorId: "s-ali", cost: 4000 },
];
assert.equal(myShare(ledger, me, TODAY), 900);
assert.equal(myShare([], me, TODAY), 0);

// --- the four tiles -----------------------------------------------------------------------------
const tiles = monthTiles(m, { show: true, amount: 900, pct: 30 }, "en");
assert.deepEqual(tiles.map((t) => [t.label, t.value, t.note, t.tone]), [
  ["Days worked", "4", "this month", "plain"],
  ["Hours", "18 h 14 m", "clocked in", "plain"],
  ["Late", "42 min", "2 days", "warn"],
  ["My earnings", "900 EGP", "30% of what your patients paid", "money"],
]);
assert.deepEqual(monthTiles(m, { show: false, amount: null, pct: 30 }, "en")[3], { label: "Earnings", value: "—", note: "owner keeps this private", tone: "plain" });
assert.equal(monthTiles(m, { show: true, amount: null, pct: 0 }, "en")[3].value, "…", "still loading");
assert.equal(monthTiles(m, { show: true, amount: 0, pct: 0 }, "en")[3].note, "your share of what patients paid");
const onTime = monthTiles(myMonth([punch("a", "2026-12-13", [10, 0], [18, 0])], week, TODAY, now, "en"), { show: false, amount: null, pct: 0 }, "en");
assert.deepEqual([onTime[2].value, onTime[2].note, onTime[2].tone], ["0 min", "never late", "plain"]);
assert.equal(monthTiles(m, { show: true, amount: 900, pct: 30 }, "ar")[0].label, "أيام الشغل");

console.log("staff app month: ok");
