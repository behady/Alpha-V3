/**
 * A campaign chat opens with the running offer's own welcome messages, sent as separate bubbles —
 * what Asnany's coaching box used to ask the model to do (and kept doing after the offer ended).
 * Only on the ad's first message, and only when the running offer has welcome lines.
 */
export function welcomeBubbles(welcome: readonly string[], isAdFirstMessage: boolean): string[] | null {
  const lines = welcome.map((w) => w.trim()).filter(Boolean);
  return isAdFirstMessage && lines.length ? lines : null;
}
