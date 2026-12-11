import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/apiStaffAuth";
import { createReminder, deleteReminder, editReminder, markBooked, markDone, reschedule, type Actor, type Outcome } from "@/lib/callRemindersServer";
import { CALL_REMINDERS_COLLECTION, type ReminderInput } from "@/lib/callReminders";
import { adminClinicDoc } from "@/lib/adminClinicDb";
import { writeHistory } from "@/lib/server/history";

/**
 * Call reminders: create, edit, done, call again, book, delete. The only writer of `call_reminders`;
 * the decisions live in lib/callRemindersServer.ts and lib/callReminders.ts.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function answer(result: Outcome<Record<string, unknown>>) {
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
  return NextResponse.json(result);
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "bad-action" }, { status: 400 });
  }
  const staff = await requireStaffUser(request, typeof body.clinicId === "string" ? body.clinicId : undefined);
  if (!staff.ok) return staff.response;
  const clinicId = staff.clinicId;
  if (!clinicId) return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  const actor: Actor = { uid: staff.uid, name: staff.name || "", role: staff.role };
  const id = String(body.id || "");

  // The clinic's history: the reminder before and after, diffed, once the action has succeeded.
  const refOf = (rid: string) => adminClinicDoc(clinicId, CALL_REMINDERS_COLLECTION, rid);
  const before = id && !id.includes("/") ? await refOf(id).get().then((s) => s.data() ?? null).catch(() => null) : null;
  const result = await run(clinicId, actor, id, body);
  if (result.ok) {
    const rid = id || (typeof (result as { id?: unknown }).id === "string" ? String((result as { id?: unknown }).id) : "");
    const after = rid && body.action !== "delete" ? await refOf(rid).get().then((s) => s.data() ?? null).catch(() => null) : null;
    const doc = (after || before || {}) as Record<string, unknown>;
    if (before || after) {
      await writeHistory({
        clinicId,
        kind: "change",
        action: body.action === "create" ? "create" : body.action === "delete" ? "delete" : "update",
        area: "call_reminder",
        collection: CALL_REMINDERS_COLLECTION,
        docId: rid || id,
        patientId: typeof doc.patientId === "string" ? doc.patientId : null,
        patientName: typeof doc.patientName === "string" ? doc.patientName : null,
        label: typeof doc.reason === "string" ? doc.reason : null,
        by: { uid: staff.uid, name: staff.name, role: staff.isSuperAdmin ? "superadmin" : staff.role },
        via: `call-reminders:${String(body.action || "")}`,
        source: "server",
        before: body.action === "create" ? null : before,
        after: body.action === "delete" ? null : after,
        wholeDocs: true,
      });
    }
  }
  return answer(result);
}

async function run(clinicId: string, actor: Actor, id: string, body: Record<string, unknown>): Promise<Outcome<Record<string, unknown>>> {
  switch (body.action) {
    case "create":
      return await createReminder(clinicId, actor, body as unknown as ReminderInput, typeof body.branchId === "string" && body.branchId ? body.branchId : null);
    case "done":
      return await markDone(clinicId, actor, id, body.note as string | undefined);
    case "reschedule":
      return await reschedule(clinicId, actor, id, String(body.date || ""), typeof body.time === "string" && body.time ? body.time : null, body.note as string | undefined);
    case "book":
      return await markBooked(clinicId, actor, id, String(body.appointmentId || ""), String(body.appointmentDate || ""));
    case "edit":
      return await editReminder(clinicId, actor, id, {
        date: String(body.date || ""),
        time: typeof body.time === "string" && body.time ? body.time : null,
        reason: String(body.reason ?? ""),
        recipient: body.recipient as ReminderInput["recipient"],
        ...(body.kind === undefined ? {} : { kind: body.kind }),
      });
    case "delete":
      return await deleteReminder(clinicId, actor, id);
    default:
      return { ok: false, status: 400, error: "bad-action" };
  }
}
