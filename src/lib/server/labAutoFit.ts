/**
 * "Fitted" by itself (W9, owner 2026-12-09).
 *
 * When a treatment is newly Completed and one of its services carries the owner's tick `fitsLab`
 * ("Fits a lab case (cementation / fit)"), the patient's lab cases that are back at the clinic and
 * share a tooth with that treatment are marked Fitted, exactly as the Lab page's button would:
 * one appended event and `fittedAt` if it was never set. Nothing else on the case is written.
 *
 * Narrow on purpose: no service is ticked by default, only the same patient, only status `back`
 * (re-checked inside each case's own transaction, so a second save finds it already fitted and
 * adds nothing), only a shared tooth. Best-effort: the route catches every failure, so this can
 * never fail or change the treatment save's answer.
 */

import { adminDb } from "@/lib/firebaseAdmin";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";
import { LAB_CASES_COLLECTION, toLabCase } from "@/lib/labCases";

/** Tests only: make the next run throw, to prove the save still answers as always. */
export const labAutoFitTestHooks = { failNext: false };

export type AutoFitNote = { patientId: string; teeth: number[]; serviceIds: string[]; status: string };

/** The ids of the cases it marked Fitted. */
export async function fitLabCasesForNote(clinicId: string, note: AutoFitNote, by: { uid: string; name: string }): Promise<string[]> {
  if (labAutoFitTestHooks.failNext) {
    labAutoFitTestHooks.failNext = false;
    throw new Error("lab auto-fit failed (test)");
  }
  if (note.status !== "Completed" || !note.patientId) return [];
  const teeth = note.teeth.filter((t) => Number.isFinite(t));
  const ids = [...new Set(note.serviceIds.map((s) => String(s || "").trim()).filter((s) => s && !s.includes("/")))];
  if (teeth.length === 0 || ids.length === 0) return [];

  const services = await adminDb().getAll(...ids.map((id) => adminClinicDoc(clinicId, "services", id)));
  const ticked = services.find((s) => s.exists && s.data()?.fitsLab === true);
  if (!ticked) return [];
  const serviceName = String(ticked.data()?.name || "").trim() || "a fit treatment";

  const cases = await adminClinicCollection(clinicId, LAB_CASES_COLLECTION).where("patientId", "==", note.patientId).get();
  const fitted: string[] = [];
  for (const doc of cases.docs) {
    const read = toLabCase(doc.id, doc.data() || {});
    if (read.status !== "back" || !read.teeth.some((t) => teeth.includes(t))) continue;
    const done = await adminDb().runTransaction(async (txn) => {
      const snap = await txn.get(doc.ref);
      if (!snap.exists) return false;
      const data = snap.data() || {};
      if (String(data.status || "") !== "back") return false;
      const at = new Date().toISOString();
      // The stored events are kept exactly as they are; one event is appended.
      const events = Array.isArray(data.events) ? data.events : [];
      txn.update(doc.ref, {
        status: "fitted",
        events: [...events, { status: "fitted", at, ...(by.name ? { by: by.name } : {}), note: `Fitted with ${serviceName}` }],
        ...(data.fittedAt ? {} : { fittedAt: ymdInTimeZone(clinicTimeZone()) }),
        updatedAt: at,
      });
      return true;
    });
    if (done) fitted.push(doc.id);
  }
  return fitted;
}

/** The route's door: never throws, never changes the save's answer. */
export async function fitLabCasesSafely(clinicId: string, note: AutoFitNote, by: { uid: string; name: string }): Promise<void> {
  try {
    await fitLabCasesForNote(clinicId, note, by);
  } catch (e) {
    console.warn("lab auto-fit failed (the treatment saved):", e);
  }
}
