"use client";

import { Check, Hash, Loader2, RotateCcw, Save } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useSettingsText } from "@/lib/useSettingsText";
import { readToothNumbering, teethLabel, type ToothNumbering } from "@/lib/toothNumbering";

/** A few teeth from each quarter, so the example shows what changes on screen. */
const EXAMPLE = [16, 21, 38, 45, 55];

/**
 * International (16) or Palmer (UR6), for the whole clinic.
 *
 * Display only. `toothNumbering` on clinic_info is read by useToothNumbering() and changes the
 * labels on the chart, the treatments, the booking pop-up and the dentist's home screen. Nothing
 * stored changes, so the switch can be flipped back at any time; insurer sheets, the x-ray reading
 * and anything sent to a patient stay International.
 */
export default function TeethNumberingSettings({
  clinicData,
  setClinicData,
  handleSaveClinic,
  isDirty,
  discard,
  saving,
  canEdit,
}: {
  clinicData: Record<string, unknown>;
  setClinicData: React.Dispatch<React.SetStateAction<Record<string, unknown>>>;
  handleSaveClinic: (e?: { preventDefault?: () => void }) => void | Promise<void>;
  isDirty?: boolean;
  discard?: () => void;
  saving?: boolean;
  canEdit: boolean;
}) {
  const { isRTL } = useLanguage();
  const txt = useSettingsText("teeth");
  const current = readToothNumbering(clinicData.toothNumbering);

  const options: Array<{ value: ToothNumbering; label: string; hint: string }> = [
    { value: "fdi", label: txt.fdi, hint: txt.fdiHint },
    { value: "palmer", label: txt.palmer, hint: txt.palmerHint },
  ];

  const pick = (value: ToothNumbering) => {
    if (!canEdit) return;
    setClinicData((prev) => ({ ...prev, toothNumbering: value }));
  };

  return (
    <div className="w-full space-y-8 pb-4" dir={isRTL ? "rtl" : "ltr"}>
      <div className="rounded-[1.75rem] bg-ink-slab px-6 py-6 text-white shadow-lg shadow-ink-slab/15 sm:px-8">
        <div className="min-w-0 space-y-2">
          <p className="flex items-center gap-2 font-display text-[10px] font-black uppercase tracking-[0.22em] text-white/45">
            <Hash size={12} />
            {txt.title}
          </p>
          <p className="max-w-xl font-display text-[15px] font-bold leading-relaxed text-white sm:text-base">
            {txt.railNote}
          </p>
        </div>
      </div>

      <section>
        <h3 className="mb-3 px-1 font-display text-[11px] font-black uppercase tracking-[0.18em] text-ink-muted">
          {txt.choiceTitle}
        </h3>
        <div role="radiogroup" aria-label={txt.choiceTitle} className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
          {options.map((option) => {
            const on = current === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={!canEdit}
                onClick={() => pick(option.value)}
                className="flex w-full items-center justify-between gap-6 px-4 py-3 text-start transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:hover:bg-surface"
              >
                <span className="min-w-0">
                  <span className="block text-[15px] font-medium text-ink">
                    <bdi>{option.label}</bdi>
                  </span>
                  <span className="mt-0.5 block text-[12px] font-medium leading-relaxed text-ink-muted">{option.hint}</span>
                  {/* The same five teeth in this system, so the choice is seen, not described. */}
                  <bdi dir="ltr" className="mt-1.5 block font-figure text-[13px] font-bold tabular-nums text-ink-body">
                    {teethLabel(EXAMPLE, option.value)}
                  </bdi>
                </span>
                <span
                  aria-hidden="true"
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${
                    on ? "border-ink-slab bg-ink-slab text-white" : "border-line-strong bg-surface"
                  }`}
                >
                  {on && <Check size={14} strokeWidth={3} />}
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-3 px-1 text-[12px] font-medium leading-relaxed text-ink-muted">{txt.insurersNote}</p>
      </section>

      {isDirty && (
        <div className="sticky bottom-4 z-20 flex flex-wrap items-center max-lg:bottom-24 justify-between gap-3 rounded-2xl border border-white/10 bg-ink-slab px-4 py-3 shadow-2xl">
          <span className="text-xs font-bold text-white/70">{txt.unsaved}</span>
          <span className="flex items-center gap-2">
            {discard && (
              <button
                type="button"
                onClick={discard}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold text-white/60 transition hover:text-white disabled:opacity-50"
              >
                <RotateCcw size={14} /> {txt.discard}
              </button>
            )}
            <button
              type="button"
              onClick={(e) => void handleSaveClinic(e)}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-bold text-ink-on-accent transition hover:bg-accent-strong disabled:opacity-50"
            >
              {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
              {txt.save}
            </button>
          </span>
        </div>
      )}
    </div>
  );
}
