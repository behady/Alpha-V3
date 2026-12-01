/**
 * Who already holds this approval's card?
 *
 * Saving an approval as a "new patient" when a patient file already carries the same card made a
 * second file for the same person. DENT INN, 18 Oct 2026: thirty NextCare papers were uploaded
 * together and read before any was saved, so every card said "new patient"; three people had two
 * papers in the batch and got two files each. The save route now asks this question at the moment
 * of saving, and the desk confirms: the same person (save to that file) or a different one.
 *
 * The rule is the matcher's (lib/insurance/matchPatient.ts): a NextCare or AXA card belongs to one
 * person; a MetLife certificate covers a family, so only the same dependent code is the same person.
 * Pure; no I/O.
 */

import { readInsurance } from "../patientInsurance";
import { cardIdentifiesPatient } from "./formats";
import type { InsurerFormat } from "../payers";

export type CardHolder = { id: string; insurance?: unknown };

/** The ids of the patients this paper's card already belongs to. Empty: nobody, or no card on the paper. */
export function cardOwnerIds(
  payerId: string,
  format: InsurerFormat,
  paper: { certificateNumber?: string; dependentCode?: string },
  patients: readonly CardHolder[],
): string[] {
  const card = String(paper.certificateNumber ?? "").trim();
  if (!card) return [];
  const dependent = String(paper.dependentCode ?? "").trim();
  const personal = cardIdentifiesPatient(format);
  const out: string[] = [];
  for (const p of patients) {
    const held = readInsurance({ insurance: p.insurance })[payerId];
    if (!held || held.certificateNumber !== card) continue;
    // A MetLife family member holds the same certificate under another dependent code: not this person.
    if (!personal && dependent && held.dependentCode && held.dependentCode !== dependent) continue;
    out.push(p.id);
  }
  return out;
}
