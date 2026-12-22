/**
 * Staff log in with a mobile number when they have no email (lib/loginId).
 *
 *   npx tsx tests/loginId.test.mts
 */
import assert from "node:assert/strict";
import { displayLoginId, isPhoneLogin, isValidLoginId, toLoginEmail } from "../src/lib/loginId";
import { teamMemberProblem } from "../src/lib/setupWizard";

// Every way an Egyptian mobile gets typed lands on the same login.
const SAME = "201001234567@phone.alphadental.app";
for (const typed of ["01001234567", " 0100 123 4567 ", "+201001234567", "201001234567", "٠١٠٠١٢٣٤٥٦٧", "0100-123-4567"]) {
  assert.equal(toLoginEmail(typed), SAME, `typed "${typed}"`);
}

// Emails pass through, lower-cased and trimmed; nothing else is touched.
assert.equal(toLoginEmail("  Mona@Clinic.EG "), "mona@clinic.eg");
assert.equal(toLoginEmail("mona"), "mona", "a bare word is not a phone");
assert.equal(toLoginEmail(""), "");

// Shown as the number, never as the technical login.
assert.equal(displayLoginId(SAME), "+201001234567");
assert.equal(displayLoginId("mona@clinic.eg"), "mona@clinic.eg");
assert.equal(isPhoneLogin(SAME), true);
assert.equal(isPhoneLogin("mona@clinic.eg"), false);

// Valid: an email or a mobile number. Not valid: a half email, a word, a short number.
assert.equal(isValidLoginId("mona@clinic.eg"), true);
assert.equal(isValidLoginId("01001234567"), true);
assert.equal(isValidLoginId("mona@clinic"), false);
assert.equal(isValidLoginId("mona"), false);
assert.equal(isValidLoginId("12345"), false);

// The setup team step now takes a mobile number where it used to insist on an email.
const person = { name: "Mona", email: "01001234567", password: "secret1" };
assert.equal(teamMemberProblem(person), null);
assert.equal(teamMemberProblem({ ...person, email: "mona" }), "email");

console.log("loginId: all checks passed");
