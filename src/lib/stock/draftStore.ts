/**
 * Where the website keeps a count that was typed but not saved: the browser's own storage.
 * It lives apart from input.ts so that file stays free of browser words and the phone app can
 * share it (apps/staff/shared-libs.json); the app keeps its drafts in the phone's storage instead.
 */
import type { DraftStore } from "./input";

const PREFIX = "alpha-stock-draft:";

/** The device's own storage. Every call is guarded: private windows and blocked storage throw. */
export function localDraftStore(): DraftStore {
  const ls = () => window.localStorage;
  return {
    getItem: (k) => ls().getItem(k),
    setItem: (k, v) => ls().setItem(k, v),
    removeItem: (k) => ls().removeItem(k),
    keys: () => Object.keys(ls()).filter((k) => k.startsWith(PREFIX)),
  };
}
