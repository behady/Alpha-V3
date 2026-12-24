/**
 * Remembers, on this device, that a user has read the "the tracing is made by AI, check every
 * point" notice, so it is shown once and not before every tracing.
 *
 * Kept per user: a shared desk computer must still show it to the next dentist who signs in.
 * The server keeps its own record on the case (who accepted, when); this is only the memory that
 * spares the dentist the same sheet twice.
 */

const KEY_PREFIX = "alpha.ortho.cephNotice.v1:";

/** False when there is no user, no storage (private mode), or nothing was remembered. */
export function cephNoticeAccepted(uid: string): boolean {
  if (!uid || typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(KEY_PREFIX + uid) === "1";
  } catch {
    // Storage can be switched off; then the notice simply shows every time.
    return false;
  }
}

export function rememberCephNotice(uid: string): void {
  if (!uid || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY_PREFIX + uid, "1");
  } catch {
    // Nothing to do: the notice will show again next time, which is the safe side.
  }
}
