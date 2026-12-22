/**
 * One live list, shared by every screen that needs it.
 *
 * The calendar, the dentist's day and the patient search each downloaded the clinic's whole patient
 * list for themselves, and the calendar did it again on every return to it.
 *
 * Run: npx tsx tests/sharedList.test.mts
 */
import assert from "node:assert/strict";
import { createSharedList } from "../src/lib/sharedList";

let failed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed++;
    console.log(`not ok - ${name}`);
    console.error(error);
  }
}
const tick = () => new Promise((r) => setTimeout(r, 0));

/** A list whose server side the test drives by hand, on a clock the test moves by hand. */
function setup() {
  const opened: { key: string; next: (rows: string[], complete: boolean) => void; fail: (e: unknown) => void; stopped: boolean }[] = [];
  const timers = new Map<number, { at: number; fn: () => void }>();
  let now = 0;
  let id = 0;
  const list = createSharedList<string>({
    idleMs: 1000,
    loadTimeoutMs: 5000,
    open: (key, next, fail) => {
      const o = { key, next, fail, stopped: false };
      opened.push(o);
      return () => { o.stopped = true; };
    },
    setTimer: (fn, ms) => { timers.set(++id, { at: now + ms, fn }); return id; },
    clearTimer: (t) => { timers.delete(t as number); },
  });
  const advance = (ms: number) => {
    now += ms;
    for (const [k, t] of [...timers]) if (t.at <= now) { timers.delete(k); t.fn(); }
  };
  return { list, opened, advance };
}

await test("two screens share one download", async () => {
  const { list, opened } = setup();
  const a: string[][] = [], b: string[][] = [];
  list.watch("c1", (r) => a.push(r));
  opened[0].next(["Ali"], true);
  list.watch("c1", (r) => b.push(r));
  await tick();
  assert.equal(opened.length, 1);
  assert.deepEqual([a, b], [[["Ali"]], [["Ali"]]]);
});

await test("coming back within the window downloads nothing, and shows what changed meanwhile", async () => {
  const { list, opened, advance } = setup();
  const leave = list.watch("c1", () => {});
  opened[0].next(["Ali"], true);
  leave();
  advance(900);
  opened[0].next(["Ali", "Mona"], true);
  const seen: string[][] = [];
  list.watch("c1", (r) => seen.push(r));
  await tick();
  advance(5000);
  assert.equal(opened.length, 1);
  assert.equal(opened[0].stopped, false, "a list in use must not be closed by the old timer");
  assert.deepEqual(seen, [["Ali", "Mona"]]);
});

await test("a list nobody has used for the whole window is closed", async () => {
  const { list, opened, advance } = setup();
  const leave = list.watch("c1", () => {});
  opened[0].next(["Ali"], true);
  leave();
  leave();
  advance(1000);
  assert.equal(opened[0].stopped, true);
  list.watch("c1", () => {});
  assert.equal(opened.length, 2);
});

await test("a screen that has left hears nothing more", async () => {
  const { list, opened } = setup();
  const seen: string[][] = [];
  list.watch("c1", () => {});
  opened[0].next(["Ali"], true);
  const leave = list.watch("c1", (r) => seen.push(r));
  leave();
  await tick();
  opened[0].next(["Mona"], true);
  assert.deepEqual(seen, []);
});

await test("a search waits for the whole list, never part of it", async () => {
  const { list, opened } = setup();
  let got: string[] | null = null;
  const p = list.load("c1").then((r) => { got = r; });
  opened[0].next(["Ali"], false);
  await tick();
  assert.equal(got, null);
  opened[0].next(["Ali", "Mona"], true);
  await p;
  assert.deepEqual(got, ["Ali", "Mona"]);
});

await test("searching again downloads nothing", async () => {
  const { list, opened, advance } = setup();
  const first = list.load("c1");
  opened[0].next(["Ali"], true);
  await first;
  advance(900);
  assert.deepEqual(await list.load("c1"), ["Ali"]);
  advance(900);
  assert.deepEqual(await list.load("c1"), ["Ali"]);
  assert.equal(opened.length, 1);
  advance(1000);
  assert.equal(opened[0].stopped, true);
});

await test("a search that never gets the whole list fails instead of hanging", async () => {
  const { list, opened, advance } = setup();
  const p = list.load("c1");
  opened[0].next([], false);
  advance(5000);
  await assert.rejects(p);
});

await test("another clinic never sees the first clinic's list, which is closed at once", async () => {
  const { list, opened } = setup();
  const leave = list.watch("c1", () => {});
  opened[0].next(["Ali"], true);
  leave();
  const seen: string[][] = [];
  list.watch("c2", (r) => seen.push(r));
  await tick();
  assert.equal(opened[0].stopped, true);
  assert.equal(opened[1].key, "c2");
  assert.deepEqual(seen, []);
});

await test("signing out closes idle lists now and open ones as their screens leave", async () => {
  const { list, opened } = setup();
  const leave = list.watch("c1", () => {});
  opened[0].next(["Ali"], true);
  list.forget();
  assert.equal(opened[0].stopped, false);
  const seen: string[][] = [];
  list.watch("c1", (r) => seen.push(r));
  await tick();
  assert.equal(opened.length, 2, "the next person downloads their own");
  assert.deepEqual(seen, []);
  leave();
  assert.equal(opened[0].stopped, true);
  assert.equal(opened[1].stopped, false);
});

await test("a refused list is not remembered: the next screen asks again", async () => {
  const { list, opened } = setup();
  const errors: unknown[] = [];
  list.watch("c1", () => {}, (e) => errors.push(e));
  const p = list.load("c1");
  opened[0].fail("denied");
  await assert.rejects(p);
  assert.deepEqual(errors, ["denied"]);
  list.watch("c1", () => {});
  assert.equal(opened.length, 2);
});

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
