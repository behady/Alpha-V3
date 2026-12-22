import type { User } from "firebase/auth";

/** Does this token already name exactly these clinics? */
export function claimsMatch(tokenClinics: unknown, clinicIds: string[]): boolean {
  if (!Array.isArray(tokenClinics)) return false;
  const held = new Set(tokenClinics);
  return held.size === clinicIds.length && clinicIds.every((id) => held.has(id));
}

/**
 * Fetch a fresh sign-in token when the person's clinics have changed.
 *
 * Photo uploads are allowed by the clinic list inside the token, and a token lives for an hour.
 * Without this, somebody who has just opened or joined a clinic could not upload its logo until
 * the old token ran out. The server stamps the list a moment after the change, hence the waits.
 */
export async function refreshClinicClaims(user: User, clinicIds: string[], stillCurrent: () => boolean): Promise<void> {
  try {
    if (claimsMatch((await user.getIdTokenResult()).claims.clinics, clinicIds)) return;
    for (const wait of [0, 3_000, 10_000, 30_000]) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      if (!stillCurrent()) return;
      if (claimsMatch((await user.getIdTokenResult(true)).claims.clinics, clinicIds)) return;
    }
  } catch (e) {
    // Offline or signed out meanwhile. The hourly refresh still brings the list.
    console.warn("Could not refresh the clinic list in the sign-in token", e);
  }
}
