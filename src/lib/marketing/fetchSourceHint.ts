import { auth } from "@/lib/firebase";
import { currentClinicId } from "@/lib/db-utils";
import type { SourceFields } from "@/lib/marketing/patientSource";

/** Asks the server where this phone came from. Any failure gives `null`: the shortcut never blocks typing. */
export async function fetchSourceHint(phone: string): Promise<SourceFields | null> {
  try {
    const u = auth.currentUser;
    const clinicId = currentClinicId();
    if (!u || !clinicId || phone.trim().length < 7) return null;
    const token = await u.getIdToken();
    const qs = new URLSearchParams({ clinicId, phone });
    const res = await fetch(`/api/marketing/source-hint?${qs}`, { headers: { Authorization: `Bearer ${token}` } });
    const data = await res.json().catch(() => null);
    return res.ok && data?.ok && data.hint ? (data.hint as SourceFields) : null;
  } catch {
    return null;
  }
}
