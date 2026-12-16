/**
 * Saving what Sara drafted: shared by the summary's Save (سجّل) and the card's Save (حفظ).
 *
 * One request per line, in order, through the same doors the patient's file uses:
 *   new      createProcedure, exactly as the procedure editor adds a NEW treatment. The server
 *            prices it from the list; a price said for this visit goes as the typed unit price
 *            (0 = free), a discount as a percentage (the server holds each person to their limit).
 *   finish / planned
 *            the "status" action on the stored note: it changes the state and nothing else, so the
 *            charge the note already carries stands and no second one is made. The note keeps its
 *            own dentist. One state change per note, however many lines landed on it.
 *            A note that was priced but never put on the account would lose its charge that way,
 *            so it goes through the full update with statusPayload (lib/chairPopup, the chair
 *            pop-up's tested path), with the note's OWN dentist: its charge is added once.
 *   already  nothing.
 * Every new line carries its request key, so the same line saved again (a correction after a Save
 * that stopped half way) is answered as a repeat, never charged twice.
 * A saved line is reported at once (`onLineSaved`), so the screen drops it and a second press never
 * saves it twice. Afterwards a new line that matches a plan job is linked to it; any other new line
 * gets the editor's usual "mark it in the plan?" question.
 */

import { getDoc } from "firebase/firestore";
import { getClinicDoc } from "@/lib/db-utils";
import { MoneyApiError, createProcedure, linkProcedureToPlan, setProcedureStatus, tellDiscountRequested, updateProcedure } from "@/lib/moneyApi";
import { statusPayload } from "@/lib/chairPopup";
import type { Note } from "@/components/clinical-notes/types";
import { askLinkToPlan } from "@/lib/planLinkAsk";
import { EMPTY_DISCOUNT, discountPayload } from "@/components/shared/DiscountEditor";
import type { PlanMatch } from "@/lib/planProgress";
import { teethForSave, type DraftAction } from "./treatmentDraft";

export type SaveLine = {
  key: string;
  action: DraftAction;
  /** The procedure name sent: the list's key name, or the words as typed. */
  name: string;
  /** How the line reads in the "saved" message. */
  shown: string;
  /** The tooth box ("16,17" or a free label). */
  tooth: string;
  note: string;
  ongoing: boolean;
  /** This visit's unit price; null = the list's. */
  unitCost: number | null;
  discountPercent: number;
  /** One of the clinic's discount reasons; the server refuses a discount without one. */
  discountReason: string;
  /** finish / planned: the stored note and the state it moves to. */
  noteId: string;
  nextStatus: "Completed" | "Ongoing" | "";
  /** finish / planned: priced but never on the account, so moving it must add its charge. */
  chargeNow: boolean;
  /** New lines: the key that makes a second save of the same line a repeat ("" = none). */
  requestKey: string;
  planMatch: PlanMatch | null;
};

const REQUEST_KEY = /^[A-Za-z0-9_-]{8,100}$/;

export type SaveResult = {
  /** How each saved line reads. */
  saved: string[];
  /** Why it stopped ("" when everything saved). The lines not saved are still on screen. */
  error: string;
};

export async function saveDraftLines(args: {
  patientId: string;
  date: string;
  /** null = a General treatment (no dentist). */
  doctorId: string | null;
  priceListId: string;
  patientListId: string;
  /** The branch the new charges belong to ("" = let the server decide, as the editor does). */
  branchId: string;
  isAr: boolean;
  lines: readonly SaveLine[];
  onLineSaved: (key: string) => void;
}): Promise<SaveResult> {
  const t = (ar: string, en: string) => (args.isAr ? ar : en);
  const saved: string[] = [];
  const created: Array<{ noteId: string; planMatch: PlanMatch | null }> = [];
  let error = "";
  let discountAsked = false;
  const moved = new Set<string>();
  try {
    for (const line of args.lines) {
      if (line.action === "already") {
        args.onLineSaved(line.key);
        continue;
      }
      if ((line.action === "finish" || line.action === "planned") && line.noteId && line.nextStatus) {
        // Several lines inside one note: the note moves once.
        if (!moved.has(line.noteId)) {
          await moveNote(args.patientId, line, args.doctorId || "");
          moved.add(line.noteId);
        }
        saved.push(`${line.shown} (${line.nextStatus === "Completed" ? t("اتعمل", "done") : t("شغال", "in progress")})`);
        args.onLineSaved(line.key);
        continue;
      }
      const { selectedTeeth, tooth } = teethForSave(line.tooth);
      const pct = line.discountPercent > 0 ? Math.min(100, line.discountPercent) : 0;
      // Built first and then sent, as the card always did: the patient's own list rides along
      // (the server reads it) though the shared type does not name it.
      const payload = {
        patientId: args.patientId,
        appointmentId: null,
        procedures: [line.name],
        selectedTeeth,
        tooth,
        unitCost: line.unitCost,
        pricingMode: null,
        doctorId: args.doctorId,
        status: line.ongoing ? ("Ongoing" as const) : ("Completed" as const),
        note: line.note.trim(),
        date: args.date,
        addToLedger: true,
        ...discountPayload({ ...EMPTY_DISCOUNT, priceListId: args.priceListId, ...(pct > 0 ? { mode: "percent" as const, value: pct, reason: line.discountReason } : {}) }),
        patientDefaultPriceListId: args.patientListId || null,
        ...(args.branchId ? { branchId: args.branchId } : {}),
        ...(REQUEST_KEY.test(line.requestKey) ? { requestKey: line.requestKey } : {}),
      };
      const result = await createProcedure(payload);
      if (result.discountRequested) discountAsked = true;
      // A repeat (the same save sent twice) wrote nothing new: no plan question for it.
      if (!result.repeat) created.push({ noteId: result.noteId, planMatch: line.planMatch });
      saved.push(line.shown);
      args.onLineSaved(line.key);
    }
  } catch (err) {
    error = err instanceof MoneyApiError ? err.message : t("ماتحفظش — جرّب تاني.", "Not saved — try again.");
  }
  if (discountAsked) tellDiscountRequested();
  if (created.length > 0) {
    // Never blocks or undoes the save: a link the server refuses falls back to the usual question.
    void (async () => {
      for (const c of created) {
        if (c.planMatch) {
          try {
            await linkProcedureToPlan(c.noteId, { planId: c.planMatch.planId, optionId: c.planMatch.optionId, lineId: c.planMatch.lineId });
            continue;
          } catch {
            /* asked below instead */
          }
        }
        await askLinkToPlan(args.patientId, c.noteId);
      }
    })();
  }
  return { saved, error };
}

/**
 * Move an open note on. Its charge already on the account: the status action, which touches the
 * state only. Priced but never billed: the full update from the note as stored (statusPayload),
 * under the note's own dentist, so the charge it always should have had is added once.
 */
async function moveNote(patientId: string, line: SaveLine, draftDoctorId: string): Promise<void> {
  const next = line.nextStatus as "Completed" | "Ongoing";
  if (!line.chargeNow) {
    await setProcedureStatus(line.noteId, next);
    return;
  }
  const snap = await getDoc(getClinicDoc("clinical_notes", line.noteId));
  if (!snap.exists()) throw new MoneyApiError("That treatment no longer exists. Refresh and try again.", 404);
  const note = { id: snap.id, ...(snap.data() as Record<string, unknown>) } as unknown as Note & { claimId?: string; doctorId?: string };
  // An insurance approval's note is billed by the approval's own path, which the status action takes.
  if (note.claimId) {
    await setProcedureStatus(line.noteId, next);
    return;
  }
  // An old note with no dentist id falls back to the draft's dentist, so the charge has an owner.
  await updateProcedure(line.noteId, { ...statusPayload(note, { staffId: String(note.doctorId || draftDoctorId || "") }, next), patientId });
}
