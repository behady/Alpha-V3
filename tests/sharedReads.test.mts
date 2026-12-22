/**
 * One load, shared: the server's short memory of whole-collection reads, and the browser's rule
 * that a request already on its way is never sent twice. Together they are what stops the owner's
 * home from reading the clinic nine times each time it opens.
 *
 *   npm run test:shared-reads
 */
import assert from "node:assert/strict";
import { createSharedReads } from "../src/lib/server/sharedReads";
import { createInFlight } from "../src/lib/inFlight";

let checks = 0;
async function check(label: string, run: () => Promise<void>) {
  await run();
  checks++;
  console.log(`  ok    ${label}`);
}
const later = <T,>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), 5));

await check("two readers asking at once share one load", async () => {
  const shared = createSharedReads({ ttlMs: 1000 });
  let loads = 0;
  const load = () => (loads++, later("rows"));
  const got = await Promise.all([shared.reader()("a|patients", load), shared.reader()("a|patients", load)]);
  assert.deepEqual(got, ["rows", "rows"]);
  assert.equal(loads, 1);
});

await check("rows are reused until they are too old, then read again", async () => {
  let now = 0;
  const shared = createSharedReads({ ttlMs: 1000, now: () => now });
  let loads = 0;
  const read = () => shared.reader()("a|patients", async () => ++loads);
  assert.equal(await read(), 1);
  now = 999;
  assert.equal(await read(), 1);
  now = 1000;
  assert.equal(await read(), 2);
});

await check("one clinic never gets another clinic's rows", async () => {
  const shared = createSharedReads({ ttlMs: 1000 });
  assert.equal(await shared.reader()("a|patients", async () => "A"), "A");
  assert.equal(await shared.reader()("b|patients", async () => "B"), "B");
});

await check("a failed load is not remembered", async () => {
  const shared = createSharedReads({ ttlMs: 1000 });
  await assert.rejects(shared.reader()("a|patients", async () => { throw new Error("down"); }), /down/);
  assert.equal(await shared.reader()("a|patients", async () => "rows"), "rows");
});

await check("a fresh reader ignores older rows, reads once for itself, and leaves the new rows behind", async () => {
  let loads = 0;
  const shared = createSharedReads({ ttlMs: 1000 });
  const load = async () => ++loads;
  assert.equal(await shared.reader()("a|patients", load), 1);
  const fresh = shared.reader({ fresh: true });
  assert.equal(await fresh("a|patients", load), 2);
  assert.equal(await fresh("a|patients", load), 2);
  assert.equal(await shared.reader()("a|patients", load), 2);
});

await check("the memory is capped, oldest out first", async () => {
  const shared = createSharedReads({ ttlMs: 1000, maxEntries: 2 });
  let loads = 0;
  const load = async () => ++loads;
  for (const key of ["a", "b", "c"]) await shared.reader()(key, load);
  assert.equal(await shared.reader()("c", load), 3, "the newest is still held");
  assert.equal(await shared.reader()("a", load), 4, "the oldest was dropped");
});

await check("a period already on its way is not asked for again, and both callers wait for it", async () => {
  const inFlight = createInFlight();
  const asked: string[][] = [];
  const start = (keys: string[]) => (asked.push(keys), later(undefined));
  await Promise.all([inFlight(["day", "month"], start), inFlight(["month"], start), inFlight(["month", "week"], start)]);
  assert.deepEqual(asked, [["day", "month"], ["week"]]);
});

await check("once it has landed, or failed, it can be asked for again", async () => {
  const inFlight = createInFlight();
  let asked = 0;
  await inFlight(["day"], async () => { asked++; });
  await assert.rejects(inFlight(["day"], async () => { asked++; throw new Error("offline"); }), /offline/);
  await inFlight(["day"], async () => { asked++; });
  assert.equal(asked, 3);
});

console.log(`sharedReads: ${checks} checks passed`);
