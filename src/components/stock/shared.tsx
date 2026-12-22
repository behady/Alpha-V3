"use client";

import React, { useEffect, useRef, useState } from "react";
import { Camera, Loader2, Minus, Plus, X } from "lucide-react";
import type { StockDrawer, StockItem, StockLine, StockSnapshot, StockVariant } from "@/lib/stock/types";
import type { PaceRow } from "@/lib/stock/math";
import type { LowRow } from "@/lib/stock/low";
import { currentClinicId } from "@/lib/db-utils";
import { clearDraft, draftKey, parseCount, readDraft, toAsciiDigits, writeDraft, type CountDraft } from "@/lib/stock/input";
import { localDraftStore } from "@/lib/stock/draftStore";
import { StockPicture } from "./Art";

/** Everything a view needs, resolved once by the page. */
export interface StockCtx {
  snap: StockSnapshot;
  setSnap: (s: StockSnapshot) => void;
  drawers: Map<string, StockDrawer>;
  items: Map<string, StockItem>;
  variants: Map<string, StockVariant>;
  pace: Map<string, PaceRow>;
  /** Brands at or under their warning level, by brand id. */
  low: Map<string, LowRow>;
  ar: boolean;
  /** Pick the string for the current language. */
  t: (en: string, ar: string) => string;
  toast: (message: string, type?: "success" | "error" | "info") => void;
  canEdit: boolean;
  canStructure: boolean;
  go: (params: Record<string, string | null>) => void;
  today: string;
}

export function variantLabel(v: StockVariant | undefined, item: StockItem | undefined, ar: boolean): string {
  if (!v) return "";
  if (v.isGeneric) return item ? (ar ? item.nameAr : item.nameEn) : v.product;
  return [v.brand, v.product, v.spec].filter(Boolean).join(" · ");
}

/** The part of a code that is printed big on the drawer itself: `A3`, or `AS1` for a shelf. */
export function shortCode(d: { code: string }): string {
  const i = d.code.indexOf("-");
  return i >= 0 ? d.code.slice(i + 1) : d.code;
}

export function linesOfDrawer(snap: StockSnapshot, drawerId: string): StockLine[] {
  return snap.lines.filter((l) => l.drawerId === drawerId);
}

export function fmtMoney(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

export function fmtDate(iso: string, ar: boolean): string {
  if (!iso) return "—";
  try {
    return new Date(iso + "T00:00:00").toLocaleDateString(ar ? "ar-EG" : "en-GB", { day: "numeric", month: "short" });
  } catch {
    return iso;
  }
}

/** A row's picture: the variant's photo, else the item's, else the drawing. */
export function LinePicture({ variant, item, className = "" }: { variant?: StockVariant; item?: StockItem; className?: string }) {
  return (
    <StockPicture
      photoUrl={variant?.photoUrl || item?.photoUrl}
      shape={item?.shape || "box"}
      brand={variant?.isGeneric ? "" : variant?.brand}
      product={variant?.isGeneric ? item?.nameEn : variant?.product}
      spec={variant?.spec}
      colorSeed={variant?.isGeneric || !variant ? item?.nameEn : variant.brand}
      className={className}
      alt={variantLabel(variant, item, false)}
    />
  );
}

/**
 * A row's picture that is also its camera button: tap it, take a photo, and that photo
 * replaces the drawing. The small camera badge is what tells a person the picture can be changed.
 */
export function PhotoTile({ variant, item, onFile, busy, className = "" }: { variant?: StockVariant; item?: StockItem; onFile: (f: File) => void; busy?: boolean; className?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <button type="button" tabIndex={-1} onClick={() => ref.current?.click()} disabled={busy} className={`relative block overflow-hidden rounded-lg border border-line bg-surface-subtle ${className}`} aria-label="Change photo">
      <LinePicture variant={variant} item={item} />
      <span className="absolute bottom-0.5 end-0.5 grid h-5 w-5 place-items-center rounded-full bg-ink-slab/85 text-white">
        {busy ? <Loader2 size={11} className="animate-spin" /> : <Camera size={11} />}
      </span>
      <input
        ref={ref}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.currentTarget.value = "";
        }}
      />
    </button>
  );
}

/**
 * Latin data inside an Arabic line: a pack size, a barcode, a price.
 *
 * In a right-to-left paragraph "50 pcs" is drawn as "pcs 50", because the number and the word
 * are laid out as two separate runs. Isolating the piece and marking it left-to-right keeps it
 * the way it is printed on the box.
 */
export function Ltr({ children }: { children: React.ReactNode }) {
  return <bdi dir="ltr">{children}</bdi>;
}

/**
 * A sheet over the page: from the bottom on a phone, a centred card on a wider screen.
 *
 * It closes with its X, its Cancel button, Escape, or the phone's Back button (see `useOverlay`).
 * It does not close on a tap outside it: a thumb that lands on the dimmed edge used to throw
 * away whatever had just been typed.
 */
export function Sheet({ title, onClose, children, dir }: { title: string; onClose: () => void; children: React.ReactNode; dir?: "rtl" | "ltr" }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[300] flex items-end justify-center bg-black/45 sm:items-center sm:p-6" dir={dir} role="dialog" aria-modal="true" aria-label={title}>
      <div className="grid max-h-[90vh] w-full max-w-[640px] gap-4 overflow-y-auto rounded-t-3xl bg-surface p-5 pb-8 shadow-2xl sm:rounded-3xl sm:pb-5">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-lg font-bold text-ink">{title}</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-11 w-11 place-items-center rounded-full border border-line text-ink-muted hover:text-ink">
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Scrolls its content into view once, when it appears — for a form opened by a button above it. */
export function Reveal({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // A form taller than the screen, centred, puts its own first row above the top of the page:
    // the catalogue's "My own item" switch ended up under the top bar. Those start at their top.
    const tall = el.offsetHeight > window.innerHeight - 160;
    el.scrollIntoView({ behavior: "smooth", block: tall ? "start" : "center" });
  }, []);
  // Room for a top bar, wherever the page has one, when the form is lined up by its top.
  return <div ref={ref} style={{ scrollMarginTop: 96 }}>{children}</div>;
}

/**
 * A box for a number that reads what was typed the way the person meant it.
 *
 * It is a text box with a number keypad, not the browser's number box: that one hands back an
 * empty string for an Arabic "٥", which the page then saved as zero, and it changes its value
 * when the mouse wheel passes over it. Here Arabic digits are digits, an emptied box changes
 * nothing, and the wheel only scrolls the page. Enter or the down arrow moves to the next
 * number on the screen and the up arrow to the one before, the way a column of figures is typed.
 */
export function NumberBox({ value, onChange, min = 0, max, decimal = false, blankZero = false, disabled = false, className = "", id, placeholder, label }: { value: number; onChange: (n: number) => void; min?: number; max?: number; decimal?: boolean; blankZero?: boolean; disabled?: boolean; className?: string; id?: string; placeholder?: string; label?: string }) {
  // null while the box is not being typed in: it then simply shows the value it was given.
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      id={id}
      type="text"
      inputMode={decimal ? "decimal" : "numeric"}
      autoComplete="off"
      dir="ltr"
      data-numbox=""
      aria-label={label}
      placeholder={placeholder}
      disabled={disabled}
      value={text ?? (blankZero && !value ? "" : String(value))}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        // Shown back in plain digits straight away, so the person sees the page understood them.
        const raw = toAsciiDigits(e.target.value).replace(/٫/g, ".").replace(/٬/g, "");
        setText(raw);
        const n = parseCount(raw, { min, max, decimal });
        if (n != null) onChange(n);
      }}
      onBlur={() => setText(null)}
      onKeyDown={(e) => {
        const step = e.key === "Enter" || e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        const all = [...document.querySelectorAll<HTMLInputElement>("input[data-numbox]:not(:disabled)")];
        const next = all[all.indexOf(e.currentTarget) + step];
        if (next) next.focus();
        else if (e.key === "Enter") e.currentTarget.blur();
      }}
      className={className}
    />
  );
}

export function Stepper({ value, onChange, min = 0, changed = false, disabled = false, label }: { value: number; onChange: (n: number) => void; min?: number; changed?: boolean; disabled?: boolean; label?: string }) {
  return (
    <div className={`inline-flex items-center overflow-hidden rounded-xl border ${changed ? "border-[#FACC15]" : "border-line"} bg-surface`}>
      <button type="button" disabled={disabled} onClick={() => onChange(Math.max(min, value - 1))} tabIndex={-1} className="grid h-10 w-10 place-items-center text-ink-body hover:bg-surface-subtle disabled:opacity-40" aria-label="minus">
        <Minus size={16} />
      </button>
      <NumberBox
        value={value}
        onChange={onChange}
        min={min}
        disabled={disabled}
        label={label}
        className={`h-10 w-14 border-x border-line text-center font-display text-base font-bold outline-none ${changed ? "bg-[#FACC15] text-[#1A1206]" : "bg-transparent text-ink"}`}
      />
      <button type="button" disabled={disabled} onClick={() => onChange(value + 1)} tabIndex={-1} className="grid h-10 w-10 place-items-center text-ink-body hover:bg-surface-subtle disabled:opacity-40" aria-label="plus">
        <Plus size={16} />
      </button>
    </div>
  );
}

/**
 * Numbers typed but not saved yet, kept on the device.
 *
 * A count is done standing at a cupboard with a phone: the screen locks, a call comes in, a
 * thumb lands on another tab. The typed numbers used to live only in the page, so any of those
 * threw the whole count away. They are now written to the device on every change and read back
 * when the page opens again the same day; saving or pressing Undo clears them.
 *
 * `scope` is "walk" for the weekly count or "drawer:<id>" for one drawer; `validIds` are the
 * rows that still exist, so a row deleted meanwhile does not come back as a ghost number.
 */
export function useCountDraft(scope: string, today: string, validIds: Set<string>) {
  const [key] = useState(() => draftKey(currentClinicId() || "none", scope));
  const [state, setState] = useState<CountDraft & { restored: boolean }>(() => {
    const saved = typeof window === "undefined" ? null : readDraft(localDraftStore(), key, today, validIds);
    return saved ? { ...saved, restored: true } : { values: {}, step: 0, restored: false };
  });
  const set = (next: CountDraft) => {
    setState((s) => ({ ...next, restored: s.restored }));
    writeDraft(localDraftStore(), key, today, next);
  };
  const clear = () => {
    setState({ values: {}, step: 0, restored: false });
    clearDraft(localDraftStore(), key);
  };
  return { values: state.values, step: state.step, restored: state.restored, set, clear };
}

/**
 * Something that opens over the page and that the phone's Back button closes.
 *
 * Without this, Back with a sheet open left the whole drawer, and what was typed in the sheet
 * went with it. Opening adds one step to the browser's history; Back takes that step and the
 * sheet closes, and closing it any other way takes the step back so no stray one is left behind.
 */
export function useOverlay<T>() {
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => {
    const onPop = () => setValue(null);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const open = (next: T) => {
    if (value == null) window.history.pushState({ stockOverlay: true }, "");
    setValue(next);
  };
  const close = () => {
    if ((window.history.state as { stockOverlay?: boolean } | null)?.stockOverlay) window.history.back();
    else setValue(null);
  };
  return [value, open, close] as const;
}

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-line bg-surface shadow-sm ${className}`}>{children}</div>;
}

export function Eyebrow({ children }: { children: React.ReactNode }) {
  return <div className="font-display text-[12px] font-bold uppercase tracking-[0.14em] text-ink-muted">{children}</div>;
}

export function Btn({ children, onClick, kind = "ghost", disabled, busy, className = "", type = "button" }: { children: React.ReactNode; onClick?: () => void; kind?: "ghost" | "dark" | "yellow"; disabled?: boolean; busy?: boolean; className?: string; type?: "button" | "submit" }) {
  const base = "inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 font-display text-[13px] font-bold transition-colors disabled:opacity-40";
  const look = kind === "dark" ? "bg-ink text-white hover:bg-ink/90" : kind === "yellow" ? "bg-[#FACC15] text-[#1A1206] hover:brightness-105" : "border border-line bg-surface text-ink hover:bg-surface-subtle";
  return (
    <button type={type} onClick={onClick} disabled={disabled || busy} className={`${base} ${look} ${className}`}>
      {busy ? <Loader2 size={15} className="animate-spin" /> : null}
      {children}
    </button>
  );
}

export function Pill({ children, yellow = false }: { children: React.ReactNode; yellow?: boolean }) {
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 font-display text-[12px] font-bold uppercase tracking-[0.06em] ${yellow ? "bg-[#FACC15] text-[#1A1206]" : "border border-line text-ink-body"}`}>
      {children}
    </span>
  );
}

export function CodeBadge({ code, big = false }: { code: string; big?: boolean }) {
  return <span className={`inline-block rounded-lg bg-[#FACC15] px-2 font-display font-black tracking-tight text-[#1A1206] ${big ? "text-3xl leading-tight" : "text-sm"}`}>{code}</span>;
}

/** A camera / file button that hands back the chosen file. */
export function PhotoButton({ label, onFile, busy, compact = false }: { label: string; onFile: (f: File) => void; busy?: boolean; compact?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" onClick={() => ref.current?.click()} disabled={busy} className={`inline-flex items-center gap-2 rounded-xl border border-line bg-surface font-display font-bold text-ink hover:bg-surface-subtle disabled:opacity-50 ${compact ? "px-2.5 py-1.5 text-[12px]" : "px-3 py-2 text-[13px]"}`}>
        {busy ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}
        {label}
      </button>
      <input
        ref={ref}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.currentTarget.value = "";
        }}
      />
    </>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1 text-[12px] font-semibold text-ink-body">
      {label}
      {children}
    </label>
  );
}

export const inputCls = "w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-[14px] text-ink outline-none focus:border-ink-muted";

export function useBusy() {
  const [busy, setBusy] = useState(false);
  const run = async <T,>(fn: () => Promise<T>, onError: (m: string) => void): Promise<T | undefined> => {
    setBusy(true);
    try {
      return await fn();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Something went wrong.");
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}
