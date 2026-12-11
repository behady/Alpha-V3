import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/apiStaffAuth";
import { addNotebookEntry, cleanId, hideNotebookEntry, type NotebookActor, type NotebookOutcome } from "@/lib/server/patientNotebook";

/**
 * The patient notebook (W10): the only writer of `clinics/{clinicId}/patient_notebook`.
 *
 *   POST   /api/patients/notebook  { clinicId, patientId, text, branchId? } → { ok: true, id }
 *   DELETE /api/patients/notebook  { clinicId, entryId }                   → { ok: true, alreadyHidden? }
 *
 * Who may add: any member of the clinic (the same check the patient routes use to open a patient
 * file), for a patient of THIS clinic. The entry is signed with the caller's uid, name and role
 * from the server; whatever the body says about them is ignored. Text is trimmed, 1..2000 chars.
 *
 * DELETE hides, it never deletes: the entry stays for the record with `hiddenAt` / `hiddenByName`
 * and leaves every list. Only the writer, the Owner or an Admin may hide; hiding twice changes
 * nothing. Both are writes, so a lapsed clinic is refused (its records stay readable).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function answer(result: NotebookOutcome<Record<string, unknown>>) {
  if (!result.ok) return NextResponse.json({ ok: false, reason: result.reason, error: result.error }, { status: result.status });
  return NextResponse.json(result);
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = (await request.json()) as unknown;
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function caller(request: Request, body: Record<string, unknown> | null) {
  const clinicId = cleanId(body?.clinicId);
  if (!body || !clinicId) {
    return { ok: false as const, response: NextResponse.json({ ok: false, reason: "badRequest", error: "clinicId is required" }, { status: 400 }) };
  }
  const staff = await requireStaffUser(request, clinicId);
  if (!staff.ok) return staff;
  const actor: NotebookActor = { uid: staff.uid, name: staff.name || "Staff", role: staff.role };
  return { ok: true as const, clinicId, actor };
}

export async function POST(request: Request) {
  try {
    const body = await readBody(request);
    const who = await caller(request, body);
    if (!who.ok) return who.response;
    return answer(await addNotebookEntry(who.clinicId, who.actor, { patientId: body?.patientId, text: body?.text, branchId: body?.branchId }));
  } catch (e: unknown) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Failed" }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const body = await readBody(request);
    const who = await caller(request, body);
    if (!who.ok) return who.response;
    return answer(await hideNotebookEntry(who.clinicId, who.actor, body?.entryId));
  } catch (e: unknown) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Failed" }, { status: 500 });
  }
}
