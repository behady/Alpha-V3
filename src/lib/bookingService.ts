import { db } from "@/lib/firebase";
import {
  collection,
  doc,
  updateDoc,
  addDoc,
  serverTimestamp,
  getDoc,
  deleteDoc,
  runTransaction,
  arrayUnion,
  query,
  where,
  getDocs,
  limit,
  deleteField,
} from "firebase/firestore";
import { logActivity } from "@/lib/logger";
import { phoneIndexFields } from "@/lib/patientPhone";
import type { ReferralAd } from "@/lib/marketing/patientSource";
import { sendPatientAppointmentWhatsApp } from "@/lib/sendPatientAppointmentWhatsAppClient";
import { currentClinicId, getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { syncClaimLineFromAppointment } from "@/lib/insurance/appointmentSync";
import { appointmentLinkFields, type ClaimLink } from "@/lib/insurance/appointments";
import { normalizePatientKind, normalizeWorkKind } from "@/lib/visitKind";
import { movedFromFields } from "@/lib/movedFrom";
import { newBookingNoteFields } from "@/lib/noteLines";
import { orthoVisitEditFields, orthoVisitFields } from "@/lib/ortho/visitTag";
import { planItemsFields } from "@/lib/agreedWorkForm";
import { changedFields } from "@/lib/appointmentAutosave";
import type { PlanItem } from "@/lib/planBooking";

/**
 * The link fields to store, or null when the caller sent neither form (keep what is stored).
 * A caller that sends the list owns it; one that sends only the old pair is read as one link.
 */
function linkFieldsFrom(data: { claimId?: string | null; claimLine?: number | null; claimLinks?: ClaimLink[] | null }) {
  if (Array.isArray(data.claimLinks)) return appointmentLinkFields(data.claimLinks);
  if (data.claimId === undefined) return null;
  return appointmentLinkFields(data.claimId && Number.isInteger(data.claimLine) ? [{ claimId: data.claimId, claimLine: data.claimLine as number }] : []);
}

/**
 * Mark an appointment as owing its patient a "your visit moved" message.
 *
 * Only a timestamp: the message itself is composed later, from whatever the appointment says by
 * then, so a run of edits collapses into one accurate notice instead of a stream of stale ones.
 * Re-marking simply moves the clock forward, which is exactly right — each new edit restarts the
 * few minutes of quiet the sender waits for.
 */
/**
 * The name a visit-note line is signed with: this person's row on the clinic's staff list (the name
 * the note-lines route uses), else the profile name. No uid, nothing to look up.
 */
async function signerName(uid: string, fallback: string): Promise<string> {
  if (!uid) return fallback;
  try {
    const found = await getDocs(query(getClinicCollection("staff"), where("uid", "==", uid), limit(1)));
    const name = found.docs[0]?.data()?.name;
    return typeof name === "string" && name.trim() ? name.trim() : fallback;
  } catch {
    return fallback;
  }
}

async function markAppointmentChangePending(appointmentId: string): Promise<void> {
  try {
    await updateDoc(getClinicDoc("appointments", appointmentId), {
      changeNoticePendingAt: Date.now(),
    });
  } catch {
    // Never let a notification bookkeeping write fail the edit the user actually made.
  }
}
import { createProcedure } from "@/lib/moneyApi";
import { askLinkToPlan } from "@/lib/planLinkAsk";
import { currentBranchId } from "@/lib/branchScope";
import {
  normalizeDateKey,
  normalizeTimeKey,
  parseApptTimeToMinutes,
  minutesToTimeKey,
} from "@/lib/appointmentTime";

export interface BookingSavePayload {
  patientId: string;
  patientName: string;
  isNewPatient?: boolean;
  newPatientPhone?: string;
  newPatientDob?: string;
  newPatientAddress?: string;
  newPatientSource?: string;
  newPatientReferralAd?: ReferralAd;
  newPatientGender?: string;
  treatment: string;
  doctor: string;
  /**
   * Staff id of the treating dentist. `doctor` is a display name and is not a stable key —
   * it has been observed holding an email address in real records, and renaming a dentist
   * silently orphans every row keyed on the old string.
   */
  doctorId?: string | null;
  date: string;
  time: string;
  duration: number;
  /** Branch/room the visit happens in. Ids are the stable keys; names are display copies. */
  branchId?: string | null;
  branchName?: string | null;
  roomId?: string | null;
  roomName?: string | null;
  type?: string;
  notes?: string;
  /**
   * New or old patient, new work or follow-up (lib/visitKind) — shown to the dentist as tags.
   * `undefined` means the caller has no such pickers (keep what is stored); null clears the answer.
   */
  patientKind?: string | null;
  workKind?: string | null;
  /**
   * An ortho visit (lib/ortho/visitTag), from the booking pop-up's "Ortho visit" choice when the
   * clinic's ortho add-on is on. Stored as `visitType: "ortho"` (+ `orthoEmergency: true`); an
   * ordinary booking stores neither key. On edit, `undefined` = the caller never touched the choice
   * (keep what is stored); false turns an ortho visit back into a normal one (both keys removed).
   */
  orthoVisit?: boolean;
  orthoEmergency?: boolean;
  cost: number;
  clinicalNoteId?: string | null;
  /**
   * The insurance approval service this visit is for (see lib/insurance/appointments). `undefined`
   * means the caller did not touch it (keep what is stored); null clears it. Booking it charges
   * nothing — the approval already wrote the treatment into the patient's file.
   */
  claimId?: string | null;
  claimLine?: number | null;
  /**
   * Every approved service this visit is for — a visit can cover several. When sent it wins over
   * the pair above; the stored pair then mirrors its first entry for screens that read only that.
   */
  claimLinks?: ClaimLink[] | null;
  /**
   * Who pays for this visit (a payer id from settings/payers; "private" for the patient), as the
   * desk set it — see lib/visitPayer. `undefined` = the caller did not touch it (keep what is stored).
   */
  payerId?: string | null;
  newProcedureName?: string | null;
  serviceId?: string | null;
  serviceName?: string | null;
  chargeForVisit?: boolean;
  listPrice?: number;
  discountMode?: string;
  discountPercent?: number | null;
  discountFixed?: number | null;
  discountAmount?: number | null;
  /**
   * Treatments added while booking. `cost` is the price of ONE unit; `teeth` (FDI codes) and the
   * service's `pricingMode` decide how many units that is — the server multiplies, exactly as for a
   * treatment added from the patient's file. No teeth = a general treatment ("Gen"), one unit.
   */
  sessionProcedures?: {
    /** The staged row's id (lib/stagedProcedures newStagedId), sent as the request key. */
    id?: string;
    serviceId?: string | null;
    name: string;
    cost: number;
    addToLedger: boolean;
    priceListId?: string | null;
    teeth?: string[];
    pricingMode?: string | null;
  }[];
  status?: string;
  services?: Array<{
    serviceId: string | null;
    serviceName: string;
    cost: number;
    listPrice?: number;
    discountAmount?: number;
    clinicalNoteId?: string;
    ledgerId?: string;
    status?: "Planned" | "Completed";
  }>;
  discountDistribution?: "total" | "each";
  /**
   * Agreed plan jobs this visit is for (dentist web part 9, lib/planBooking). `undefined` = the
   * caller did not touch them (keep what is stored; an old appointment gains no key); [] on an edit
   * = take them off. Booking them charges nothing — "booked" is read from the appointment.
   */
  planItems?: PlanItem[];
}

/**
 * Moved to lib/appointmentTime.ts so server code can use them without importing the client
 * Firebase SDK that this module pulls in. Re-exported here so existing imports keep working.
 */
export { normalizeDateKey, normalizeTimeKey, parseApptTimeToMinutes, minutesToTimeKey };

export interface BookingUserContext {
  uid: string;
  name: string;
  role: string;
  language: "en" | "ar";
}

/**
 * Validates, normalizes, and saves the booking (creates/updates appointment, ledger, and clinical note).
 * Dispatches WhatsApp alerts and activity logs.
 */

/**
 * Procedures staged in the booking modal, written after the appointment exists.
 *
 * These used to be built here as a ledger row, a clinical note and a back-link — three separate
 * writes, duplicated across both branches of saveBooking, and a fourth slightly different copy of
 * the same shape lived in the appointment side panel. They now go through the clinical route,
 * which does all of it in one transaction and prices each procedure from the catalogue rather than
 * trusting the cost the browser worked out.
 *
 * A visit booked as General carries no dentist, and its procedures are written anyway: they are the
 * clinic's work, they earn nobody a commission, and the whole amount is clinic profit. This used to
 * be refused outright — the charge would have been attributed to nobody and invisible to the payout
 * report — but a clinic that treats without naming a dentist still has money to take, and refusing
 * the charge loses the money instead of the attribution.
 */
async function writeSessionProcedures(
  data: BookingSavePayload,
  appointmentId: string,
  date: string,
  userCtx: BookingUserContext
): Promise<void> {
  if (!data.sessionProcedures || data.sessionProcedures.length === 0) return;

  const saved: string[] = [];
  for (const sp of data.sessionProcedures) {
    const r = await createProcedure({
      patientId: String(data.patientId),
      appointmentId,
      procedures: [sp.name],
      // The teeth picked on the booking popup's chart go on the clinical note ("16,17") and into
      // the ledger line; none picked keeps the old general treatment.
      selectedTeeth: Array.isArray(sp.teeth) ? sp.teeth.map(String) : [],
      tooth: "Gen",
      unitCost: Number(sp.cost) || 0,
      // Sent explicitly so the server multiplies by the same rule the popup showed.
      ...(sp.pricingMode ? { pricingMode: sp.pricingMode } : {}),
      // The list the treatment was staged against — and therefore the payer. Without it the
      // server falls back to the clinic default and an insurance visit books as private.
      priceListId: sp.priceListId ?? null,
      doctorId: data.doctorId ?? null,
      status: "Completed",
      date,
      addToLedger: sp.addToLedger,
      // Written once however often this save is sent: a repeat comes back as the treatment
      // already recorded. An id that cannot be a key is simply sent without one.
      ...(sp.id && /^[A-Za-z0-9_-]{8,100}$/.test(sp.id) ? { requestKey: sp.id } : {}),
      // Under "All branches" only: the visit's own branch (picked in the booking form), so the admin
      // is not refused for a booking with services. Under a real branch nothing is sent and the
      // chokepoint attaches the branch on screen. Never an empty id.
      ...(currentBranchId() === "" && typeof data.branchId === "string" && data.branchId ? { branchId: data.branchId } : {}),
    });
    // A repeat (the same booking saved again) was asked about the first time.
    if (r && !r.repeat && r.noteId) saved.push(r.noteId);
  }
  // Treatments waiting in the patient's Active plan: ask about each, one after another, once the
  // booking is saved (part 8). Never charges; a no or a failure leaves the booking as it is.
  if (saved.length) {
    const patientId = String(data.patientId);
    void (async () => {
      for (const noteId of saved) await askLinkToPlan(patientId, noteId).catch(() => undefined);
    })();
  }

  void userCtx; // attribution is resolved server-side from doctorId
}

/** What an "appointment changed" owner alert is about: the visit as the clinic sees it. */
export const OWNER_EDIT_ALERT_FIELDS = ["date", "time", "doctor", "status", "treatment", "duration", "roomId"] as const;

export async function saveBooking(
  data: BookingSavePayload & { existingAppointmentId?: string | null; status?: string },
  userCtx: BookingUserContext,
  fireOwnerWhatsAppAlert: (key: string, msg: string) => Promise<void>
): Promise<{ appointmentId: string; patientId: string }> {
  const normalizedDate = normalizeDateKey(data.date);
  const normalizedTime = normalizeTimeKey(data.time);
  const chargeForVisit = data.chargeForVisit !== false;
  const normalizedCost = chargeForVisit ? Number(data?.cost) || 0 : 0;

  if (data.isNewPatient) {
    const counterRef = getClinicDoc("settings", "counters");
    const newIdNumber = await runTransaction(db, async (transaction) => {
      const counterDoc = await transaction.get(counterRef);
      let nextId = 1000;
      if (counterDoc.exists() && counterDoc.data().patientId) {
        nextId = counterDoc.data().patientId + 1;
        transaction.update(counterRef, { patientId: nextId });
      } else {
        transaction.set(counterRef, { patientId: nextId }, { merge: true });
      }
      return nextId;
    });

    const generatedFileId = `PT-${newIdNumber}`;

    const pRef = await addDoc(getClinicCollection("patients"), {
      fileId: generatedFileId,
      name: data.patientName,
      phone: data.newPatientPhone || "",
      ...phoneIndexFields({ phone: data.newPatientPhone || "" }),
      address: data.newPatientAddress || "",
      dateOfBirth: data.newPatientDob || "",
      gender: data.newPatientGender || "Male",
      referral: data.newPatientSource || "",
      ...(data.newPatientReferralAd ? { referralAd: data.newPatientReferralAd } : {}),
      // Left blank rather than asserting health nobody screened for. See NewPatientModal.
      medicalHistory: "",
      status: "New",
      // No `balance` / `totalSpent` here on purpose. Both were written once at creation and never
      // updated again, so every patient carried a permanent `balance: 0` that read as authoritative
      // while the real figure lived in the ledger. Balance is derived — see PatientFinance and
      // lib/paymentRecovery, which both recompute it from procedure and payment rows.
      createdAt: serverTimestamp(),
      searchableName: data.patientName.toLowerCase(),
      searchablePhone: (data.newPatientPhone || "").replace(/\D/g, ""),
      teethData: {},
    });
    data.patientId = pRef.id;
  }

  if (data.existingAppointmentId) {
    const aid = String(data.existingAppointmentId);
    const prevSnap = await getDoc(getClinicDoc("appointments", aid));
    const prev = prevSnap.exists() ? prevSnap.data() : ({} as Record<string, unknown>);

    const finalClinicalNoteId: string | null = data.clinicalNoteId || (prev.clinicalNoteId as string | undefined) || null;

    const nextStatus = data.status || (prev.status as string) || "Scheduled";
    // Agreed plan jobs (part 9): written only when the pop-up sent them; never money.
    const planUpd = planItemsFields(data.planItems, "update");
    const updatePayload: any = {
      patientId: data.patientId,
      patientName: data.patientName,
      treatment: data.treatment,
      doctor: data.doctor,
      // The edit path used to write the display name and leave `doctorId` alone, so moving a visit
      // to another dentist — or off every dentist, onto General — renamed it on screen while every
      // report that groups on the id still credited the old one. `undefined` means the caller never
      // touched the dentist (a status-only save), which must keep what was there.
      doctorId: data.doctorId !== undefined ? data.doctorId || null : (prev.doctorId as string | undefined) ?? null,
      date: normalizedDate || data.date,
      time: normalizedTime || data.time,
      // "Moved from 1:30 PM" for the dentist app; nothing when the slot did not really change.
      ...movedFromFields(prev, normalizedDate || data.date, normalizedTime || data.time, "desk"),
      duration: Number(data.duration) || 30,
      // undefined = caller didn't touch location (status-only edits) → keep what was there.
      // "" or null = caller cleared the picker → store null.
      branchId: data.branchId !== undefined ? data.branchId || null : (prev.branchId as string | undefined) ?? null,
      branchName: data.branchName !== undefined ? data.branchName || null : (prev.branchName as string | undefined) ?? null,
      roomId: data.roomId !== undefined ? data.roomId || null : (prev.roomId as string | undefined) ?? null,
      roomName: data.roomName !== undefined ? data.roomName || null : (prev.roomName as string | undefined) ?? null,
      type: data.type || "consult",
      // No `notes` here, ever. The visit note is signed lines (`noteLines`) written one at a time by
      // /api/appointments/note-lines, which rebuilds `notes` itself. Sending the text this screen
      // opened with would wipe any line added since — from the dentist's phone or another desk.
      // Only when the caller has the pickers: a status-only save must not wipe reception's answer.
      ...(data.patientKind !== undefined ? { patientKind: normalizePatientKind(data.patientKind) } : {}),
      ...(data.workKind !== undefined ? { workKind: normalizeWorkKind(data.workKind) } : {}),
      // Ortho visit: set, or removed with deleteField() when turned back into a normal visit; nothing
      // at all when the caller never touched it, so an ordinary edit adds and removes nothing.
      ...orthoVisitEditFields(data, prev, deleteField()),
      cost: normalizedCost,
      clinicalNoteId: finalClinicalNoteId,
      // Neither form sent (a status-only save) leaves the stored links exactly as they were.
      ...(linkFieldsFrom(data) ?? {}),
      // Only when the caller decided it: an edit that never touched the picker keeps what is stored.
      ...(data.payerId !== undefined ? { payerId: data.payerId || null } : {}),
      ...(planUpd.planItems ? { planItems: planUpd.planItems } : planUpd.clear ? { planItems: deleteField() } : {}),
      serviceId: chargeForVisit ? data.serviceId || null : null,
      serviceName: chargeForVisit ? data.serviceName || null : null,
      listPrice: chargeForVisit ? Number(data.listPrice) || 0 : null,
      discountMode: chargeForVisit ? data.discountMode || "none" : null,
      discountPercent:
        chargeForVisit && data.discountMode === "percent" ? data.discountPercent ?? null : null,
      discountFixed:
        chargeForVisit && data.discountMode === "fixed" ? data.discountFixed ?? null : null,
      discountAmount: chargeForVisit ? Number(data.discountAmount) || 0 : null,
      modifiedBy: userCtx.name,
      updatedAt: serverTimestamp(),
      status: nextStatus,
      waitingMood: (prev.waitingMood as string | null | undefined) ?? null,
    };

    if (nextStatus !== prev.status) {
      updatePayload.statusHistory = arrayUnion({
        status: nextStatus,
        timestamp: new Date(),
        modifiedBy: userCtx.name,
      });
    }

    if (nextStatus === "Checked In" && prev.status !== "Checked In" && !prev.checkInTime) {
      updatePayload.checkInTime = serverTimestamp();
    }
    if ((nextStatus === "Checking Out" || nextStatus === "Completed") && prev.status !== nextStatus && !prev.checkOutTime) {
      updatePayload.checkOutTime = serverTimestamp();
    }


    Object.keys(updatePayload).forEach(key => {
      if (updatePayload[key] === undefined) delete updatePayload[key];
    });
    await updateDoc(getClinicDoc("appointments", aid), updatePayload);
    // A finished visit for an insurance service marks that service done on its approval.
    void syncClaimLineFromAppointment(currentClinicId(), {
      ...(linkFieldsFrom(data) ?? { claimLinks: prev.claimLinks, claimId: prev.claimId, claimLine: prev.claimLine }),
      status: nextStatus,
      doctorId: updatePayload.doctorId,
      date: normalizedDate || data.date || prev.date,
    });

    await logActivity(
      { uid: userCtx.uid, name: userCtx.name, role: userCtx.role },
      "Appointment Updated",
      `Updated ${data.patientName} appointment ${aid}`
    );

    // Only a save that changed something the owner would see. A save that wrote the visit back as
    // it was (an autosave repeat, a second press of Save) used to send "appointment changed" anyway.
    if (changedFields(prev, updatePayload, OWNER_EDIT_ALERT_FIELDS).length > 0) void fireOwnerWhatsAppAlert(
      "appointment_edit",
      userCtx.language === "ar"
        ? `تعديل موعد: ${data.patientName} — ${normalizedDate || data.date} ${normalizedTime || data.time}`
        : `Appointment edited: ${data.patientName} — ${normalizedDate || data.date} ${normalizedTime || data.time}`
    );
    // The flow alerts: a no-show, and a cancellation of today's own appointment.
    if (nextStatus === "No Show" && prev.status !== "No Show") {
      void fireOwnerWhatsAppAlert(
        "appointment_no_show",
        userCtx.language === "ar"
          ? `مجاش: ${data.patientName} — ${normalizedTime || data.time} — ${data.doctor || ""}`
          : `No-show: ${data.patientName} — ${normalizedTime || data.time} — ${data.doctor || ""}`
      );
    }
    if (nextStatus === "Cancelled" && prev.status !== "Cancelled" && normalizeDateKey(String(normalizedDate || data.date || "")) === new Intl.DateTimeFormat("en-CA").format(new Date())) {
      void fireOwnerWhatsAppAlert(
        "appointment_same_day_cancel",
        userCtx.language === "ar"
          ? `إلغاء النهارده: ${data.patientName} — ${normalizedTime || data.time} — ${data.doctor || ""}`
          : `Cancelled today: ${data.patientName} — ${normalizedTime || data.time} — ${data.doctor || ""}`
      );
    }

    const prevDate = normalizeDateKey(String(prev.date ?? ""));
    const prevTime = normalizeTimeKey(String(prev.time ?? ""));
    const prevDoctor = String(prev.doctor ?? "").trim();
    const nextDateNorm = normalizeDateKey(String(normalizedDate || data.date || ""));
    const nextTimeNorm = normalizeTimeKey(String(normalizedTime || data.time || ""));
    const nextDoctor = String(data.doctor ?? "").trim();
    const scheduleChanged =
      prevDate !== nextDateNorm || prevTime !== nextTimeNorm || prevDoctor !== nextDoctor;

    // The dashboards message the patient when their status buttons cancel a visit, but a save
    // that comes through here — the appointment side panel's status dropdown, or the booking
    // modal — used to cancel silently: the patient stayed booked in their own head. A cancel
    // also swallows the "rescheduled" message; being told your visit moved and then that it is
    // off reads like the clinic arguing with itself.
    const becameCancelled = nextStatus === "Cancelled" && prev.status !== "Cancelled";

    if (becameCancelled && data.patientId) {
      void sendPatientAppointmentWhatsApp({
        template: "cancel",
        patientId: String(data.patientId),
        date: String(normalizedDate || data.date || ""),
        time: String(normalizedTime || data.time || ""),
        doctor: nextDoctor,
        patientName: data.patientName,
      });
    } else if (scheduleChanged && data.patientId) {
      /*
       * The patient is told once the dust settles, not on every drop.
       *
       * Moving an appointment used to message them the instant the document was written, so a
       * receptionist dragging a booking around the calendar to find a free slot sent one WhatsApp
       * template per drop — one patient received ten in nine minutes, each announcing a time that
       * was already wrong by the time it arrived. Every one of those was a real change, so no
       * "did anything actually change" guard could have caught it: the fault is answering a
       * question the clinic has not finished asking.
       *
       * So the appointment is marked instead, and `/api/automation/appointment-notices` sends a
       * single message a few minutes later carrying wherever it finally landed. Cancellations are
       * not deferred — those are final by definition, and a patient who is no longer expected
       * should hear so immediately.
       */
      void markAppointmentChangePending(aid);
    }

    await writeSessionProcedures(data, aid, normalizedDate || data.date, userCtx);

    return { appointmentId: aid, patientId: String(data.patientId) };
  }

  // New appointment flow
  const finalClinicalNoteId: string | null = data.clinicalNoteId || null;
  // Signed the way /api/appointments/note-lines signs: the clinic's staff-row name for this person.
  const noteSigner = String(data.notes || "").trim() ? await signerName(userCtx.uid, userCtx.name) : userCtx.name;
  // Agreed plan jobs (part 9): the key is written only when jobs were ticked.
  const planNew = planItemsFields(data.planItems, "create");

  const appRef = await addDoc(getClinicCollection("appointments"), {
    patientId: data.patientId,
    patientName: data.patientName,
    treatment: data.treatment,
    doctor: data.doctor,
    doctorId: data.doctorId || null,
    date: normalizedDate || data.date,
    time: normalizedTime || data.time,
    duration: Number(data.duration) || 30,
    branchId: data.branchId || null,
    branchName: data.branchName || null,
    roomId: data.roomId || null,
    roomName: data.roomName || null,
    type: data.type || "consult",
    // The new booking's one text box becomes its first signed line, signed here by the person
    // creating the booking from their own profile. Client-written on create is accepted for now
    // (the creator is the writer); every later line goes through /api/appointments/note-lines.
    ...newBookingNoteFields(data.notes, { uid: userCtx.uid, name: noteSigner, role: userCtx.role }, Date.now()),
    patientKind: normalizePatientKind(data.patientKind),
    workKind: normalizeWorkKind(data.workKind),
    // An ortho visit only: `visitType: "ortho"` (+ `orthoEmergency: true`). An ordinary booking gets
    // neither key, exactly as before.
    ...orthoVisitFields({ ortho: data.orthoVisit === true, emergency: data.orthoEmergency === true }),
    cost: normalizedCost,
    clinicalNoteId: finalClinicalNoteId,
    ...(linkFieldsFrom(data) ?? appointmentLinkFields([])),
    payerId: data.payerId || null,
    ...(planNew.planItems ? { planItems: planNew.planItems } : {}),
    serviceId: chargeForVisit ? data.serviceId || null : null,
    serviceName: chargeForVisit ? data.serviceName || null : null,
    listPrice: chargeForVisit ? Number(data.listPrice) || 0 : null,
    discountMode: chargeForVisit ? data.discountMode || "none" : null,
    discountPercent:
      chargeForVisit && data.discountMode === "percent" ? data.discountPercent ?? null : null,
    discountFixed:
      chargeForVisit && data.discountMode === "fixed" ? data.discountFixed ?? null : null,
    discountAmount: chargeForVisit ? Number(data.discountAmount) || 0 : null,
    status: data.status || "Scheduled",
    statusHistory: [
      {
        status: data.status || "Scheduled",
        timestamp: new Date(),
        modifiedBy: userCtx.name,
      }
    ],
    addedBy: userCtx.name,
    createdAt: serverTimestamp(),
  });


  await writeSessionProcedures(data, appRef.id, normalizedDate || data.date, userCtx);
  // A walk-in saved straight as done still tells its approval.
  void syncClaimLineFromAppointment(currentClinicId(), { ...(linkFieldsFrom(data) ?? {}), status: data.status || "Scheduled", doctorId: data.doctorId, date: normalizedDate || data.date });

  await logActivity(
    { uid: userCtx.uid, name: userCtx.name, role: userCtx.role },
    "Appointment Created",
    `Booked ${data.patientName} on ${normalizedDate || data.date} at ${normalizedTime || data.time} with ${data.doctor}`
  );

  void fireOwnerWhatsAppAlert(
    "appointment_add",
    userCtx.language === "ar"
      ? `موعد جديد: ${data.patientName} — ${normalizedDate || data.date} ${normalizedTime || data.time} — ${data.doctor || ""}`
      : `New appointment: ${data.patientName} — ${normalizedDate || data.date} ${normalizedTime || data.time} — ${data.doctor || ""}`
  );
  if (normalizeDateKey(String(normalizedDate || data.date || "")) === new Intl.DateTimeFormat("en-CA").format(new Date())) {
    void fireOwnerWhatsAppAlert(
      "appointment_walk_in",
      userCtx.language === "ar"
        ? `حجز لنفس اليوم: ${data.patientName} — ${normalizedTime || data.time} — ${data.doctor || ""}`
        : `Walk-in: ${data.patientName} — ${normalizedTime || data.time} — ${data.doctor || ""}`
    );
  }

  if (data.patientId) {
    void sendPatientAppointmentWhatsApp({
      template: "new",
      patientId: String(data.patientId),
      date: String(normalizedDate || data.date || ""),
      time: String(normalizedTime || data.time || ""),
      doctor: String(data.doctor || ""),
    });
  }
  return { appointmentId: appRef.id, patientId: String(data.patientId) };
}

/**
 * Deleting a booking moved to /api/appointments/delete.
 *
 * The version that lived here searched for the visit's clinical notes with
 * `where("lastAppointmentId", "==", id)` — a field nothing in this app has ever written — so it
 * matched nothing and left every treatment behind, pointing at an appointment that no longer
 * existed. Nobody was told. Fixing the field name alone would have swung it the other way and
 * started quietly deleting clinical records whenever someone tidied the calendar, so the decision
 * is now the user's and the write is one guarded transaction. See DeleteAppointmentDialog.
 */

export async function updateBookingTime(id: string, newDate: string, droppedTime: string): Promise<void> {
  const ref = getClinicDoc('appointments', id);
  // A drop arrives as a clock position ("21:30"); every other booking path stores "09:30 PM".
  // Stored raw, it showed as 24-hour on the dentist's home and in the patient's WhatsApp.
  const newTime = normalizeTimeKey(droppedTime);
  // Read before write, because the patient message needs to know whether the slot actually moved
  // — and who the patient is. Dragging a card onto the slot it already occupies happens all the
  // time and must not text anybody.
  const prevSnap = await getDoc(ref);
  const prev = prevSnap.exists() ? (prevSnap.data() as Record<string, unknown>) : {};
  await updateDoc(ref, { date: newDate, time: newTime, ...movedFromFields(prev, newDate, newTime, "drag") });

  const moved =
    normalizeDateKey(String(prev.date ?? "")) !== normalizeDateKey(newDate) ||
    normalizeTimeKey(String(prev.time ?? "")) !== normalizeTimeKey(newTime);
  if (moved && prev.patientId) {
    // Dragging a card on the dashboard's weekly schedule is a reschedule like any other, but it
    // came through this two-field shortcut instead of updateBooking, so the patient was the only
    // person not told their appointment moved.
    void sendPatientAppointmentWhatsApp({
      template: "edit",
      patientId: String(prev.patientId),
      date: newDate,
      time: newTime,
      doctor: String(prev.doctor || ""),
      patientName: typeof prev.patientName === "string" ? prev.patientName : undefined,
    });
  }
}
