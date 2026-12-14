"use client";

/**
 * The Plan tab's teeth, drawn the way the owner approved in the prototype (Plan.dc, 2026-12):
 * line-drawn teeth in two straight rows, the numbers between them on the bite line, and what is
 * happening to each tooth drawn ON it — a crown cap, a filling, the root-canal lines, an implant
 * screw, a gap where a tooth is gone.
 *
 *   done      solid, as on every chart
 *   ongoing   moves the way the Dentist app's chart language draws it (CSS keyframes): the file
 *             works the canal while it fills, the curing light blinks, the crown settles onto the
 *             stump, the tooth lifts out, the implant's threads turn while its ring fills. Never
 *             under prefers-reduced-motion: then it stands still with a small yellow dot.
 *   planned   dashed — never repaints the tooth (toothTreatments: only Completed work does)
 *
 * What goes on each tooth is worked out in toothLayers.ts (pure, tested); this file draws it.
 *
 * Display only. It reads the same `treatments` map TeethChart reads (resolveTreatments for what is
 * done, pendingTreatments for the rest) and writes nothing. Like every chart in the app it is drawn
 * as the dentist faces the patient — the patient's right on the viewer's left — in Arabic too.
 */

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import {
  TREATMENT_STATES,
  pendingTreatments,
  resolveTreatments,
  type ToothTreatment,
  type TreatmentStateId,
} from "@/lib/toothTreatments";
import { toothLabel } from "@/lib/toothNumbering";
import { useToothNumbering } from "@/lib/useToothNumbering";
import type { Lang } from "@/lib/plansV2";
import { toothLayers, type Kind, type Layer } from "./toothLayers";
import css from "./AnimatedTeeth.module.css";

export { toothLayers, type Kind, type Layer };

/**
 * One layer as SVG. The innermost motion sits on the path itself, any outer one on a group round
 * it (a tooth being taken out lifts with the file still working in it); tools sit in a group that
 * only shows while things move, the "in progress" dot in one that only shows when they don't.
 */
function drawLayer(l: Layer, i: number): ReactNode {
  const motion = l.motion ?? [];
  let node: ReactNode = (
    <path
      d={l.d}
      className={motion.length ? css[motion[motion.length - 1]] : undefined}
      strokeWidth={l.w ?? 0}
      strokeDasharray={l.dash}
      fillOpacity={l.fo}
      style={{ fill: l.fill ?? "none", stroke: l.stroke ?? "none" }}
    />
  );
  for (let j = motion.length - 2; j >= 0; j--) node = <g className={css[motion[j]]}>{node}</g>;
  if (l.when) node = <g className={css[l.when]}>{node}</g>;
  return <Fragment key={i}>{node}</Fragment>;
}

// ---------------------------------------------------------------------------------------------
// The chart
// ---------------------------------------------------------------------------------------------

const Q1 = [18, 17, 16, 15, 14, 13, 12, 11];
const Q2 = [21, 22, 23, 24, 25, 26, 27, 28];
const Q4 = [48, 47, 46, 45, 44, 43, 42, 41];
const Q3 = [31, 32, 33, 34, 35, 36, 37, 38];

/** Room under which the word chips ("Crown", "حشو") no longer fit their tooth; the drawing says it. */
const WORDS_FROM_PX = 600;
/** Chart width under which "Patient's right" / "Patient's left" no longer fit on one line. */
const COMPACT_UNDER_PX = 480;

const KIND_WORD: Record<Kind, { en: string; ar: string }> = {
  done: { en: "done", ar: "اتعمل" },
  ongoing: { en: "ongoing", ar: "جاري" },
  planned: { en: "planned", ar: "في الخطة" },
};

export default function AnimatedTeeth({
  treatments,
  picked,
  onTap,
  lang,
}: {
  treatments: Record<string, ToothTreatment[]>;
  picked: number[];
  onTap: (tooth: number) => void;
  lang: Lang;
}) {
  const ar = lang === "ar";
  const numbering = useToothNumbering();
  const label = (fdi: number) => toothLabel(fdi, numbering);

  // How wide the chart really is (a side sheet on a big monitor is not a wide chart).
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const roomy = width >= WORDS_FROM_PX;
  /** Under this the side pills say only "R" and "L". */
  const compact = width < COMPACT_UNDER_PX;

  const stateWord = (s: TreatmentStateId) => (ar ? TREATMENT_STATES[s].labelAr : TREATMENT_STATES[s].labelEn);

  const info = (fdi: number) => {
    const list = treatments[String(fdi)];
    const { form, mark } = resolveTreatments(list);
    const pending = pendingTreatments(list);
    const gone = form?.state === "extracted";
    // The word under a tooth in the picker: what it IS now, the form before the mark (TeethChart).
    const wordState = form?.state && form.state !== "extracted" ? form.state : mark?.state;
    const word = wordState && wordState !== "treated" ? stateWord(wordState) : "";
    const lines = [
      ...[form, mark]
        .filter((t): t is ToothTreatment => Boolean(t))
        .map((t) => `${t.procedure || stateWord(t.state)} (${ar ? KIND_WORD.done.ar : KIND_WORD.done.en}${t.date ? ` ${t.date}` : ""})`),
      ...pending.map((t) => {
        const k = t.status === "Ongoing" ? KIND_WORD.ongoing : KIND_WORD.planned;
        return `${t.procedure || stateWord(t.state)} — ${ar ? k.ar : k.en}`;
      }),
    ];
    return { list, gone, word, wordState, lines, any: (list?.length ?? 0) > 0 };
  };

  const tooth = (fdi: number) => {
    const on = picked.includes(fdi);
    const x = info(fdi);
    const name = [
      `${ar ? "سن" : "Tooth"} ${label(fdi)}${numbering === "palmer" ? ` · FDI ${fdi}` : ""}`,
      ...x.lines,
      ...(on ? [ar ? "متختار" : "picked"] : []),
    ].join(" · ");
    const upper = fdi < 30;
    return (
      <button
        key={fdi}
        type="button"
        data-tooth={fdi}
        aria-label={name}
        aria-pressed={on}
        title={name}
        onClick={() => onTap(fdi)}
        // The whole column is the target, drawing AND number (about 20 x 45px on a phone); the
        // padding keeps the drawing the size it had when the columns had gaps between them.
        className={`${css.tooth} flex w-full min-w-0 cursor-pointer ${upper ? "flex-col" : "flex-col-reverse"} rounded-md border-0 bg-transparent px-[0.5px] py-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ink sm:px-px`}
      >
        <svg viewBox="0 -14 80 124" width="100%" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
          <g transform={upper ? "translate(0 96) scale(1 -1)" : undefined}>
            {toothLayers(x.list, on, fdi).map(drawLayer)}
          </g>
        </svg>
        {number(fdi, upper)}
      </button>
    );
  };

  /** The number on the bite line, inside its tooth's button: under an upper tooth, over a lower one. */
  const number = (fdi: number, upper: boolean) => {
    const on = picked.includes(fdi);
    const x = info(fdi);
    const cls = on
      ? "font-black text-accent-ink"
      : x.gone
        ? "text-danger line-through decoration-2"
        : x.any
          ? "text-ink"
          : "text-ink-faint";
    return (
      <span
        aria-hidden
        className={`block w-full overflow-hidden ${upper ? "pb-0.5 pt-1" : "pb-1 pt-0.5"} text-center font-figure font-bold tabular-nums leading-4 whitespace-nowrap ${numbering === "palmer" && !roomy ? "text-[9px]" : "text-[10.5px] sm:text-[11px]"} ${cls}`}
      >
        {label(fdi)}
      </span>
    );
  };

  const wordChip = (fdi: number) => {
    const x = info(fdi);
    return (
      <span key={fdi} aria-hidden className="flex min-w-0 justify-center">
        <span
          className={`block max-w-full overflow-hidden text-ellipsis whitespace-nowrap rounded-[5px] border px-1 text-[9px] font-black leading-[12px] ${
            x.word
              ? x.wordState === "implant"
                ? "border-line bg-surface-muted text-tone-clinic"
                : "border-line bg-ok-tint text-ok"
              : "invisible border-transparent"
          }`}
        >
          {x.word || "·"}
        </span>
      </span>
    );
  };

  /** Two halves of eight, a gap on the midline: the prototype's grid. */
  const row = (right: number[], left: number[], cell: (fdi: number) => ReactNode, extra = "", touching = false) => {
    // Teeth rows have no gap between columns, so the buttons meet and every pixel is a target.
    const cols = `grid grid-cols-8 ${touching ? "" : "gap-px sm:gap-0.5"}`;
    return (
      <div className={`grid grid-cols-2 gap-x-1.5 sm:gap-x-3.5 ${extra}`}>
        <div className={cols}>{right.map(cell)}</div>
        <div className={cols}>{left.map(cell)}</div>
      </div>
    );
  };

  const hasWords = (teeth: number[]) => roomy && teeth.some((t) => info(t).word);

  return (
    // Always left-to-right: the patient's right stays on the viewer's left in Arabic too.
    <div ref={boxRef} dir="ltr" className={`${css.chart} mx-auto flex w-full max-w-[880px] flex-col gap-0.5 sm:px-2`}>
      {/* On a narrow chart the side pills shrink to "R" / "L" (the words wrapped into two lines).
          Until the chart is measured it is treated as narrow, so a phone never shows the wrap. */}
      <div className="flex items-center justify-between gap-2 pb-1 text-[11px] font-bold text-ink">
        <span
          className="whitespace-nowrap rounded-full border border-line-strong bg-surface px-2 py-0.5 sm:px-2.5"
          title={ar ? "يمين المريض" : "Patient's right"}
        >
          {!compact && <>{ar ? "يمين المريض" : "Patient's right"} </>}
          <span className="font-figure text-ink-muted">R</span>
        </span>
        <span className="whitespace-nowrap text-ink-muted">{ar ? "الفك العلوي" : "Upper jaw"}</span>
        <span
          className="whitespace-nowrap rounded-full border border-line-strong bg-surface px-2 py-0.5 sm:px-2.5"
          title={ar ? "شمال المريض" : "Patient's left"}
        >
          <span className="font-figure text-ink-muted">L</span>
          {!compact && <> {ar ? "شمال المريض" : "Patient's left"}</>}
        </span>
      </div>
      {hasWords([...Q1, ...Q2]) && row(Q1, Q2, wordChip, "pb-0.5")}
      {row(Q1, Q2, tooth, "border-b border-dashed border-line", true)}
      {row(Q4, Q3, tooth, "", true)}
      {hasWords([...Q4, ...Q3]) && row(Q4, Q3, wordChip, "pt-0.5")}
      <span className="pt-0.5 text-center text-[11px] font-bold text-ink-muted">{ar ? "الفك السفلي" : "Lower jaw"}</span>
    </div>
  );
}
