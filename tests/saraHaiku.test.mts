// Sara on Claude Haiku: the prompt lines Haiku reads differently from Gemini.
//
//   1. The current-time line. "12/3/2026" (en-US) was read by Haiku as 12 March, so the line spells
//      the day out in words, adds the ISO date, and says the clinic week starts on Saturday.
//
// Run with tsx: npm run test:sara-haiku
import assert from "node:assert/strict";
import { cairoNowLine } from "../src/lib/sara/cairoNow";

let checks = 0;
function ok(condition: unknown, message: string) {
  assert.ok(condition, message);
  checks++;
}

// --- 1. Today's date, spelled out ------------------------------------------------------------------
// 08:15 UTC on Thursday 3 December 2026 is 10:15 in Cairo (UTC+2, no summer time in December).
const line = cairoNowLine(new Date("2026-12-03T08:15:00Z"));
ok(line.includes("Thursday"), `the weekday is named: ${line}`);
ok(line.includes("3 December 2026"), `the day is written day-month-year in words: ${line}`);
ok(line.includes("2026-12-03"), `the ISO date is there too: ${line}`);
ok(line.includes("10:15"), `the time is Cairo time on a 24-hour clock: ${line}`);
ok(line.includes("the clinic week starts on Saturday"), `the clinic week is stated: ${line}`);
ok(!line.includes("12/3"), `no month/day slash date that reads as 12 March: ${line}`);

console.log(`sara-haiku: ${checks} checks passed`);
