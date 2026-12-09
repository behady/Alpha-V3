// Ortho money: one patient's ortho cases read on the server, for the answers that show ortho
// beside the normal account (WhatsApp bot dossier, Sara's patient file, the AI assistant, the
// dentist app's Money data). Server only.
//
// The `ortho_plans` read happens ONLY when the clinic has the `orthoPlans` add-on on (every live
// clinic has it off): see `orthoCasesWhenOn`.
import { adminClinicCollection } from "@/lib/adminClinicDb";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { orthoCaseFromDoc } from "./caseDoc";
import { orthoCasesWhenOn, type OrthoCaseSource } from "./patientSummary";
import type { OrthoCase } from "./types";

export const ORTHO_PLANS_COLLECTION = "ortho_plans";

/** Reads this patient's ortho cases. No switch check: use `patientOrthoCases` unless already checked. */
export async function readPatientOrthoCases(clinicId: string, patientId: string): Promise<OrthoCase[]> {
  if (!patientId) return [];
  const snap = await adminClinicCollection(clinicId, ORTHO_PLANS_COLLECTION).where("patientId", "==", patientId).limit(20).get();
  return snap.docs.map((d) => orthoCaseFromDoc(d.id, (d.data() || {}) as Record<string, unknown>));
}

/** The default source: the clinic's switch (or the caller's already-known answer), then the read. */
export function serverOrthoSource(clinicId: string, patientId: string, featureOn?: boolean): OrthoCaseSource {
  return {
    featureOn: () => (typeof featureOn === "boolean" ? featureOn : clinicHasFeature(clinicId, "orthoPlans")),
    readCases: () => readPatientOrthoCases(clinicId, patientId),
  };
}

/** This patient's ortho cases when the clinic has ortho on; [] (and no read) when it is off. */
export function patientOrthoCases(clinicId: string, patientId: string, featureOn?: boolean): Promise<OrthoCase[]> {
  return orthoCasesWhenOn(serverOrthoSource(clinicId, patientId, featureOn));
}
