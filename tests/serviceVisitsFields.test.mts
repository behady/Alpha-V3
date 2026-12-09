/**
 * Price list: visits and wait per treatment (dentist web part 7, task 1).
 *
 * Two new optional fields on a service, `visits` (whole number, 1 or more) and `waitDays` (whole
 * number, 0 or more). Minutes reuse the existing `durationMinutes`. Blank = 1 visit, no wait,
 * 30 minutes. The owner's rule: an old treatment saved without touching the new boxes gets NO new
 * keys. The screens are read as source (no browser here).
 *
 *   npm run test:service-visits
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseVisits, parseWaitDays, serviceVisitDefaults, visitFieldsForSave } from "../src/lib/serviceVisits";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

check("visits: a whole number of 1 or more, anything else is absent", () => {
  assert.equal(parseVisits(3), 3);
  assert.equal(parseVisits("2"), 2);
  assert.equal(parseVisits(" 4 "), 4);
  assert.equal(parseVisits(1), 1);
  for (const junk of [0, -1, "", "  ", "abc", null, undefined, NaN, Infinity, {}, [], "1.5", 1.5, true]) {
    assert.equal(parseVisits(junk), undefined, `visits ${JSON.stringify(junk)}`);
  }
  assert.equal(parseVisits(500), 20, "capped at 20 visits");
});

check("wait: a whole number of days, 0 or more, anything else is absent", () => {
  assert.equal(parseWaitDays(0), 0);
  assert.equal(parseWaitDays("0"), 0);
  assert.equal(parseWaitDays("14"), 14);
  assert.equal(parseWaitDays(90), 90);
  for (const junk of [-1, "", "x", null, undefined, NaN, "2.5", 2.5, false]) {
    assert.equal(parseWaitDays(junk), undefined, `wait ${JSON.stringify(junk)}`);
  }
  assert.equal(parseWaitDays(10_000), 730, "capped at two years");
});

check("defaults: blank service = 1 visit, no wait, 30 minutes", () => {
  assert.deepEqual(serviceVisitDefaults({}), { visits: 1, waitDays: 0, minutes: 30 });
  assert.deepEqual(serviceVisitDefaults({ durationMinutes: null }), { visits: 1, waitDays: 0, minutes: 30 });
  assert.deepEqual(serviceVisitDefaults({ visits: "junk", waitDays: -3, durationMinutes: 0 }), { visits: 1, waitDays: 0, minutes: 30 });
  assert.deepEqual(serviceVisitDefaults({ visits: 3, waitDays: 7, durationMinutes: 45 }), { visits: 3, waitDays: 7, minutes: 45 });
});

check("save: an old treatment with both boxes blank writes no new keys", () => {
  const out = visitFieldsForSave({ visits: "", waitDays: "" }, { id: "s1" } as { visits?: unknown });
  assert.deepEqual(out, {});
  assert.equal("visits" in out, false);
  assert.equal("waitDays" in out, false);
  assert.deepEqual(visitFieldsForSave({ visits: "", waitDays: "" }, null), {}, "a new treatment with blanks: no keys either");
});

check("save: a filled box is written, a junk box is not", () => {
  assert.deepEqual(visitFieldsForSave({ visits: "3", waitDays: "" }, { id: "s1" } as { visits?: unknown }), { visits: 3 });
  assert.deepEqual(visitFieldsForSave({ visits: "", waitDays: "0" }, null), { waitDays: 0 });
  assert.deepEqual(visitFieldsForSave({ visits: "abc", waitDays: "-2" }, null), {});
});

check("save: emptying a box that was set clears it with null, never undefined", () => {
  const out = visitFieldsForSave({ visits: "", waitDays: "" }, { visits: 2, waitDays: 7 });
  assert.deepEqual(out, { visits: null, waitDays: null });
  for (const v of Object.values(out)) assert.notEqual(v, undefined);
});

const dialog = src("src/components/settings/ServiceFormDialog.tsx");
check("the treatment form has the two boxes with the owner's words", () => {
  assert.ok(dialog.includes('"Visits"') && dialog.includes('"عدد الزيارات"'), "Visits label EN/AR");
  assert.ok(dialog.includes('"Wait after (days)"') && dialog.includes('"استنى بعدها (أيام)"'), "Wait label EN/AR");
  assert.ok(dialog.includes('"Blank = 1 visit, no wait."') && dialog.includes('"فاضي = زيارة واحدة من غير انتظار."'), "help line EN/AR");
  assert.ok(dialog.includes("...visitFieldsForSave("), "the payload spreads only what the helper returns");
  assert.ok(!/visits:\s*Number\(/.test(dialog), "no unconditional visits write");
});

check("the importer and the list's own 'Add treatment' write no visits/wait keys", () => {
  for (const p of ["src/components/settings/PriceListImport.tsx", "src/components/settings/PriceListWorkspace.tsx"]) {
    const s = src(p);
    assert.ok(!/\bvisits:/.test(s), `${p} writes no visits`);
    assert.ok(!/\bwaitDays:/.test(s), `${p} writes no waitDays`);
  }
});

console.log(`service visits fields: ${passed} passed`);
