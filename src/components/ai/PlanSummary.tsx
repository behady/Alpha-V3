"use client";

/**
 * Sara's treatment-plan summary (owner 2026-12-16): each option, its treatments, total and visits,
 * then [احفظها مسودة] [احفظها وفعّلها] [افتحها في الخطة].
 *
 * Every line is written from the draft's DATA (planDraft's planBody), never by the model. Saving
 * writes ONE treatment_plans document exactly as the Plan tab creates one (planWritePayload, the
 * same rules and permission). A plan charges nothing: charging stays on the Plan tab's Start and
 * the desk's booking.
 */

import { useState } from "react";
import { addDoc, serverTimestamp } from "firebase/firestore";
import { ClipboardList, X } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { getClinicCollection } from "@/lib/db-utils";
import { logActivity } from "@/lib/logger";
import { hasUndefined, planWritePayload, type PlanStatusV2 } from "@/lib/plansV2";
import { planBody, planFromDraft, planReady, type PlanDraft } from "@/lib/sara/planDraft";
import ChoiceButtons from "@/components/ai/ChoiceButtons";

export default function PlanSummary({
  draft,
  onDone,
  onCancel,
  onChoose,
  onOpenPlanTab,
  busy,
}: {
  draft: PlanDraft;
  /** Saved: the line for the chat. The summary closes. */
  onDone: (message: string) => void;
  onCancel: () => void;
  /** A button under the question: sent as the person's own message. */
  onChoose: (say: string) => void;
  /** After «open it on the Plan tab»: the widget closes and goes to the file's Plan tab. */
  onOpenPlanTab: (url: string) => void;
  /** A message is on its way: the buttons wait. */
  busy: boolean;
}) {
  const { user } = useAuth();
  const isAr = draft.isAr;
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const ready = planReady(draft);

  const save = async (status: PlanStatusV2, open = false) => {
    if (saving || !ready) return;
    setProblem("");
    const plan = planFromDraft(draft, status);
    const fields = planWritePayload(plan);
    if (hasUndefined(fields)) return setProblem(t("في خانة فاضية غلط — مقدرناش نحفظ", "Something in the plan is blank — not saved"));
    setSaving(true);
    try {
      await addDoc(getClinicCollection("treatment_plans"), {
        ...fields,
        patientId: draft.patientId,
        patientName: draft.patientName,
        source: "ai",
        doctorName: plan.dentistName || user?.name || "",
        createdBy: user?.uid || "",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await logActivity({ uid: user?.uid, name: user?.name, role: user?.role }, "Treatment Plan Created", `Sara: treatment plan "${plan.title}" for ${draft.patientName}`);
    } catch (e) {
      console.error(e);
      setSaving(false);
      return setProblem(t("فشل حفظ الخطة. جرّب تاني.", "Could not save the plan. Try again."));
    }
    setSaving(false);
    const state = status === "active" ? t("مفعّلة", "active") : t("مسودة", "a draft");
    onDone(t(`✅ اتحفظت خطة ${draft.patientName} (${state}). تلاقيها في تاب خطة العلاج.`, `✅ Saved ${draft.patientName}'s plan (${state}). It is on the Treatment Plan tab.`));
    // The Plan tab opens the newest plan by itself: this one.
    if (open) onOpenPlanTab(`/patients/${encodeURIComponent(draft.patientId)}?tab=plan`);
  };

  const lines = planBody(draft, isAr).split("\n");
  return (
    <div className="w-full max-w-[92%] bg-surface border border-teal-200 rounded-2xl rounded-tl-sm shadow-sm">
      <div className="px-4 pt-3 pb-1 flex items-start gap-2">
        <ClipboardList size={13} className="text-teal-700 shrink-0 mt-1" />
        <div className="flex-1">
          <p className="text-[13px] font-black text-ink-body">{draft.patientName}</p>
          <div className="text-[13px] leading-relaxed text-ink-body" dir={isAr ? "rtl" : "ltr"}>
            {lines.map((line, i) => {
              // An option's title line («اختيار A: زراعة») stands out; the name and tooth sit in <bdi>.
              if (/^(اختيار|Option) [A-Z]/.test(line)) return <p key={i} className="font-black mt-1.5">{line}</p>;
              const cut = line.indexOf(" — ");
              if (!line.startsWith("• ") || cut < 0) return <p key={i} className={i === lines.length - 1 ? "mt-1" : "text-[12px] text-slate-500"}>{line}</p>;
              return (
                <p key={i}>
                  {"• "}<bdi>{line.slice(2, cut)}</bdi>{line.slice(cut)}
                </p>
              );
            })}
          </div>
        </div>
        <button type="button" onClick={onCancel} disabled={saving} title={t("إلغاء", "Cancel")} className="p-1 text-slate-400 hover:text-rose-600 disabled:opacity-40">
          <X size={14} />
        </button>
      </div>
      <div className="px-4 pb-3 pt-1 space-y-2">
        <ChoiceButtons choices={draft.question ? draft.choices : []} disabled={busy || saving} onChoose={onChoose} />
        {problem && <p className="text-[12px] font-bold text-rose-600">{problem}</p>}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void save("draft")}
            disabled={saving || !ready}
            className="flex-1 bg-surface hover:bg-surface-subtle disabled:opacity-40 text-slate-700 border border-line px-3 py-2 rounded-xl font-black text-[13px] transition-all active:scale-[0.98]"
          >
            {t("احفظها مسودة", "Save as draft")}
          </button>
          <button
            type="button"
            onClick={() => void save("active")}
            disabled={saving || !ready}
            className="flex-1 bg-ink-slab disabled:opacity-40 text-white px-3 py-2 rounded-xl font-black text-[13px] transition-all active:scale-[0.98]"
          >
            {saving ? t("بيتحفظ…", "Saving…") : t("احفظها وفعّلها", "Save as active")}
          </button>
        </div>
        <button
          type="button"
          onClick={() => void save("draft", true)}
          disabled={saving || !ready}
          className="w-full text-[12px] font-bold text-teal-700 hover:underline disabled:opacity-40"
        >
          {t("احفظها مسودة وافتحها في تاب الخطة", "Save as draft and open it on the Plan tab")}
        </button>
      </div>
    </div>
  );
}
