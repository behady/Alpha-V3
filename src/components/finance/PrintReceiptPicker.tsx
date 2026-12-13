"use client";

/**
 * «طباعة إيصال»: tick the receipts, print ONE receipt for them (owner, Dec 2026).
 *
 * Each row is one receipt: one payment, or one payment split over several services (lib/receiptPick
 * `receiptList`), so a split payment is one tick. One ticked prints that receipt under its own
 * number; two or more print ONE combined receipt with its own NEW number, minted by the server.
 * The date can be changed (default today); the amount is never typed: it is the sum of what is
 * ticked, and the server sums it again from the ledger. A receipt already printed before can be
 * ticked again: a warning names the earlier receipt number(s).
 *
 * Opens with today's receipts ticked, or the newest one when nothing was paid today. Used by the
 * patient's Finance tab and the booking pop-up's money tab.
 *
 * Portalled to the body at z-[300]: above the booking pop-up (z-[200]). A bottom sheet on a phone,
 * a centred card from sm up. Escape and the backdrop close it; Tab stays inside it while open.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Loader2, Printer, Receipt, X } from "lucide-react";
import { PaymentPrintedChip } from "@/components/finance/PrintedMarks";

export type PrintReceiptChoice = {
  /** The receipt's key: any of its rows' id (the first). */
  id: string;
  /** Every ledger row on this receipt (the parts of a split payment). */
  paymentIds: string[];
  date: string;
  description: string;
  /** Already in the screen's words. */
  methodLabel: string;
  amount: number;
  receiptNumber?: string | null;
  /** The saved receipts this one is already printed on. */
  printedNumbers: string[];
};

export default function PrintReceiptPicker({
  ar,
  currencyLabel,
  choices,
  initiallyTicked,
  today,
  onPrint,
  onClose,
}: {
  ar: boolean;
  currencyLabel: string;
  /** Newest first. */
  choices: PrintReceiptChoice[];
  initiallyTicked: string[];
  /** YYYY-MM-DD: the date field's default. */
  today: string;
  /** Resolves true once printed; the pop-up then closes. False keeps it open (the parent said why). */
  onPrint: (ticked: PrintReceiptChoice[], date: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [mounted, setMounted] = useState(false);
  const [ticked, setTicked] = useState<string[]>(initiallyTicked);
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => setMounted(true), []);

  const txt = {
    title: ar ? "طباعة إيصال" : "Print receipt",
    hint: ar ? "اختر الدفعات التي تريدها في إيصال واحد" : "Tick the payments to put on one receipt",
    selectAll: ar ? "تحديد الكل" : "Select all",
    date: ar ? "تاريخ الإيصال" : "Receipt date",
    total: ar ? "الإجمالي" : "Total",
    newNumber: ar ? "سيأخذ الإيصال رقمًا جديدًا" : "The receipt gets a new number",
    ownNumber: ar ? "بنفس رقم الدفعة" : "Under the payment's own number",
    printedBefore: ar ? "تنبيه: طُبع من قبل في إيصال" : "Note: already printed on receipt",
    print: ar ? "طباعة" : "Print",
    cancel: ar ? "إلغاء" : "Cancel",
    close: ar ? "إغلاق" : "Close",
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!busy) onClose();
        return;
      }
      if (e.key !== "Tab" || !panelRef.current) return;
      const focusable = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled])"),
      );
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !panelRef.current.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !panelRef.current.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [busy, onClose]);

  useEffect(() => {
    if (!mounted) return;
    const before = document.activeElement as HTMLElement | null;
    panelRef.current?.querySelector<HTMLElement>("input[type=checkbox], button")?.focus();
    return () => before?.focus?.();
  }, [mounted]);

  const fmt = (n: number) => (Number(n) || 0).toLocaleString(ar ? "ar-EG" : "en-US", { maximumFractionDigits: 2 });
  const chosen = useMemo(() => choices.filter((c) => ticked.includes(c.id)), [choices, ticked]);
  const total = useMemo(() => Math.round(chosen.reduce((s, c) => s + (Number(c.amount) || 0), 0) * 100) / 100, [chosen]);
  const earlier = useMemo(() => {
    const out: string[] = [];
    for (const c of chosen) for (const n of c.printedNumbers) if (!out.includes(n)) out.push(n);
    return out;
  }, [chosen]);
  const allTicked = choices.length > 0 && choices.every((c) => ticked.includes(c.id));
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(date);

  const toggle = (id: string) => setTicked((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]));
  const toggleAll = () => setTicked(allTicked ? [] : choices.map((c) => c.id));

  const print = async () => {
    if (busy || chosen.length === 0 || !dateOk) return;
    setBusy(true);
    try {
      const done = await onPrint(chosen, date);
      if (done) onClose();
    } finally {
      setBusy(false);
    }
  };

  if (!mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4"
      dir={ar ? "rtl" : "ltr"}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={txt.title}
        className="flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-surface shadow-2xl sm:rounded-2xl"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-base font-black text-ink">
              <Receipt size={18} className="shrink-0 text-ink-muted" aria-hidden />
              {txt.title}
            </h2>
            <p className="mt-0.5 text-xs font-medium text-ink-muted">{txt.hint}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label={txt.close}
            className="grid size-10 shrink-0 place-items-center rounded-full text-ink-muted transition hover:bg-surface-muted hover:text-ink disabled:opacity-50"
          >
            <X size={18} />
          </button>
        </div>

        <label className="flex min-h-11 shrink-0 cursor-pointer items-center gap-3 border-b border-line px-5 py-2 text-sm font-bold text-ink">
          <input type="checkbox" checked={allTicked} onChange={toggleAll} className="size-5 shrink-0 accent-[var(--color-ink-slab)]" />
          {txt.selectAll}
        </label>

        <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-5 py-3">
          {choices.map((c) => {
            const on = ticked.includes(c.id);
            return (
              <li key={c.id}>
                <label
                  className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors ${on ? "border-ink/30 bg-surface-muted" : "border-line bg-surface hover:bg-surface-muted"}`}
                >
                  <input type="checkbox" checked={on} onChange={() => toggle(c.id)} className="size-5 shrink-0 accent-[var(--color-ink-slab)]" />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-bold text-ink-muted">
                      <span className="tabular-nums" dir="ltr">{c.date}</span>
                      {c.methodLabel && <span>{c.methodLabel}</span>}
                      {c.receiptNumber && <span className="font-mono tabular-nums" dir="ltr">#{c.receiptNumber}</span>}
                    </span>
                    <span className="mt-0.5 block break-words text-sm font-bold leading-snug text-ink">{c.description || "—"}</span>
                    {c.printedNumbers.length > 0 && (
                      <span className="mt-1 block">
                        <PaymentPrintedChip numbers={c.printedNumbers} ar={ar} />
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-end">
                    <span className="block text-sm font-black tabular-nums text-ink">{fmt(c.amount)}</span>
                    <span className="block text-[10px] font-bold text-ink-muted">{currencyLabel}</span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>

        <div className="shrink-0 space-y-3 border-t border-line bg-surface-muted/60 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {earlier.length > 0 && (
            <p role="status" className="flex items-start gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-xs font-bold leading-relaxed text-ink-body">
              <AlertTriangle size={14} className="mt-0.5 shrink-0 text-ink-muted" aria-hidden />
              <span>
                {txt.printedBefore}{" "}
                <span className="font-mono tabular-nums" dir="ltr">
                  {earlier.join(ar ? " ، " : ", ")}
                </span>
              </span>
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs font-bold text-ink-muted">
              {txt.date}
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="min-h-10 rounded-lg border border-line bg-surface px-2 text-sm font-bold text-ink tabular-nums"
                dir="ltr"
              />
            </label>
            <span className="text-end">
              <span className="block text-xs font-bold text-ink-muted">{txt.total}</span>
              <span className="text-lg font-black tabular-nums text-ink">
                {fmt(total)} <span className="text-xs font-bold text-ink-muted">{currencyLabel}</span>
              </span>
            </span>
          </div>
          {chosen.length > 0 && (
            <p className="text-[11px] font-semibold text-ink-muted">{chosen.length >= 2 ? txt.newNumber : txt.ownNumber}</p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void print()}
              disabled={busy || chosen.length === 0 || !dateOk}
              className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-sm font-black text-ink-on-accent transition hover:bg-accent-strong disabled:opacity-40"
            >
              {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Printer size={16} aria-hidden />}
              {txt.print} ({fmt(chosen.length)})
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="min-h-11 rounded-xl border border-line bg-surface px-5 text-sm font-bold text-ink-body transition hover:bg-surface-muted disabled:opacity-50"
            >
              {txt.cancel}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
