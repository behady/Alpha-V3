"use client";

/**
 * "Log my work", talk first: Sara's short summary of what will be saved, with سجّل and تعديل.
 *
 * Every line here is written from the draft's DATA (treatmentDraft's draftBody), never by the
 * model, so a price on screen is the price the server will charge. Nothing is written before
 * سجّل; تعديل opens the editable card with the same values. A correction said in the chat
 * replaces this draft in place (the widget keeps one per conversation).
 */

import { useState } from "react";
import { Stethoscope, X } from "lucide-react";
import { useBranchForMoney } from "@/lib/useBranchForMoney";
import { useChairMode } from "@/lib/useChairMode";
import { draftBody, type TreatmentDraft } from "@/lib/sara/treatmentDraft";
import { saveDraftLines, type SaveLine } from "@/lib/sara/saveTreatmentDraft";
import ChoiceButtons from "@/components/ai/ChoiceButtons";

export default function TreatmentSummary({
  draft,
  isAr,
  onDone,
  onLineSaved,
  onEdit,
  onCancel,
  onChoose,
  busy = false,
}: {
  draft: TreatmentDraft;
  isAr: boolean;
  /** Everything saved: the line for the chat. The summary closes. (A failure stays here.) */
  onDone: (message: string) => void;
  /**
   * One line saved: the widget drops it from ITS draft at once, so the open draft sent with the next
   * message (a spoken correction) never carries it again.
   */
  onLineSaved: (lineId: string) => void;
  /** تعديل: the card, with only the lines not saved yet. */
  onEdit: (left: TreatmentDraft) => void;
  onCancel: () => void;
  /** A button under the question: sent as the person's own message (owner 2026-12-16). */
  onChoose?: (say: string) => void;
  /** A message is on its way: the buttons wait. */
  busy?: boolean;
}) {
  const { chair, staffId } = useChairMode();
  const { requireBranchForMoney, picker: branchPicker } = useBranchForMoney();
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const t = (ar: string, en: string) => (isAr ? ar : en);

  // The widget's draft already holds only the lines not saved yet.
  const left = draft;
  const savable = left.items.some((i) => i.action !== "already");
  // A dentist at the chair saves his own work, as in his own editor.
  const doctorId = left.doctorId || (chair ? staffId : "");
  // Only new work needs a dentist: finishing a note keeps the note's own.
  const ready = savable && !left.question && (!!doctorId || !left.items.some((i) => i.action === "new"));

  const save = async () => {
    if (saving || !ready) return;
    setProblem("");
    const lines: SaveLine[] = draft.items.map((i) => ({
        key: i.lineId,
        action: i.action,
        // The list's own key name, so the server finds the row whichever name was shown.
        name: i.serviceName || i.said,
        shown: [i.serviceLabel || i.said, i.tooth ? `(${i.tooth})` : ""].filter(Boolean).join(" "),
        tooth: i.tooth,
        note: i.note,
        ongoing: i.ongoing,
        // This visit's price when one was said (0 = free); otherwise the server prices from the list.
        unitCost: i.free ? 0 : i.priceSaid ? i.price : null,
        discountPercent: i.discountPercent,
        discountReason: i.discountReason,
        noteId: i.existing?.noteId ?? "",
        nextStatus: i.existing?.nextStatus ?? "",
        chargeNow: i.existing?.needsCharge === true,
        requestKey: i.requestKey,
        planMatch: i.planMatch,
      }));

    // A new charge under "All branches" is told where it belongs first, as in the editor.
    let branchId = "";
    if (lines.some((l) => l.action === "new")) {
      const picked = await requireBranchForMoney();
      if (picked === null) return;
      branchId = picked;
    }

    setSaving(true);
    const result = await saveDraftLines({
      patientId: draft.patientId,
      date: draft.date,
      doctorId: doctorId || null,
      priceListId: draft.priceListId,
      patientListId: draft.patientListId,
      branchId,
      isAr,
      lines,
      // Saved lines leave the summary, so a second press never saves them twice.
      onLineSaved,
    });
    setSaving(false);
    if (result.error) {
      const done = result.saved.length > 0 ? t(` اللي اتسجل: ${result.saved.join("، ")}.`, ` Saved already: ${result.saved.join(", ")}.`) : "";
      return setProblem(`${result.error}${done}`);
    }
    onDone(t(`✅ اتسجل لـ ${draft.patientName}: ${result.saved.join("، ")}.`, `✅ Saved for ${draft.patientName}: ${result.saved.join(", ")}.`));
  };

  return (
    <div className="w-full max-w-[92%] bg-surface border border-teal-200 rounded-2xl rounded-tl-sm shadow-sm">
      <div className="px-4 pt-3 pb-1 flex items-start gap-2">
        <Stethoscope size={13} className="text-teal-700 shrink-0 mt-1" />
        <div className="flex-1">
          {/* The patient inside the box too: the line above can scroll away. */}
          <p className="text-[13px] font-black text-ink-body">{draft.patientName}</p>
          {/* One line per treatment. The name and tooth sit in their own <bdi>, so an English name
              ("Zirconia Crown 36") keeps its order inside an Arabic line instead of swapping with the price. */}
          <div className="text-[13px] leading-relaxed text-ink-body" dir={isAr ? "rtl" : "ltr"}>
            {draftBody(left, isAr).split("\n").map((line, i) => {
              const cut = line.indexOf(" — ");
              if (!line.startsWith("• ") || cut < 0) return <p key={i}>{line}</p>;
              return (
                <p key={i}>
                  {"• "}<bdi>{line.slice(2, cut)}</bdi>{line.slice(cut)}
                </p>
              );
            })}
          </div>
        </div>
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          title={t("إلغاء", "Cancel")}
          className="p-1 text-slate-400 hover:text-rose-600 disabled:opacity-40"
        >
          <X size={14} />
        </button>
      </div>
      <div className="px-4 pb-3 pt-1 space-y-2">
        {onChoose && <ChoiceButtons choices={draft.question ? draft.choices : []} disabled={busy || saving} onChoose={onChoose} />}
        {problem && <p className="text-[12px] font-bold text-rose-600">{problem}</p>}
        <div className="flex gap-2">
          {savable && (
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving || !ready}
              className="flex-1 bg-ink-slab disabled:opacity-40 text-white px-3 py-2 rounded-xl font-black text-[13px] transition-all active:scale-[0.98]"
            >
              {saving ? t("بيتسجل…", "Saving…") : t("سجّل", "Save")}
            </button>
          )}
          <button
            type="button"
            onClick={() => onEdit(left)}
            disabled={saving}
            className="flex-1 bg-surface hover:bg-surface-subtle disabled:opacity-50 text-slate-700 border border-line px-3 py-2 rounded-xl font-black text-[13px] transition-all active:scale-[0.98]"
          >
            {t("تعديل", "Edit")}
          </button>
        </div>
      </div>
      {branchPicker}
    </div>
  );
}
