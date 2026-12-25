"use client";

/**
 * The four steps of an ortho clinical case, as one row the dentist can tap in any order.
 *
 * Nothing is locked: the owner wants a step skipped now and filled later, so the bar only SHOWS
 * what is filled, it never decides where the dentist may go. On a phone it is one thin row that
 * stays under the thumb while the step scrolls; from `lg` up it is a roomier row with a word
 * under each name.
 *
 * On a phone the number sits ABOVE the name, not beside it. Beside it, a quarter of a 360px screen
 * left the name 59px and "Diagnosis" (66px in the app's font) was cut to "Diagno…". Stacked, the
 * name has the whole 79px and the row is no taller, because the button is 44px high anyway.
 */

import { Check, CloudOff, Loader2 } from "lucide-react";
import type { OrthoClinicalCase, OrthoStep } from "@/lib/orthoClinical/types";

export type OrthoStepMark = "empty" | "skipped" | "filled";
export type OrthoSaveState = "idle" | "saving" | "saved" | "failed";

/** The steps in their natural order. "Ceph" stays English in Arabic: it is the word dentists use. */
export const ORTHO_STEPS: ReadonlyArray<{ step: OrthoStep; en: string; ar: string }> = [
  { step: 1, en: "Ceph", ar: "Ceph" },
  { step: 2, en: "Photos", ar: "الصور" },
  { step: 3, en: "Diagnosis", ar: "التشخيص" },
  { step: 4, en: "Plan", ar: "الخطة" },
];

const hasWords = (note: OrthoClinicalCase["diagnosis"] | undefined): boolean =>
  !!note && (note.sections || []).some((s) => (s.body || "").trim() !== "");

/**
 * What is filled in a case, step by step. The Ortho tab's card and this bar both read it, so the
 * two can never disagree about a case.
 *
 * A film with no points yet still counts as empty: the step's job is the tracing, not the upload.
 * "Skipped" only shows while there is no film, so adding one later quietly clears it.
 */
export function orthoStepMarks(c: OrthoClinicalCase): Record<OrthoStep, OrthoStepMark> {
  const ceph = c.ceph;
  const traced = !!ceph?.image && Object.keys(ceph.landmarks || {}).length > 0;
  return {
    1: traced ? "filled" : ceph?.skipped && !ceph.image ? "skipped" : "empty",
    2: (c.photos || []).length > 0 ? "filled" : "empty",
    3: hasWords(c.diagnosis) ? "filled" : "empty",
    4: hasWords(c.plan) ? "filled" : "empty",
  };
}

export function orthoMarkWord(mark: OrthoStepMark, ar: boolean): string {
  if (mark === "filled") return ar ? "تمام" : "Done";
  if (mark === "skipped") return ar ? "اتأجّل" : "Skipped";
  return ar ? "لسه" : "Not yet";
}

/** The small round mark before a step's name: a tick when filled, else its number (dashed = skipped). */
export function StepMarkDot({ mark, n, onAccent = false, large = false }: { mark: OrthoStepMark; n: number; onAccent?: boolean; large?: boolean }) {
  const size = large ? "size-6 text-[12px]" : "size-4 text-[9px] md:text-[10px] lg:size-7 lg:text-[13px]";
  const base = `grid shrink-0 place-items-center rounded-full font-figure font-black leading-none ${size}`;
  if (mark === "filled") {
    return (
      <span aria-hidden className={`${base} text-white ${onAccent ? "bg-ink-slab" : "bg-ortho"}`}>
        <Check className={large ? "size-3.5" : "size-2.5 lg:size-4"} strokeWidth={3.5} />
      </span>
    );
  }
  const edge = onAccent ? "border-ink-on-accent/50 text-ink-on-accent" : "border-line-strong text-ink-muted";
  return (
    <span aria-hidden className={`${base} border ${mark === "skipped" ? "border-dashed" : ""} ${edge}`}>
      {n}
    </span>
  );
}

export default function StepBar({
  ar,
  current,
  marks,
  onStep,
  saveState,
  onRetry,
}: {
  ar: boolean;
  current: OrthoStep;
  marks: Record<OrthoStep, OrthoStepMark>;
  onStep: (step: OrthoStep) => void;
  saveState: OrthoSaveState;
  /** Sends again what the network dropped. */
  onRetry: () => void;
}) {
  const chip =
    "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-surface px-3 py-1 text-[12px] font-bold text-ink-body shadow-sm lg:border-transparent lg:px-0 lg:shadow-none";

  return (
    <nav
      aria-label={ar ? "خطوات الحالة" : "Case steps"}
      className="z-20 border-b border-line bg-surface max-lg:sticky max-lg:top-0 lg:relative lg:border-b-0 lg:bg-transparent lg:px-8 lg:pt-6"
    >
      <div className="mx-auto flex max-w-[1400px] items-center gap-2 px-2 py-1 lg:rounded-2xl lg:border lg:border-line lg:bg-surface lg:p-2">
        <ol className="grid min-w-0 flex-1 grid-cols-4 gap-1 lg:gap-2">
          {ORTHO_STEPS.map(({ step, en, ar: arLabel }) => {
            const active = step === current;
            const mark = marks[step];
            const label = ar ? arLabel : en;
            const word = orthoMarkWord(mark, ar);
            return (
              <li key={step} className="min-w-0">
                <button
                  type="button"
                  onClick={() => onStep(step)}
                  aria-current={active ? "step" : undefined}
                  aria-label={`${step}. ${label} (${word})`}
                  className={`flex min-h-11 w-full min-w-0 items-center justify-center gap-1 rounded-xl px-0.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ink/30 max-md:flex-col max-md:gap-0.5 lg:min-h-14 lg:justify-start lg:gap-3 lg:px-4 ${
                    active ? "bg-accent text-ink-on-accent" : "text-ink-body hover:bg-surface-muted active:bg-surface-muted"
                  }`}
                >
                  <StepMarkDot mark={mark} n={step} onAccent={active} />
                  <span className="min-w-0 text-start max-md:max-w-full max-md:text-center">
                    <span className={`block truncate text-[11px] font-bold md:text-[13px] lg:text-[15px] lg:font-black ${active ? "" : "lg:text-ink"}`}>
                      {label}
                    </span>
                    <span className={`hidden truncate text-[12px] font-semibold lg:block ${active ? "text-ink-on-accent/75" : "text-ink-muted"}`}>{word}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>

        {/* Saving is said in a few letters. On a phone the words hang just under the bar's far end,
            so the row itself keeps its full width for the four steps and nothing shifts when a save
            starts; from lg up they have their own place at the end of the row. */}
        <div
          aria-live="polite"
          className="pointer-events-none max-lg:absolute max-lg:end-3 max-lg:top-full max-lg:mt-2 lg:flex lg:w-44 lg:shrink-0 lg:justify-end lg:pe-2"
        >
          {saveState === "saving" && (
            <span className={chip}>
              <Loader2 size={14} className="animate-spin" />
              {ar ? "بيحفظ…" : "Saving…"}
            </span>
          )}
          {saveState === "saved" && (
            <span className={`${chip} animate-in fade-in`}>
              <Check size={14} className="text-ok" strokeWidth={3} />
              {ar ? "اتحفظ" : "Saved"}
            </span>
          )}
          {saveState === "failed" && (
            <button
              type="button"
              onClick={onRetry}
              className="pointer-events-auto inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-full border border-danger/20 bg-danger-tint px-4 text-[13px] font-bold text-danger shadow-sm lg:shadow-none"
            >
              <CloudOff size={16} />
              {ar ? "متحفظش · جرّب تاني" : "Not saved · Retry"}
            </button>
          )}
        </div>
      </div>
    </nav>
  );
}
