/**
 * The speak button (part 9): the phone turns speech into text, the app only joins it to what is
 * already typed and says why when it cannot listen. Run: npx tsx tests/staffApp/speak.test.mts
 */
import assert from "node:assert/strict";

import { joinSpoken, speakLabel, speakLocale, speakProblem } from "../../apps/staff/src/logic/speak";

// The phone listens in the app's language: Egyptian Arabic, or English.
assert.equal(speakLocale("ar"), "ar-EG");
assert.equal(speakLocale("en"), "en-US");

// What was said goes after what is typed, one space between, nothing doubled.
assert.equal(joinSpoken("", "Canals irrigated", 500), "Canals irrigated");
assert.equal(joinSpoken("Rubber dam placed.", "canals irrigated", 500), "Rubber dam placed. canals irrigated");
assert.equal(joinSpoken("Rubber dam placed.  ", "  canals irrigated ", 500), "Rubber dam placed. canals irrigated");
assert.equal(joinSpoken("First line\n", "second", 500), "First line\nsecond", "a new line already separates");
assert.equal(joinSpoken("kept", "", 500), "kept", "silence changes nothing");
assert.equal(joinSpoken("kept", "   ", 500), "kept");
// Never longer than the box allows; what was typed is never cut, only what was said.
assert.equal(joinSpoken("abc", "defgh", 6), "abc de");
assert.equal(joinSpoken("abcdef", "more", 6), "abcdef");
assert.equal(joinSpoken("abcde", "more", 6), "abcde", "no room for a space and a letter worth keeping");
assert.equal(joinSpoken("ملاحظة", "المريض بخير", 500), "ملاحظة المريض بخير");

// The button's name for a screen reader.
assert.equal(speakLabel(false, "en"), "Speak");
assert.equal(speakLabel(true, "en"), "Stop listening");
assert.equal(speakLabel(false, "ar"), "اتكلم");
assert.equal(speakLabel(true, "ar"), "وقّف الاستماع");

// Why it could not listen, in words a dentist can act on. Stopping by hand is not a problem.
assert.equal(speakProblem("aborted", "en"), "");
assert.equal(speakProblem("", "en"), "");
assert.equal(speakProblem("not-allowed", "en"), "Allow the microphone for this app in the phone's settings.");
assert.equal(speakProblem("no-speech", "en"), "I did not hear anything. Try again.");
assert.equal(speakProblem("speech-timeout", "en"), "I did not hear anything. Try again.");
assert.equal(speakProblem("nomatch", "en"), "I did not hear anything. Try again.");
assert.equal(speakProblem("network", "en"), "Speaking needs a signal on this phone.");
assert.equal(speakProblem("language-not-supported", "en"), "This phone cannot turn speech into text. Use the keyboard's microphone.");
assert.equal(speakProblem("service-not-allowed", "en"), "This phone cannot turn speech into text. Use the keyboard's microphone.");
assert.equal(speakProblem("unavailable", "en"), "This phone cannot turn speech into text. Use the keyboard's microphone.");
assert.equal(speakProblem("anything-else", "en"), "Could not listen. Try again.");
assert.equal(speakProblem("not-allowed", "ar"), "اسمح للتطبيق بالميكروفون من إعدادات الموبايل.");
assert.equal(speakProblem("no-speech", "ar"), "ما سمعتش حاجة. جرّب تاني.");
for (const code of ["network", "language-not-supported", "x"]) assert.ok(speakProblem(code, "ar").length > 5);

console.log("staff app speak: ok");
