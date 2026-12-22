/**
 * A short memory of big reads, so several answers built from the same rows load them once.
 *
 * The owner's home asks for a day, a week and a month at the same moment, and each used to load the
 * clinic's whole patient list, ledger and lead list for itself: about 80,000 reads per opening.
 *
 * Opt-in, one caller at a time. Payroll, reports and anything that writes must keep reading the
 * database directly; only a screen that can honestly be a few minutes behind passes a reader. The
 * memory belongs to one server instance, so another instance simply reads once for itself.
 *
 * Every key must start with the clinic id: that is what keeps one clinic's rows out of another's.
 */

export type SharedReader = <T>(key: string, load: () => Promise<T>) => Promise<T>;

interface Entry {
  at: number;
  seq: number;
  value: Promise<unknown>;
}

export function createSharedReads({ ttlMs, maxEntries = 60, now = Date.now }: { ttlMs: number; maxEntries?: number; now?: () => number }) {
  const entries = new Map<string, Entry>();
  let seq = 0;

  /** `fresh` ignores whatever was loaded before this reader was made (the Refresh button). */
  function reader({ fresh = false }: { fresh?: boolean } = {}): SharedReader {
    const since = seq;
    return <T>(key: string, load: () => Promise<T>): Promise<T> => {
      for (const [k, e] of entries) if (now() - e.at >= ttlMs) entries.delete(k);
      const hit = entries.get(key);
      if (hit && (!fresh || hit.seq > since)) return hit.value as Promise<T>;

      const entry: Entry = { at: now(), seq: ++seq, value: load() };
      entries.delete(key);
      entries.set(key, entry);
      // A failure is never remembered: the next reader tries again.
      entry.value.catch(() => {
        if (entries.get(key) === entry) entries.delete(key);
      });
      while (entries.size > maxEntries) entries.delete(entries.keys().next().value as string);
      return entry.value as Promise<T>;
    };
  }

  return { reader };
}

/** The owner's home and The Brief: up to five minutes behind on whole-collection figures. */
export const homeReads = createSharedReads({ ttlMs: 5 * 60_000 });
