/**
 * Printed receipts (إيصالات): the only writer of `clinics/{cid}/printed_receipts`.
 *
 * Every receipt printed from a patient's Finance tab (the tick-several pop-up, a payment row's
 * printer icon, the card shown after a payment is saved, the booking pop-up's money tab) is saved
 * here first, then printed, so the patient's Receipts tab lists exactly what was handed over.
 *
 *   POST { action: "create", clinicId, patientId, paymentIds[], date?, branchId? }
 *     Loads the patient's ledger rows HERE, refuses anything that is not a live payment of that
 *     patient (or sits at a branch the caller may not touch), widens each split payment to all its
 *     parts, and sums the money from the rows — the screen never sends an amount. One receipt
 *     keeps its own number; two or more combined get a NEW number from the clinic's receipt
 *     counter (per branch), minted in the same transaction as the record. The same rows printed
 *     again on the same date are the same receipt: its reprint count goes up, nothing new is made.
 *
 *   POST { action: "reprint", clinicId, id }
 *     Counts a print of a saved receipt again. Mints nothing and creates nothing.
 *
 * Who: anyone who may see patient money in this clinic ("finance.see", on by default), or an
 * Owner/Admin. The collection is held out of memberMayWrite in firestore.rules and its own block
 * denies every client write; the clinic reads it straight from Firestore.
 */

import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";
import { adminClinicCollection, adminClinicDoc, resolveUserClinicId } from "@/lib/adminClinicDb";
import { requireStaffPermission } from "@/lib/apiStaffAuth";
import { assertBranchAllowed, assertRowBranchAllowed } from "@/lib/server/branchAccess";
import { mintReceiptNumber } from "@/lib/server/receiptCounter";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";
import { paymentFallbackSerial } from "@/lib/receiptRender";
import { reportServerError } from "@/lib/server/reportError";
import {
  createdMillis,
  expandReceiptPick,
  isActiveReceipt,
  needsNewNumber,
  printedReceiptFromDoc,
  samePaymentSet,
  validReceiptDate,
  type ReceiptLedgerRow,
} from "@/lib/printedReceipts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PRINTED_RECEIPTS = "printed_receipts";
/** More than any desk would tick; a guard against a runaway request, not a business rule. */
const MAX_PICK = 200;

function bad(error: string, status = 400, code?: string) {
  return NextResponse.json({ ok: false, error, ...(code ? { code } : {}) }, { status });
}

const NOT_A_PAYMENT_MESSAGE =
  "One of those payments is no longer on the patient's account. Refresh and try again. / إحدى الدفعات لم تعد في حساب المريض. حدّث الصفحة وحاول مرة أخرى.";

/** A ledger document as the pick helpers read it. */
function ledgerRow(id: string, d: Record<string, unknown>): ReceiptLedgerRow {
  return {
    id,
    type: typeof d.type === "string" ? d.type : null,
    status: typeof d.status === "string" ? d.status : null,
    date: typeof d.date === "string" ? d.date : null,
    paid: typeof d.paid === "number" ? d.paid : Number(d.paid) || null,
    amount: typeof d.amount === "number" ? d.amount : Number(d.amount) || null,
    procedureId: typeof d.procedureId === "string" && d.procedureId ? d.procedureId : null,
    receiptGroupId: typeof d.receiptGroupId === "string" && d.receiptGroupId.trim() ? d.receiptGroupId : null,
    receiptNumber: typeof d.receiptNumber === "string" && d.receiptNumber.trim() ? d.receiptNumber.trim() : null,
    receiptSeq: typeof d.receiptSeq === "number" ? d.receiptSeq : null,
    patientId: typeof d.patientId === "string" ? d.patientId : null,
    branchId: typeof d.branchId === "string" && d.branchId ? d.branchId : null,
  };
}

/** A record for the screen: plain JSON (createdAt as milliseconds). */
function forClient(id: string, d: Record<string, unknown>) {
  const r = printedReceiptFromDoc(id, d);
  return { ...r, createdAt: createdMillis(d.createdAt) || Date.now() };
}

type Actor = { uid: string; name: string; role: string };

async function createReceipt(clinicId: string, actor: Actor, body: Record<string, unknown>) {
  const patientId = String(body.patientId || "").trim();
  if (!patientId) return bad("A receipt needs a patient.");
  const picked = Array.isArray(body.paymentIds) ? body.paymentIds.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];
  if (picked.length === 0) return bad("Tick at least one payment. / اختر دفعة واحدة على الأقل.");
  if (picked.length > MAX_PICK) return bad("Too many payments on one receipt.");
  // The date is the staff's choice (default: today in the clinic's zone). The amount never is.
  const sentDate = body.date === undefined || body.date === null || body.date === "" ? "" : validReceiptDate(body.date);
  if (body.date && !sentDate) return bad("Enter a valid date. / اكتب تاريخًا صحيحًا.");
  const date = sentDate || ymdInTimeZone(clinicTimeZone());

  // The patient's whole account, read here: the rows picked and every part of their split payments.
  const ledgerSnap = await adminClinicCollection(clinicId, "ledger").where("patientId", "==", patientId).get();
  const rows = ledgerSnap.docs.map((d) => ledgerRow(d.id, d.data()));
  const pick = expandReceiptPick(rows, picked, patientId);
  if (!pick.ok) return bad(NOT_A_PAYMENT_MESSAGE, 409, "not_a_payment");

  // Another branch's money is not this person's to print: each row's own branch decides.
  const rowBranches = [...new Set(pick.rows.map((r) => r.branchId || ""))];
  for (const b of rowBranches) {
    const gate = await assertRowBranchAllowed({ clinicId, uid: actor.uid, role: actor.role, rowBranchId: b || undefined });
    if (!gate.ok) return gate.response;
  }

  const mintNew = needsNewNumber(pick.receiptCount);
  // The counter a combined receipt is numbered on: the payments' own branch when they share one,
  // else the branch on screen (checked like any money route), else the newest payment's branch.
  const shared = rowBranches.length === 1 ? rowBranches[0] : "";
  let branchId: string | null = shared || null;
  let branchForNumber: Awaited<ReturnType<typeof assertBranchAllowed>> | null = null;
  if (mintNew) {
    const newest = pick.rows[pick.rows.length - 1];
    const onScreen = typeof body.branchId === "string" ? body.branchId : "";
    branchForNumber = await assertBranchAllowed({
      clinicId,
      uid: actor.uid,
      role: actor.role,
      branchId: undefined,
      // Never a refusal here: the rows were already checked above. A branch since deleted is skipped.
      fallback: async (branches) => {
        const live = (id: string | null | undefined) => (id && branches.some((b) => b.id === id) ? id : null);
        return live(shared) ?? live(onScreen) ?? live(newest.branchId) ?? branches[0]?.id ?? null;
      },
    });
    if (!branchForNumber.ok) return branchForNumber.response;
    branchId = branchForNumber.branchId;
  }

  const ledgerRefs = pick.paymentIds.map((id) => adminClinicDoc(clinicId, "ledger", id));
  const records = adminClinicCollection(clinicId, PRINTED_RECEIPTS);

  const result = await adminDb().runTransaction(async (txn) => {
    // ---- reads ----
    const fresh = await txn.getAll(...ledgerRefs);
    const freshRows = fresh.map((s) => (s.exists ? ledgerRow(s.id, s.data() ?? {}) : null));
    if (freshRows.some((r) => !r)) throw new Error("NOT_A_PAYMENT");
    const again = expandReceiptPick(freshRows as ReceiptLedgerRow[], pick.paymentIds, patientId);
    if (!again.ok || again.paymentIds.length !== pick.paymentIds.length) throw new Error("NOT_A_PAYMENT");

    // The same rows on the same date: that receipt again, not a second one (and never a second number).
    const existing = await txn.get(records.where("patientId", "==", patientId));
    const same = existing.docs.find((d) => {
      const r = printedReceiptFromDoc(d.id, d.data());
      return isActiveReceipt(r) && r.date === date && samePaymentSet(r.paymentIds, again.paymentIds);
    });

    const minted =
      mintNew && !same && branchForNumber && branchForNumber.ok
        ? await mintReceiptNumber(txn, {
            clinicId,
            branchId: branchForNumber.branchId,
            branch: branchForNumber.branch,
            branches: branchForNumber.branches,
            date,
          })
        : null;

    // ---- writes ----
    if (same) {
      txn.update(same.ref, {
        reprints: FieldValue.increment(1),
        lastPrintedAt: FieldValue.serverTimestamp(),
        lastPrintedBy: { uid: actor.uid, name: actor.name },
      });
      const d = same.data();
      return { reused: true, id: same.id, data: { ...d, reprints: (Number(d.reprints) || 0) + 1 } };
    }

    let receiptNumber: string;
    let receiptSeq: number | null;
    if (minted) {
      receiptNumber = minted.receiptNumber;
      receiptSeq = minted.receiptSeq;
      minted.claim();
    } else {
      // One receipt: its own number (a split payment's parts all carry the same one), or the
      // P-… fallback an old unnumbered row prints.
      const numbered = again.rows.find((r) => r.receiptNumber);
      receiptNumber = numbered?.receiptNumber || paymentFallbackSerial(again.rows[0].id);
      receiptSeq = numbered?.receiptSeq ?? null;
    }

    const ref = records.doc();
    const data: Record<string, unknown> = {
      receiptNumber,
      receiptSeq,
      mintedNew: !!minted,
      date,
      amount: again.amount,
      paymentIds: again.paymentIds,
      procedureIds: again.procedureIds,
      receiptCount: again.receiptCount,
      patientId,
      createdAt: FieldValue.serverTimestamp(),
      createdBy: { uid: actor.uid, name: actor.name },
      reprints: 0,
      status: "active",
    };
    if (branchId) data.branchId = branchId;
    txn.set(ref, data);
    return { reused: false, id: ref.id, data };
  });

  return NextResponse.json({ ok: true, reused: result.reused, receipt: forClient(result.id, result.data) });
}

async function reprintReceipt(clinicId: string, actor: Actor, body: Record<string, unknown>) {
  const id = String(body.id || "").trim();
  if (!id) return bad("Which receipt?");
  const ref = adminClinicDoc(clinicId, PRINTED_RECEIPTS, id);
  const snap = await ref.get();
  if (!snap.exists) return bad("That receipt no longer exists. / هذا الإيصال غير موجود.", 404);
  const gate = await assertRowBranchAllowed({ clinicId, uid: actor.uid, role: actor.role, rowBranchId: snap.data()?.branchId });
  if (!gate.ok) return gate.response;
  await ref.update({
    reprints: FieldValue.increment(1),
    lastPrintedAt: FieldValue.serverTimestamp(),
    lastPrintedBy: { uid: actor.uid, name: actor.name },
  });
  const d = snap.data() ?? {};
  return NextResponse.json({ ok: true, reused: true, receipt: forClient(id, { ...d, reprints: (Number(d.reprints) || 0) + 1 }) });
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return bad("Invalid request");
  }
  const action = String(body.action || "");
  if (action !== "create" && action !== "reprint") return bad("Unknown action.");

  const requestedClinicId = typeof body.clinicId === "string" ? body.clinicId : null;
  // Membership first, from the signed-in user; a clinicId in a body is only a string.
  const authz = await requireStaffPermission(request, requestedClinicId || undefined, "finance.see");
  if (!authz.ok) return authz.response;

  let clinicId: string;
  try {
    clinicId = await resolveUserClinicId(authz.uid, requestedClinicId);
  } catch (e) {
    return bad(e instanceof Error ? e.message : "No clinic for this account.", 403);
  }
  const actor: Actor = { uid: authz.uid, name: authz.name, role: authz.role };

  try {
    return action === "create" ? await createReceipt(clinicId, actor, body) : await reprintReceipt(clinicId, actor, body);
  } catch (e) {
    if (e instanceof Error && e.message === "NOT_A_PAYMENT") return bad(NOT_A_PAYMENT_MESSAGE, 409, "not_a_payment");
    reportServerError("finance/receipts failed", e, { action });
    return bad("Something went wrong saving the receipt. Nothing was printed. / حصلت مشكلة في حفظ الإيصال.", 500);
  }
}
