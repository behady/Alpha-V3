import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nextHit, type RateState } from "../src/lib/rateWindow";

const HOUR = 3_600_000;

test("lets through up to the limit, then refuses until the window ends", () => {
  let state: RateState | null = null;
  for (let i = 0; i < 10; i++) {
    const r = nextHit(state, 1000 + i, 10, HOUR);
    assert.equal(r.allowed, true);
    state = r.state;
  }
  assert.equal(nextHit(state, 2000, 10, HOUR).allowed, false);
  const later = nextHit(state, 1000 + HOUR, 10, HOUR);
  assert.equal(later.allowed, true);
  assert.equal(later.state.count, 1);
});

test("a refused attempt does not extend the wait", () => {
  const full = { start: 0, count: 3 };
  assert.deepEqual(nextHit(full, 500, 3, HOUR).state, full);
});

for (const route of ["book", "referral", "review"]) {
  test(`${route}: the check runs before the route touches clinic records`, () => {
    const src = readFileSync(new URL(`../src/app/api/public/${route}/route.ts`, import.meta.url), "utf8");
    const post = src.slice(src.indexOf("export async function POST"));
    const check = post.indexOf(`publicFloodCheck(request, "${route}", clinicId)`);
    assert.ok(check > 0, "flood check missing");
    assert.ok(check < post.search(/adminClinicDoc\(|adminClinicCollection\(|loadPublicClinicProfile\(/), "check comes too late");
  });
}
