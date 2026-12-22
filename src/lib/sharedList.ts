/**
 * One live list, shared by every screen that needs it.
 *
 * The first screen opens it, the others join. It stays open for `idleMs` after the last one leaves,
 * so coming back costs only what changed. Another clinic, or a sign-out, never inherits it.
 */

type Entry<T> = {
  rows: T[] | null;
  /** The server has confirmed the whole list; before that `rows` may be only part of it. */
  complete: boolean;
  watchers: Set<{ rows: (rows: T[]) => void; error?: (e: unknown) => void }>;
  waiting: Set<{ resolve: (rows: T[]) => void; reject: (e: unknown) => void }>;
  idle: unknown;
  stop: () => void;
};

export type SharedListOptions<T> = {
  open: (key: string, next: (rows: T[], complete: boolean) => void, fail: (e: unknown) => void) => () => void;
  idleMs: number;
  loadTimeoutMs: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
};

export function createSharedList<T>(opts: SharedListOptions<T>) {
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number): unknown => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const entries = new Map<string, Entry<T>>();
  const inUse = (e: Entry<T>) => e.watchers.size > 0 || e.waiting.size > 0;

  /** Nobody new may join it. Closed now, or when the last screen on it leaves. */
  function retire(key: string, e: Entry<T>) {
    if (entries.get(key) === e) entries.delete(key);
    if (e.idle !== null) clearTimer(e.idle);
    e.idle = null;
    if (!inUse(e)) e.stop();
  }

  function left(key: string, e: Entry<T>) {
    if (inUse(e)) return;
    if (entries.get(key) !== e) return e.stop();
    if (e.idle !== null) clearTimer(e.idle);
    e.idle = setTimer(() => retire(key, e), opts.idleMs);
  }

  function entryFor(key: string): Entry<T> {
    for (const [k, e] of [...entries]) if (k !== key) retire(k, e);
    const existing = entries.get(key);
    if (existing) {
      if (existing.idle !== null) clearTimer(existing.idle);
      existing.idle = null;
      return existing;
    }
    const e: Entry<T> = { rows: null, complete: false, watchers: new Set(), waiting: new Set(), idle: null, stop: () => {} };
    entries.set(key, e);
    e.stop = opts.open(
      key,
      (rows, complete) => {
        e.rows = rows;
        e.complete = e.complete || complete;
        for (const w of [...e.watchers]) w.rows(rows);
        if (!e.complete) return;
        const waiting = [...e.waiting];
        e.waiting.clear();
        for (const w of waiting) w.resolve(rows);
        if (waiting.length) left(key, e);
      },
      (error) => {
        if (entries.get(key) === e) entries.delete(key);
        const waiting = [...e.waiting];
        e.waiting.clear();
        for (const w of waiting) w.reject(error);
        for (const w of [...e.watchers]) w.error?.(error);
      },
    );
    return e;
  }

  return {
    /** Live rows until the returned function is called. Like onSnapshot, never calls back before it returns. */
    watch(key: string, onRows: (rows: T[]) => void, onError?: (e: unknown) => void): () => void {
      const e = entryFor(key);
      const w = { rows: onRows, error: onError };
      if (e.rows) queueMicrotask(() => { if (e.watchers.has(w) && e.rows) onRows(e.rows); });
      e.watchers.add(w);
      return () => { if (e.watchers.delete(w)) left(key, e); };
    },

    /** The whole list once. Fails rather than answering from part of it. */
    load(key: string): Promise<T[]> {
      const e = entryFor(key);
      if (e.complete && e.rows) {
        left(key, e);
        return Promise.resolve(e.rows);
      }
      return new Promise<T[]>((resolve, reject) => {
        const timer = setTimer(() => {
          if (!e.waiting.delete(w)) return;
          reject(new Error("The list did not arrive"));
          left(key, e);
        }, opts.loadTimeoutMs);
        const w = {
          resolve: (rows: T[]) => { clearTimer(timer); resolve(rows); },
          reject: (error: unknown) => { clearTimer(timer); reject(error); },
        };
        e.waiting.add(w);
      });
    },

    /** Someone else signed in, or nobody is signed in: nothing kept may be handed on. */
    forget() {
      for (const [k, e] of [...entries]) retire(k, e);
    },
  };
}
