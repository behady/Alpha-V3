"use client";

/**
 * Search and chips over the patient's treatments (dentist web part 9, W6). View-only: it narrows
 * what the timeline shows and saves nothing. The rules are in ordering.ts (filterNotes).
 */

import { Search, X } from "lucide-react";
import { STATUS_OPTIONS } from "@/components/chair/ChairNoteCard";
import InsurerBadge from "@/components/shared/InsurerBadge";
import { NOTE_STATUS_CHIPS, NO_NOTE_FILTER, isFiltering, type NoteFilter } from "./ordering";

type Props = {
  filter: NoteFilter;
  onChange: (next: NoteFilter) => void;
  insurers: ReadonlyArray<{ id: string; name: string; count: number }>;
  shown: number;
  total: number;
  isAr: boolean;
};

const chip = (on: boolean) =>
  `inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-bold transition-colors ${
    on ? "border-ink-slab bg-ink-slab text-white" : "border-line bg-surface text-ink-body hover:border-line-strong"
  }`;

const flip = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

export default function NotesFilters({ filter, onChange, insurers, shown, total, isAr }: Props) {
  const on = isFiltering(filter);
  return (
    <div className="mb-5 space-y-2.5" data-tour="clinical-notes-filters">
      <label className="relative block max-w-md">
        <Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-muted" aria-hidden />
        <input
          type="search"
          value={filter.q}
          onChange={(e) => onChange({ ...filter, q: e.target.value })}
          placeholder={isAr ? "دوّر بالعلاج، السنة، الدكتور أو الملاحظة" : "Search treatment, tooth, dentist or note"}
          aria-label={isAr ? "دوّر في العلاجات" : "Search treatments"}
          className="h-10 w-full rounded-xl border border-line-strong bg-surface ps-9 pe-3 text-[14px] text-ink outline-none transition-colors placeholder:text-ink-faint focus:border-ink focus:ring-2 focus:ring-ink/10"
        />
      </label>
      <div className="flex flex-wrap items-center gap-1.5">
        {NOTE_STATUS_CHIPS.map((s) => {
          const opt = STATUS_OPTIONS.find((o) => o.value === s);
          return (
            <button key={s} type="button" aria-pressed={filter.statuses.includes(s)} onClick={() => onChange({ ...filter, statuses: flip(filter.statuses, s) })} className={chip(filter.statuses.includes(s))}>
              {isAr ? opt?.ar || s : opt?.en || s}
            </button>
          );
        })}
        {insurers.length > 0 && <span className="mx-1 h-5 w-px bg-line" aria-hidden />}
        {insurers.map((p) => (
          <button key={p.id} type="button" aria-pressed={filter.insurers.includes(p.id)} onClick={() => onChange({ ...filter, insurers: flip(filter.insurers, p.id) })} className={chip(filter.insurers.includes(p.id))}>
            <InsurerBadge name={p.name} size={16} /> {p.name}
          </button>
        ))}
        {on && (
          <>
            <span className="ms-1 font-figure text-[12.5px] font-semibold tabular-nums text-ink-muted">
              {isAr ? `${shown} من ${total}` : `${shown} of ${total}`}
            </span>
            <button type="button" onClick={() => onChange(NO_NOTE_FILTER)} className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[12.5px] font-bold text-ink-body hover:bg-surface-subtle">
              <X size={13} aria-hidden /> {isAr ? "امسح" : "Clear"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
