"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cairo } from "@/lib/fonts/arabic";
import { useLanguage } from "@/context/LanguageContext";

/** A panel that rises from the bottom of a phone screen. Closes on Escape and on a tap outside. */
export default function PhoneSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { isRTL } = useLanguage();
  const boxRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);

  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    boxRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, []);

  return createPortal(
    <div
      dir={isRTL ? "rtl" : "ltr"}
      // The sheet hangs off <body>, outside the dashboard wrapper that carries the Arabic font.
      className={`fixed inset-0 z-[300] flex items-end justify-center bg-slate-900/60 ${isRTL ? cairo.className : ""}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="grid max-h-[92dvh] w-full max-w-lg gap-3 overflow-y-auto overscroll-contain rounded-t-3xl bg-surface px-4 pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-ink outline-none"
      >
        <h2 className="text-[16px] font-bold">{title}</h2>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export const sheetButton =
  "inline-flex min-h-[42px] items-center justify-center rounded-xl border border-line-strong bg-surface px-3 text-[13.5px] font-semibold text-ink disabled:opacity-35";
export const sheetButtonDark =
  "inline-flex min-h-[42px] items-center justify-center rounded-xl border border-ink-slab bg-ink-slab px-3 text-[13.5px] font-semibold text-white disabled:opacity-35";
export const sheetButtonOn =
  "inline-flex min-h-[42px] items-center justify-center rounded-xl border border-accent bg-accent px-3 text-[13.5px] font-bold text-ink";
