"use client";

/**
 * The tooth chart on top of the Plan tab: done work from the clinical notes (solid), work under way
 * (moving) and the plan's planned lines (dashed), drawn by AnimatedTeeth — the animated chart the
 * owner approved in the prototype. Tapping a tooth filters the sheet and starts a new line on it
 * (builderState.tapTooth). Teeth are labelled the clinic's way (FDI or Palmer).
 *
 * The whole arch fits the card at every width, a phone included, so nothing scrolls sideways.
 */

import AnimatedTeeth from "./AnimatedTeeth";
import type { ToothTreatment } from "@/lib/toothTreatments";
import type { Lang } from "@/lib/plansV2";

export default function PlanChart({
  treatments,
  picked,
  onTap,
  hint,
  hintStrong,
  mouthChips,
  lang,
}: {
  treatments: Record<string, ToothTreatment[]>;
  picked: number[];
  onTap: (tooth: number) => void;
  hint: string;
  hintStrong: boolean;
  mouthChips: string[];
  lang: Lang;
}) {
  const ar = lang === "ar";
  return (
    <div className="relative z-[45] flex min-w-0 flex-col gap-2 rounded-2xl border border-line bg-surface p-2.5 sm:p-4" data-tour="plan-v2-chart">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="text-[11px] font-bold uppercase tracking-widest text-ink-muted">{ar ? "الأسنان" : "Teeth"}</span>
        <span className={`text-[12.5px] ${hintStrong ? "font-semibold text-accent-ink" : "font-medium text-ink-muted"}`}>{hint}</span>
        <span className="flex-1" />
        <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-ink-body">
          <span className="h-2 w-2 rounded-full bg-ink" aria-hidden /> {ar ? "اتعمل" : "Done"}
        </span>
        <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-ink-body">
          <span className="h-2 w-2 rounded-full bg-info" aria-hidden /> {ar ? "جاري · بيتحرك" : "Ongoing · moves"}
        </span>
        <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-ink-body">
          <span className="h-2.5 w-2.5 rounded-[3px] border-[1.5px] border-dashed border-ink-muted" aria-hidden /> {ar ? "في الخطة" : "Planned"}
        </span>
      </div>
      <AnimatedTeeth treatments={treatments} picked={picked} onTap={onTap} lang={lang} />
      <div className="flex min-h-[26px] flex-wrap items-center gap-1.5">
        <span className="text-[11.5px] font-medium text-ink-muted">{ar ? "الفم كله:" : "Whole mouth:"}</span>
        {mouthChips.length ? (
          mouthChips.map((c, i) => (
            <span key={i} className="rounded-full border border-dashed border-line-strong bg-surface-subtle px-2.5 py-0.5 text-[12px] font-semibold text-ink-body">
              {c}
            </span>
          ))
        ) : (
          <span className="text-[12px] font-medium text-ink-faint">{ar ? "مفيش" : "Nothing"}</span>
        )}
      </div>
    </div>
  );
}
