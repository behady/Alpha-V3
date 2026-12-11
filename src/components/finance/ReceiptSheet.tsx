"use client";

/**
 * The receipt, on screen: after a payment is saved it slides out like paper from a till (under a
 * second, still for anyone who asked for reduced motion), then offers «طباعة» and «إرسال واتساب».
 *
 * The same sheet is the re-print list: one row per receipt — one payment received, never several
 * combined (lib/receiptPick). Picking a row prints it and shows its card with the WhatsApp button.
 *
 * Portalled to the body at z-[300]: above the booking pop-up (z-[200]) and its editors (z-[260]).
 * A bottom sheet on a phone, a centred card from sm up. Escape and the backdrop close it.
 */

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, MessageCircle, Printer, Receipt, X } from "lucide-react";
import { useUI } from "@/context/UIContext";
import { useClinic } from "@/context/ClinicContext";
import { printPaymentReceipt } from "@/lib/printPatientReceipt";
import { sendPatientReceiptText } from "@/lib/sendPatientPaymentWhatsAppClient";
import { receiptServicesShort, receiptWhatsAppText, type ReceiptSummary } from "@/lib/receiptShare";

export type ReceiptSheetState =
  | { kind: "card"; receipt: ReceiptSummary; fresh: boolean }
  | { kind: "list"; receipts: ReceiptSummary[] }
  | null;

const fmt = (n: number, ar: boolean) => (Number(n) || 0).toLocaleString(ar ? "ar-EG" : "en-US", { maximumFractionDigits: 2 });
const slipDate = (v: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : v || "";
};

const SHEET_CSS = `
@keyframes rcpt-feed { from { transform: translateY(-104%); } to { transform: translateY(0); } }
@keyframes rcpt-rise { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
.rcpt-feed { animation: rcpt-feed 820ms cubic-bezier(.22,.8,.24,1) both; }
.rcpt-rise { animation: rcpt-rise 260ms ease-out 760ms both; }
@media (prefers-reduced-motion: reduce) { .rcpt-feed, .rcpt-rise { animation: none; } }
.rcpt-edge { background: linear-gradient(-45deg, transparent 6px, var(--rcpt-paper) 0) 0 0 / 12px 12px repeat-x, linear-gradient(45deg, transparent 6px, var(--rcpt-paper) 0) 0 0 / 12px 12px repeat-x; height: 8px; }
`;

export default function ReceiptSheet({
  state,
  onClose,
  patientId,
  patientName,
  ar,
  currencyLabel,
  clinicName,
  orthoOn,
  canSend = true,
}: {
  state: ReceiptSheetState;
  onClose: () => void;
  patientId: string;
  patientName: string;
  ar: boolean;
  currencyLabel: string;
  /** The letterhead name for the WhatsApp text; the clinic on screen when omitted. */
  clinicName?: string;
  orthoOn?: boolean;
  /** Read-only screens show the receipt and print it, but send nothing. */
  canSend?: boolean;
}) {
  const { showToast } = useUI();
  const { clinic } = useClinic();
  const [mounted, setMounted] = useState(false);
  const [view, setView] = useState<ReceiptSheetState>(state);
  const [printing, setPrinting] = useState(false);
  const [sending, setSending] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const busy = printing || sending;

  useEffect(() => setMounted(true), []);
  useEffect(() => setView(state), [state]);

  // Escape closes (capture, so the booking pop-up behind does not close too); Tab stays inside.
  useEffect(() => {
    if (!view) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!busy) onClose();
        return;
      }
      if (e.key !== "Tab" || !panelRef.current) return;
      const focusable = Array.from(panelRef.current.querySelectorAll<HTMLElement>("button:not([disabled])"));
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
  }, [view, busy, onClose]);

  useEffect(() => {
    if (!mounted || !view) return;
    const before = document.activeElement as HTMLElement | null;
    panelRef.current?.querySelector<HTMLElement>("[data-autofocus], button")?.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
    // Once per opening, not on every switch from the list to a card.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted, !!view]);

  const print = async (r: ReceiptSummary) => {
    if (printing) return;
    setPrinting(true);
    try {
      const result = await printPaymentReceipt(patientId, r.paymentId, { fallbackName: patientName, language: ar ? "ar" : "en", orthoOn });
      if (!result.ok) showToast(result.message, "error");
    } finally {
      setPrinting(false);
    }
  };

  const send = async (r: ReceiptSummary) => {
    if (sending) return;
    setSending(true);
    try {
      const text = receiptWhatsAppText(r, {
        clinicName: clinicName?.trim() || clinic?.name || (ar ? "العيادة" : "The clinic"),
        patientName,
        ar,
        currencyLabel,
      });
      const res = await sendPatientReceiptText({ patientId, patientName, text });
      if (res.sent) showToast(ar ? "اتبعت الإيصال على واتساب" : "Receipt sent on WhatsApp", "success");
      else if (res.manual) showToast(ar ? "افتح واتساب من الرسالة اللي هتظهر عشان تبعت" : "Open WhatsApp from the prompt to send it", "info");
      else showToast(`${ar ? "ما اتبعتش" : "Not sent"}: ${res.error || ""}`.trim(), "error");
    } finally {
      setSending(false);
    }
  };

  if (!mounted || !view) return null;

  const pick = (r: ReceiptSummary) => {
    setView({ kind: "card", receipt: r, fresh: false });
    void print(r);
  };

  const title =
    view.kind === "list"
      ? ar ? "طباعة إيصال" : "Print a receipt"
      : view.fresh
        ? ar ? "اتسجّلت الدفعة" : "Payment saved"
        : ar ? "الإيصال" : "Receipt";

  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4"
      dir={ar ? "rtl" : "ltr"}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <style>{SHEET_CSS}</style>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl bg-surface shadow-2xl sm:rounded-2xl"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <h2 className="flex items-center gap-2 text-base font-black text-ink">
            <Receipt size={18} className="shrink-0 text-ink-muted" aria-hidden />
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label={ar ? "إغلاق" : "Close"}
            className="grid size-10 shrink-0 place-items-center rounded-full text-ink-muted transition hover:bg-surface-muted hover:text-ink disabled:opacity-50"
          >
            <X size={18} />
          </button>
        </div>

        {view.kind === "list" ? (
          <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-4 py-3">
            {view.receipts.length === 0 && (
              <li className="py-8 text-center text-sm font-semibold text-ink-muted">{ar ? "مفيش إيصالات لسه" : "No receipts yet"}</li>
            )}
            {view.receipts.map((r) => (
              <li key={r.paymentId}>
                <button
                  type="button"
                  onClick={() => pick(r)}
                  className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2.5 text-start transition-colors hover:bg-surface-muted"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 text-[11px] font-bold text-ink-muted">
                      <span className="font-mono tabular-nums text-ink" dir="ltr">#{r.receiptNumber}</span>
                      <span className="tabular-nums">{slipDate(r.date)}</span>
                    </span>
                    <span className="mt-0.5 block truncate text-sm font-bold text-ink-body">{receiptServicesShort(r.lines, ar)}</span>
                  </span>
                  <span className="shrink-0 text-end">
                    <span className="block text-sm font-black tabular-nums text-ink">{fmt(r.amount, ar)}</span>
                    <span className="block text-[10px] font-bold text-ink-muted">{currencyLabel}</span>
                  </span>
                  <Printer size={16} className="shrink-0 text-ink-muted" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <ReceiptCard
            receipt={view.receipt}
            fresh={view.fresh}
            ar={ar}
            currencyLabel={currencyLabel}
            patientName={patientName}
            printing={printing}
            sending={sending}
            canSend={canSend}
            onPrint={() => void print(view.receipt)}
            onSend={() => void send(view.receipt)}
            onClose={onClose}
          />
        )}
      </div>
    </div>,
    document.body,
  );
}

function ReceiptCard({
  receipt: r,
  fresh,
  ar,
  currencyLabel,
  patientName,
  printing,
  sending,
  canSend,
  onPrint,
  onSend,
  onClose,
}: {
  receipt: ReceiptSummary;
  fresh: boolean;
  ar: boolean;
  currencyLabel: string;
  patientName: string;
  printing: boolean;
  sending: boolean;
  canSend: boolean;
  onPrint: () => void;
  onSend: () => void;
  onClose: () => void;
}) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="bg-surface-muted/70 px-5 pb-5 pt-4">
        {/* The till's mouth: the paper comes out from under it. */}
        <div className="relative mx-auto max-w-[19rem]">
          <div className="relative z-10 h-2 rounded-full bg-ink-slab/90 shadow-[0_2px_4px_rgba(15,23,42,0.25)]" aria-hidden />
          <div className="-mt-1 overflow-hidden px-2">
            <div className={fresh ? "rcpt-feed" : ""} style={{ ["--rcpt-paper" as string]: "#fffdf8" }}>
              <div className="border-x border-line/70 bg-[#fffdf8] px-4 pb-3 pt-4 text-ink shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-ink-muted">{ar ? "إيصال استلام" : "Receipt"}</p>
                    <p className="mt-0.5 font-mono text-base font-bold tabular-nums" dir="ltr">{r.receiptNumber}</p>
                  </div>
                  <p className="shrink-0 pt-3 text-xs font-semibold tabular-nums text-ink-muted" dir="ltr">{slipDate(r.date)}</p>
                </div>
                <p className="mt-2 truncate text-xs font-semibold text-ink-muted">{patientName}</p>
                <div className="my-3 border-t border-dashed border-line" />
                <ul className="space-y-1.5">
                  {r.lines.map((l, i) => (
                    <li key={i} className="flex items-baseline justify-between gap-3 text-[13px]">
                      <span className="min-w-0 break-words font-semibold text-ink-body">
                        {l.service || (ar ? "دفعة تحت الحساب" : "On account")}
                        {l.teeth && (
                          <span className="ms-1 text-[11px] text-ink-muted">
                            {ar ? "سن" : "tooth"} <span dir="ltr">{l.teeth}</span>
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 font-bold tabular-nums">{fmt(l.amount, ar)}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-ink/80 pt-2">
                  <span className="text-xs font-bold">{ar ? "المبلغ المستلم" : "Amount received"}</span>
                  <span className="text-lg font-black tabular-nums">
                    {fmt(r.amount, ar)} <span className="text-[11px] font-bold text-ink-muted">{currencyLabel}</span>
                  </span>
                </div>
              </div>
              <div className="rcpt-edge" aria-hidden />
            </div>
          </div>
        </div>
      </div>

      <div className={`flex flex-col gap-2 border-t border-line px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] ${fresh ? "rcpt-rise" : ""}`}>
        <div className="flex gap-2">
          <button
            type="button"
            data-autofocus
            onClick={onPrint}
            disabled={printing}
            className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-sm font-black text-ink-on-accent transition hover:bg-accent-strong disabled:opacity-50"
          >
            {printing ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Printer size={16} aria-hidden />}
            {ar ? "طباعة" : "Print"}
          </button>
          {canSend && (
            <button
              type="button"
              onClick={onSend}
              disabled={sending}
              className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-4 text-sm font-black text-ink transition hover:bg-surface-muted disabled:opacity-50"
            >
              {sending ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <MessageCircle size={16} className="text-emerald-600" aria-hidden />}
              {ar ? "إرسال واتساب" : "Send on WhatsApp"}
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="min-h-10 rounded-xl px-4 text-sm font-bold text-ink-muted transition hover:bg-surface-muted hover:text-ink"
        >
          {ar ? "إغلاق" : "Close"}
        </button>
      </div>
    </div>
  );
}
