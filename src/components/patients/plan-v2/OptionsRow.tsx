"use client";

/**
 * OPTIONS inside a plan: A, B, C… the patient chooses between. The name of the open option is
 * edited in place; "Patient chose this option" marks it (a Draft plan becomes Active). Choosing
 * charges nothing in this part.
 */

import { Check, Plus } from "lucide-react";
import type { Lang, PlanOption } from "@/lib/plansV2";

export default function OptionsRow({
  options,
  openId,
  chosenId,
  onOpen,
  onNew,
  onRename,
  onChoose,
  summaryFor,
  lang,
}: {
  options: PlanOption[];
  openId: string;
  chosenId: string;
  onOpen: (id: string) => void;
  onNew: () => void;
  onRename: (name: string) => void;
  onChoose: () => void;
  summaryFor: (o: PlanOption) => string;
  lang: Lang;
}) {
  const ar = lang === "ar";
  const open = options.find((o) => o.id === openId) || options[0];
  const isChosen = open.id === chosenId;
  const hasLines = open.lines.some((l) => l.serviceId || l.serviceName.trim());
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2" data-tour="plan-v2-options">
        <span className="pe-1 text-[11px] font-bold uppercase tracking-widest text-ink-muted">{ar ? "الاختيارات" : "Options"}</span>
        {options.map((o) => {
          const on = o.id === open.id;
          return (
            <button
              key={o.id}
              type="button"
              onClick={() => onOpen(o.id)}
              aria-pressed={on}
              className={`flex h-10 items-center gap-2 rounded-xl border ps-1.5 pe-3 text-[13px] font-semibold transition-all ${
                on ? "border-ink-slab bg-surface text-ink shadow-sm" : "border-transparent bg-surface-muted text-ink-body hover:border-line-strong"
              }`}
            >
              <span
                className={`flex h-7 w-7 items-center justify-center rounded-lg text-[13px] font-black ${on ? "bg-ink-slab text-white" : "bg-surface text-ink"}`}
              >
                {o.letter}
              </span>
              <span className="max-w-[180px] truncate">{o.name || (ar ? "من غير اسم" : "No name")}</span>
              {o.id === chosenId && <Check size={14} className="text-ok" aria-label={ar ? "اختيار المريض" : "Patient's choice"} />}
            </button>
          );
        })}
        <button
          type="button"
          onClick={onNew}
          className="flex h-10 items-center gap-1.5 rounded-xl border border-dashed border-line-strong px-3 text-[13px] font-semibold text-ink-body hover:bg-surface-subtle"
        >
          <Plus size={14} aria-hidden /> {ar ? "اختيار جديد" : "New option"}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <span className="text-[18px] font-black text-ink">
          {ar ? `اختيار ${open.letter} ·` : `Option ${open.letter} ·`}
        </span>
        {/* Its own line on a phone (it was squeezed to a sliver there); from 220px up beside the title. */}
        <input
          value={open.name}
          onChange={(e) => onRename(e.target.value)}
          aria-label={ar ? "اسم الاختيار" : "Name of this option"}
          placeholder={ar ? "اسم الاختيار" : "Name this option"}
          className="min-w-0 max-w-[360px] flex-1 basis-full sm:basis-[220px] border-b-[1.5px] border-dashed border-line-strong bg-transparent px-1 py-1 text-[18px] font-black text-ink outline-none placeholder:text-ink-faint focus:border-ink-slab"
        />
        <span className="text-[13px] font-medium text-ink-muted">{summaryFor(open)}</span>
        <span className="flex-1" />
        {isChosen ? (
          <span className="flex items-center gap-1.5 text-[13px] font-semibold text-ok">
            <Check size={16} aria-hidden /> {ar ? "المريض اختار الاختيار ده" : "The patient chose this option"}
          </span>
        ) : (
          hasLines && (
            <button
              type="button"
              onClick={onChoose}
              className="h-10 rounded-xl bg-accent px-4 text-[14px] font-bold text-ink-on-accent shadow-sm transition-colors hover:bg-accent-strong"
            >
              {chosenId
                ? ar ? "المريض غيّر رأيه · خليه ده" : "Patient changed mind · choose this"
                : ar ? "المريض وافق · اختار ده" : "Patient agreed · choose this option"}
            </button>
          )
        )}
      </div>
    </div>
  );
}
