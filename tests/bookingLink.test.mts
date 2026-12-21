/**
 * The online-booking link's readable name (lib/bookingLink).
 *
 *   npx tsx tests/bookingLink.test.mts
 */
import assert from "node:assert/strict";
import { bookingLinkPath, bookingSlugProblem, normalizeBookingSlug, suggestBookingSlug } from "../src/lib/bookingLink";

assert.equal(normalizeBookingSlug("  Alpha Dental Clinic "), "alpha-dental-clinic");
assert.equal(normalizeBookingSlug("Dr. Ahmed_Tarek!!"), "dr-ahmed-tarek");
assert.equal(normalizeBookingSlug("عيادة ألفا"), "", "Arabic letters cannot go in a link");
assert.equal(normalizeBookingSlug("--a--b--"), "a-b");

assert.equal(bookingSlugProblem("ab"), "short");
assert.equal(bookingSlugProblem("a".repeat(41)), "long");
assert.equal(bookingSlugProblem("admin"), "reserved");
assert.equal(bookingSlugProblem("smtw6r6jkafhfrwyxcsg"), "looks_like_id", "20 letters with no dash could be a clinic id");
assert.equal(bookingSlugProblem("alpha-dental-clinic"), null);

assert.equal(suggestBookingSlug("Alpha Dental Clinic"), "alpha-dental-clinic");
assert.equal(suggestBookingSlug("عيادة ألفا"), "", "no suggestion from an Arabic name");

assert.equal(bookingLinkPath("SmtW6r6jKaFhfRWYcxsG", "alpha-dental"), "/book/alpha-dental");
assert.equal(bookingLinkPath("SmtW6r6jKaFhfRWYcxsG", undefined), "/book/SmtW6r6jKaFhfRWYcxsG");

console.log("bookingLink: all checks passed");
