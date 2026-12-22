import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { moneyReadBlocked } from "../src/lib/permissions";
import { withPermission } from "../src/config/permissionsCatalog";
import { claimsMatch } from "../src/lib/clinicClaims";

test("only a person switched off, without the Finance page, is blocked", () => {
  assert.equal(moneyReadBlocked(false, undefined), false);
  assert.equal(moneyReadBlocked(false, []), false);
  assert.equal(moneyReadBlocked(false, ["finance.add"]), false);
  assert.equal(moneyReadBlocked(false, ["finance.add", "no:finance.see"]), true);
  assert.equal(moneyReadBlocked(false, ["access.finance", "no:finance.see"]), false);
  assert.equal(moneyReadBlocked(true, ["no:finance.see"]), false);
});

test("the marker the switch writes is the marker firestore.rules looks for", () => {
  const stored = withPermission(["finance.add"], "finance.see", false);
  assert.equal(moneyReadBlocked(false, stored), true);
  const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
  assert.ok(rules.includes("hasAny(['no:finance.see'])"));
});

test("the token is refreshed only when its clinics differ", () => {
  assert.equal(claimsMatch(undefined, []), false);
  assert.equal(claimsMatch([], []), true);
  assert.equal(claimsMatch(["b", "a"], ["a", "b"]), true);
  assert.equal(claimsMatch(["a"], ["a", "b"]), false);
});
