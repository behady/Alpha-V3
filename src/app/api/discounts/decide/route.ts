import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { requireStaffUser } from "@/lib/apiStaffAuth";
import { adminClinicDoc } from "@/lib/adminClinicDb";
import { adminDb } from "@/lib/firebaseAdmin";
import { isFullAccessRole } from "@/lib/permissions";
import { isApprovalRow } from "@/lib/ledgerInsurer";
import { isOrthoRow } from "@/lib/ortho/isOrthoRow";
import { DISCOUNTS_DOC, parseDiscountSettings } from "@/lib/priceLists";
import { DiscountRefusedError, procedureDiscountEdit } from "@/lib/procedureDiscountEdit";
import { discountRequestRef, rowChangedSince, tellTheAsker } from "@/lib/server/discountRequests";
import { recordMoneyChange } from "@/lib/server/ledgerAudit";
import { addHistoryToBatch } from "@/lib/server/history";
import { sentSheetGate } from "@/lib/server/companySheetLock";
import { reportServerError } from "@/lib/server/reportError";

/**
 * The Owner or an Admin answers a discount request (W7).
 *
 *   POST { clinicId, requestId, decision: "approve" | "decline" } → { ok: true, status }
 *
 * - Owner / Admin of THIS clinic only (403 otherwise; membership is proved for the clinic named).
 * - A request already answered, or superseded by a newer one on the same charge: 409 `notPending`.
 * - Approve: the asked discount is applied through the very logic a desk edit uses
 *   (lib/procedureDiscountEdit): commission recomputed, the linked clinical note kept in step.
 *   Nothing else is written — no payment, no other row. A charge that is gone (deleted) marks the
 *   request `stale`: 409 `rowGone`. A charge whose list price or discount moved since the request
 *   (a direct edit, another service) is also `stale`: 409 `rowChanged`. Neither writes the charge.
 * - Decline: the request is marked declined; the charge is not touched.
 * - Both tell the person who asked. An approval does NOT raise "discount above the line": the
 *   owner has just approved it.
 */

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const DECISIONS = new Set(["approve", "decline"]);
const ROW_CHANGED_EN = "This charge changed after the request — ask again.";

class Refusal extends Error {
  constructor(readonly status: number, readonly reason: string, message: string) {
    super(message);
  }
}

/** The clinic history row for an answered discount request (the charge itself is in the ledger audit). */
function discountDecisionRow(
  clinicId: string,
  actor: { uid: string; name: string; role?: string | null },
  requestId: string,
  asked: Record<string, unknown>,
  status: "approved" | "declined",
) {
  const discount = (asked.discount || {}) as Record<string, unknown>;
  return {
    clinicId,
    kind: "change" as const,
    action: "update",
    area: "discount_request",
    collection: "discount_requests",
    docId: requestId,
    patientId: str(asked.patientId) || null,
    patientName: str(asked.patientName) || null,
    label: str(asked.description) || null,
    by: actor,
    via: `discounts/decide:${status === "approved" ? "approve" : "decline"}`,
    source: "server" as const,
    changes: [
      { field: "status", from: "pending", to: status },
      { field: "discount", from: null, to: `${String(discount.value ?? "")}${discount.mode === "percent" ? "%" : ""}`.trim() || null },
    ],
  };
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const clinicId = str(body.clinicId);
    const requestId = str(body.requestId);
    const decision = str(body.decision);
    if (!clinicId || clinicId.includes("/") || !requestId || requestId.includes("/") || !DECISIONS.has(decision)) {
      return NextResponse.json({ ok: false, error: "clinicId, requestId and decision (approve/decline) are required" }, { status: 400 });
    }

    const staff = await requireStaffUser(request, clinicId);
    if (!staff.ok) return staff.response;
    if (!isFullAccessRole(staff.role)) {
      return NextResponse.json({ ok: false, error: "Only the owner or an admin can answer a discount request." }, { status: 403 });
    }
    const actor = { uid: staff.uid, name: staff.name, role: staff.role };

    const reqRef = discountRequestRef(clinicId, requestId);
    const first = await reqRef.get();
    if (!first.exists) return NextResponse.json({ ok: false, reason: "notFound", error: "That request no longer exists." }, { status: 404 });
    const asked = first.data() || {};
    if (asked.status !== "pending") {
      return NextResponse.json({ ok: false, reason: "notPending", status: asked.status ?? null, error: "This request was already answered." }, { status: 409 });
    }
    const ledgerId = str(asked.ledgerId);
    const decided = { decidedByUid: actor.uid, decidedByName: actor.name, decidedAt: FieldValue.serverTimestamp() };

    if (decision === "decline") {
      await adminDb().runTransaction(async (tx) => {
        const snap = await tx.get(reqRef);
        if (snap.data()?.status !== "pending") throw new Refusal(409, "notPending", "This request was already answered.");
        tx.update(reqRef, { status: "declined", ...decided });
        addHistoryToBatch(tx, discountDecisionRow(clinicId, actor, requestId, asked, "declined"));
      });
      tellTheAsker(clinicId, asked, requestId, false);
      return NextResponse.json({ ok: true, status: "declined" });
    }

    // Approve. A treatment on a company sheet already sent asks the Owner/Admin to confirm, exactly
    // as any other change to it does (the client's money helper asks and sends again).
    const rowNow = ledgerId ? (await adminClinicDoc(clinicId, "ledger", ledgerId).get()).data() : undefined;
    if (rowNow && String(rowNow.type || "") === "procedure") {
      const payerId = str(rowNow.payerId);
      if (payerId && payerId !== "private") {
        const locked = await sentSheetGate({ clinicId, role: actor.role, chargeIds: [ledgerId], confirmed: body.confirmSentSheet });
        if (locked) return locked;
      }
    }
    const discountSettings = parseDiscountSettings((await adminClinicDoc(clinicId, "settings", DISCOUNTS_DOC).get()).data() ?? null);
    const discount = (asked.discount || {}) as { mode?: string; value?: number; reason?: string };

    const outcome = await adminDb().runTransaction(async (tx) => {
      const snap = await tx.get(reqRef);
      if (snap.data()?.status !== "pending") throw new Refusal(409, "notPending", "This request was already answered.");
      const rowRef = ledgerId ? adminClinicDoc(clinicId, "ledger", ledgerId) : null;
      const row = rowRef ? await tx.get(rowRef) : null;
      const before = row?.exists ? row.data() || {} : null;
      // An ortho case row is never a discountable charge (lib/ortho/isOrthoRow): closed, nothing written.
      if (!rowRef || !before || String(before.type || "") !== "procedure" || isApprovalRow(before) || isOrthoRow(before)) {
        tx.update(reqRef, { status: "stale", staleAt: FieldValue.serverTimestamp() });
        return { gone: true as const };
      }
      // Changed since the request (a direct discount, another price or service): approving would
      // undo that edit. Closed, nothing written; the asker can ask again on the charge as it is.
      if (rowChangedSince(snap.data()?.rowAtRequest, before)) {
        tx.update(reqRef, { status: "stale", staleAt: FieldValue.serverTimestamp(), staleReason: "rowChanged" });
        return { gone: false as const, changed: true as const };
      }

      const update: Record<string, unknown> = {
        discountMode: discount.mode === "fixed" ? "fixed" : "percent",
        ...(discount.mode === "fixed" ? { discountFixed: Number(discount.value) || 0 } : { discountPercent: Number(discount.value) || 0 }),
        discountReason: str(discount.reason),
      };
      // The approver has no limit; the reason rule still holds (a reason since removed refuses).
      const edit = procedureDiscountEdit({ before, update, discountSettings, authority: { maxPercent: null, isAdmin: true } });
      if (edit.noteId && edit.noteUpdate) tx.update(adminClinicDoc(clinicId, "clinical_notes", edit.noteId), edit.noteUpdate);
      if (Object.keys(update).length > 0) {
        tx.update(rowRef, { ...update, updatedAt: FieldValue.serverTimestamp(), updatedByUid: actor.uid, updatedByName: actor.name });
      }
      tx.update(reqRef, { status: "approved", ...decided });
      addHistoryToBatch(tx, discountDecisionRow(clinicId, actor, requestId, asked, "approved"));
      return { gone: false as const, changed: false as const, before, update };
    });

    if (outcome.gone) {
      return NextResponse.json({ ok: false, reason: "rowGone", error: "That charge no longer exists; the request was closed." }, { status: 409 });
    }
    if (outcome.changed) {
      return NextResponse.json({ ok: false, reason: "rowChanged", error: ROW_CHANGED_EN }, { status: 409 });
    }
    if (Object.keys(outcome.update).length > 0) {
      await recordMoneyChange({
        entry: {
          clinicId, action: "update", collection: "ledger", documentId: ledgerId,
          before: outcome.before, after: outcome.update, actor, via: "discounts/decide:approve",
        },
        action: "Discount Approved",
        details: `${str(asked.patientName) || str(asked.patientId)} · ${str(asked.description)} · request ${requestId}`,
      });
    }
    tellTheAsker(clinicId, asked, requestId, true);
    return NextResponse.json({ ok: true, status: "approved" });
  } catch (error) {
    if (error instanceof Refusal) return NextResponse.json({ ok: false, reason: error.reason, error: error.message }, { status: error.status });
    if (error instanceof DiscountRefusedError) return NextResponse.json({ ok: false, reason: "refused", error: error.message }, { status: 409 });
    reportServerError("discounts/decide failed", error);
    return NextResponse.json({ ok: false, error: "Could not answer the request. Nothing was changed." }, { status: 500 });
  }
}
