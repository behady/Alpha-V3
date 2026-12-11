/**
 * Discount requests (W7, owner 2026-12-09): "anything above the limit sends a discount request to
 * the owner and admin."
 *
 * A discount strictly above the saving person's limit no longer bounces. The two save doors
 * (`/api/clinical/procedures`, `/api/finance/ledger` update) save the treatment WITHOUT the extra
 * discount and call `openDiscountRequest`; the Owner or an Admin answers on the dashboard card
 * (`/api/discounts/decide`), and the person who asked is told either way.
 *
 *   clinics/{c}/discount_requests/{id} — server-write-only (firestore.rules), read by members.
 *
 * Old records: nothing here reads or rewrites an existing row. A request is a NEW document; the
 * only other write is marking an older pending request on the same charge `stale`, so a charge
 * never has two open questions.
 */

import { after } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { adminDb } from "@/lib/firebaseAdmin";
import { deliverClinicNotification } from "@/lib/notificationDelivery";
import { reportServerError } from "@/lib/server/reportError";
import { addHistoryToBatch } from "@/lib/server/history";

export const DISCOUNT_REQUESTS = "discount_requests";

export type DiscountRequestStatus = "pending" | "approved" | "declined" | "stale";

export type DiscountRequestFields = {
  ledgerId: string;
  clinicalNoteId?: string | null;
  patientId: string;
  patientName: string | null;
  description: string;
  /** The list price the asked discount was judged on. */
  listPrice: number;
  /** What was asked for, exactly as typed. */
  discount: { mode: "percent" | "fixed"; value: number; reason: string };
  /** The asked discount as a percentage of `listPrice`, one decimal. */
  percent: number;
  /** The asker's limit at the time. */
  limit: number;
  requestedByUid: string;
  requestedByName: string;
  requestedByRole: string;
  branchId?: string | null;
  /** The charge as it stood once the save landed. Approve refuses if it has moved since (review A). */
  rowAtRequest: RowFigures;
};

export type RowFigures = { listPrice: number; discountAmount: number; cost: number };

const money2 = (v: unknown) => Number((Number(v) || 0).toFixed(2));

/** The three figures a discount is judged on, read the way the ledger stores them. */
export function rowFigures(row: Record<string, unknown>): RowFigures {
  return {
    listPrice: money2(row.listPrice ?? row.cost ?? 0),
    discountAmount: money2(row.discountAmount),
    cost: money2(row.cost),
  };
}

/**
 * Has the charge moved since the request was made? A direct edit (another discount, another price,
 * another service) means the request was asked about a charge that no longer exists in that form:
 * approving it would undo that edit. A request without the snapshot is treated as moved.
 */
export function rowChangedSince(snapshot: unknown, row: Record<string, unknown>): boolean {
  const s = snapshot as Partial<RowFigures> | null | undefined;
  if (!s || typeof s.listPrice !== "number" || typeof s.discountAmount !== "number") return true;
  const now = rowFigures(row);
  return Math.abs(now.listPrice - s.listPrice) > 0.005 || Math.abs(now.discountAmount - s.discountAmount) > 0.005;
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/**
 * The saving person's own limit (Team page → "Discount limit", staff row `discountLimitPercent`),
 * or null for "the clinic's rule". Read only: the same three steps as `myStaffRow` (uid, row id,
 * email) but it never links a row, so asking about a limit writes nothing to a staff document.
 */
export async function actorDiscountLimit(clinicId: string, uid: string): Promise<number | null> {
  const staff = adminClinicCollection(clinicId, "staff");
  const byUid = await staff.where("uid", "==", uid).limit(1).get();
  let row = byUid.empty ? null : byUid.docs[0].data();
  if (!row) {
    const byId = await staff.doc(uid).get();
    if (byId.exists) row = byId.data() ?? null;
  }
  if (!row) {
    const email = (await adminDb().collection("users").doc(uid).get()).data()?.email;
    if (typeof email === "string" && email.trim()) {
      const byEmail = await staff.where("email", "==", email.trim()).limit(1).get();
      if (!byEmail.empty) {
        const linked = byEmail.docs[0].data()?.uid;
        if (!(typeof linked === "string" && linked.trim() && linked !== uid)) row = byEmail.docs[0].data();
      }
    }
  }
  const limit = row?.discountLimitPercent;
  return typeof limit === "number" && Number.isFinite(limit) && limit >= 0 && limit <= 100 ? limit : null;
}

/** "30%" or "500 EGP" — how the asked discount reads in an alert. */
export function describeAskedDiscount(discount: { mode: string; value: number }): string {
  return discount.mode === "percent" ? `${Number(discount.value)}%` : `${Math.round(Number(discount.value)).toLocaleString("en-US")} EGP`;
}

/**
 * Write a new pending request for one charge. Any older pending request on the same charge is
 * marked `stale` in the same transaction: two quick saves leave exactly one open question.
 * The Owner and Admins are told after the answer has gone (`discountRequested`); the alert never
 * fails the save.
 */
export async function openDiscountRequest(clinicId: string, fields: DiscountRequestFields): Promise<string> {
  if (discountRequestTestHooks.failNext) {
    discountRequestTestHooks.failNext = false;
    throw new Error("discount request write failed (test)");
  }
  const col = adminClinicCollection(clinicId, DISCOUNT_REQUESTS);
  const ref = col.doc();
  await adminDb().runTransaction(async (tx) => {
    const older = await tx.get(col.where("ledgerId", "==", fields.ledgerId).where("status", "==", "pending"));
    for (const d of older.docs) tx.update(d.ref, { status: "stale", staleAt: FieldValue.serverTimestamp(), supersededBy: ref.id });
    const clean = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
    tx.set(ref, { ...clean, status: "pending", requestedAt: FieldValue.serverTimestamp() });
    addHistoryToBatch(tx, {
      clinicId,
      kind: "change",
      action: "create",
      area: "discount_request",
      collection: DISCOUNT_REQUESTS,
      docId: ref.id,
      patientId: fields.patientId,
      patientName: fields.patientName,
      label: fields.description,
      by: { uid: fields.requestedByUid, name: fields.requestedByName, role: fields.requestedByRole },
      via: "discount-request",
      source: "server",
      changes: [
        { field: "discount", from: null, to: describeAskedDiscount(fields.discount) },
        { field: "reason", from: null, to: fields.discount.reason },
        { field: "limit", from: null, to: fields.limit },
      ],
    });
  });

  later(() =>
    deliverClinicNotification(
      clinicId,
      {
        title: `Discount request · ${fields.patientName || "a patient"}`,
        body: `${fields.requestedByName}: ${describeAskedDiscount(fields.discount)} off ${fields.description} (limit ${fields.limit}%) · ${fields.discount.reason}`,
      },
      { event: "discountRequested", actionUrl: "/", data: { screen: "discount", requestId: ref.id, patientId: fields.patientId } },
    ).then(() => undefined, (e) => console.warn("discountRequested failed:", e)),
  );
  return ref.id;
}

/** Tests only: make the next request write fail, to prove the save still answers. */
export const discountRequestTestHooks = { failNext: false };

export type RequestOutcome = { discountRequested: boolean; discountRequestId?: string; discountRequestFailed?: true };

/**
 * The request is written after the save has committed. If writing it fails, the save still
 * answers 200 — a 500 here would make the person save again and, on screens that send no request
 * key, charge the treatment twice. The failure is reported and flagged in the answer instead.
 */
export async function openDiscountRequestSafely(clinicId: string, fields: DiscountRequestFields): Promise<RequestOutcome> {
  try {
    return { discountRequested: true, discountRequestId: await openDiscountRequest(clinicId, fields) };
  } catch (error) {
    reportServerError("discount request write failed", error, { clinicId, ledgerId: fields.ledgerId });
    return { discountRequested: false, discountRequestFailed: true };
  }
}

/** The asker hears the answer: approved or declined. Never fails the decision. */
export function tellTheAsker(clinicId: string, request: Record<string, unknown>, requestId: string, approved: boolean) {
  const uid = str(request.requestedByUid);
  if (!uid) return;
  const discount = (request.discount || {}) as { mode: string; value: number };
  const patient = str(request.patientName) || "a patient";
  const patientId = str(request.patientId);
  later(() =>
    deliverClinicNotification(
      clinicId,
      {
        title: approved ? `Discount approved · ${patient}` : `Discount declined · ${patient}`,
        body: `${describeAskedDiscount(discount)} off ${str(request.description)}${approved ? " is now on the bill." : " was not approved; the price stays as saved."}`,
      },
      {
        event: approved ? "discountApproved" : "discountDeclined",
        uids: [uid],
        actionUrl: patientId ? `/patients/${patientId}` : "/",
        data: { screen: "discount", requestId, patientId: patientId || undefined },
      },
    ).then(() => undefined, (e) => console.warn("discount answer alert failed:", e)),
  );
}

/** Run after the answer has gone (after()); outside a request (a script, a test) just start it. */
function later(task: () => Promise<void>) {
  try {
    after(task);
  } catch {
    void task();
  }
}

/** A request document, by id. */
export function discountRequestRef(clinicId: string, requestId: string) {
  return adminClinicDoc(clinicId, DISCOUNT_REQUESTS, requestId);
}
