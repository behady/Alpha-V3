/**
 * Tells the clinic's history that something happened in the browser: a sign-in, the first app
 * open of the day, an export, a print, a patient file opened. Sent to /api/history/event, which
 * takes WHO from the token and the name and role from the server — the body carries only what
 * happened.
 *
 * Fire and forget. Never throws, never awaits anything a caller waits on, and does nothing when
 * nobody is signed in or no clinic is on screen. A lost signal must never cost the clinic a
 * click.
 */

import { auth } from "@/lib/firebase";
import { currentClinicId } from "@/lib/db-utils";
import { cairoDay } from "@/lib/history";

/** Set by the login screen on a real sign-in; the dashboard sends the row once the clinic is known. */
export const SIGNED_IN_MARK = "alpha.history.signedIn";

export type HistorySignal = {
  kind: "login" | "export" | "print" | "open";
  action: string;
  patientId?: string | null;
  label?: string | null;
  /** The clinic on screen. Defaults to the selected clinic. */
  clinicId?: string | null;
};

export function sendHistorySignal(signal: HistorySignal): void {
  try {
    const clinicId = signal.clinicId || currentClinicId();
    const user = auth.currentUser;
    if (!clinicId || !user) return;
    const body: Record<string, string> = { clinicId, kind: signal.kind, action: signal.action };
    if (signal.patientId) body.patientId = String(signal.patientId);
    if (signal.label) body.label = String(signal.label).slice(0, 120);
    void user
      .getIdToken()
      .then((token) =>
        fetch("/api/history/event", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify(body),
          keepalive: true,
        })
      )
      .catch(() => {
        /* a lost signal is not worth anything the clinic could notice */
      });
  } catch {
    /* never let recording break what the person was doing */
  }
}

/**
 * The first app open of the day, once per person per clinic. The server already keeps one row a
 * day (a fixed id); the day mark here only saves the call.
 */
export function sendAppOpenOnce(uid: string, clinicId: string): void {
  try {
    const key = `alpha.history.appOpen.${uid}.${clinicId}`;
    const today = cairoDay();
    if (typeof window !== "undefined" && window.localStorage.getItem(key) === today) return;
    if (typeof window !== "undefined") window.localStorage.setItem(key, today);
  } catch {
    /* private mode: just send */
  }
  sendHistorySignal({ kind: "login", action: "app_open", clinicId });
}
