/**
 * Writing lab cases on the server (admin SDK), for `/api/lab/cases` (desk-website Part 4).
 *
 * The website writes the same documents from the browser (`labCaseWrite.ts`). Both writers build
 * them with the same pure rules (`labCaseRules.ts`), so a case sent from the desk app and one sent
 * from the Lab page cannot differ. What this file adds is only what the server must do itself:
 * the clinic comes from the caller (never a global pointer), every move is re-checked against the
 * stored case inside a transaction, and a refusal is an `Error` whose message is a short code the
 * route turns into a status and a bilingual sentence:
 *
 *   NOT_FOUND          no such case (or no such original for a remake), or an id that is not one
 *   BAD_MOVE           a stage move the case cannot make, a create in a stage that is not a start,
 *                      or a remake of a case the Lab page offers no Remake on
 *   NO_LAB             sending to the lab with no lab named, or no lab directory id (labId)
 *   DESK_ONLY          a Dentist moving a case any way but Back at clinic → Fitted
 *   PHOTO_LOCKED       a shade photo once the order has left (the website offers it only before)
 *   NOT_AT_LAB         a change asked for while the case is not at the lab
 *   AT_LAB_ASK_CHANGE  a details edit refused while the case is at the lab (Dentists ask instead)
 *   NOT_PENDING        a change request already answered, or gone
 *   BAD_PATH           a photo path that is not this clinic's lab folder for this case, or no url
 *   EMPTY              nothing to write (an empty change request, an edit with no fields)
 *
 * Nothing here decides WHO may write (access.lab, Dentist limits): that is the route's job, and
 * `stripDeskOnlyFields` in the rules is what it uses. The one Dentist rule that needs the stored
 * stage (only Back → Fitted) is checked here, inside the move's transaction, when the route says
 * the caller is a Dentist (`dentist: true`).
 */

import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";
import {
  LAB_CASES_COLLECTION,
  LAB_COUNTERS_COLLECTION,
  LAB_COUNTERS_DOC,
  canAskLabChange,
  shadePhotoAllowed,
  decideChangeRequest,
  formatLabCode,
  statusFor,
  toLabCase,
  withChangeRequest,
  type LabCase,
  type LabCaseEvent,
  type LabCaseStatus,
  type LabChangeRequest,
  type LabShadePhoto,
} from "@/lib/labCases";
import {
  REMAKE_FIELDS,
  buildLabAdvanceBody,
  buildLabChangeRequest,
  buildLabUpdateBody,
  buildNewLabCasePayload,
  buildRemakeInput,
  canAdvance,
  canCreateWithStatus,
  canRemakeFrom,
  cleanLabChangeText,
  cleanLabNote,
  isLabDocId,
  isLabPhotoPathFor,
  labCaseBranchCode,
  labCounterKey,
  labCreateSentAt,
  labDayOr,
  labPhotoField,
  labMissingForStage,
  dentistMayAdvance,
  nextLabCaseNumber,
  pickLabClearable,
  pickLabEditableFields,
  type CreatedLabCase,
  type LabPhotoKind,
  type NewLabCaseInput,
} from "@/lib/labCaseRules";

function refuse(code: string): never {
  throw new Error(code);
}

/** The case document, or NOT_FOUND for an id that cannot be one (empty, slashed). */
function caseRef(clinicId: string, caseId: unknown) {
  if (!isLabDocId(caseId)) refuse("NOT_FOUND");
  return adminClinicDoc(clinicId, LAB_CASES_COLLECTION, caseId);
}

function nowIso(): string {
  return new Date().toISOString();
}

/** The clinic's today: the caller's `yyyy-mm-dd` when it sent one, else today in the clinic's zone. */
function clinicDay(date?: string): string {
  return labDayOr(date, ymdInTimeZone(clinicTimeZone()));
}

/** Take the next number for a branch code, atomically (the server twin of `mintLabCaseNumber`). */
export async function serverMintLabCaseNumber(clinicId: string, branchCode: string): Promise<number> {
  const key = labCounterKey(branchCode);
  const ref = adminClinicDoc(clinicId, LAB_COUNTERS_COLLECTION, LAB_COUNTERS_DOC);
  return adminDb().runTransaction(async (txn) => {
    const snap = await txn.get(ref);
    const next = nextLabCaseNumber(snap.exists ? snap.data()?.[key] : undefined);
    if (snap.exists) txn.update(ref, { [key]: next });
    else txn.set(ref, { [key]: next }, { merge: true });
    return next;
  });
}

/** Mint, build, write. Shared by a plain create and a remake. */
async function writeNewCase(clinicId: string, input: NewLabCaseInput): Promise<CreatedLabCase> {
  const branchCode = labCaseBranchCode(input.branchCode);
  const codeNumber = await serverMintLabCaseNumber(clinicId, branchCode);
  const code = formatLabCode(branchCode, codeNumber, input.remakeRound);
  const payload = {
    ...buildNewLabCasePayload(input, { code, codeNumber, branchCode, stamp: nowIso() }),
    createdAtServer: FieldValue.serverTimestamp(),
  };
  const ref = await adminClinicCollection(clinicId, LAB_CASES_COLLECTION).add(payload);
  return { id: ref.id, code, codeNumber };
}

/**
 * Send a case (or save a draft, or a dentist's `requested` order): the same document and code as
 * `createLabCase`. Only a starting stage is accepted, a case that leaves for the lab must name
 * one, and the remake fields are dropped (a remake is its own action).
 */
export async function serverCreateLabCase(clinicId: string, input: NewLabCaseInput): Promise<CreatedLabCase> {
  if (!canCreateWithStatus(input.status)) refuse("BAD_MOVE");
  if (labMissingForStage(input.status, input.labId, input.labName)) refuse("NO_LAB");
  const clean: Record<string, unknown> = { ...input };
  for (const k of REMAKE_FIELDS) delete clean[k];
  // Sent today when it goes straight to the lab (as the case window stamps it); otherwise unsent.
  const sentAt = labCreateSentAt(input.status, input.sentAt, clinicDay());
  if (sentAt) clean.sentAt = sentAt;
  else delete clean.sentAt;
  return writeNewCase(clinicId, clean as NewLabCaseInput);
}

/**
 * Move a case to its next stage, inside a transaction: read the stored case, refuse a move the
 * Lab page would not offer (`BAD_MOVE`), append one event, and set the stage's date only on its
 * first arrival. Two "Back at clinic" taps at once give two events and keep the first day.
 */
export async function serverAdvanceLabCase(
  clinicId: string,
  caseId: string,
  next: LabCaseStatus,
  options?: { by?: string; note?: string; date?: string; dentist?: boolean }
): Promise<{ from: LabCaseStatus; to: LabCaseStatus; code: string }> {
  const ref = caseRef(clinicId, caseId);
  const day = clinicDay(options?.date);
  return adminDb().runTransaction(async (txn) => {
    const snap = await txn.get(ref);
    if (!snap.exists) refuse("NOT_FOUND");
    const data = snap.data() || {};
    const current = toLabCase(snap.id, data);
    // A Dentist only marks Fitted (ruling I2): checked first, so any other move is theirs to ask for.
    if (options?.dentist && !dentistMayAdvance(current.status, next)) refuse("DESK_ONLY");
    if (!canAdvance(current.status, next, current.needsTryIn)) refuse("BAD_MOVE");
    if (labMissingForStage(next, current.labId, current.labName)) refuse("NO_LAB");
    // The stored events are kept exactly as they are; one is appended.
    const events = (Array.isArray(data.events) ? data.events : []) as LabCaseEvent[];
    const body = buildLabAdvanceBody({ ...current, events }, next, {
      stamp: nowIso(),
      day,
      by: options?.by,
      note: cleanLabNote(options?.note),
    });
    txn.update(ref, body);
    return { from: current.status, to: next, code: current.code };
  });
}

/**
 * Edit a case's details. Only the fields the case window edits are written (status, events, code,
 * photos and change requests are dropped), each only in its own type; `cleared` fields are
 * written as "". With `refuseWhileAtLab` (a Dentist), a case at the lab is refused with
 * `AT_LAB_ASK_CHANGE`: they ask for a change instead.
 */
export async function serverUpdateLabCase(
  clinicId: string,
  caseId: string,
  patch: Record<string, unknown>,
  cleared: string[] = [],
  options?: { refuseWhileAtLab?: boolean }
): Promise<void> {
  const ref = caseRef(clinicId, caseId);
  const fields = pickLabEditableFields(patch);
  const clear = pickLabClearable(cleared).filter((k) => !(k in fields) || String((fields as Record<string, unknown>)[k] ?? "").trim() === "");
  if (Object.keys(fields).length === 0 && clear.length === 0) refuse("EMPTY");
  await adminDb().runTransaction(async (txn) => {
    const snap = await txn.get(ref);
    if (!snap.exists) refuse("NOT_FOUND");
    if (options?.refuseWhileAtLab && statusFor(String(snap.data()?.status || "")).atLab) refuse("AT_LAB_ASK_CHANGE");
    txn.update(ref, buildLabUpdateBody(fields, clear, nowIso()));
  });
}

/** Ask for a change while the case is at the lab (the server twin of `askLabChange`). */
export async function serverAskLabChange(
  clinicId: string,
  caseId: string,
  text: string,
  by: { uid: string; name: string }
): Promise<LabChangeRequest> {
  const ref = caseRef(clinicId, caseId);
  const clean = cleanLabChangeText(text);
  if (!clean) refuse("EMPTY");
  return adminDb().runTransaction(async (txn) => {
    const snap = await txn.get(ref);
    if (!snap.exists) refuse("NOT_FOUND");
    const current = toLabCase(snap.id, snap.data() || {});
    if (!canAskLabChange(current.status)) refuse("NOT_AT_LAB");
    const at = Date.now();
    const request = buildLabChangeRequest(clean, by, at);
    txn.update(ref, { changeRequests: withChangeRequest(current.changeRequests, request), updatedAt: new Date(at).toISOString() });
    return request;
  });
}

/** The desk's answer to a change request, once only (the server twin of `decideLabChange`). */
export async function serverDecideLabChange(
  clinicId: string,
  caseId: string,
  requestId: string,
  decision: "done" | "declined",
  byName: string
): Promise<LabChangeRequest> {
  const ref = caseRef(clinicId, caseId);
  return adminDb().runTransaction(async (txn) => {
    const snap = await txn.get(ref);
    if (!snap.exists) refuse("NOT_FOUND");
    const current = toLabCase(snap.id, snap.data() || {});
    const at = Date.now();
    const next = decideChangeRequest(current.changeRequests, requestId, decision, byName || "", at);
    if (!next) refuse("NOT_PENDING");
    txn.update(ref, { changeRequests: next, updatedAt: new Date(at).toISOString() });
    return next.find((r) => r.id === requestId) as LabChangeRequest;
  });
}

/**
 * Put an uploaded photo on the case: the shade photo, or the lab's slip. The app has already
 * uploaded it; the path must be this clinic's lab folder for THIS case and this kind
 * (`BAD_PATH` otherwise), so a photo of another clinic or another case can never be attached.
 */
export async function serverSetLabPhoto(
  clinicId: string,
  caseId: string,
  kind: LabPhotoKind,
  input: { path: string; url: string; byName?: string }
): Promise<LabShadePhoto> {
  const ref = caseRef(clinicId, caseId);
  if (!isLabPhotoPathFor(clinicId, caseId, kind, input.path)) refuse("BAD_PATH");
  const url = typeof input.url === "string" ? input.url.trim() : "";
  if (!/^https?:\/\//i.test(url)) refuse("BAD_PATH");
  const at = nowIso();
  const photo: LabShadePhoto = { path: input.path, url, at, byName: String(input.byName || "").trim() };
  await adminDb().runTransaction(async (txn) => {
    const snap = await txn.get(ref);
    if (!snap.exists) refuse("NOT_FOUND");
    // As the case window: the shade photo is taken before the order leaves, never swapped later.
    if (kind === "shade" && !shadePhotoAllowed(String(snap.data()?.status ?? "") || null)) refuse("PHOTO_LOCKED");
    txn.update(ref, { [labPhotoField(kind)]: photo, updatedAt: at });
  });
  return photo;
}

/**
 * Raise a remake of a stored case: a new code `-R2`, `-R3`…, a pointer back, sent today. The
 * original is not touched (the server twin of `createRemake`).
 */
export async function serverCreateRemake(
  clinicId: string,
  originalId: string,
  options: {
    reason: string;
    fault: LabCase["remakeFault"];
    dueDate?: string;
    agreedPrice?: number;
    by?: string;
    date?: string;
  }
): Promise<CreatedLabCase> {
  const snap = await caseRef(clinicId, originalId).get();
  if (!snap.exists) refuse("NOT_FOUND");
  const original = toLabCase(snap.id, snap.data() || {});
  if (!canRemakeFrom(original.status)) refuse("BAD_MOVE");
  if (labMissingForStage("at_lab", original.labId, original.labName)) refuse("NO_LAB");
  const { date, ...rest } = options;
  return writeNewCase(clinicId, buildRemakeInput(original, rest, clinicDay(date)));
}
