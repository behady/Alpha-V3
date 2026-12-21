/**
 * WhatsApp weekly report: the Cairo week and the exact counts (no AI).
 *
 * Run: npm run test:wa-report
 */
import assert from "node:assert/strict";
import { cairoDay, lastFinishedMonth, lastFinishedWeek, monthOf, previousPeriod, toMs, weekOf } from "../src/lib/whatsappReport/week";
import { countWeek, type ReportChat } from "../src/lib/whatsappReport/counts";

async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  console.log(`ok - ${name}`);
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const week = weekOf(Date.parse("2026-12-15T10:00:00Z"));
const T = week.startMs + 2 * 24 * HOUR; // Monday-ish, inside the week
const BUILD = T + 5 * HOUR;

const chat = (chatId: string, lines: Array<[ReportChat["lines"][number]["by"], number]>, extra: Partial<ReportChat> = {}): ReportChat => ({
  chatId,
  lines: lines.map(([by, atMs]) => ({ by, text: `${by} line`, atMs })),
  ...extra,
});

await test("week bounds: Saturday is its own week id", () => {
  assert.equal(weekOf(Date.parse("2026-12-19T10:00:00Z")).weekId, "2026-12-19");
});

await test("week bounds: Friday 23:59 Cairo belongs to the week before", () => {
  assert.equal(weekOf(Date.parse("2026-12-18T21:59:00Z")).weekId, "2026-12-12");
  assert.equal(weekOf(Date.parse("2026-12-18T22:00:00Z")).weekId, "2026-12-19");
});

await test("week bounds: start and end are Cairo midnights seven days apart", () => {
  const w = weekOf(Date.parse("2026-12-19T10:00:00Z"));
  assert.equal(w.startMs, Date.parse("2026-12-18T22:00:00Z"));
  assert.equal(w.endMs - w.startMs, 7 * 24 * HOUR);
});

await test("lastFinishedWeek on Saturday morning is the week before", () => {
  assert.equal(lastFinishedWeek(Date.parse("2026-12-19T04:00:00Z")).weekId, "2026-12-12");
});

await test("cairoDay uses Cairo time", () => {
  assert.equal(cairoDay(Date.parse("2026-12-18T22:30:00Z")), "2026-12-19");
});

await test("toMs reads numbers, Timestamp-likes, seconds and ISO strings", () => {
  assert.equal(toMs(1000), 1000);
  assert.equal(toMs({ toMillis: () => 2000 }), 2000);
  assert.equal(toMs({ seconds: 3 }), 3000);
  assert.equal(toMs("2026-12-19T00:00:00Z"), Date.parse("2026-12-19T00:00:00Z"));
  assert.equal(toMs(null), 0);
  assert.equal(toMs("nope"), 0);
});

await test("countWeek ignores chats with no patient line in the week", () => {
  const c = countWeek(
    [chat("bot-only", [["bot", T]]), chat("old", [["patient", week.startMs - HOUR], ["bot", week.startMs - HOUR + MIN]])],
    new Set(), week, BUILD,
  );
  assert.equal(c.chats, 0);
  assert.equal(c.answered, 0);
  assert.equal(c.notAnswered, 0);
});

await test("answered: a bot reply after the patient", () => {
  const c = countWeek([chat("a", [["patient", T], ["bot", T + MIN]])], new Set(), week, BUILD);
  assert.deepEqual([c.chats, c.answered, c.notAnswered], [1, 1, 0]);
});

await test("answered needs a reply after the LAST patient message", () => {
  const c = countWeek([chat("a", [["patient", T], ["staff", T + MIN], ["patient", T + 2 * MIN]])], new Set(), week, BUILD);
  assert.deepEqual([c.answered, c.notAnswered], [0, 1]);
  assert.deepEqual(c.notAnsweredIds, ["a"]);
});

await test("notAnswered: last patient message 3 h old with no reply", () => {
  const c = countWeek([chat("n", [["patient", BUILD - 3 * HOUR]])], new Set(), week, BUILD);
  assert.deepEqual([c.chats, c.answered, c.notAnswered], [1, 0, 1]);
  assert.deepEqual(c.notAnsweredIds, ["n"]);
});

await test("fresh message is pending", () => {
  const c = countWeek([chat("f", [["patient", BUILD - HOUR]])], new Set(), week, BUILD);
  assert.deepEqual([c.chats, c.answered, c.notAnswered], [1, 0, 0]);
});

await test("a reply after the week still counts as answered", () => {
  const late = week.endMs - MIN;
  const c = countWeek([chat("l", [["patient", late], ["staff", week.endMs + HOUR]])], new Set(), week, week.endMs + 10 * HOUR);
  assert.deepEqual([c.chats, c.answered], [1, 1]);
});

await test("booked counts a chat whose patient is in the set", () => {
  const c = countWeek(
    [chat("b", [["patient", T], ["bot", T + MIN]], { patientId: "p1" }), chat("x", [["patient", T]], { patientId: "p2" })],
    new Set(["p1"]), week, BUILD,
  );
  assert.equal(c.booked, 1);
});

await test("campaigns: one row per ad, then the no-ad row", () => {
  const ad = { key: "A", label: "عرض التقويم" };
  const c = countWeek(
    [
      chat("1", [["patient", T]], { ad, patientId: "p1" }),
      chat("2", [["patient", T]], { ad }),
      chat("3", [["patient", T]]),
    ],
    new Set(["p1"]), week, BUILD,
  );
  assert.deepEqual(c.campaigns, [
    { key: "A", label: "عرض التقويم", chats: 2, booked: 1, ratePct: 50 },
    { key: "__none__", label: "من غير إعلان", chats: 1, booked: 0, ratePct: 0 },
  ]);
});

await test("countWeek accepts Timestamp-like at", () => {
  const ts = (ms: number) => toMs({ toMillis: () => ms });
  const a = countWeek([chat("t", [["patient", ts(T)], ["bot", ts(T + MIN)]])], new Set(), week, BUILD);
  const b = countWeek([chat("t", [["patient", T], ["bot", T + MIN]])], new Set(), week, BUILD);
  assert.deepEqual(a, b);
});

await test("notAnsweredIds is capped at 50", () => {
  const many = Array.from({ length: 60 }, (_, i) => chat(`c${i}`, [["patient", BUILD - 3 * HOUR]]));
  const c = countWeek(many, new Set(), week, BUILD);
  assert.equal(c.notAnswered, 60);
  assert.equal(c.notAnsweredIds.length, 50);
});

await test("week bounds follow Egypt's summer clock (UTC+3)", () => {
  const w = weekOf(Date.parse("2027-07-03T10:00:00Z"));
  assert.equal(w.weekId, "2027-07-03");
  assert.equal(w.startMs, Date.parse("2027-07-02T21:00:00Z"));
});

await test("month bounds: Cairo calendar month, id month-YYYY-MM", () => {
  const m = monthOf(Date.parse("2026-12-15T10:00:00Z"));
  assert.equal(m.weekId, "month-2026-12");
  assert.equal(m.kind, "month");
  assert.equal(m.startMs, Date.parse("2026-11-30T22:00:00Z"));
  assert.equal(m.endMs, Date.parse("2026-12-31T22:00:00Z"));
  // 00:30 Cairo on 1 January is already January.
  assert.equal(monthOf(Date.parse("2026-12-31T22:30:00Z")).weekId, "month-2027-01");
});

await test("last finished month, and the period before a month or a week", () => {
  assert.equal(lastFinishedMonth(Date.parse("2027-01-01T05:00:00Z")).weekId, "month-2026-12");
  assert.equal(lastFinishedMonth(Date.parse("2027-01-15T05:00:00Z")).weekId, "month-2026-12");
  assert.equal(previousPeriod(monthOf(Date.parse("2027-01-10T10:00:00Z"))).weekId, "month-2026-12");
  assert.equal(previousPeriod(weekOf(Date.parse("2026-12-15T10:00:00Z"))).weekId, "2026-12-05");
});
