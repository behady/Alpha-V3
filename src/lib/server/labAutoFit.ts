/**
 * "Fitted" by itself (W9, owner 2026-12-09).
 *
 * When a treatment is newly Completed and one of its services carries the owner's tick `fitsLab`
 * ("Fits a lab case (cementation / fit)"), the patient's lab cases that are back at the clinic and
 * share a tooth with that treatment are marked Fitted, exactly as the Lab page's button would:
 * one appended event (`auto: true` + the service) and `fittedAt` (the treatment's own day) if it
 * was never set. Nothing else on the case is written.
 *
 * Narrow on purpose: no service is ticked by default, only the same patient, only status `back`
 * (re-checked inside each case's own transaction, so a second save finds it already fitted and
 * adds nothing), only a shared tooth, never an original that was remade, only the case received
 * most recently on each tooth, and only one received within 90 days of the treatment
 * (`autoFitPicks`). Anything older is left for a person to fit. Best-effort: the route catches every failure, so this can
 * never fail or change the treatment save's answer.
 */

import { adminDb } from "@/lib/firebaseAdmin";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";
import { LAB_CASES_COLLECTION, autoFitPicks, toLabCase } from "@/lib/labCases";

/** Tests only: make the next run throw, to prove the save still answers as always. */
export const labAutoFitTestHooks = { failNext: false };

export type AutoFitNote = {
  patientId: string;
  teeth: number[];
  serviceIds: string[];
  status: string;
  /** The treatment's own day (yyyy-mm-dd). Absent or malformed: today, in the clinic's time zone. */
  date?: string;
};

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

  const col = adminClinicCollection(clinicId, LAB_CASES_COLLECTION);
  const cases = await col.where("patientId", "==", note.patientId).get();
  const read = cases.docs.map((d) => toLabCase(d.id, d.data() || {}));
  const candidates = read.filter((c) => c.status === "back" && c.teeth.some((t) => teeth.includes(t)));
  if (candidates.length === 0) return [];

  // An original that was remade is never fitted by itself: the remake is the work being fitted.
  // Asked across the clinic, in case a remake was ever raised under another patient record.
  const remadeIds = new Set(read.map((c) => c.remakeOfId || "").filter(Boolean));
  const candidateIds = candidates.map((c) => c.id);
  for (let i = 0; i < candidateIds.length; i += 30) {
    const remakes = await col.where("remakeOfId", "in", candidateIds.slice(i, i + 30)).get();
    for (const r of remakes.docs) remadeIds.add(String(r.data()?.remakeOfId || ""));
  }

  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(note.date || "")) ? String(note.date) : ymdInTimeZone(clinicTimeZone());
  const refs = new Map(cases.docs.map((d) => [d.id, d.ref]));
  const fitted: string[] = [];
  for (const pick of autoFitPicks(candidates, remadeIds, teeth, day)) {
    const ref = refs.get(pick.id);
    if (!ref) continue;
    const doc = { id: pick.id, ref };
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
        // No English sentence: `auto` + the service, said in the reader's language (labEventNote).
        events: [...events, { status: "fitted", at, ...(by.name ? { by: by.name } : {}), auto: true, service: serviceName }],
        // The day the treatment was done, not the day it was typed up.
        ...(data.fittedAt ? {} : { fittedAt: day }),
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
