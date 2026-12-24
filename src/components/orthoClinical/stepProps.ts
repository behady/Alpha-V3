import type { OrthoCasePatch, OrthoClinicalCase, OrthoStep } from "@/lib/orthoClinical/types";

/** What the case page hands every step. The page owns the case and the saving; a step only asks. */
export type OrthoStepProps = {
  ar: boolean;
  clinicId: string;
  orthoCase: OrthoClinicalCase;
  /** False for someone who may look but not change (no clinical.edit, read-only clinic, case marked done). */
  canEdit: boolean;
  /** Replace the page's copy with a case a route just answered (trace, set-ceph-image). */
  onCase: (next: OrthoClinicalCase) => void;
  /**
   * Save a change now. Never throws: on failure it shows the toast itself and resolves null.
   * Resolves the saved case on success.
   */
  save: (patch: OrthoCasePatch) => Promise<OrthoClinicalCase | null>;
  goTo: (step: OrthoStep) => void;
};
