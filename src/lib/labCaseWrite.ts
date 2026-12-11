/**
 * Writing lab cases.
 *
 * Split from `labCases.ts` so the rules about what a case *is* stay Firebase-free and testable,
 * the same split `procedurePricing.ts` and `ledgerWrite.ts` already draw. Everything here touches
 * Firestore; everything there is arithmetic.
 *
 * Two things this file is careful about, both of which have bitten this codebase before:
 *
 *   - **Firestore rejects `undefined`.** An optional field set to undefined kills the entire write
 *     in the browser SDK and surfaces as an error that reads exactly like a rules denial. Every
 *     optional value here is omitted with a conditional spread rather than written empty, which is
 *     the same shape `NewPatientModal` uses when a patient has no branch.
 *   - **A human code must never repeat.** The counter is bumped inside a transaction, exactly as
 *     patient file numbers are, so two people saving an order in the same second cannot both mint
 *     `MAD-0142`.
 */

import { runTransaction, addDoc, getDoc, getDocs, query, where, updateDoc, deleteDoc, deleteField, serverTimestamp } from "firebase/firestore";
import { labCaseFateOnTreatmentDelete, toLabCase as readLabCase, type LabDeleteOutcome } from "@/lib/labCases";
import { ref as storageRef, uploadBytes, getDownloadURL } from "firebase/storage";
import { db, storage } from "@/lib/firebase";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { labShadePhotoPath } from "@/lib/storagePaths";
import { localYmd } from "@/lib/clinicDate";
import {
  buildLabAdvanceBody,
  buildLabChangeRequest,
  buildLabUpdateBody,
  buildNewLabCasePayload,
  buildRemakeInput,
  cleanLabChangeText,
  compactLabFields as compact,
  labCaseBranchCode,
  labCounterKey,
  nextLabCaseNumber,
  type CreatedLabCase,
  type NewLabCaseInput,
} from "@/lib/labCaseRules";
import {
  LAB_PAYMENTS_COLLECTION,
  labPaymentExpenseAmount,
  labPaymentMethodLabel,
  type LabPayment,
  type LabPaymentCase,
} from "@/lib/labAccounts";
import { MoneyApiError, createLedgerEntry, deleteLedgerRow, updateLedgerRow } from "@/lib/moneyApi";
import {
  LABS_SETTINGS_DOC,
  findLabByName,
  makeLabId,
  parseDentalLabs,
  serializeDentalLabs,
  type DentalLab,
} from "@/lib/dentalLabs";
import {
  LAB_CASES_COLLECTION,
  LAB_COUNTERS_COLLECTION,
  LAB_COUNTERS_DOC,
  canAskLabChange,
  decideChangeRequest,
  formatLabCode,
  withChangeRequest,
  type LabCase,
  type LabCaseStatus,
  type LabChangeRequest,
  type LabShadePhoto,
} from "@/lib/labCases";

export type { CreatedLabCase, NewLabCaseInput } from "@/lib/labCaseRules";

/**
 * The clinic's calendar date, on the device's own clock.
 *
 * `localYmd`, never `toISOString().slice(0,10)`. The latter is the UTC date, and in Egypt at
 * UTC+2/+3 a case handed to a driver at half past midnight would be stamped with the previous
 * day — the same mistake attendance made once, which `clinicDate.ts` documents.
 */
function today(): string {
  return localYmd();
}

function nowIso(): string {
  return new Date().toISOString();
}

// `compact` (drop undefined, empty strings and NaN) is `compactLabFields` in labCaseRules.ts,
// shared with the server writer.

/**
 * Take the next number for a branch code, atomically.
 *
 * Keyed by the printed CODE rather than the branch id, and that choice is load-bearing: if an
 * admin gives two branches the same three letters, keying by id would hand both of them
 * `MAD-0142` and put two different patients' work under one number on two bags. Sharing a counter
 * means they share a sequence instead — ugly in a report, harmless on a bag.
 */
export async function mintLabCaseNumber(branchCode: string): Promise<number> {
  const key = labCounterKey(branchCode);
  const ref = getClinicDoc(LAB_COUNTERS_COLLECTION, LAB_COUNTERS_DOC);

  return runTransaction(db, async (txn) => {
    const snap = await txn.get(ref);
    const next = nextLabCaseNumber(snap.exists() ? snap.data()?.[key] : undefined);
    if (snap.exists()) {
      txn.update(ref, { [key]: next });
    } else {
      txn.set(ref, { [key]: next }, { merge: true });
    }
    return next;
  });
}

/**
 * Add a lab typed into an order to the clinic's lab list, and return it.
 *
 * Read-and-append inside a transaction, because the list is one array in one document: writing
 * back a copy read a minute earlier would wipe a lab somebody else added in between. A name that
 * is already on the list returns that lab rather than adding it twice. Admin-only, like the rest
 * of `settings` — the order form only calls it for an Admin.
 */
export async function addLabToDirectory(name: string): Promise<DentalLab> {
  const clean = name.trim().replace(/\s+/g, " ");
  const ref = getClinicDoc("settings", LABS_SETTINGS_DOC);
  return runTransaction(db, async (txn) => {
    const snap = await txn.get(ref);
    const labs = parseDentalLabs(snap.exists() ? snap.data() : null);
    const existing = findLabByName(labs, clean);
    if (existing) return existing;
    const lab: DentalLab = { id: makeLabId(), name: clean };
    txn.set(
      ref,
      { labs: serializeDentalLabs([...labs, lab]), updatedAt: nowIso() },
      { merge: true }
    );
    return lab;
  });
}

/**
 * Record a payment to a lab: the `lab_payments` row only.
 *
 * The screen goes through `saveLabPaymentWithExpense`, which also puts the payment in Finance as a
 * Lab expense — less whatever the linked treatments already booked as lab fees, so the same lab
 * work is never charged against profit twice.
 */
export async function recordLabPayment(input: {
  labId: string;
  labName: string;
  amount: number;
  date: string;
  method: string;
  reference?: string;
  note?: string;
  createdBy?: string;
  cases?: LabPaymentCase[];
  expenseLedgerId?: string;
  expenseAmount?: number;
}): Promise<string> {
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("A lab payment needs an amount greater than zero.");
  }
  if (!input.labId) throw new Error("A lab payment needs a lab.");

  const ref = await addDoc(getClinicCollection(LAB_PAYMENTS_COLLECTION), {
    ...compact({
      labId: input.labId,
      labName: input.labName,
      method: input.method || "cash",
      reference: input.reference,
      note: input.note,
      createdBy: input.createdBy,
    }),
    ...(input.cases?.length ? { cases: input.cases } : {}),
    ...(input.expenseLedgerId ? { expenseLedgerId: input.expenseLedgerId, expenseAmount: input.expenseAmount || 0 } : {}),
    amount: Math.round(amount * 100) / 100,
    date: input.date || today(),
    createdAt: nowIso(),
    createdAtServer: serverTimestamp(),
  });
  return ref.id;
}

/**
 * Correct a lab payment — the wrong amount, date or method. Same `lab_payments`-only rule as
 * recording one. The lab itself is not editable here: a payment to the wrong lab is deleted and
 * recorded again, so neither lab's history shows a payment that silently moved.
 */
export async function updateLabPayment(
  id: string,
  input: {
    amount: number;
    date: string;
    method: string;
    reference?: string;
    cases?: LabPaymentCase[];
    expenseLedgerId?: string;
    expenseAmount?: number;
  }
): Promise<void> {
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("A lab payment needs an amount greater than zero.");
  }
  await updateDoc(getClinicDoc(LAB_PAYMENTS_COLLECTION, id), {
    amount: Math.round(amount * 100) / 100,
    date: input.date || today(),
    method: input.method || "cash",
    // An emptied box removes the reference rather than storing "".
    reference: input.reference ? input.reference : deleteField(),
    cases: input.cases?.length ? input.cases : deleteField(),
    expenseLedgerId: input.expenseLedgerId ? input.expenseLedgerId : deleteField(),
    expenseAmount: input.expenseLedgerId ? input.expenseAmount || 0 : deleteField(),
    updatedAt: nowIso(),
  });
}

/** What the treatments behind these cases already booked as lab fees in Finance. */
async function bookedLabFees(ledgerIds: string[]): Promise<number[]> {
  return Promise.all(
    ledgerIds.map(async (id) => {
      try {
        const snap = await getDoc(getClinicDoc("ledger", id));
        return snap.exists() ? Number(snap.data().labFee) || 0 : 0;
      } catch {
        return 0;
      }
    })
  );
}

function isGone(err: unknown): boolean {
  return err instanceof MoneyApiError && err.status === 404;
}

/**
 * Save a lab payment AND the Lab expense it puts in Finance.
 *
 * The clinic pays the lab, so the money shows in Finance as an expense under "Lab". Only the part
 * Finance has not already counted: a case raised from a treatment booked its lab fee when the
 * treatment was saved, and that much comes off (see `labPaymentExpenseAmount`).
 *
 * The expense goes through the money API like every other ledger write; the payment keeps its id
 * so an edit or a delete moves both. A payment saved before this existed has no expense, and
 * gains one the first time it is edited.
 */
export async function saveLabPaymentWithExpense(input: {
  existing?: LabPayment | null;
  labId: string;
  labName: string;
  amount: number;
  date: string;
  method: string;
  reference?: string;
  createdBy?: string;
  cases: LabPaymentCase[];
  /** The treatment rows behind the ticked cases, if any. */
  linkedLedgerIds: string[];
  language: "en" | "ar";
}): Promise<{ expenseAmount: number }> {
  const isAr = input.language === "ar";
  const expenseAmount = labPaymentExpenseAmount(input.amount, await bookedLabFees(input.linkedLedgerIds));
  const forWhom = input.cases.map((c) => `${c.code} ${c.patient}`.trim()).join("، ");
  const description = [isAr ? `دفعة معمل — ${input.labName}` : `Lab payment — ${input.labName}`, forWhom]
    .filter(Boolean)
    .join(" · ");
  const method = labPaymentMethodLabel(input.method, "en");
  const date = input.date || today();

  let expenseId = input.existing?.expenseLedgerId || "";
  let created = "";
  if (expenseAmount > 0) {
    if (expenseId) {
      try {
        await updateLedgerRow(expenseId, { amount: expenseAmount, date, method, description });
      } catch (err) {
        // Deleted from Finance by hand: put it back rather than leave the payment uncounted.
        if (!isGone(err)) throw err;
        expenseId = "";
      }
    }
    if (!expenseId) {
      expenseId = (await createLedgerEntry({ type: "expense", category: "Lab", amount: expenseAmount, description, date, method })).id;
      created = expenseId;
    }
  } else if (expenseId) {
    try {
      await deleteLedgerRow(expenseId);
    } catch (err) {
      if (!isGone(err)) throw err;
    }
    expenseId = "";
  }

  const fields = {
    amount: input.amount,
    date,
    method: input.method,
    reference: input.reference,
    cases: input.cases,
    expenseLedgerId: expenseId || undefined,
    expenseAmount: expenseId ? expenseAmount : undefined,
  };
  try {
    if (input.existing) await updateLabPayment(input.existing.id, fields);
    else await recordLabPayment({ ...fields, labId: input.labId, labName: input.labName, createdBy: input.createdBy });
  } catch (err) {
    // The payment did not save: take back the expense this call just made, so Finance never
    // shows a lab cost with no payment behind it.
    if (created) await deleteLedgerRow(created).catch(() => {});
    throw err;
  }
  return { expenseAmount };
}

/** Delete a lab payment and the Lab expense it put in Finance. */
export async function deleteLabPaymentWithExpense(payment: LabPayment): Promise<void> {
  if (payment.expenseLedgerId) {
    try {
      await deleteLedgerRow(payment.expenseLedgerId);
    } catch (err) {
      if (!isGone(err)) throw err;
    }
  }
  await deleteLabPayment(payment.id);
}

/** Remove a lab payment — a mistyped amount, a duplicate entry. */
export async function deleteLabPayment(id: string): Promise<void> {
  await deleteDoc(getClinicDoc(LAB_PAYMENTS_COLLECTION, id));
}

/**
 * Remove a case that should never have existed — a mistyped order, a duplicate, the wrong patient.
 *
 * A case that really went to the lab and was called off should be CANCELLED instead, so its trip
 * stays on the record. Deleting also takes it out of the lab's balance, which is exactly right for
 * an order that was never real. A remake raised off this case keeps its printed `remakeOfCode`.
 */
export async function deleteLabCase(id: string): Promise<void> {
  await deleteDoc(getClinicDoc(LAB_CASES_COLLECTION, id));
}

/**
 * Create a case and give it its code.
 *
 * `status` may be `requested` (W9): a dentist's clinical-only order with no lab, price or due date
 * yet. The lab fields are then simply absent; the desk fills them in and sends it.
 *
 * The number is minted BEFORE the document is written, so a failed write leaves a gap in the
 * sequence rather than a case with no code. A missing number in a printed series is a curiosity;
 * an unlabelled bag is the exact problem this feature exists to prevent.
 */
export async function createLabCase(input: NewLabCaseInput): Promise<CreatedLabCase> {
  const branchCode = labCaseBranchCode(input.branchCode);
  const codeNumber = await mintLabCaseNumber(branchCode);
  const code = formatLabCode(branchCode, codeNumber, input.remakeRound);

  // The document itself is built in labCaseRules.ts, shared with the server writer.
  const payload = {
    ...buildNewLabCasePayload(input, { code, codeNumber, branchCode, stamp: nowIso() }),
    createdAtServer: serverTimestamp(),
  };

  const ref = await addDoc(getClinicCollection(LAB_CASES_COLLECTION), payload);
  return { id: ref.id, code, codeNumber };
}

/** Edit the details of an existing case. Status moves go through `advanceLabCase` instead. */
export async function updateLabCase(
  id: string,
  patch: Partial<LabCase>,
  /** Fields the caller deliberately cleared, which must be written as "" rather than omitted. */
  cleared: string[] = []
): Promise<void> {
  // compact() + the cleared fields as "" + teeth / bridge / pontics / price / try-in: labCaseRules.ts.
  const body = buildLabUpdateBody(patch, cleared, nowIso());

  await updateDoc(getClinicDoc(LAB_CASES_COLLECTION, id), body);
}

/**
 * Move a case to its next stage, stamping the dates that stage implies.
 *
 * The event log is appended rather than replaced so a denture that loops through try-in three
 * times reads as three dated trips instead of one case that mysteriously took a month. The whole
 * array is rewritten (not arrayUnion) because two identical stage moves seconds apart are a real
 * thing a nervous assistant does, and arrayUnion would silently swallow the second.
 */
export async function advanceLabCase(
  labCase: LabCase,
  next: LabCaseStatus,
  options?: { by?: string; note?: string; date?: string }
): Promise<void> {
  // The event, and the date each stage owns on its first arrival: labCaseRules.ts.
  const body = buildLabAdvanceBody(labCase, next, {
    stamp: nowIso(),
    day: options?.date || today(),
    by: options?.by,
    note: options?.note,
  });

  await updateDoc(getClinicDoc(LAB_CASES_COLLECTION, labCase.id), body);
}

// ---------------------------------------------------------------------------
// W9: change requests and the shade photo
// ---------------------------------------------------------------------------

/**
 * Ask for a change while the case is at the lab. Read and appended in one transaction, so two
 * people asking at once both land. Refused (`NOT_AT_LAB`) once the case is no longer at the lab.
 */
export async function askLabChange(caseId: string, text: string, by: { uid: string; name: string }): Promise<LabChangeRequest> {
  const clean = cleanLabChangeText(text);
  if (!clean) throw new Error("EMPTY");
  const ref = getClinicDoc(LAB_CASES_COLLECTION, caseId);
  return runTransaction(db, async (txn) => {
    const snap = await txn.get(ref);
    if (!snap.exists()) throw new Error("NOT_FOUND");
    const current = readLabCase(snap.id, snap.data() as Record<string, unknown>);
    if (!canAskLabChange(current.status)) throw new Error("NOT_AT_LAB");
    const at = Date.now();
    const request = buildLabChangeRequest(clean, by, at);
    txn.update(ref, { changeRequests: withChangeRequest(current.changeRequests, request), updatedAt: new Date(at).toISOString() });
    return request;
  });
}

/**
 * The desk's answer to a change request: Done (the lab was told) or Declined. Once only: a request
 * already answered, or gone, is refused with `NOT_PENDING`, so a second tap changes nothing.
 */
export async function decideLabChange(
  caseId: string,
  requestId: string,
  decision: "done" | "declined",
  byName: string
): Promise<LabChangeRequest> {
  const ref = getClinicDoc(LAB_CASES_COLLECTION, caseId);
  return runTransaction(db, async (txn) => {
    const snap = await txn.get(ref);
    if (!snap.exists()) throw new Error("NOT_FOUND");
    const current = readLabCase(snap.id, snap.data() as Record<string, unknown>);
    const at = Date.now();
    const next = decideChangeRequest(current.changeRequests, requestId, decision, byName || "", at);
    if (!next) throw new Error("NOT_PENDING");
    txn.update(ref, { changeRequests: next, updatedAt: new Date(at).toISOString() });
    return next.find((r) => r.id === requestId) as LabChangeRequest;
  });
}

/**
 * Put a shade photo under the clinic's lab folder and on the case. The clinic is the one on the
 * screen (passed in), never the global pointer, which can lag a clinic switch.
 */
export async function uploadLabShadePhoto(
  clinicId: string | null | undefined,
  caseId: string,
  image: Blob,
  kind: { contentType: string; ext: string },
  byName: string
): Promise<LabShadePhoto> {
  const at = Date.now();
  const path = labShadePhotoPath(clinicId, caseId, at, kind.ext);
  const target = storageRef(storage, path);
  await uploadBytes(target, image, { contentType: kind.contentType });
  const photo: LabShadePhoto = { path, url: await getDownloadURL(target), at: new Date(at).toISOString(), byName: byName || "" };
  await setLabShadePhoto(caseId, photo);
  return photo;
}

export async function setLabShadePhoto(caseId: string, photo: LabShadePhoto): Promise<void> {
  await updateDoc(getClinicDoc(LAB_CASES_COLLECTION, caseId), { shadePhoto: photo, updatedAt: nowIso() });
}

/**
 * A treatment was deleted: settle the lab orders raised from it.
 *
 * Called after the delete has gone through, from every screen that can delete a treatment. The
 * rule is `labCaseFateOnTreatmentDelete`: an order still out is cancelled, one already back is
 * left alone. Never throws. A person who may delete a treatment but may not touch lab orders
 * still gets their delete, and the order simply stays as it was before this existed.
 */
export async function cancelLabCasesOfDeletedTreatment(noteId: string, by?: string): Promise<LabDeleteOutcome> {
  const outcome: LabDeleteOutcome = { cancelled: [], kept: [] };
  if (!noteId) return outcome;
  let cases: LabCase[] = [];
  try {
    const snap = await getDocs(query(getClinicCollection(LAB_CASES_COLLECTION), where("clinicalNoteId", "==", noteId)));
    cases = snap.docs.map((d) => readLabCase(d.id, d.data() as Record<string, unknown>));
  } catch {
    return outcome;
  }
  for (const labCase of cases) {
    const fate = labCaseFateOnTreatmentDelete(labCase);
    if (fate === "keep") outcome.kept.push(labCase.code);
    if (fate !== "cancel") continue;
    try {
      await advanceLabCase(labCase, "cancelled", { by, note: "Treatment deleted" });
      outcome.cancelled.push(labCase.code);
    } catch {
      // Left as it was. Not reported as kept: that word is for work the lab is owed for.
    }
  }
  return outcome;
}

/**
 * Raise a replacement for a case that came back wrong.
 *
 * The original keeps its code and its history — it is a record of something that physically
 * happened and rewriting it would lose the fact that the first attempt failed. The replacement
 * gets its own number with an `-R2` suffix and a pointer back, so "how many remakes did this lab
 * cause us" is a question the board can actually answer later.
 */
export async function createRemake(
  original: LabCase,
  options: {
    reason: string;
    fault: LabCase["remakeFault"];
    dueDate?: string;
    agreedPrice?: number;
    by?: string;
  }
): Promise<CreatedLabCase> {
  return createLabCase(buildRemakeInput(original, options, today()));
}
