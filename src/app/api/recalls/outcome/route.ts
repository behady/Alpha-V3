import { NextResponse } from "next/server";
import { requireStaffPermission } from "@/lib/apiStaffAuth";
import { adminClinicDoc } from "@/lib/adminClinicDb";
import { adminDb } from "@/lib/firebaseAdmin";
import { ALL_BRANCHES } from "@/lib/branchAccess";
import { listHoldsPermission } from "@/config/permissionsCatalog";
import { isFullAccessRole } from "@/lib/permissions";
import { assertBranchAllowed } from "@/lib/server/branchAccess";
import { logActivityServer } from "@/lib/server/systemLog";
import {
  outcomeDocId,
  outcomeWrite,
  REASON_MAX,
  RECALL_GROUPS,
  RECALL_OUTCOMES,
  type OutcomeDoc,
  type RecallGroup,
  type RecallOutcome,
} from "@/lib/recalls/recallList";
import { RECALL_OUTCOMES_COLLECTION } from "@/lib/recalls/recallList.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** "Call later" may be at most a year ahead. */
const LATER_MAX_MS = 365 * 24 * 60 * 60 * 1000;

const GROUP_WORD: Record<RecallGroup, string> = {
  checkup: "Check-up due",
  plan: "Unfinished plan",
  missed: "Missed, not rebooked",
  owes: "Owes money",
};
const OUTCOME_WORD: Record<RecallOutcome, string> = {
  booked: "Booked",
  call_later: "Call later",
  not_interested: "Not interested",
  no_answer: "No answer",
};

function bad(error: string) {
  return NextResponse.json({ ok: false, error }, { status: 400 });
}

/**
 * The desk's answer on one Recalls card: POST
 * `{ clinicId, patientId, group, outcome, laterUntilMs?, reason?, branchId?, undo?: true }`.
 *
 * The only writer of `clinics/{c}/recall_outcomes/{group}_{patientId}` (the rules hold members out
 * of it). One answer per patient and group; `undo: true` deletes it, so the card is back at once.
 * Read and written in one transaction, so two "No answer" taps at once both count.
 *
 * Who: the people who may open the list (`access.patients`); the money group also needs money
 * access (full-access roles or `access.finance`). The patient must exist in the clinic named, so a
 * patient id from another clinic is a 404 and writes nothing.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const clinicId = typeof body?.clinicId === "string" ? body.clinicId.trim() : "";

  const authz = await requireStaffPermission(request, clinicId || undefined, "access.patients");
  if (!authz.ok) return authz.response;

  if (!body || typeof body !== "object" || Array.isArray(body)) return bad("Bad request");
  if (!clinicId || clinicId.includes("/")) return bad("clinicId is required");

  const patientId = typeof body.patientId === "string" ? body.patientId.trim() : "";
  // A document id, never a path.
  if (!patientId || patientId.includes("/") || patientId === "." || patientId === ".." || patientId.length > 200) {
    return bad("patientId is required");
  }
  const group = body.group as RecallGroup;
  if (typeof group !== "string" || !RECALL_GROUPS.includes(group)) return bad("Unknown group");

  const undo = body.undo === true;
  if (body.undo !== undefined && typeof body.undo !== "boolean") return bad("undo must be true or left out");

  const outcome = body.outcome as RecallOutcome;
  let laterUntilMs: number | undefined;
  let reason: string | undefined;
  const nowMs = Date.now();
  if (!undo) {
    if (typeof outcome !== "string" || !RECALL_OUTCOMES.includes(outcome)) return bad("Unknown outcome");
    if (outcome === "call_later") {
      const until = body.laterUntilMs;
      if (typeof until !== "number" || !Number.isFinite(until) || until <= nowMs || until > nowMs + LATER_MAX_MS) {
        return bad("laterUntilMs must be a time in the next year");
      }
      laterUntilMs = until;
    }
    if (body.reason !== undefined && body.reason !== null) {
      if (typeof body.reason !== "string") return bad("reason must be text");
      const trimmed = body.reason.trim();
      if (trimmed.length > REASON_MAX) return bad(`reason must be at most ${REASON_MAX} characters`);
      if (trimmed) reason = trimmed;
    }
  }

  if (group === "owes" && !isFullAccessRole(authz.role) && !listHoldsPermission(authz.permissions, "access.finance")) {
    return NextResponse.json(
      { ok: false, error: "You do not have permission to do this (access.finance)." },
      { status: 403 },
    );
  }

  // The branch on screen, kept on the answer for the record. "" / All branches → null.
  let branchId: string | null = null;
  const sentBranch = typeof body.branchId === "string" ? body.branchId.trim() : "";
  if (sentBranch && sentBranch !== ALL_BRANCHES) {
    const branch = await assertBranchAllowed({ clinicId, uid: authz.uid, role: authz.role, branchId: sentBranch });
    if (!branch.ok) return branch.response;
    branchId = branch.branchId;
  }

  const patientRef = adminClinicDoc(clinicId, "patients", patientId);
  const ref = adminClinicDoc(clinicId, RECALL_OUTCOMES_COLLECTION, outcomeDocId(group, patientId));

  type Done = { found: false } | { found: true; patientName: string; answer: OutcomeDoc | null; removed: boolean };
  const done: Done = await adminDb().runTransaction(async (tx) => {
    const [patient, prev] = await tx.getAll(patientRef, ref);
    if (!patient.exists) return { found: false };
    const patientName = String(patient.data()?.name || "").trim() || patientId;
    if (undo) {
      if (prev.exists) tx.delete(ref);
      return { found: true, patientName, answer: null, removed: prev.exists };
    }
    const answer = outcomeWrite(prev.exists ? (prev.data() as OutcomeDoc) : null, outcome, {
      nowMs,
      ...(laterUntilMs !== undefined ? { laterUntilMs } : {}),
      ...(reason !== undefined ? { reason } : {}),
      by: { uid: authz.uid, name: authz.name },
      branchId,
    });
    tx.set(ref, answer);
    return { found: true, patientName, answer, removed: false };
  });

  if (!done.found) return NextResponse.json({ ok: false, error: "Patient not found" }, { status: 404 });

  if (!undo || done.removed) {
    await logActivityServer({
      clinicId,
      user: { uid: authz.uid, name: authz.name, role: authz.role },
      action: undo ? "Recall answer undone" : `Recall answer: ${OUTCOME_WORD[outcome]}`,
      details: `${done.patientName} · ${GROUP_WORD[group]}`,
      severity: "LOW",
      module: "patients",
    });
  }

  return NextResponse.json(undo ? { ok: true, undone: true } : { ok: true, answer: done.answer });
}
