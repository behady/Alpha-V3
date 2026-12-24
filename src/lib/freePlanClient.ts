import { doc, getCountFromServer, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { getClinicCollection, getGlobalClinicId } from "@/lib/db-utils";
import { canAddPatient, freeRefusalText, isFreePlan } from "@/lib/freePlan";
import type { Clinic } from "@/types/saas";

const PATIENTS_FULL = "plan-patients-full";

/**
 * Stops the browser's own new-patient saves at the Free plan's hundred. The count is only asked
 * for on Free, so no other clinic pays a read for it.
 */
export async function assertRoomForPatient(): Promise<void> {
  const clinic = (await getDoc(doc(db, "clinics", getGlobalClinicId()))).data() as Clinic | undefined;
  if (!isFreePlan(clinic)) return;
  const patients = await getCountFromServer(getClinicCollection("patients"));
  if (!canAddPatient(clinic, patients.data().count)) throw new Error(PATIENTS_FULL);
}

/** The Free plan's sentence when that is what stopped a save, else the screen's own message. */
export function saveErrorText(error: unknown, isAr: boolean, fallback: string): string {
  return (error instanceof Error && freeRefusalText(error.message, isAr)) || fallback;
}
