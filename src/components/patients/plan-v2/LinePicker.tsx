"use client";

/**
 * One cell of the plan sheet: a button showing the value, and when open a list with a search box.
 * Every column of the sheet is one of these ("every column a dropdown with search" — the owner).
 *
 * Open/close is owned by the builder (only one list is open at a time, and closing the treatment
 * list on a new line has a meaning of its own). The search text is the picker's.
 *
 * The list is drawn `position: fixed` at the button: the sheet scrolls sideways on a small screen,
 * and a list inside that scroller would be cut off at its edge.
 */

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";

export type PickOption = {
  key: string;
  label: string;
  sub?: string;
  on?: boolean;
  disabled?: boolean;
  /** Extra words the search matches (an FDI number beside a Palmer label, an Arabic name…). */
  find?: string;
};

export default function LinePicker({
  value,
  empty,
  open,
  onToggle,
  options,
  onPick,
  searchPlaceholder,
  ariaLabel,
  noMatch,
  keepOpen = false,
  locked = false,
  footer,
  align = "start",
  wide = false,
}: {
  value: string;
  /** Shown greyed when there is no value. */
  empty?: string;
  open: boolean;
  onToggle: () => void;
  options: PickOption[];
  onPick: (key: string) => void;
  searchPlaceholder: string;
  ariaLabel: string;
  noMatch: string;
  /** Teeth: picking toggles and the list stays open. */
  keepOpen?: boolean;
  locked?: boolean;
  footer?: React.ReactNode;
  align?: "start" | "end";
  wide?: boolean;
}) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const width = wide ? 320 : 260;

  return (
    <div className={`relative min-w-0 ${open ? "z-[60]" : ""}`}>
      <button
        ref={btnRef}
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        disabled={locked}
        onClick={onToggle}
        className={`flex h-9 w-full min-w-0 items-center gap-1.5 rounded-lg border px-2.5 text-start text-[13px] font-semibold transition-colors ${
          open ? "border-ink-slab bg-surface" : "border-line bg-surface hover:border-line-strong"
        } ${value ? "text-ink" : "text-ink-faint"} disabled:cursor-default disabled:border-transparent disabled:bg-transparent`}
      >
        <span className="min-w-0 flex-1 truncate">{value || empty}</span>
        {!locked && <ChevronDown size={13} className="shrink-0 text-ink-muted" aria-hidden />}
      </button>
      {open && (
        <PickList
          anchor={btnRef}
          width={width}
          align={align}
          options={options}
          onPick={onPick}
          onClose={onToggle}
          searchPlaceholder={searchPlaceholder}
          noMatch={noMatch}
          keepOpen={keepOpen}
          footer={footer}
        />
      )}
    </div>
  );
}

type Pos = { top: number; left: number };

function placeAt(btn: HTMLElement | null, width: number, align: "start" | "end"): Pos {
  if (!btn) return { top: 0, left: 0 };
  const r = btn.getBoundingClientRect();
  const vw = window.innerWidth;
  const rtl = getComputedStyle(btn).direction === "rtl";
  const startEdge = rtl ? r.right - width : r.left;
  const endEdge = rtl ? r.left : r.right - width;
  const left = Math.max(8, Math.min(vw - width - 8, align === "end" ? endEdge : startEdge));
  const below = window.innerHeight - r.bottom;
  // Open upwards when there is no room below for most of the list.
  const top = below < 260 && r.top > below ? Math.max(8, r.top - 324) : r.bottom + 4;
  return { top, left };
}

/** The open list. Mounted on open, so the search starts empty and the place is measured fresh. */
function PickList({
  anchor,
  width,
  align,
  options,
  onPick,
  onClose,
  searchPlaceholder,
  noMatch,
  keepOpen,
  footer,
}: {
  anchor: React.RefObject<HTMLButtonElement | null>;
  width: number;
  align: "start" | "end";
  options: PickOption[];
  onPick: (key: string) => void;
  onClose: () => void;
  searchPlaceholder: string;
  noMatch: string;
  keepOpen: boolean;
  footer?: React.ReactNode;
}) {
  const [q, setQ] = useState("");
  const [pos, setPos] = useState<Pos>(() => placeAt(anchor.current, width, align));

  useEffect(() => {
    const place = () => setPos(placeAt(anchor.current, width, align));
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor, width, align]);

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = options.filter((o) => {
    if (!words.length) return true;
    const hay = `${o.label} ${o.sub || ""} ${o.find || ""}`.toLowerCase();
    const compact = hay.replace(/\s+/g, "");
    return words.every((w) => hay.includes(w) || compact.includes(w));
  });

  return (
    <div
      className="fixed z-[60] flex max-h-[320px] flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-xl"
      style={{ top: pos.top, left: pos.left, width }}
      role="listbox"
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <Search size={14} className="shrink-0 text-ink-muted" aria-hidden />
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={searchPlaceholder}
          className="min-w-0 flex-1 bg-transparent text-[13px] font-semibold text-ink outline-none placeholder:text-ink-faint"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {shown.length === 0 && <p className="px-3 py-3 text-[13px] font-medium text-ink-muted">{noMatch}</p>}
        {shown.map((o) => (
          <button
            key={o.key}
            type="button"
            role="option"
            aria-selected={!!o.on}
            disabled={o.disabled}
            onClick={() => {
              onPick(o.key);
              if (!keepOpen) setQ("");
            }}
            className={`flex w-full items-start gap-2 px-3 py-2 text-start transition-colors ${
              o.on ? "bg-accent-tint" : "hover:bg-surface-subtle"
            } disabled:cursor-not-allowed disabled:opacity-50`}
          >
            <span className="mt-0.5 w-4 shrink-0">{o.on ? <Check size={14} className="text-ink" aria-hidden /> : null}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-semibold text-ink">{o.label}</span>
              {o.sub && <span className="block text-[11.5px] font-medium text-ink-muted">{o.sub}</span>}
            </span>
          </button>
        ))}
      </div>
      {footer && <div className="border-t border-line px-3 py-2">{footer}</div>}
    </div>
  );
}
