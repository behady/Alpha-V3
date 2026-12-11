"use client";

/**
 * The tooth chart on top of the Plan tab: done work from the clinical notes (solid, as on every
 * chart) and the plan's planned lines (dashed). Tapping a tooth filters the sheet and starts a new
 * line on it (builderState.tapTooth). Teeth are labelled the clinic's way (TeethChart does that).
 */

import { useEffect, useRef } from "react";
import TeethChart from "@/components/TeethChart";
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
  // On a phone the chart scrolls sideways (the teeth must stay big enough to tap). Open it on the
  // midline, so both front teeth and the "Upper jaw" title are in view, not the patient's right end.
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Two frames: the chart sizes its teeth to the room it measured first.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const sc = boxRef.current?.querySelector<HTMLElement>(".overflow-x-auto");
        if (sc && sc.scrollWidth > sc.clientWidth) sc.scrollLeft = (sc.scrollWidth - sc.clientWidth) / 2;
      });
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div ref={boxRef} className="relative z-[45] flex min-w-0 flex-col gap-2 rounded-2xl border border-line bg-surface p-4" data-tour="plan-v2-chart">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="text-[11px] font-bold uppercase tracking-widest text-ink-muted">{ar ? "الأسنان" : "Teeth"}</span>
        <span className={`text-[12.5px] ${hintStrong ? "font-semibold text-accent-ink" : "font-medium text-ink-muted"}`}>{hint}</span>
        <span className="flex-1" />
        <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-ink-body">
          <span className="h-2 w-2 rounded-full bg-ink" aria-hidden /> {ar ? "اتعمل" : "Done"}
        </span>
        <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-ink-body">
          <span className="h-2.5 w-2.5 rounded-[3px] border-[1.5px] border-dashed border-ink-muted" aria-hidden /> {ar ? "في الخطة" : "Planned"}
        </span>
      </div>
      <TeethChart selectionMode selectedTeeth={picked} onToggleTooth={onTap} treatments={treatments} dense />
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
