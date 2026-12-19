/**
 * WhatsApp weekly report: who of the people who booked from WhatsApp came, and what they paid.
 *
 * Run: npm run test:wa-report
 */
import assert from "node:assert/strict";
import { weekOf } from "../src/lib/whatsappReport/week";
import { countWeek, type ReportChat } from "../src/lib/whatsappReport/counts";
import { summarizeFollowUp, type FollowUpAppt, type FollowUpPayment } from "../src/lib/whatsappReport/followUp";

async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  console.log(`ok - ${name}`);
}

const HOUR = 3_600_000;
const week = weekOf(Date.parse("2026-12-15T10:00:00Z")); // 2026-12-12 … 2026-12-18
const T = week.startMs + 2 * 24 * HOUR;

await test("countWeek lists each booking with its chat and ad", () => {
  const chats: ReportChat[] = [
    { chatId: "c1", patientId: "p1", ad: { key: "ad1", label: "عرض" }, lines: [{ by: "patient", text: "x", atMs: T }, { by: "bot", text: "y", atMs: T + 1 }] },
    { chatId: "c2", patientId: "p2", lines: [{ by: "patient", text: "x", atMs: T }] },
    { chatId: "c3", patientId: "p3", lines: [{ by: "patient", text: "x", atMs: T }] },
  ];
  const counts = countWeek(chats, new Set(["p1", "p2"]), week, T + 5 * HOUR);
  assert.deepEqual(counts.bookings, [
    { patientId: "p1", chatId: "c1", adKey: "ad1" },
    { patientId: "p2", chatId: "c2", adKey: "__none__" },
  ]);
});

const bookings = [
  { patientId: "came", chatId: "c1", adKey: "ad1" },
  { patientId: "missed", chatId: "c2", adKey: "ad1" },
  { patientId: "coming", chatId: "c3", adKey: "__none__" },
  { patientId: "cancelled", chatId: "c4", adKey: "__none__" },
  { patientId: "nobook", chatId: "c5", adKey: "ad1" },
];
const inWeek = week.startMs + HOUR;
const appts: FollowUpAppt[] = [
  { patientId: "came", date: "2026-12-16", status: "Checking Out", createdMs: inWeek },
  { patientId: "missed", date: "2026-12-17", status: "Confirmed", createdMs: inWeek },
  { patientId: "coming", date: "2026-12-23", status: "Scheduled", createdMs: inWeek },
  { patientId: "cancelled", date: "2026-12-20", status: "Cancelled", createdMs: inWeek },
  // An old visit before the week never counts as "came".
  { patientId: "nobook", date: "2026-12-01", status: "Completed", createdMs: week.startMs - 30 * 24 * HOUR },
];
const payments: FollowUpPayment[] = [
  { patientId: "came", date: "2026-12-16", type: "payment", amount: 1500 },
  { patientId: "came", date: "2026-12-21", type: "income", amount: 500 },
  // Before the week, and procedure rows: never money collected here.
  { patientId: "came", date: "2026-12-01", type: "payment", amount: 9999 },
  { patientId: "came", date: "2026-12-16", type: "procedure", amount: 2000 },
  { patientId: "missed", date: "2026-12-30", type: "payment", amount: 700 }, // after "today": ignored
];
const names = new Map([["came", "منى"], ["missed", "كريم"], ["coming", "سارة"], ["cancelled", "هالة"]]);
const NOW = Date.parse("2026-12-22T10:00:00Z"); // Cairo day 2026-12-22
const f = summarizeFollowUp(bookings, appts, payments, names, week, NOW);

await test("came = any stage from check-in on, at a visit on or after the week's first day", () => {
  assert.equal(f.rows.find((r) => r.patientId === "came")!.state, "came");
  assert.equal(f.rows.find((r) => r.patientId === "nobook")!.state, "unknown");
  assert.equal(f.came, 1);
});

await test("a past visit not attended is missed; a future one is coming; cancelled stays cancelled", () => {
  const s = (id: string) => f.rows.find((r) => r.patientId === id)!.state;
  assert.equal(s("missed"), "missed");
  assert.equal(s("coming"), "coming");
  assert.equal(s("cancelled"), "cancelled");
});

await test("money = payment and income rows from the week's first day to today", () => {
  assert.equal(f.rows.find((r) => r.patientId === "came")!.paid, 2000);
  assert.equal(f.rows.find((r) => r.patientId === "missed")!.paid, 0);
  assert.equal(f.paid, 2000);
});

await test("visit day and name ride on each row; a missing name is empty, not invented", () => {
  const r = f.rows.find((x) => x.patientId === "came")!;
  assert.equal(r.visitDate, "2026-12-16");
  assert.equal(r.name, "منى");
  assert.equal(f.rows.find((x) => x.patientId === "nobook")!.name, "");
});

await test("per ad: came and money", () => {
  assert.deepEqual(f.byAd.ad1, { came: 1, paid: 2000 });
  assert.deepEqual(f.byAd.__none__, { came: 0, paid: 0 });
});

await test("rows: came first, then coming, then the rest", () => {
  assert.deepEqual(f.rows.map((r) => r.state), ["came", "coming", "missed", "cancelled", "unknown"]);
});
