/**
 * Patient search matches the way a desk types, not the way the name happened to be saved.
 *
 * Dec 2026: a file saved as «ندي فوزي» was not found by typing «ندى فوزى». Egyptian
 * keyboards write the last letter either way, so ى/ي, أ/إ/آ/ا and ة/ه count as the same letter,
 * and a number saved or typed in Arabic digits (٠١٠…) matches the same number in 0-9.
 *
 * Run: npx tsx tests/patientSearchMatch.test.mts
 */
import assert from "node:assert/strict";
import { matchesTokenizedSubstring, patientMatchesSearch } from "../src/lib/flexibleSearch";

let failed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed++;
    console.log(`not ok - ${name}`);
    console.error(error);
  }
}

test("ى and ي are the same letter, both ways round", () => {
  assert.ok(patientMatchesSearch("ندى فوزى", "ندي فوزي", "+201001112233"));
  assert.ok(patientMatchesSearch("ندي فوزي", "ندى فوزى", "+201001112233"));
});

test("hamza forms and ة/ه are the same letter", () => {
  assert.ok(patientMatchesSearch("احمد", "أحمد إبراهيم"));
  assert.ok(patientMatchesSearch("إبراهيم", "احمد ابراهيم"));
  assert.ok(patientMatchesSearch("فاطمه", "فاطمة آدم"));
  assert.ok(patientMatchesSearch("ادم", "فاطمة آدم"));
});

test("marks and stretching are ignored", () => {
  assert.ok(patientMatchesSearch("محمد", "مُحَمَّد"));
  assert.ok(patientMatchesSearch("محمد", "محـــمد"));
});

test("a number in Arabic digits matches the same number in 0-9, both ways round", () => {
  assert.ok(patientMatchesSearch("01001112233", "سارة", "٠١٠٠١١١٢٢٣٣"));
  assert.ok(patientMatchesSearch("٠١٠٠١١١٢٢٣٣", "ندي فوزي", "+201001112233"));
});

test("what matched before still matches", () => {
  assert.ok(patientMatchesSearch("01001112233", "ندي فوزي", "+201001112233"));
  assert.ok(patientMatchesSearch("+201001112233", "ندي فوزي", "+201001112233"));
  assert.ok(patientMatchesSearch("1112233", "ندي فوزي", "+201001112233"));
  assert.ok(patientMatchesSearch("فوزي ندي", "ندي فوزي"));
  assert.ok(patientMatchesSearch("ahmed", "Ahmed Tarek"));
  assert.ok(matchesTokenizedSubstring("Zirconia Crown", "crown zir"));
});

test("a different name or number still does not match", () => {
  assert.ok(!patientMatchesSearch("ندى فوزى", "كريم منصور", "+201001112233"));
  assert.ok(!patientMatchesSearch("01001112234", "ندي فوزي", "+201001112233"));
  assert.ok(!patientMatchesSearch("٠١٠٠١١١٢٢٣٤", "ندي فوزي", "+201001112233"));
});

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall passed");
