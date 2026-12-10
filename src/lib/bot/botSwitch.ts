/**
 * The bot switch per chat: whether a staff pause is holding the bot, and what flipping the switch
 * writes. Pure — the bot (lib/bot/conversation), the route (/api/whatsapp/bot-switch) and the chat
 * list all ask the same function, so the "Bot off" mark can never disagree with what the bot does.
 *
 * Two kinds of pause live in the same `botPaused` field:
 *
 *  - A hand-switched Off (`botPausedManual: true`, written by the switch route). The owner's
 *    ruling, 2026-12-10: it stays off until somebody switches it back on. No clock.
 *  - Every pause stored before the switch shipped (no flag). Those keep the 12-hour lapse they
 *    have always had, so nothing already in the database changes meaning the day this ships.
 */

/**
 * How long a pause stored WITHOUT the manual flag holds the thread before the bot may speak again.
 *
 * Twelve hours: long enough to cover a shift and any reasonable back-and-forth, short enough that
 * a forgotten pause does not mute a patient's number for the rest of its life.
 */
export const BOT_PAUSE_MAX_MS = 12 * 60 * 60 * 1000;

/** Is a staff pause holding the bot in this chat right now? */
export function botPauseActive(
  d: { botPaused?: unknown; botPausedManual?: unknown; botPausedAtMs?: unknown; botPausedAt?: unknown },
  now: number
): boolean {
  if (d.botPaused !== true) return false;
  if (d.botPausedManual === true) return true;
  const pausedAt = Number(d.botPausedAtMs) || Number(d.botPausedAt) || 0;
  return pausedAt === 0 || pausedAt > now - BOT_PAUSE_MAX_MS;
}

/**
 * The fields the switch writes on the conversation document.
 *
 * On is exactly today's "Hand back" — every reason the bot is quiet cleared at once (the pause, an
 * open hand-off, the minutes a staff reply claims, a staff question's hold) — plus the manual flag
 * cleared. Off is today's "take over" plus the flag. No field is ever undefined: Firestore rejects
 * the whole write if one is.
 */
export function botSwitchWrite(on: boolean, uid: string, now: number): Record<string, unknown> {
  if (on) {
    return {
      botPaused: false,
      botPausedManual: false,
      needsHuman: false,
      handledAtMs: now,
      handledBy: uid,
      humanActiveAtMs: 0,
    };
  }
  return {
    botPaused: true,
    botPausedManual: true,
    botPausedBy: uid,
    botPausedAtMs: now,
  };
}
