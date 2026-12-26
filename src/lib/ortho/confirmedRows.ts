/**
 * A live list that must be whole before it is believed. Firestore can report a query before the
 * server has answered: empty on a slow line, or holding only the rows another screen had already
 * read. For braces money that reads as "paid 0", so nothing is shown until the server has
 * confirmed the list once. After that every change is taken, also while the line is down.
 */
export type ConfirmedRows<T> = { key: string; rows: T[] | null; failed: boolean };

export const NOT_LOADED = { key: "", rows: null, failed: false } as const;

/** The list after one report from Firestore for `key` (the patient it was asked for). */
export function takeSnapshot<T>(prev: ConfirmedRows<T>, key: string, rows: T[], fromCache: boolean): ConfirmedRows<T> {
  const confirmed = prev.key === key && prev.rows !== null;
  if (fromCache && !confirmed) return prev.key === key ? prev : { key, rows: null, failed: false };
  return { key, rows, failed: false };
}

/** What a screen asking for `key` may show: another patient's list is never this one's. */
export function readConfirmed<T>(state: ConfirmedRows<T>, key: string): { rows: T[] | null; failed: boolean } {
  return state.key === key ? { rows: state.rows, failed: state.failed } : { rows: null, failed: false };
}
