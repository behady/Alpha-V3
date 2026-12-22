import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { PAY_FIELDS, hasPayFields, pickPay, splitPay, withPay } from "../src/lib/staffPay";
import { commissionRateFor } from "../src/lib/payers";
import { hasOrthoPaySet, readOrthoPay } from "../src/lib/ortho/share";

test("the pay record wins field by field; the Team row is what is left", () => {
  const row = { name: "Dr A", commissionPercentage: 40, baseSalary: 9000, commissionByPayer: { axa: 25 } };
  assert.deepEqual(withPay(row, null), row);
  assert.deepEqual(withPay(row, { commissionPercentage: 50 }), { ...row, commissionPercentage: 50 });
  // A pay record with a 0 is a real 0, not "missing".
  assert.equal(withPay(row, { commissionPercentage: 0 }).commissionPercentage, 0);
  // Nothing but pay comes across from the pay record.
  assert.equal(withPay(row, { name: "Someone else", updatedAt: 1 }).name, "Dr A");
  assert.equal("updatedAt" in withPay(row, { updatedAt: 1 }), false);
});

test("a moved row resolves the same rate as before the move", () => {
  const before = { name: "Dr A", commissionPercentage: 40, commissionByPayer: { axa: 25 }, commissionByList: { vip: 60 } };
  const moved: Record<string, unknown> = withPay({ name: "Dr A" }, pickPay(before));
  for (const [payer, list] of [[null, null], ["axa", null], ["other", null], [null, "vip"]] as const) {
    assert.equal(commissionRateFor(moved, payer, undefined, list), commissionRateFor(before, payer, undefined, list));
  }
});

test("a row with nothing moved yet and no pay record earns what the row says", () => {
  assert.equal(commissionRateFor(withPay({ commissionPercentage: 35 }, undefined), null), 35);
  assert.equal(commissionRateFor(withPay({}, undefined), null), 0);
});

test("a save is split between the Team row and the pay record", () => {
  const { staff, pay } = splitPay({ speciality: "Endo", baseSalary: 1, commissionPercentage: 2, orthoPay: { mode: "percent", pct: 3 } });
  assert.deepEqual(staff, { speciality: "Endo" });
  assert.deepEqual(Object.keys(pay).sort(), ["baseSalary", "commissionPercentage", "orthoPay"]);
  assert.equal(hasPayFields(staff), false);
});

test("the desk learns that ortho pay is set, not what it is", () => {
  assert.equal(hasOrthoPaySet({ hasOrthoPay: true }), true);
  assert.equal(readOrthoPay({ hasOrthoPay: true }), null);
  assert.equal(hasOrthoPaySet({ orthoPay: { mode: "percent", pct: 30 } }), true);
  assert.equal(hasOrthoPaySet({}), false);
});

test("firestore.rules names the same pay fields as the app", () => {
  const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
  const m = rules.match(/function staffPayFields\(\) \{\s*return \[([^\]]+)\]/);
  assert.ok(m, "staffPayFields() is in firestore.rules");
  const inRules = m![1].split(",").map((s) => s.trim().replace(/'/g, "")).sort();
  assert.deepEqual(inRules, [...PAY_FIELDS].sort());
});

/**
 * Pay must be read through lib/staffPay. A file that reads the Team list from the database and
 * also names a pay field is reading pay off the Team row, which is empty once a clinic is moved.
 */
test("nothing reads pay straight off a Team row", () => {
  const root = new URL("../src/", import.meta.url);
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) files.push(p);
    }
  };
  walk(root.pathname.replace(/^\/([A-Za-z]:)/, "$1"));
  const readsTeam = /(adminClinic(Collection|Doc)\(\s*clinicId,\s*"staff"|getClinic(Collection|Doc)\(\s*"staff"|clinics\/\$\{[^}]+\}\/staff`)/;
  const namesPay = new RegExp(`\\b(${PAY_FIELDS.join("|")})\\b`);
  const offenders = files
    .filter((f) => {
      const s = readFileSync(f, "utf8");
      return readsTeam.test(s) && namesPay.test(s) && !/staffPay/.test(s);
    })
    .map((f) => f.replace(/\\/g, "/").split("/src/")[1]);
  assert.deepEqual(offenders, []);
});
