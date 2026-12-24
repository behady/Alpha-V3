/**
 * Which chats just got a new patient message, from a live list of only the newest few chats.
 *
 * The chime used to listen to every chat the clinic ever had. The newest few are enough: a chat
 * that gets a message moves to the top. The first list the SERVER confirms is the backlog and
 * stays silent; a list drawn from memory before that can be half of it, so it teaches nothing.
 */
export type AlertRow = { id: string; data: Record<string, unknown> };

export function createChatAlertTracker() {
  const seen = new Map<string, number>();
  // Newest message at the start. An old chat that slides into the window (another one was deleted)
  // is below it, so it does not ring. Times are the server's, never this computer's clock.
  let floor: number | null = null;

  return {
    next(rows: AlertRow[], fromCache: boolean): AlertRow[] {
      if (floor === null && fromCache) return [];
      const primed = floor !== null;
      const fresh: AlertRow[] = [];
      for (const row of rows) {
        // A staff member rehearsing the bot must not ring the desk.
        if (row.id.startsWith("play_")) continue;
        const lastAt = Number(row.data.lastAt) || 0;
        const prev = seen.get(row.id) ?? floor ?? 0;
        seen.set(row.id, Math.max(prev, lastAt));
        // A muted chat still lands in the list and counts as unread; it just does not ring.
        if (primed && lastAt > prev && row.data.lastDirection === "in" && row.data.muted !== true) fresh.push(row);
      }
      if (!primed) floor = Math.max(0, ...seen.values());
      return fresh;
    },
  };
}
