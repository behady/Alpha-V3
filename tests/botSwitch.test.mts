// The bot switch per chat: the pure decisions (lib/bot/botSwitch) the bot, the route and the chat
// list all ask.
//
// The failures that matter: a hand-switched Off lapsing after 12 hours like an old pause; an old
// pause (stored before the switch shipped, no flag) NOT lapsing any more, which would change what
// every clinic's bot does today; switching On leaving one hold reason behind so the bot stays
// quiet; and an undefined value in a write, which Firestore rejects.
//
// Run with tsx: npm run test:bot-switch
import assert from "node:assert/strict";
import { BOT_PAUSE_MAX_MS, botPauseActive, botSwitchWrite } from "../src/lib/bot/botSwitch";
import { BOT_PAUSE_MAX_MS as FROM_CONVERSATION } from "../src/lib/bot/conversation";

let checks = 0;
function eq<T>(actual: T, expected: T, message: string) {
  assert.deepEqual(actual, expected, message);
  checks += 1;
}

const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// --- the 12-hour lapse is the same number everywhere ---
eq(BOT_PAUSE_MAX_MS, 12 * HOUR, "twelve hours");
eq(FROM_CONVERSATION, BOT_PAUSE_MAX_MS, "conversation.ts still exports the same 12 hours");

// --- a hand-switched Off stays off ---
eq(botPauseActive({ botPaused: true, botPausedManual: true, botPausedAtMs: NOW - 30 * DAY }, NOW), true, "manual Off 30 days old: still off");
eq(botPauseActive({ botPaused: true, botPausedManual: true, botPausedAtMs: NOW - 13 * HOUR }, NOW), true, "manual Off 13 hours old: still off");
eq(botPauseActive({ botPaused: true, botPausedManual: true }, NOW), true, "manual Off with no time stamp: off");

// --- an old pause (no flag) keeps today's 12-hour lapse ---
eq(botPauseActive({ botPaused: true, botPausedAtMs: NOW - 11 * HOUR }, NOW), true, "flagless pause 11 hours old: off");
eq(botPauseActive({ botPaused: true, botPausedAtMs: NOW - 13 * HOUR }, NOW), false, "flagless pause 13 hours old: lapsed");
eq(botPauseActive({ botPaused: true }, NOW), true, "flagless pause with no time stamp: off (today's rule)");
eq(botPauseActive({ botPaused: true, botPausedAt: NOW - 11 * HOUR }, NOW), true, "the older botPausedAt field still counts");
eq(botPauseActive({ botPaused: true, botPausedAt: NOW - 13 * HOUR }, NOW), false, "and lapses on it");
eq(botPauseActive({ botPaused: true, botPausedManual: false, botPausedAtMs: NOW - 13 * HOUR }, NOW), false, "flag false = old rule");
eq(botPauseActive({ botPaused: true, botPausedManual: "true", botPausedAtMs: NOW - 13 * HOUR }, NOW), false, "only boolean true is manual");
eq(botPauseActive({ botPaused: true, botPausedAtMs: NOW - BOT_PAUSE_MAX_MS }, NOW), false, "exactly 12 hours: lapsed, as today");
eq(botPauseActive({ botPaused: true, botPausedAtMs: NOW - BOT_PAUSE_MAX_MS + 1 }, NOW), true, "a millisecond under 12 hours: off");

// --- not paused at all ---
eq(botPauseActive({ botPaused: false, botPausedManual: true, botPausedAtMs: NOW }, NOW), false, "botPaused false with the flag: on");
eq(botPauseActive({ botPausedManual: true }, NOW), false, "no botPaused: on");
eq(botPauseActive({ botPaused: "true", botPausedManual: true }, NOW), false, "only boolean true pauses");
eq(botPauseActive({}, NOW), false, "nothing stored: on");

// --- what the switch writes ---
const on = botSwitchWrite(true, "uid-1", NOW);
eq(
  on,
  { botPaused: false, botPausedManual: false, needsHuman: false, handledAtMs: NOW, handledBy: "uid-1", humanActiveAtMs: 0 },
  "On = today's Hand back, plus the flag cleared",
);
const off = botSwitchWrite(false, "uid-1", NOW);
eq(off, { botPaused: true, botPausedManual: true, botPausedBy: "uid-1", botPausedAtMs: NOW }, "Off = today's take-over, plus the flag");
eq(Object.values(off).some((v) => v === undefined), false, "Off has no undefined");
eq(Object.values(on).some((v) => v === undefined), false, "On has no undefined");
eq(botPauseActive(off, NOW + 30 * DAY), true, "what Off writes stays off a month later");
eq(botPauseActive({ ...off, ...on }, NOW), false, "On over Off: the bot answers");

console.log(`bot switch: ${checks} checks passed`);
