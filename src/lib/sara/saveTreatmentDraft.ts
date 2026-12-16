/**
 * Saving what Sara drafted: shared by the summary's Save (سجّل) and the card's Save (حفظ).
 *
 * One request per line, in order, through the same doors the patient's file uses:
 *   new      createProcedure, exactly as the procedure editor adds a NEW treatment. The server
 *            prices it from the list; a price said for this visit goes as the typed unit price
 *            (0 = free), a discount as a percentage (the server holds each person to their limit).
 *   finish / planned
 *            the "status" action on the stored note: it changes the state and nothing else, so the
 *            charge the note already carries stands and no second one is made. (A full update with
 *            name + status would re-price it; see statusPayload in lib/chairPopup.) The note keeps
 *            its own dentist.
 *   already  nothing.
 * A saved line is reported at once (`onLineSaved`), so the screen drops it and a second press never
 * saves it twice. Afterwards a new line that matches a plan job is linked to it; any other new line
 * gets the editor's usual "mark it in the plan?" question.
 */

import { MoneyApiError, createProcedure, linkProcedureToPlan, setProcedureStatus, tellDiscountRequested } from "@/lib/moneyApi";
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
  planMatch: PlanMatch | null;
};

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
  try {
    for (const line of args.lines) {
      if (line.action === "already") {
        args.onLineSaved(line.key);
        continue;
      }
      if ((line.action === "finish" || line.action === "planned") && line.noteId && line.nextStatus) {
        await setProcedureStatus(line.noteId, line.nextStatus);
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
