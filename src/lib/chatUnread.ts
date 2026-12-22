/**
 * Does this WhatsApp chat still wait for someone to read it?
 *
 * `unreadCount` counts the patient's messages since the desk last opened the chat, and the bot
 * never clears it, so a chat the bot already answered looked unread forever — owner, 2026-12-20:
 * most chats showed as unread though the AI had handled them. A chat whose last line is ours (the
 * bot's or the desk's) is handled; one handed to a person stays unread until it is opened.
 * The desk app holds the same rule (apps/staff/src/logic/desk/chats.ts, waitsForReading).
 */
export function chatWaitsForReading(c: { unreadCount?: unknown; needsHuman?: unknown; lastDirection?: unknown }): boolean {
  if (!(Number(c.unreadCount) > 0)) return false;
  if (c.needsHuman === true) return true;
  return c.lastDirection !== "out";
}

/** The messages still waiting, for a count: only chats that wait add theirs. */
export function waitingUnreadCount(c: { unreadCount?: unknown; needsHuman?: unknown; lastDirection?: unknown }): number {
  return chatWaitsForReading(c) ? Number(c.unreadCount) || 0 : 0;
}
