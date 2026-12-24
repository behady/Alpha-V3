"use client";

/**
 * The "where am I today?" control.
 *
 * Renders nothing at all when the clinic has fewer than two branches — a single-site clinic should
 * never be asked a question with one answer, and that is what keeps this feature invisible until
 * somebody actually opens the Branches screen.
 *
 * A person limited to a single branch gets a fixed pill with its name and no menu: they should see
 * where they are, not a choice they do not have.
 */

import { useEffect, useRef, useState } from "react";
import { Building2, Check, ChevronDown, Layers } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { ALL_BRANCHES } from "@/lib/useActiveBranch";
import type { ClinicBranch } from "@/lib/clinicLocations";

/** The menu's least width (min-w-[13rem]), to tell which way it can open. */
const MENU_WIDTH = 208;

export default function BranchSelector({
  branches,
  allowed,
  value,
  onChange,
  allowAll = true,
  compact = false,
  className = "",
}: {
  /** Every branch the clinic has: fewer than two and there is nothing to ask. */
  branches: ClinicBranch[];
  /** The ones this person may work in — what the menu lists. Defaults to all of `branches`. */
  allowed?: ClinicBranch[];
  value: string;
  onChange: (id: string) => void;
  /** Offer "All branches". Off where a single branch has to be chosen, e.g. creating a record. */
  allowAll?: boolean;
  /** The form that sits in the black band beside a page's title: from lg up it is dark, and the
      size of the other header controls (see headerButtonGhost in PageHeader). */
  compact?: boolean;
  className?: string;
}) {
  const { language, isRTL } = useLanguage();
  const ar = language === "ar";
  const [open, setOpen] = useState(false);
  // Below lg the picker can sit at either end of its row, so the menu opens toward whichever side
  // of the screen has room for it.
  const [flip, setFlip] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  if (branches.length < 2) return null;
  const choices = allowed ?? branches;
  if (choices.length === 0) return null;

  const txt = {
    all: ar ? "كل الفروع" : "All branches",
    branch: ar ? "الفرع" : "Branch",
  };
  const shape = compact
    ? "h-9 px-3 text-[11px] max-lg:gap-1.5 md:text-[13px] lg:border-white/15 lg:bg-white/5 lg:px-4 lg:text-white/85 lg:shadow-none"
    : "px-4 py-2 text-xs";
  const iconSize = compact ? "size-3 lg:size-[15px]" : "size-3.5";
  const iconInk = compact ? "lg:text-white/60" : "";

  if (choices.length === 1) {
    return (
      <div
        className={`flex min-w-0 items-center gap-2 rounded-full border border-line bg-surface font-bold text-slate-700 shadow-sm ${shape} ${className}`}
      >
        <Building2 className={`shrink-0 text-primary-600 ${iconSize} ${iconInk}`} />
        <span className="min-w-0 max-w-[10rem] truncate">{choices[0].name}</span>
      </div>
    );
  }

  const selected = choices.find((b) => b.id === value) || null;
  const label = value === ALL_BRANCHES ? txt.all : selected?.name || txt.branch;

  return (
    <div ref={ref} className={`relative min-w-0 ${className}`}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${txt.branch}: ${label}`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setFlip(isRTL ? r.right < MENU_WIDTH + 8 : window.innerWidth - r.left < MENU_WIDTH + 8);
          setOpen((o) => !o);
        }}
        className={`flex max-w-full items-center gap-2 rounded-full border border-line bg-surface font-bold text-slate-700 shadow-sm transition hover:border-line-strong hover:shadow ${shape} ${
          compact ? "lg:hover:border-white/15 lg:hover:bg-white/15 lg:hover:text-white lg:hover:shadow-none" : ""
        }`}
      >
        {value === ALL_BRANCHES ? (
          <Layers className={`shrink-0 text-slate-400 ${iconSize} ${iconInk}`} />
        ) : (
          <Building2 className={`shrink-0 text-primary-600 ${iconSize} ${iconInk}`} />
        )}
        <span className="min-w-0 max-w-[10rem] truncate">{label}</span>
        <ChevronDown size={compact ? 11 : 13} className={`shrink-0 text-slate-400 transition ${iconInk} ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          className={`absolute z-[120] mt-2 min-w-[13rem] overflow-hidden rounded-2xl border border-line bg-surface py-1 shadow-xl ${
            isRTL
              ? `${flip ? "left-0" : "right-0"} lg:right-auto lg:left-0`
              : `${flip ? "right-0" : "left-0"} lg:left-auto lg:right-0`
          }`}
        >
          {allowAll && (
            <>
              <button
                type="button"
                onClick={() => {
                  onChange(ALL_BRANCHES);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2.5 px-4 py-2.5 text-start text-xs font-bold text-ink-body transition hover:bg-surface-subtle"
              >
                <Layers size={14} className="shrink-0 text-slate-400" />
                <span className="flex-1 truncate">{txt.all}</span>
                {value === ALL_BRANCHES && <Check size={14} className="shrink-0 text-primary-600" />}
              </button>
              <div className="my-1 border-t border-slate-100" />
            </>
          )}
          {choices.map((b) => (
            <button
              type="button"
              key={b.id}
              onClick={() => {
                onChange(b.id);
                setOpen(false);
              }}
              className="flex w-full items-center gap-2.5 px-4 py-2.5 text-start text-xs font-bold text-slate-700 transition hover:bg-surface-subtle"
            >
              <Building2 size={14} className="shrink-0 text-slate-400" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{b.name}</span>
                {b.address && <span className="block truncate text-[10px] font-medium text-slate-400">{b.address}</span>}
              </span>
              {value === b.id && <Check size={14} className="shrink-0 text-primary-600" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
