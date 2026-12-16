/**
 * Every change the app makes goes through one of the website's routes, signed with the dentist's own
 * sign-in — never straight into the clinic's data (spec §7). Nothing is queued: with no signal the
 * call answers "offline" at once and the screen keeps what was typed.
 */
import { offlineResult, readApiAnswer, type ApiResult } from "~/logic/api";

import { auth, usingEmulators } from "./firebase";

/**
 * The website. During local checks (`EXPO_PUBLIC_EMULATORS=1`) it is never the live site: the
 * routes are served by scripts/staff-app-api-emulator.mts, against the emulators.
 */
export const API_BASE = (usingEmulators ? process.env.EXPO_PUBLIC_API_BASE || "http://127.0.0.1:3096" : "https://alphadental.app").replace(/\/+$/, "");

const TIMEOUT_MS = 20_000;

export async function callApi<T = Record<string, unknown>>(path: string, body: Record<string, unknown>): Promise<ApiResult<T>> {
  const user = auth.currentUser;
  if (!user) return readApiAnswer<T>(401, {});
  let token: string;
  try {
    token = await user.getIdToken();
  } catch {
    return offlineResult(); // the sign-in could not be renewed: no signal
  }
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: stop.signal,
    });
    return readApiAnswer<T>(res.status, await res.json().catch(() => null));
  } catch {
    return offlineResult();
  } finally {
    clearTimeout(timer);
  }
}
