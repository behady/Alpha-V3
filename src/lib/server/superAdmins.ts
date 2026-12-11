/**
 * The platform superadmins this server instance has seen sign a request, by uid. Filled by
 * requireStaffUser as it proves who is calling; read by the clinic history so a row written for
 * a superadmin working inside a clinic says "superadmin", whichever route built the actor (most
 * build it from the clinic role, which resolves a superadmin to "Admin").
 */
const seen = new Set<string>();

export function noteSuperAdmin(uid: string, isSuperAdmin: boolean): void {
  if (!uid) return;
  if (isSuperAdmin) seen.add(uid);
  else seen.delete(uid);
}

export function isKnownSuperAdmin(uid: string | null | undefined): boolean {
  return !!uid && seen.has(uid);
}
