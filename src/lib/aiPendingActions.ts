import { planItemsPayload, toPlanItems } from "@/lib/planBooking";
import { FieldValue } from "firebase-admin/firestore";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { adminDb } from "@/lib/firebaseAdmin";
import { buildPaymentRow } from "@/lib/ledgerWrite";
import { DAY_CLOSED_MESSAGE } from "@/lib/dayClose";
import { cashChangeOnClosedDay, placeNewRow, readCloseDaySettings, sentDateOf } from "@/lib/dayCloseServer";
import { logAiAction } from "@/lib/serverLogger";
import { writeHistory } from "@/lib/server/history";
import { areaForCollection } from "@/lib/history";
import { syncDailyPayFor, touchedByRows } from "@/lib/server/dailyPaySync";
import { sendWhatsApp } from "@/lib/whatsapp";
import { applyPatientOptOutFooter, resolveWhatsappDeliveryMode } from "@/lib/whatsappDelivery";
import { normalizeAppointmentStatus } from "@/lib/appointmentStages";
import { isFullAccessRole } from "@/lib/permissions";
import { dentistDisplay, messageDoctor, rescheduledDentist } from "@/lib/sara/bookingDentist";
import { pendingTtlMs } from "@/lib/aiPendingTtl";
import { linesOf, noteFields, systemLine, systemNoteFields, withSystemLine } from "@/lib/noteLines";
import {
  type PatientMessageOutcome,
  sendAppointmentPatientMessage,
  sendPaymentReceiptMessage,
} from "@/lib/patientNotifications";

/**
 * Two-step confirmation for destructive assistant actions.
 *
 * The chat route used to delete inline, inside the tool-call loop, and only afterwards tell the
 * user what it had done — so any confirmation built on top of the reply would be confirming an
 * action that had already happened. Deleting is instead recorded here as a *pending* action and
 * executed only when the user approves it in a second request.
 *
 * The stored preview is read from Firestore at request time, not taken from what the model said.
 * If the model picks the wrong document id, the user sees the real record that id points at
 * rather than a confident description of the one the model believed it chose.
 */

/** A stale prompt should not stay actionable — the record may have changed since. */
const PENDING_TTL_MS = 10 * 60 * 1000;

/**
 * What a staged action will do once approved.
 *
 * `delete` predates the others and keeps its exact shape, because the chat widget renders it.
 * The three reception kinds were added when the appointment assistant gained the ability to act:
 * each one touches money, a patient's phone, or the calendar, so none of them execute inline.
 */
export type PendingActionKind = "delete" | "appointment_update" | "appointment_create" | "payment" | "whatsapp";

/** One field the user is being asked to approve a change to. */
export type PendingChange = { label: string; from: string; to: string };

export type PendingActionPreview = {
  id: string;
  kind: PendingActionKind;
  collection: string;
  documentId: string;
  /** A few identifying fields from the real document, for the confirmation prompt. */
  summary: Record<string, unknown>;
  /** Short heading for the card, e.g. "Move appointment". */
  title?: string;
  /** Field-by-field diff, for `appointment_update`. */
  changes?: PendingChange[];
  /** For `whatsapp`: the exact text that will be sent, merged at staging time. */
  messageBody?: string;
  /** For `whatsapp`: the number it goes to. */
  recipient?: string;
  /** For `payment`: how much. */
  amount?: number;
  /** Plain-language explainer shown under the summary, for actions with a non-obvious mechanic. */
  note?: string;
  /** For `appointment_create`: each thing to read before confirming, one per line on WhatsApp. */
  warnings?: string[];
};

/** Fields worth showing so a person can tell whether this is the record they meant. */
const PREVIEW_FIELDS = [
  "name", "patientName", "date", "time", "doctor", "treatment", "procedure",
  "type", "amount", "cost", "paid", "description", "status", "reason",
];

function buildSummary(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of PREVIEW_FIELDS) {
    if (data[key] !== undefined && data[key] !== null && data[key] !== "") out[key] = data[key];
  }
  return out;
}

/**
 * Stage a delete for confirmation. Returns null when the document does not exist, so the caller
 * can tell the model the truth instead of prompting the user about a phantom record.
 */
export async function createPendingAiDelete(args: {
  clinicId: string;
  collection: string;
  documentId: string;
  userId: string;
  userName?: string | null;
  userRole?: string | null;
}): Promise<PendingActionPreview | null> {
  const { clinicId, collection, documentId, userId, userName, userRole } = args;

  const snap = await adminClinicDoc(clinicId, collection, documentId).get();
  if (!snap.exists) return null;

  const data = (snap.data() || {}) as Record<string, unknown>;

  const ref = await adminClinicCollection(clinicId, "ai_pending_actions").add({
    kind: "delete",
    collection,
    documentId,
    status: "pending",
    // Kept so approval can verify the record has not changed since it was described.
    snapshot: data,
    requestedByUserId: userId,
    requestedByName: userName || null,
    requestedByRole: userRole || null,
    requestedAt: FieldValue.serverTimestamp(),
    expiresAt: Date.now() + PENDING_TTL_MS,
  });

  return { id: ref.id, kind: "delete", collection, documentId, summary: buildSummary(data) };
}

/** Outcome of staging. An error here is something the assistant must tell the user, not retry. */
export type StageResult =
  | { ok: true; preview: PendingActionPreview }
  | { ok: false; error: string };

/** Shared writer: every staged action records who asked, when it lapses, and the record as read. */
async function stagePendingAction(args: {
  clinicId: string;
  kind: PendingActionKind;
  collection: string;
  documentId: string;
  payload: Record<string, unknown>;
  snapshot: Record<string, unknown> | null;
  userId: string;
  userName?: string | null;
  userRole?: string | null;
}): Promise<string> {
  const ref = await adminClinicCollection(args.clinicId, "ai_pending_actions").add({
    kind: args.kind,
    collection: args.collection,
    documentId: args.documentId,
    payload: args.payload,
    status: "pending",
    snapshot: args.snapshot,
    requestedByUserId: args.userId,
    requestedByName: args.userName || null,
    requestedByRole: args.userRole || null,
    requestedAt: FieldValue.serverTimestamp(),
    expiresAt: Date.now() + pendingTtlMs(args.kind),
  });
  return ref.id;
}

const APPOINTMENT_FIELD_LABELS: Record<string, string> = {
  status: "Status",
  date: "Date",
  time: "Time",
  duration: "Duration",
  doctor: "Dentist",
};

function displayValue(field: string, value: unknown): string {
  // An empty dentist is the booking screen's General option, not a missing value.
  if (field === "doctor") return dentistDisplay(value);
  if (value === undefined || value === null || value === "") return "—";
  if (field === "duration") return `${value} min`;
  return String(value);
}

/**
 * Stage a change to an appointment — a status move, a reschedule, or both.
 *
 * The diff is computed against the stored record, so the card shows what will really change rather
 * than what the model believed the appointment said. A request that changes nothing is refused
 * outright: a confirmation prompt that does nothing teaches people to approve without reading.
 */
export async function createPendingAppointmentUpdate(args: {
  clinicId: string;
  appointmentId: string;
  updates: Record<string, string | number>;
  title: string;
  userId: string;
  userName?: string | null;
  userRole?: string | null;
}): Promise<StageResult> {
  const { clinicId, appointmentId, updates, title, userId, userName, userRole } = args;

  const snap = await adminClinicDoc(clinicId, "appointments", appointmentId).get();
  if (!snap.exists) return { ok: false, error: "That appointment no longer exists." };
  const data = (snap.data() || {}) as Record<string, unknown>;

  const changes: PendingChange[] = [];
  const effective: Record<string, string | number> = {};
  for (const [field, value] of Object.entries(updates)) {
    // doctor "" is a real choice — General (no specific dentist) — not an empty field to skip.
    if (value === undefined || value === null || (value === "" && field !== "doctor")) continue;
    if (String(data[field] ?? "") === String(value)) continue;
    changes.push({
      label: APPOINTMENT_FIELD_LABELS[field] || field,
      from: displayValue(field, data[field]),
      to: displayValue(field, value),
    });
    effective[field] = value;
  }

  if (changes.length === 0) {
    return { ok: false, error: "Nothing would change — the appointment already has those values." };
  }

  const id = await stagePendingAction({
    clinicId, kind: "appointment_update", collection: "appointments", documentId: appointmentId,
    payload: { updates: effective }, snapshot: data, userId, userName, userRole,
  });

  // A date/time move keeps the original document on its day (marked Rescheduled) and books a
  // second, new document for the new time — see resolvePendingAiAction. That is a bigger
  // consequence than "this field changes", so the card says so before anyone taps Confirm.
  const isReschedule = effective.date !== undefined || effective.time !== undefined;

  return {
    ok: true,
    preview: {
      id, kind: "appointment_update", collection: "appointments", documentId: appointmentId,
      title, summary: buildSummary(data), changes,
      note: isReschedule
        ? "The original booking stays on its day, marked Rescheduled. A new appointment is created for the new time."
        : undefined,
    },
  };
}

/**
 * Stage a NEW appointment. Nothing is written until it is approved.
 *
 * The main chat used to write a booking the moment the model decided on one, and then message the
 * patient. A wrong name, day or dentist was on the calendar and in the patient's WhatsApp before
 * anyone had read it. Now the card shows the booking as it will be stored, with any clash on that
 * dentist's day said in words, and a person taps Confirm.
 */
export async function createPendingAppointment(args: {
  clinicId: string;
  patientId: string;
  patientName: string;
  patientPhone: string;
  date: string;
  time: string;
  duration: number;
  doctor: string;
  doctorId: string | null;
  treatment: string;
  branchId: string | null;
  branchName: string | null;
  notes?: string;
  /** Things the person should read before confirming: a clash, a day off. */
  warnings?: string[];
  userId: string;
  userName?: string | null;
  userRole?: string | null;
}): Promise<StageResult> {
  const { clinicId, userId, userName, userRole } = args;
  const payload = {
    patientId: args.patientId,
    patientName: args.patientName,
    patientPhone: args.patientPhone,
    date: args.date,
    time: args.time,
    duration: args.duration,
    doctor: args.doctor,
    doctorId: args.doctorId,
    treatment: args.treatment,
    branchId: args.branchId,
    branchName: args.branchName,
    notes: String(args.notes || "").trim(),
  };
  const id = await stagePendingAction({
    clinicId, kind: "appointment_create", collection: "appointments", documentId: "",
    payload, snapshot: null, userId, userName, userRole,
  });
  const warnings = (args.warnings || []).filter(Boolean);
  return {
    ok: true,
    preview: {
      id, kind: "appointment_create", collection: "appointments", documentId: "",
      title: "Book appointment",
      summary: {
        patientName: args.patientName,
        date: args.date,
        time: args.time,
        doctor: args.doctor,
        treatment: args.treatment,
        duration: `${args.duration} min`,
        ...(args.branchName ? { branch: args.branchName } : {}),
      },
      ...(warnings.length > 0 ? { note: warnings.join(" "), warnings } : {}),
    },
  };
}

/** Stage a payment against a patient's ledger. Nothing is written until it is approved. */
export async function createPendingPayment(args: {
  clinicId: string;
  patientId: string;
  amount: number;
  description: string;
  date: string;
  /**
   * The branch this money belongs to, already checked against the branches this person works in.
   * Null only for a clinic with no branches. A payment recorded here used to carry no branch, so
   * a Finance page showing one branch did not count it.
   */
  branchId?: string | null;
  userId: string;
  userName?: string | null;
  userRole?: string | null;
}): Promise<StageResult> {
  const { clinicId, patientId, amount, description, date, userId, userName, userRole } = args;

  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: "A payment needs an amount greater than zero." };
  }

  const patientSnap = await adminClinicDoc(clinicId, "patients", patientId).get();
  if (!patientSnap.exists) return { ok: false, error: "That patient no longer exists." };
  const patientName = String((patientSnap.data() || {}).name || "Unknown");

  const payload = { patientId, patientName, amount, description, date, branchId: args.branchId || null };
  const id = await stagePendingAction({
    clinicId, kind: "payment", collection: "ledger", documentId: "",
    payload, snapshot: null, userId, userName, userRole,
  });

  return {
    ok: true,
    preview: {
      id, kind: "payment", collection: "ledger", documentId: "",
      title: "Record payment", amount,
      summary: { patientName, description, date },
    },
  };
}

/**
 * Stage a WhatsApp message.
 *
 * The merged body is stored now and sent verbatim on approval, so the text a person reads on the
 * card is byte-for-byte the text the patient receives. Re-merging at send time would leave room
 * for the two to differ.
 */
export async function createPendingWhatsApp(args: {
  clinicId: string;
  patientId: string;
  patientName: string;
  phone: string;
  body: string;
  messageType: string;
  userId: string;
  userName?: string | null;
  userRole?: string | null;
}): Promise<StageResult> {
  const { clinicId, patientId, patientName, phone, body, messageType, userId, userName, userRole } = args;

  if (!phone) return { ok: false, error: "That patient has no phone number on file." };
  if (!body.trim()) return { ok: false, error: "That message template is empty or switched off." };

  // Added now rather than at send time, so the card shows the message as the patient will read it.
  // The whole point of storing the merged body is that the preview cannot drift from what is sent,
  // and a footer appended later would be the one line nobody approved.
  const withFooter = await applyPatientOptOutFooter(clinicId, body);

  const payload = { patientId, patientName, phone, body: withFooter, messageType };
  const id = await stagePendingAction({
    clinicId, kind: "whatsapp", collection: "whatsapp_logs", documentId: "",
    payload, snapshot: null, userId, userName, userRole,
  });

  return {
    ok: true,
    preview: {
      id, kind: "whatsapp", collection: "whatsapp_logs", documentId: "",
      title: "Send WhatsApp message", recipient: phone, messageBody: withFooter,
      summary: { patientName, type: messageType },
    },
  };
}

/**
 * Tell the patient about an approved action, and say in one clause what came of it.
 *
 * The action has already been written by the time this runs, so nothing here may fail the
 * approval: a messaging problem becomes a sentence in the confirmation, never an error. A skip
 * stays silent — the clinic or the patient configured that silence, exactly as on the booking and
 * payment screens, and announcing it would read as something going wrong.
 */
async function tellPatient(noun: string, run: () => Promise<PatientMessageOutcome>): Promise<string> {
  let outcome: PatientMessageOutcome;
  try {
    outcome = await run();
  } catch (e) {
    console.warn(`Could not send ${noun}:`, e);
    return ` The ${noun} to the patient could not be sent.`;
  }
  switch (outcome.status) {
    case "sent":
      return ` The patient was sent a ${noun} on WhatsApp.`;
    case "queued":
    case "manual":
      return ` A ${noun} for the patient is waiting in the WhatsApp send list.`;
    case "failed":
      console.warn(`Could not send ${noun}:`, outcome.error);
      return ` The ${noun} to the patient could not be sent.`;
    default:
      return "";
  }
}

export type ResolveResult =
  | {
      ok: true; status: "approved"; kind: PendingActionKind; collection: string; documentId: string; message: string;
      /** Set only when a reschedule created a second document — the id the client should switch to. */
      newAppointmentId?: string;
      /** The composed message, when there is no gateway and a person has to send it themselves. */
      manual?: { phone: string; text: string };
    }
  | { ok: true; status: "rejected" }
  | { ok: false; error: string };

/**
 * Approve or reject a staged action.
 *
 * The approving user must be the one who asked — otherwise a prompt raised in one person's chat
 * could be actioned from another's session — and the action must still be pending, so a
 * double-submit cannot delete twice.
 */
/**
 * Approving an assistant's staged action. One history row per approved change, written after it,
 * in the approver's name ("via the assistant"); a refusal changed nothing and writes none.
 */
export async function resolvePendingAiAction(args: Parameters<typeof resolvePendingAiActionInner>[0]): Promise<ResolveResult> {
  const result = await resolvePendingAiActionInner(args);
  if (result.ok && result.status === "approved") {
    try {
      const pending = (await adminClinicDoc(args.clinicId, "ai_pending_actions", args.actionId).get()).data() || {};
      const payload = (pending.payload || {}) as Record<string, unknown>;
      const kind = String(result.kind || pending.kind || "");
      const collection = String(result.collection || pending.collection || "");
      const action = kind === "delete" ? "delete" : kind === "whatsapp" ? "send" : kind.endsWith("_update") ? "update" : "create";
      await writeHistory({
        clinicId: args.clinicId, kind: "change", action,
        area: kind === "whatsapp" ? "whatsapp_message" : kind === "payment" ? "payment" : areaForCollection(collection),
        collection, docId: String(result.documentId || "") || null,
        patientId: typeof payload.patientId === "string" && payload.patientId ? payload.patientId : null,
        patientName: typeof payload.patientName === "string" && payload.patientName ? payload.patientName : null,
        amount: kind === "payment" && typeof payload.amount === "number" ? payload.amount : null,
        by: { uid: args.userId, name: args.userName ?? null, role: args.userRole ?? null },
        via: `assistant:${kind}`, source: "server",
      });
    } catch {
      /* writeHistory never throws; the read above may, and must not undo an approved action */
    }
  }
  return result;
}

async function resolvePendingAiActionInner(args: {
  clinicId: string;
  actionId: string;
  decision: "approve" | "reject";
  userId: string;
  userName?: string | null;
  userRole?: string | null;
  /** The approver's clinic-scoped permissions. Absent is treated as "none granted". */
  userPermissions?: readonly string[];
}): Promise<ResolveResult> {
  const { clinicId, actionId, decision, userId, userName, userRole, userPermissions } = args;

  const pendingRef = adminClinicDoc(clinicId, "ai_pending_actions", actionId);
  const pendingSnap = await pendingRef.get();
  if (!pendingSnap.exists) return { ok: false, error: "That confirmation has expired or was already handled." };

  const pending = pendingSnap.data() || {};
  if (pending.status !== "pending") return { ok: false, error: "That action was already handled." };
  if (pending.requestedByUserId !== userId) return { ok: false, error: "Only the person who requested this can confirm it." };

  if (decision === "reject") {
    await pendingRef.update({ status: "rejected", resolvedAt: FieldValue.serverTimestamp(), resolvedByUserId: userId });
    return { ok: true, status: "rejected" };
  }

  if (typeof pending.expiresAt === "number" && Date.now() > pending.expiresAt) {
    await pendingRef.update({ status: "expired", resolvedAt: FieldValue.serverTimestamp() });
    return { ok: false, error: "That confirmation expired. Please ask again." };
  }

  const kind = (pending.kind || "delete") as PendingActionKind;
  const collection = String(pending.collection || "");
  const documentId = String(pending.documentId || "");
  const payload = (pending.payload || {}) as Record<string, any>;

  // Deleting clinical or financial history stays an Admin decision. The check lives here as well
  // as in the route, because a stored action must not become a way around the gate if the user's
  // role changed between staging and approval.
  if (kind === "delete" && !isFullAccessRole(userRole)) {
    return { ok: false, error: "Only a Clinic Admin can confirm a deletion." };
  }

  /**
   * The rest of the staged kinds, gated on the same permissions their screens demand.
   *
   * Approving is where the write actually happens, so this is the door that matters. Only
   * deletions were checked: a receptionist without `finance.add` could have the assistant stage a
   * payment and then post it themselves, and one without `appointments.edit` could move a booking
   * — both refused on the screens that own those actions, and neither refused here, because this
   * runs on the Admin SDK where firestore.rules never gets a say.
   *
   * Checked at approval rather than at staging on purpose, and in addition to the route's own
   * check: a stored action must not become a way around the gate if the person's permissions
   * changed between the assistant preparing it and someone confirming it.
   *
   * `whatsapp` is absent deliberately — there is no messaging permission in the catalogue and no
   * rules-side analogue (whatsapp_outbox is server-only), so inventing one here would refuse what
   * every other screen allows. It is the clinic's own templated message to their own patient, and
   * a human still taps Send.
   */
  const requiredForKind: Partial<Record<PendingActionKind, string>> = {
    appointment_update: "appointments.edit",
    appointment_create: "appointments.add",
    payment: "finance.add",
  };
  const needed = requiredForKind[kind];
  if (needed && !isFullAccessRole(userRole) && !userPermissions?.includes(needed)) {
    return { ok: false, error: `You do not have permission to do this (${needed}).` };
  }

  const markApproved = () =>
    pendingRef.update({ status: "approved", resolvedAt: FieldValue.serverTimestamp(), resolvedByUserId: userId });
  const markStale = () =>
    pendingRef.update({ status: "stale", resolvedAt: FieldValue.serverTimestamp() });

  // --- New appointment ------------------------------------------------------------------------
  if (kind === "appointment_create") {
    const patientId = String(payload.patientId || "");
    const patientSnap = patientId ? await adminClinicDoc(clinicId, "patients", patientId).get() : null;
    if (!patientSnap?.exists) {
      await markStale();
      return { ok: false, error: "That patient no longer exists." };
    }
    const actor = `${userName || "Alpha AI"} (via assistant)`;
    const ref = adminClinicCollection(clinicId, "appointments").doc();
    // The shape the online and WhatsApp bookings already write, which every clinic screen reads.
    const appointment: Record<string, unknown> = {
      patientId,
      patientName: payload.patientName ?? null,
      patientPhone: payload.patientPhone || null,
      date: String(payload.date),
      time: String(payload.time),
      duration: Number(payload.duration) > 0 ? Number(payload.duration) : 30,
      branchId: payload.branchId || null,
      branchName: payload.branchName || null,
      doctor: String(payload.doctor || ""),
      doctorId: payload.doctorId || null,
      treatment: String(payload.treatment || "Consultation"),
      type: "treatment",
      status: "Scheduled",
      statusHistory: [{ status: "Scheduled", timestamp: new Date(), modifiedBy: actor }],
      source: "assistant",
      // The note the assistant wrote is not on the card the person confirmed, so it is the system's
      // sentence, not theirs: a locked "System" line, rebuilt into `notes`.
      ...(String(payload.notes || "").trim()
        ? systemNoteFields(String(payload.notes).trim().slice(0, 1000), Date.now())
        : { notes: "" }),
      addedBy: actor,
      id: ref.id,
      createdAt: FieldValue.serverTimestamp(),
    };
    await ref.set(appointment);
    await logAiAction({
      clinicId, kind: "create", collection: "appointments", documentId: ref.id,
      userId, userName, userRole, after: appointment,
    });
    await markApproved();

    // The booking screens' own "your appointment is booked" message, through its own gates.
    const patientNote = await tellPatient("booking confirmation", () =>
      sendAppointmentPatientMessage({
        clinicId,
        patientId,
        template: "new",
        date: String(payload.date),
        time: String(payload.time),
        doctor: String(payload.doctor || ""),
        patient: patientSnap.data() as Record<string, unknown>,
      })
    );

    return {
      ok: true, status: "approved", kind, collection: "appointments", documentId: ref.id,
      newAppointmentId: ref.id,
      // No dentist = the booking screen's General option.
      message: `Booked ${payload.date} ${payload.time} with ${payload.doctor || "General (no specific dentist)"}.${patientNote}`,
    };
  }

  // --- Appointment change ---------------------------------------------------------------------
  if (kind === "appointment_update") {
    const ref = adminClinicDoc(clinicId, "appointments", documentId);
    const snap = await ref.get();
    if (!snap.exists) {
      await markStale();
      return { ok: false, error: "That appointment no longer exists." };
    }

    const current = (snap.data() || {}) as Record<string, unknown>;
    const staged = (pending.snapshot || {}) as Record<string, unknown>;
    const updates = (payload.updates || {}) as Record<string, string | number>;

    // The user approved a specific "from → to". If someone edited the appointment in between, the
    // card they read no longer describes reality, so this must not silently apply anyway.
    for (const field of Object.keys(updates)) {
      if (String(current[field] ?? "") !== String(staged[field] ?? "")) {
        await markStale();
        return { ok: false, error: "This appointment changed after the preview was shown. Please ask again." };
      }
    }

    const dateChanging = updates.date !== undefined && String(current.date ?? "") !== String(updates.date);
    const timeChanging = updates.time !== undefined && String(current.time ?? "") !== String(updates.time);
    // Second safety layer: a staged dentist of "" or an any-dentist phrase is General (doctor "",
    // doctorId null). No dentist in the move keeps the current one.
    const toGeneral = updates.doctor !== undefined && rescheduledDentist(updates, current).doctor === "";

    /*
     * A date/time move keeps the OLD document exactly where it is — still on its original day,
     * still findable — and creates a SECOND, new document for the new slot. The user asked for
     * this specifically: an earlier version moved the single document in place (matching how the
     * manual editor already worked), which meant a moved appointment left nothing behind and its
     * original day could look like nobody had ever booked it. "Cancelled" already stays visible on
     * its day in this app; "Rescheduled" gets the same treatment rather than inventing a new
     * pattern. A pure status change (check-in, confirm, etc.) has no date/time in `updates` and
     * falls through to the plain single-document path below, unchanged.
     */
    if (dateChanging || timeChanging) {
      const fromDate = String(current.date ?? "?");
      const fromTime = String(current.time ?? "?");
      const toDate = String(updates.date ?? current.date ?? "?");
      const toTime = String(updates.time ?? current.time ?? "?");
      const actor = `${userName || "Alpha AI"} (via assistant)`;
      const now = new Date();

      const newRef = adminClinicCollection(clinicId, "appointments").doc();

      // Only the fields describing the visit itself carry forward — not checkInTime/checkOutTime/
      // waitingMood/statusHistory/clinicalNoteId, which belong to the old slot's own outcome, and
      // not doctorId when the dentist's display name changed, since the tool that stages a
      // reschedule only ever supplies a new `doctor` string, never a resolved staff id.
      // The visit note's signed lines travel with the visit (an old unsigned note as its legacy line).
      // They are read again inside the transaction below, so a line added meanwhile is not left behind.
      const forwardTraceLine = `Rescheduled from ${fromDate} ${fromTime} (via assistant).`;

      const newAppointment: Record<string, unknown> = {
        patientId: current.patientId ?? null,
        patientName: current.patientName ?? null,
        treatment: current.treatment ?? "",
        // A move to General (any dentist) stores no name and no id, so the old dentist is not paid
        // for it; otherwise exactly as before.
        doctor: toGeneral ? "" : updates.doctor ?? current.doctor ?? "",
        doctorId: toGeneral ? null : current.doctorId ?? null,
        date: toDate,
        time: toTime,
        duration: updates.duration ?? current.duration ?? 30,
        type: current.type ?? "consult",
        cost: current.cost ?? 0,
        serviceId: current.serviceId ?? null,
        serviceName: current.serviceName ?? null,
        listPrice: current.listPrice ?? 0,
        discountMode: current.discountMode ?? "none",
        discountPercent: current.discountPercent ?? null,
        discountFixed: current.discountFixed ?? null,
        discountAmount: current.discountAmount ?? 0,
        clinicalNoteId: null,
        // Where the visit happens moves with it. Without the branch the new appointment belonged
        // to no branch at all, and a calendar showing one branch did not show it.
        ...(current.branchId ? { branchId: current.branchId, branchName: current.branchName ?? null } : {}),
        ...(current.roomId ? { roomId: current.roomId, roomName: current.roomName ?? null } : {}),
        ...(Array.isArray(current.services) ? { services: current.services } : {}),
        ...(current.patientPhone ? { patientPhone: current.patientPhone } : {}),
        status: "Scheduled",
        statusHistory: [{ status: "Scheduled", timestamp: now, modifiedBy: actor }],
        rescheduledFromId: documentId,
        rescheduledFromDate: fromDate,
        rescheduledFromTime: fromTime,
        addedBy: actor,
        id: newRef.id,
        createdAt: FieldValue.serverTimestamp(),
      };
      const backTraceLine = `Rescheduled to ${toDate} ${toTime} (via assistant).`;
      // One transaction reads the old booking's lines as they are NOW and writes both bookings: the
      // new one carries every line (a line added since `current` was read included) plus its trace
      // line, and the old one gains its own trace line without losing any.
      await adminDb().runTransaction(async (tx) => {
        const fresh = (await tx.get(ref)).data() || current;
        Object.assign(newAppointment, noteFields([...linesOf(fresh), systemLine(forwardTraceLine, now.getTime())]));
        // Agreed plan jobs (part 9) move with the visit: the old booking turns Rescheduled and no
        // longer holds them. Only when it had some — a booking without them gains no key.
        const jobs = planItemsPayload(toPlanItems(fresh.planItems));
        if (jobs.length) newAppointment.planItems = jobs;
        tx.set(newRef, newAppointment);
        tx.update(ref, {
          status: "Rescheduled",
          ...withSystemLine(fresh, backTraceLine, now.getTime()),
          statusHistory: FieldValue.arrayUnion({ status: "Rescheduled", timestamp: now, modifiedBy: actor }),
          rescheduledToId: newRef.id,
          rescheduledToDate: toDate,
          rescheduledToTime: toTime,
          modifiedBy: actor,
          updatedAt: FieldValue.serverTimestamp(),
        });
      });

      await logAiAction({
        clinicId, kind: "update", collection: "appointments", documentId,
        userId, userName, userRole, before: current,
        after: { status: "Rescheduled", rescheduledToId: newRef.id, toDate, toTime },
      });
      await logAiAction({
        clinicId, kind: "create", collection: "appointments", documentId: newRef.id,
        userId, userName, userRole, after: newAppointment,
      });
      await markApproved();

      // The same "your appointment moved" message the booking screens send, through the same
      // gates (automation switch, template on/off, opt-out, phone on file) — an approved
      // reschedule used to move the calendar and tell everyone except the patient.
      const patientNote = await tellPatient("reschedule message", () =>
        sendAppointmentPatientMessage({
          clinicId,
          patientId: String(current.patientId || ""),
          template: "edit",
          date: toDate,
          time: toTime,
          // General prints "—" in the template, as the booking screen's General does.
          doctor: messageDoctor(String(newAppointment.doctor ?? "")),
        })
      );

      return {
        ok: true, status: "approved", kind, collection, documentId,
        newAppointmentId: newRef.id,
        message: `Moved from ${fromDate} ${fromTime} to ${toDate} ${toTime}. The original stays on its day, marked Rescheduled.${patientNote}`,
      };
    }

    const prevStatus = normalizeAppointmentStatus(String(current.status || ""));
    const nextStatusRaw = updates.status ? String(updates.status) : "";
    const nextStatus = nextStatusRaw ? normalizeAppointmentStatus(nextStatusRaw) : "";

    const updatePayload: Record<string, unknown> = {
      ...updates,
      // Handed to General: no name and no id, so the old dentist is not paid for the visit.
      ...(toGeneral ? { doctor: "", doctorId: null } : {}),
      modifiedBy: `${userName || "Alpha AI"} (via assistant)`,
      updatedAt: FieldValue.serverTimestamp(),
    };

    /*
     * A status move is not just a field write.
     *
     * The dashboard's own stage buttons stamp checkInTime/checkOutTime, seed waitingMood and append
     * to statusHistory, and a check-in additionally opens an attendance row. Writing only `status`
     * here would produce a patient who is "Checked In" with no arrival time and no attendance
     * record — invisible to the waiting-time widget and to attendance reporting. Whatever the
     * dashboard does, this has to do too.
     */
    if (nextStatusRaw) {
      updatePayload.statusHistory = FieldValue.arrayUnion({
        status: nextStatusRaw,
        timestamp: new Date(),
        modifiedBy: `${userName || "Alpha AI"} (via assistant)`,
      });
      if (nextStatus === "Checked In" && prevStatus !== "Checked In") {
        if (!current.waitingMood) updatePayload.waitingMood = "neutral";
        if (!current.checkInTime) updatePayload.checkInTime = FieldValue.serverTimestamp();
      }
      if ((nextStatus === "Checking Out" || nextStatus === "Completed") && prevStatus !== nextStatus && !current.checkOutTime) {
        updatePayload.checkOutTime = FieldValue.serverTimestamp();
      }
    }

    await ref.update(updatePayload);

    if (nextStatus === "Checked In" && prevStatus !== "Checked In") {
      await adminClinicCollection(clinicId, "attendance").add({
        patientId: current.patientId || null,
        patientName: current.patientName || null,
        appointmentId: documentId,
        checkInTime: FieldValue.serverTimestamp(),
        doctor: current.doctor || null,
        status: "waiting",
      });
    }

    await logAiAction({
      clinicId, kind: "update", collection: "appointments", documentId,
      userId, userName, userRole, before: current, after: updates,
    });
    await markApproved();

    // The booking screens message the patient when a visit is cancelled or handed to a different
    // dentist (a cancel wins when both happen at once — being told your visit changed and then
    // that it is off reads like the clinic arguing with itself). Other status moves — check-in,
    // confirm, completed — are the clinic's own bookkeeping and message nobody, there as here.
    const becameCancelled = nextStatus === "Cancelled" && prevStatus !== "Cancelled";
    const doctorChanged =
      updates.doctor !== undefined && String(current.doctor ?? "") !== String(updates.doctor);
    let patientNote = "";
    if (becameCancelled) {
      patientNote = await tellPatient("cancellation message", () =>
        sendAppointmentPatientMessage({
          clinicId,
          patientId: String(current.patientId || ""),
          template: "cancel",
          date: String(current.date ?? ""),
          time: String(current.time ?? ""),
          doctor: messageDoctor(toGeneral ? "" : String(updates.doctor ?? current.doctor ?? "")),
        })
      );
    } else if (doctorChanged) {
      patientNote = await tellPatient("appointment-change message", () =>
        sendAppointmentPatientMessage({
          clinicId,
          patientId: String(current.patientId || ""),
          template: "edit",
          date: String(current.date ?? ""),
          time: String(current.time ?? ""),
          // General prints "—" in the template, as the booking screen's General does.
          doctor: messageDoctor(toGeneral ? "" : String(updates.doctor)),
        })
      );
    }

    return { ok: true, status: "approved", kind, collection, documentId, message: `Appointment updated.${patientNote}` };
  }

  // --- Payment --------------------------------------------------------------------------------
  if (kind === "payment") {
    const ref = adminClinicCollection(clinicId, "ledger").doc();
    // Built through the shared builder so an assistant-recorded payment is the same shape as one
    // taken at the desk. This used to be assembled by hand with `amount: 0` and no commission
    // fields at all — a legacy shape that reads as zero to anything summing `amount`, and that the
    // payout report skips entirely for having no commission on it.
    //
    // The assistant only ever records payments on account (procedureId stays null), so there is no
    // procedure to attribute to and the commission fields are explicit zeroes. Allocating one to a
    // treatment is a decision for a person looking at the patient's ledger.
    //
    // Close the day (only while the clinic's switch is on): no date means the clinic's money day,
    // not the UTC one, and a closed day for the payment's branch sends it on to the next open day.
    // Off, the date is the one staged, else UTC today, exactly as before.
    let date = String(payload.date || new Date().toISOString().split("T")[0]);
    let moved: { movedFromClosedDay?: string } = {};
    const closeDay = await readCloseDaySettings(clinicId);
    if (closeDay.enabled) {
      const placed = await placeNewRow(clinicId, closeDay, sentDateOf(payload.date), payload.branchId ? String(payload.branchId) : null);
      date = placed.date;
      if (placed.movedFromClosedDay) moved = { movedFromClosedDay: placed.movedFromClosedDay };
    }
    const record = {
      ...buildPaymentRow({
        patientId: String(payload.patientId || ""),
        patientName: typeof payload.patientName === "string" ? payload.patientName : null,
        amount: Number(payload.amount) || 0,
        date,
        description: String(payload.description || "Payment"),
        procedure: null,
        actor: { uid: userId, name: `${userName || "Alpha AI"} (via assistant)` },
      }),
      ...(payload.branchId ? { branchId: String(payload.branchId) } : {}),
      ...moved,
      id: ref.id,
      receivedBy: userName || "Alpha AI",
      createdAt: FieldValue.serverTimestamp(),
    };
    await ref.set(record);

    await logAiAction({
      clinicId, kind: "create", collection: "ledger", documentId: ref.id,
      userId, userName, userRole, after: record,
    });
    // On account today (no dentist), so nothing moves; kept so a future dentist-linked payment cannot forget it.
    await syncDailyPayFor(clinicId, touchedByRows(record));
    await markApproved();

    // Every payment screen sends the "we received your payment" receipt; a payment taken through
    // the assistant was the one that never did. Same shared flow, SMS leg included.
    const patientNote = await tellPatient("payment receipt", () =>
      sendPaymentReceiptMessage({
        clinicId,
        patientId: String(payload.patientId || ""),
        ledgerId: ref.id,
      })
    );

    return { ok: true, status: "approved", kind, collection: "ledger", documentId: ref.id, message: `Payment recorded.${patientNote}` };
  }

  // --- WhatsApp -------------------------------------------------------------------------------
  if (kind === "whatsapp") {
    // The person approving this is sitting in front of the screen, so when there is no gateway
    // the honest outcome is to hand them the finished message rather than fail. The log records
    // "manual", not "success", because nothing has reached the patient yet.
    const mode = await resolveWhatsappDeliveryMode(clinicId);
    if (mode === "manual") {
      const logRef = await adminClinicCollection(clinicId, "whatsapp_logs").add({
        patientId: payload.patientId,
        type: `assistant_${payload.messageType}`,
        message: payload.body,
        status: "manual",
        sentBy: userName || userId,
        createdAt: FieldValue.serverTimestamp(),
      });
      await markApproved();
      return {
        ok: true,
        status: "approved",
        kind,
        collection: "whatsapp_logs",
        documentId: logRef.id,
        message: "Message ready — open WhatsApp to send it.",
        manual: { phone: String(payload.phone), text: String(payload.body) },
      };
    }

    // Marked approved only after the send returns, so a failed send can never be logged as sent.
    try {
      await sendWhatsApp({ clinicId, to: String(payload.phone), text: String(payload.body) });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "The message could not be sent.";
      await pendingRef.update({ status: "failed", resolvedAt: FieldValue.serverTimestamp(), failureReason: message });
      return { ok: false, error: `The message was not sent: ${message}` };
    }

    const logRef = await adminClinicCollection(clinicId, "whatsapp_logs").add({
      patientId: payload.patientId,
      type: `assistant_${payload.messageType}`,
      message: payload.body,
      status: "success",
      sentBy: userName || userId,
      createdAt: FieldValue.serverTimestamp(),
    });
    await markApproved();

    return { ok: true, status: "approved", kind, collection: "whatsapp_logs", documentId: logRef.id, message: "Message sent." };
  }

  // --- Delete (unchanged) ---------------------------------------------------------------------
  const targetRef = adminClinicDoc(clinicId, collection, documentId);
  const before = await targetRef.get();

  if (!before.exists) {
    await markStale();
    return { ok: false, error: "That record no longer exists." };
  }

  // Close the day (only while the clinic's switch is on): a cash row on a closed day is deleted
  // only by the Owner. Asked here, at approval, because the day may have closed since staging.
  if (collection === "ledger" && (await cashChangeOnClosedDay({ clinicId, actor: { role: String(userRole || "") }, rows: [{ row: before.data() || {} }] }))) {
    return { ok: false, error: DAY_CLOSED_MESSAGE };
  }

  // Same snapshot-then-delete the inline path used, so a deletion stays recoverable.
  await adminClinicCollection(clinicId, "ai_deletion_log").add({
    collection,
    documentId,
    deletedBy: userName || userId,
    snapshot: before.data(),
    confirmedFromPendingAction: actionId,
    deletedAt: FieldValue.serverTimestamp(),
  });
  await targetRef.delete();

  await logAiAction({
    clinicId, kind: "delete", collection, documentId,
    userId, userName, userRole, before: before.data(),
  });

  await markApproved();

  return { ok: true, status: "approved", kind: "delete", collection, documentId, message: "Record deleted." };
}
