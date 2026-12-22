import { onAuthStateChanged } from "firebase/auth";
import { onSnapshot, orderBy, query } from "firebase/firestore";
import { getClinicCollection, getGlobalClinicId } from "@/lib/db-utils";
import { auth } from "@/lib/firebase";
import { createSharedList } from "@/lib/sharedList";

/**
 * The clinic's whole patient list, by name, for the pickers and the patient search.
 *
 * One live copy per open app, kept in memory only: clinic computers are shared, so patients must
 * not be left on the disk. Never a slice: a cap here hides every patient past it.
 * The rows are shared between screens, so never change one in place.
 */
export type PatientRow = { id: string } & Record<string, unknown>;

const list = createSharedList<PatientRow>({
  idleMs: 30 * 60_000,
  loadTimeoutMs: 30_000,
  open: (_clinicId, next, fail) => {
    let rows: PatientRow[] | null = null;
    let complete = false;
    return onSnapshot(
      query(getClinicCollection("patients"), orderBy("name")),
      // Asked for so the moment the server confirms the whole list is reported even when no row changed.
      { includeMetadataChanges: true },
      (snap) => {
        const justCompleted = !complete && !snap.metadata.fromCache;
        if (justCompleted) complete = true;
        if (!rows || snap.docChanges().length > 0) rows = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
        else if (!justCompleted) return;
        next(rows, complete);
      },
      (error) => {
        console.error("Patient list failed:", error);
        fail(error);
      },
    );
  },
});

let watchingAuth = false;
let uid: string | null = null;
/** Whoever signs in next on this computer starts with nothing of the last person's. */
function forgetOnUserChange() {
  if (watchingAuth) return;
  watchingAuth = true;
  uid = auth.currentUser?.uid ?? null;
  onAuthStateChanged(auth, (user) => {
    const next = user?.uid ?? null;
    if (next !== uid) list.forget();
    uid = next;
  });
}

export function watchPatients(onRows: (rows: PatientRow[]) => void): () => void {
  forgetOnUserChange();
  return list.watch(getGlobalClinicId(), onRows);
}

export function loadPatients(): Promise<PatientRow[]> {
  forgetOnUserChange();
  return list.load(getGlobalClinicId());
}
