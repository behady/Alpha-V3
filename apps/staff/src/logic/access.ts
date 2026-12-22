/**
 * Who may open the dentist app (or the desk app), and where they land.
 *
 * The ROLE is read from the user document's `clinicRoles` — the same field the website's server
 * judges every request by. The staff row only adds two things the user document does not hold:
 * "this owner or admin is also a dentist", and which bookings are this person's (`staffId`).
 */
import { isDentistStaff } from "@/lib/staffRoles";

export type Row = Record<string, unknown>;

/** The signed-in person's row on the clinic's Team list. */
export type StaffMe = { staffId: string; name: string; isDentist: boolean; commissionPct: number };

export type ClinicAccess = { clinicId: string; clinicName: string; role: string; staff: StaffMe | null };

/** The clinics a user document grants, with the role held in each. Nothing else on it grants one. */
export function clinicRolesOf(userDoc: Row | null | undefined): Array<{ clinicId: string; role: string }> {
  const roles = userDoc?.clinicRoles;
  if (!roles || typeof roles !== "object") return [];
  const out: Array<{ clinicId: string; role: string }> = [];
  for (const [clinicId, role] of Object.entries(roles as Record<string, unknown>)) {
    if (typeof role !== "string") continue;
    const r = role.trim();
    if (!r || r === "Patient") continue;
    out.push({ clinicId, role: r });
  }
  return out;
}

/** Dentists, and owners or admins marked "also a dentist" — and only once their Team row is linked. */
export function mayUseDentistApp(role: string, staff: StaffMe | null): boolean {
  if (!staff) return false;
  return isDentistStaff({ role, isDentist: staff.isDentist });
}

/** The two store apps built from this one project (src/variant.ts says which one is running). */
export type AppKind = "dentist" | "desk";

/**
 * The desk app is for reception (spec 2026-12-09 section 3: Receptionist and Admin). The owner may
 * open it too, so the person who runs the clinic can see what the desk sees. A Team row is not
 * needed: the desk's bookings are everyone's.
 *
 * Assistants came in with the Stock page (owner's ruling 2026-12-22): they keep the cupboard and
 * do the count. Inside, each person still sees only the pages their website permissions open
 * (logic/desk/pages.ts), so an assistant gets no Money and no Insurance.
 */
const DESK_ROLES = new Set(["Receptionist", "Assistant", "Admin", "Owner"]);

export function mayUseDeskApp(role: string): boolean {
  return DESK_ROLES.has(role);
}

export function mayUseApp(app: AppKind, role: string, staff: StaffMe | null): boolean {
  return app === "desk" ? mayUseDeskApp(role) : mayUseDentistApp(role, staff);
}

export type Gate =
  /** Not a dentist anywhere. `role` and `clinicName` (first clinic) are for the sentence on screen. */
  | { kind: "none"; role: string; clinicName: string }
  /** A Dentist whose login is not linked to a name on the Team page yet. */
  | { kind: "unlinked"; clinicName: string }
  | { kind: "enter"; clinicId: string }
  | { kind: "pick"; clinics: Array<{ clinicId: string; clinicName: string; last: boolean }> };

export function gateFor(access: ClinicAccess[], lastClinicId: string | null, app: AppKind = "dentist"): Gate {
  const allowed = access.filter((a) => mayUseApp(app, a.role, a.staff));
  if (allowed.length === 1) return { kind: "enter", clinicId: allowed[0].clinicId };
  if (allowed.length > 1) {
    const clinics = allowed
      .map((a) => ({ clinicId: a.clinicId, clinicName: a.clinicName, last: a.clinicId === lastClinicId }))
      .sort((x, y) => x.clinicName.localeCompare(y.clinicName));
    return { kind: "pick", clinics };
  }
  const unlinked = app === "dentist" ? access.find((a) => a.role === "Dentist" && !a.staff) : undefined;
  if (unlinked) return { kind: "unlinked", clinicName: unlinked.clinicName };
  const first = access[0];
  return { kind: "none", role: first?.role ?? "", clinicName: first?.clinicName ?? "" };
}
