// Every sentence the app shows exists in both languages, with the same blanks, and Arabic never
// shows Arabic-Indic digits (the owner's rule: Western digits everywhere).
import assert from "node:assert/strict";
import { STRINGS, t } from "../../apps/staff/src/logic/strings";

for (const [k, s] of Object.entries(STRINGS)) {
  assert.ok(s.en.trim() && s.ar.trim(), k);
  assert.doesNotMatch(s.ar, /[٠-٩]/, k);
  assert.deepEqual((s.en.match(/\{\w+\}/g) ?? []).sort(), (s.ar.match(/\{\w+\}/g) ?? []).sort(), k);
}
// The prototype's own sentences, word for word.
assert.equal(t("signIn.sub", "en"), "Use the same account you use on alphadental.app.");
assert.equal(t("signIn.google", "en"), "Continue with Google");
assert.equal(t("signIn.wrong", "en"), "Email or password is wrong. Try again, or tap “Forgot password?”.");
assert.equal(t("signIn.resetSent", "en", { email: "a@b.c" }), "We sent a reset link to a@b.c. It is the same password as the website.");
assert.equal(t("signIn.busy", "en"), "Checking your account…");
assert.equal(t("pick.title", "en"), "Where are you working today?");
assert.equal(t("gate.none.title", "en"), "This app is for dentists");
assert.equal(t("gate.none.body", "en", { name: "Hoda", role: "Reception", clinic: "Alpha Dental Clinic" }), "You signed in as Hoda, Reception at Alpha Dental Clinic. The front-desk app comes later. For now, please use the website.");
assert.equal(t("today.finished.title", "en"), "Day finished");
assert.equal(t("today.noNote", "en"), "No note yet. Tap the pencil to write one.");
assert.equal(t("today.start", "en"), "Start");
assert.equal(t("today.done", "en"), "Done — to the desk");
assert.equal(t("today.sent", "en", { name: "Mona Adel" }), "Mona Adel sent to the desk — visit saved");
assert.equal(t("note.title", "en", { name: "Mona Adel" }), "Note for Mona Adel");
assert.equal(t("note.placeholder", "en"), "What should the next person know?");
assert.equal(t("note.saved", "en", { name: "Dr Ali" }), "Note saved · signed Dr Ali");
assert.equal(t("today.later", "ar"), "لاحقًا اليوم");
// A blank left unfilled stays visible rather than vanishing.
assert.equal(t("signIn.resetSent", "en"), "We sent a reset link to {email}. It is the same password as the website.");
console.log("staff app strings: ok");
