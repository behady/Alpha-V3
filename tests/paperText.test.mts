/**
 * The photo check: a photo is refused when the text scanner found the card or approval number but
 * could not read it for sure. Made-up numbers only (this repository is public).
 *
 * Run: npm run test:paper-text
 */
import assert from "node:assert/strict";
import { findOnPaper, unclearKeyNumbers, UNCLEAR_BELOW, type PaperWord } from "../src/lib/insurance/paperText";

const w = (text: string, confidence = 0.98): PaperWord => ({ text, confidence });

// A clear photo: every key number read with high certainty → nothing to refuse.
const clear = [w("Card"), w("Number:"), w("5110123456E0"), w("Approval"), w("Number:"), w("14000001")];
assert.deepEqual(
  unclearKeyNumbers(clear, [
    { field: "approvalNumber", value: "14000001" },
    { field: "certificateNumber", value: "5110123456E0" },
  ]),
  [],
);

// A blurry card: the scanner found it (even with a misread character) but was unsure → refused.
const blurry = [w("Card"), w("Number:"), w("6110123456E0", 0.61), w("Approval"), w("Number:"), w("14000001", 0.97)];
const refused = unclearKeyNumbers(blurry, [
  { field: "approvalNumber", value: "14000001" },
  { field: "certificateNumber", value: "5110123456E0" },
]);
assert.equal(refused.length, 1);
assert.equal(refused[0].field, "certificateNumber");
assert.ok(refused[0].confidence < UNCLEAR_BELOW);

// A card split over several words by the scanner is still found; the least sure piece counts.
const split = [w("A1FF-", 0.95), w("D554-", 0.7), w("1C28-", 0.96), w("20DC", 0.97)];
const hit = findOnPaper(split, "A1FF-D554-1C28-20DC");
assert.ok(hit);
assert.equal(hit.confidence, 0.7);

// Short numbers (a dependent code "1", a 3-digit amount) are not looked for: they are everywhere.
assert.equal(findOnPaper([w("60", 0.2)], "60"), null);

// A number the scanner cannot find at all is unclear too: the photo is unreadable, or the model
// returned a number that is not on it.
const lost = unclearKeyNumbers([w("Hello", 0.3), w("07900901", 0.48)], [{ field: "approvalNumber", value: "D7999901" }]);
assert.equal(lost.length, 1);
assert.equal(lost[0].confidence, 0);

// The scanner's dashes come back as words of their own; the card is still found.
const dashed = [w("3418"), w("-"), w("B823"), w("-"), w("C65D"), w("-"), w("CB8C")];
assert.ok(findOnPaper(dashed, "3418-B823-C65D-CB8C"));

// An empty value (AXA's claim number on a MetLife paper) is skipped.
assert.deepEqual(unclearKeyNumbers(blurry, [{ field: "claimNumber", value: "" }]), []);

// Arabic-Indic digits on a paper match the Latin digits the model returns.
assert.ok(findOnPaper([w("١٤٠٠٠٠٠١")], "14000001"));

console.log("paperText: ok");
