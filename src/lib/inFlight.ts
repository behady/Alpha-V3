/**
 * Ask for things by key, never asking for one that is already on its way.
 *
 * Several effects on a screen can want the same answer in the same second. Each waits for the
 * request that is already out instead of sending its own.
 */
export function createInFlight() {
  const out = new Map<string, Promise<void>>();
  return async (keys: string[], start: (missing: string[]) => Promise<void>): Promise<void> => {
    const missing = [...new Set(keys)].filter((key) => !out.has(key));
    if (missing.length > 0) {
      const sent = start(missing).finally(() => missing.forEach((key) => out.delete(key)));
      missing.forEach((key) => out.set(key, sent));
    }
    await Promise.all(keys.map((key) => out.get(key)));
  };
}
