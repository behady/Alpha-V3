// What the app makes of the website's answer to a save: saved, refused (with the server's reason),
// failed, or no internet. A refusal or a failure never loses what was typed: the screen keeps it
// and offers "Try again" (spec §7). The sentences are the ones the dentist reads.
import assert from "node:assert/strict";
import { offlineResult, readApiAnswer, saveErrorText } from "../../apps/staff/src/logic/api";

assert.deepEqual(readApiAnswer(200, { ok: true, status: "In Chair", changed: true }), { ok: true, data: { ok: true, status: "In Chair", changed: true } });
// Some routes answer 200 with ok:false; that is still a refusal.
assert.deepEqual(readApiAnswer(200, { ok: false, reason: "noDevice" }), { ok: false, kind: "refused", reason: "noDevice", status: 200, data: { ok: false, reason: "noDevice" } });
assert.deepEqual(readApiAnswer(409, { ok: false, reason: "wrongStage", current: "Completed" }), { ok: false, kind: "refused", reason: "wrongStage", status: 409, data: { ok: false, reason: "wrongStage", current: "Completed" } });
// The branch gate answers with `code`, not `reason`.
assert.equal((readApiAnswer(403, { ok: false, code: "branch_forbidden" }) as { reason: string }).reason, "branch_forbidden");
// A sign-in that ran out.
assert.equal((readApiAnswer(401, { error: "Unauthorized" }) as { reason: string }).reason, "signedOut");
// The server fell over, or answered something that is not an answer.
assert.deepEqual(readApiAnswer(500, { ok: false, error: "Could not save." }), { ok: false, kind: "failed", reason: "", status: 500, data: { ok: false, error: "Could not save." } });
assert.deepEqual(readApiAnswer(502, "<html>"), { ok: false, kind: "failed", reason: "", status: 502, data: {} });
assert.deepEqual(readApiAnswer(200, null), { ok: false, kind: "failed", reason: "", status: 200, data: {} });
assert.deepEqual(offlineResult(), { ok: false, kind: "offline", reason: "", status: 0, data: {} });

const say = (status: number, body: unknown, lang: "en" | "ar" = "en") => saveErrorText(readApiAnswer(status, body), lang);
assert.equal(saveErrorText(offlineResult(), "en"), "Not saved · no internet");
assert.equal(saveErrorText(offlineResult(), "ar"), "لم يُحفظ · لا يوجد إنترنت");
assert.equal(say(500, {}), "Not saved · try again");
assert.equal(say(409, { reason: "wrongStage" }), "Not saved · the desk already changed this visit");
assert.equal(say(403, { code: "branch_forbidden" }), "Not saved · this booking belongs to another branch");
assert.equal(say(403, { reason: "no_permission" }), "Not saved · your account is not allowed to do this");
assert.equal(say(403, { reason: "notYours" }), "Not saved · only the person who wrote a note can change it");
assert.equal(say(403, { reason: "locked" }), "Not saved · this note cannot be changed");
assert.equal(say(404, { reason: "notFound" }), "Not saved · this is no longer there");
assert.equal(say(401, {}), "Not saved · sign in again");
// A reason the app has no sentence for still says it was not saved.
assert.equal(say(400, { reason: "somethingNew" }), "Not saved · try again");
// A refusal always says why: the branch gate's own sentence, else the website's own words.
assert.equal(say(400, { ok: false, code: "branch_required", error: "Pick a branch" }), "Not saved · this clinic has branches and none was chosen");
assert.equal(say(400, { ok: false, code: "branch_required" }, "ar"), "لم يُحفظ · العيادة فيها فروع ومفيش فرع متحدد");
assert.equal(say(400, { ok: false, code: "BAD_BODY", error: "units must be a whole number of 1 or more" }), "Not saved · units must be a whole number of 1 or more");
assert.equal(say(400, { ok: false, code: "BAD_BODY", error: "  " }), "Not saved · try again");
assert.equal(say(400, { ok: false, error: "x".repeat(300) }).length, "Not saved · ".length + 140);
// A crash on the website never shows its own words.
assert.equal(say(500, { error: "TypeError: boom" }), "Not saved · try again");
assert.equal(saveErrorText({ ok: true, data: {} }, "en"), "");
console.log("staff app api: ok");
