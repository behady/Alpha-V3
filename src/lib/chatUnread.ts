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

/**
 * The waiting messages across several overlapping reads, each chat counted once.
 *
 * A waiting chat is either handed to a person or has the patient's words last, so those two small
 * reads find every one of them without downloading the clinic's whole chat history.
 */
export function waitingUnreadTotal(...reads: { id: string; data: Record<string, unknown> }[][]): number {
  const byId = new Map(reads.flat().map((r) => [r.id, r.data]));
  let total = 0;
  // play_<uid> rows are staff rehearsing the bot, not patients; they never count.
  for (const [id, data] of byId) if (!id.startsWith("play_")) total += waitingUnreadCount(data);
  return total;
}
