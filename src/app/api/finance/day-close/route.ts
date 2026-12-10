import { NextResponse } from "next/server";
import { requireStaffPermission, requireStaffUser } from "@/lib/apiStaffAuth";
import { resolveUserClinicId } from "@/lib/adminClinicDb";
import { assertBranchAllowed } from "@/lib/server/branchAccess";
import { isOwnerRole } from "@/lib/permissions";
import { actorOf, writeHistory } from "@/lib/server/history";
import { cashSummary } from "@/lib/dayClose";
import {
  closeDay,
  moneyTodayFor,
  readCloseDaySettings,
  readClosure,
  readDayRows,
  reopenDay,
  saveCloseDaySettings,
  type DayCloseActor,
  type DayCloseOutcome,
} from "@/lib/dayCloseServer";

/**
 * Close the day: `status`, `close`, `reopen` (Owner), `save-settings` (Owner). The only writer of
 * `day_closures` and `settings/dayClose`; the decisions live in lib/dayClose.ts and the Firestore
 * work in lib/dayCloseServer.ts.
 *
 * Per clinic, off by default. With the switch off, `close` is refused and nothing else in the app
 * changes. Every closure is per branch: the branch on screen, checked like any money route.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** null = Owner only, checked by role rather than by a permission an Admin would pass. */
const PERMISSION_BY_ACTION: Record<string, string | null> = {
  status: "access.finance",
  close: "finance.add",
  reopen: null,
  "save-settings": null,
};

const OWNER_ONLY_MESSAGE = "Only the clinic owner can do this. / المالك بس اللي يقدر يعمل كده.";

function refuse(status: number, error: string, message?: string) {
  return NextResponse.json({ ok: false, error, ...(message ? { message } : {}) }, { status });
}

function answer<T extends Record<string, unknown>>(result: DayCloseOutcome<T>) {
  if (!result.ok) return refuse(result.status, result.error);
  return NextResponse.json(result);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return refuse(400, "bad-action");
  }

  const action = String(body.action || "");
  if (!(action in PERMISSION_BY_ACTION)) return refuse(400, "bad-action");
  const permission = PERMISSION_BY_ACTION[action];
  const requestedClinicId = typeof body.clinicId === "string" && body.clinicId ? body.clinicId : undefined;

  // Membership first, then the permission (or the Owner role); the clinic is the one on screen,
  // once the caller is proved to belong to it. A lapsed clinic may still read its status.
  const authz = permission
    ? await requireStaffPermission(request, requestedClinicId, permission, action === "status" ? { allowInactive: true } : undefined)
    : await requireStaffUser(request, requestedClinicId);
  if (!authz.ok) return authz.response;
  if (!permission && !isOwnerRole(authz.role)) return refuse(403, "owner-only", OWNER_ONLY_MESSAGE);

  let clinicId: string;
  try {
    clinicId = await resolveUserClinicId(authz.uid, requestedClinicId ?? null);
  } catch (e) {
    return refuse(403, e instanceof Error ? e.message : "No clinic for this account.");
  }
  const actor: DayCloseActor = { uid: authz.uid, name: authz.name, role: authz.role };

  if (action === "save-settings") {
    const saved = await saveCloseDaySettings({ clinicId, actor, enabled: body.enabled, closingTime: body.closingTime });
    if (saved.ok) {
      await writeHistory({
        clinicId, kind: "change", action: "update", area: "day_close_settings", collection: "settings",
        by: actorOf(authz), via: "finance/day-close:save-settings", source: "server",
        changes: [{ field: "enabled", from: null, to: !!saved.enabled }, { field: "closingTime", from: null, to: String(saved.closingTime ?? "") || null }],
      });
    }
    return answer(saved);
  }

  const settings = await readCloseDaySettings(clinicId);

  // The day the screen means: the money day while the switch is on, plain clinic today otherwise.
  const defaultDay = moneyTodayFor(settings);
  const sentDate = typeof body.date === "string" ? body.date.trim() : "";
  if (sentDate && !DATE_RE.test(sentDate)) return refuse(400, "bad-date");
  const date = sentDate || defaultDay;

  const branch = await assertBranchAllowed({ clinicId, uid: actor.uid, role: actor.role, branchId: body.branchId });
  if (!branch.ok) return branch.response;
  const branchId = branch.branchId;

  try {
    switch (action) {
      case "status": {
        const [closure, rows] = await Promise.all([readClosure(clinicId, date, branchId), readDayRows(clinicId, date, branchId, branch.branches)]);
        return NextResponse.json({
          ok: true,
          enabled: settings.enabled,
          closingTime: settings.closingTime,
          date,
          branchId,
          closure,
          summary: cashSummary(rows),
        });
      }
      case "close": {
        if (!settings.enabled) return refuse(409, "not-enabled");
        if (date > defaultDay) return refuse(400, "future-date");
        const closed = await closeDay({
            clinicId,
            date,
            branchId,
            branchName: branch.branch?.name ?? null,
            countedCash: body.countedCash,
            reason: body.reason,
            notes: body.notes,
            // The should-be the counter screen showed; another one now means "count again".
            expectedCash: body.expectedCash,
            branches: branch.branches,
            actor,
          });
        if (closed.ok) {
          await writeHistory({
            clinicId, kind: "change", action: "close", area: "day_close", collection: "day_closures", label: date,
            by: actorOf(authz), via: "finance/day-close:close", source: "server",
            changes: [
              { field: "expectedCash", from: null, to: closed.closure.expectedCash ?? null },
              { field: "countedCash", from: null, to: closed.closure.countedCash ?? null },
              { field: "difference", from: null, to: closed.closure.difference ?? null },
            ],
          });
        }
        return answer(closed);
      }
      case "reopen": {
        const reopened = await reopenDay({ clinicId, date, branchId, actor });
        if (reopened.ok) {
          await writeHistory({
            clinicId, kind: "change", action: "reopen", area: "day_close", collection: "day_closures", label: date,
            by: actorOf(authz), via: "finance/day-close:reopen", source: "server",
          });
        }
        return answer(reopened);
      }
      default:
        return refuse(400, "bad-action");
    }
  } catch (error) {
    console.error("day-close failed", error);
    return refuse(500, "server-error");
  }
}
