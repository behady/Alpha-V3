// "Moved from 1:30 PM": every reschedule (desk edit or calendar drag) remembers where it was, with
// the same field names the WhatsApp bot already writes. Run: npm run test:moved-from
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { movedFromFields } from "../src/lib/movedFrom";

let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

check("the same slot in two spellings is not a move", () => {
  assert.deepEqual(movedFromFields({ date: "2026-12-09", time: "09:30 PM" }, "2026-12-09", "21:30", "drag"), {});
});

check("a time change keeps the OLD time, normalised", () => {
  const f = movedFromFields({ date: "2026-12-09", time: "13:30" }, "2026-12-09", "03:00 PM", "desk") as Record<string, unknown>;
  assert.equal(f.previousTime, "01:30 PM");
  assert.equal(f.previousDate, "2026-12-09");
  assert.equal(f.rescheduledVia, "desk");
  assert.ok(f.rescheduledAt instanceof Date);
});

check("a date change keeps the OLD day", () => {
  const f = movedFromFields({ date: "2026-12-09", time: "01:30 PM" }, "2026-12-10", "01:30 PM", "drag") as Record<string, unknown>;
  assert.equal(f.previousDate, "2026-12-09");
  assert.equal(f.previousTime, "01:30 PM");
  assert.equal(f.rescheduledVia, "drag");
});

check("nothing before (a new booking, a bad row) is not a move", () => {
  assert.deepEqual(movedFromFields({}, "2026-12-09", "01:30 PM", "desk"), {});
  assert.deepEqual(movedFromFields({ date: "", time: "" }, "2026-12-09", "01:30 PM", "desk"), {});
});

check("both writers use it: the desk's edit and the calendar drag", () => {
  const service = fs.readFileSync(path.join(process.cwd(), "src/lib/bookingService.ts"), "utf8");
  assert.match(service, /movedFromFields\(prev, [^)]*"desk"\)/, "the desk's edit records where the visit was");
  const drag = service.slice(service.indexOf("export async function updateBookingTime"));
  assert.match(drag.slice(0, 1500), /movedFromFields\(prev, [^)]*"drag"\)/, "the drag records where the visit was");
});

console.log(`movedFrom: ${passed} checks passed`);
