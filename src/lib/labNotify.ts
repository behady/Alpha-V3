/**
 * Raising the bell when a lab case comes back.
 *
 * Written from the browser, at the moment somebody marks a case received, rather than from a
 * scheduled job. That is deliberate: the event IS a person's action, so there is nothing to poll
 * for and nothing to deploy. It also means the alert cannot fire for a case nobody has actually
 * taken delivery of.
 *
 * It used to `addDoc` into the `notifications` collection directly, and that is now wrong twice
 * over. A bell row carries an audience (so a receptionist never sees the owner's money digest) and
 * a per-person read list, and a row written by hand had neither — under the current bell it would
 * be addressed to nobody and therefore invisible. And the clinic's answer about who should hear
 * about a lab case was not consulted, because there was nowhere to consult.
 *
 * So it posts to `/api/notifications/raise` instead, which is the same gate every other alert goes
 * through: the clinic's on/off answer, the audience, each person's own mutes, quiet hours, the bell
 * row, and — new — an actual push, which this alert never had.
 *
 * Best-effort by design. A case that arrived is the fact worth keeping; the notification about it
 * is a convenience, and a failed send must never roll back the status change that earned it.
 */

import { auth } from "@/lib/firebase";
import type { LabCase } from "@/lib/labCases";
import type { AlertPreferences as CatalogueAlertPreferences } from "@/lib/notificationCatalog";

/** The catalogue id. Also what the bell row carries as `eventType`. */
export const LAB_READY_EVENT = "labCaseBack";

type AlertPreferences = CatalogueAlertPreferences | null | undefined;

export { wantsLabReadyAlert } from "@/lib/labCases";

export async function notifyLabCaseReady(
  labCase: LabCase,
  language: "en" | "ar",
  alertPreferences: AlertPreferences,
  clinicId?: string | null,
): Promise<void> {
  /**
   * Checked on the server only.
   *
   * This used to skip the call when `wantsLabReadyAlert(alertPreferences)` said no. But the page
   * hands in `clinics/{id}.alertPreferences`, while Settings → Alerts saves to
   * `settings/clinic_info` — so a clinic that switched the alert on there was stopped here and
   * never told. The server reads the right document, and also tells the case's own dentist
   * (`dentistLabCaseBack`), which has its own switch this page cannot see. One small request per
   * case received is the price.
   */
  void alertPreferences;
  if (!clinicId) return;

  const isAr = language === "ar";
  // The first name, not the full one — the bell is read over somebody's shoulder at a front desk.
  const who = labCase.patientFirstName || labCase.patientName?.split(/\s+/)[0] || "";

  try {
    const idToken = await auth.currentUser?.getIdToken();
    if (!idToken) return;
    await fetch("/api/notifications/raise", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({
        clinicId,
        event: LAB_READY_EVENT,
        title: isAr ? "حالة معمل وصلت" : "A lab case is back",
        body: isAr
          ? `${labCase.code}${who ? ` — ${who}` : ""} وصلت من ${labCase.labName}. كلّم المريض واحجزله التركيب.`
          : `${labCase.code}${who ? ` — ${who}` : ""} is back from ${labCase.labName}. Call the patient and book the fitting.`,
        actionUrl: "/lab",
        // The ids let the dentist app open this case; the server also uses labCaseId to find the
        // case's own dentist (raise route). Absent ones drop out of the JSON.
        data: { screen: "lab", labCaseId: labCase.id || undefined, patientId: labCase.patientId || undefined },
      }),
    });
  } catch (error) {
    // Never rethrown: the case has arrived either way, and failing the status change because the
    // bell could not be rung would lose the fact to save the reminder about it.
    console.error("Lab arrival notification failed", error);
  }
}

// ---------------------------------------------------------------------------
// W9: the lab desk
// ---------------------------------------------------------------------------

/**
 * Ask the server to raise one of the lab desk alerts for a case. The server reads the case, sends
 * only when it is really in that state, writes the words itself and sends once. Best-effort: the
 * write that earned the alert has already happened and never depends on this.
 */
async function raiseLabDesk(clinicId: string | null | undefined, event: string, data: Record<string, string>): Promise<void> {
  if (!clinicId) return;
  try {
    const idToken = await auth.currentUser?.getIdToken();
    if (!idToken) return;
    await fetch("/api/notifications/raise", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ clinicId, event, actionUrl: "/lab", data: { screen: "lab", ...data } }),
    });
  } catch (error) {
    console.error("Lab desk notification failed", error);
  }
}

/** A dentist's order is waiting for the desk (status `requested`). */
export function notifyLabCaseRequested(clinicId: string | null | undefined, labCaseId: string): Promise<void> {
  return raiseLabDesk(clinicId, "labCaseRequested", { labCaseId });
}

/** A change was asked while the case is at the lab. */
export function notifyLabChangeRequested(clinicId: string | null | undefined, labCaseId: string, requestId: string): Promise<void> {
  return raiseLabDesk(clinicId, "labChangeRequested", { labCaseId, requestId });
}

/** The desk answered a change request: the dentist who asked is told. */
export function notifyLabChangeAnswered(clinicId: string | null | undefined, labCaseId: string, requestId: string): Promise<void> {
  return raiseLabDesk(clinicId, "dentistLabChangeAnswered", { labCaseId, requestId });
}
