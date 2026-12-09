"use client";

/**
 * Small pieces the Ortho card and its forms share: money and date words, the instalment table,
 * the form fields and the panel a form opens in. One look for every ortho form, calm and large.
 */

import type { ReactNode } from "react";
import { X } from "lucide-react";
import type { Instalment } from "@/lib/ortho/types";
import { MoneyApiError } from "@/lib/moneyApi";

/**
 * The ortho surface: "this colour = ortho" wherever an ortho case shows (the Ortho tab's case card,
 * the case card on the Money tab). Defined once; the colours are the --ortho tokens in globals.css.
 */
export const ORTHO_SURFACE = "border border-ortho-line bg-ortho-tint";

/** The small "Ortho" label that heads an ortho surface (cool ink on the cool tint, never yellow). */
export const ORTHO_LABEL = "inline-flex items-center rounded-full border border-ortho-line bg-surface px-3 py-1 text-xs font-black text-ortho";

/** "6,000 EGP" / "6,000 ج.م" — whole pounds read best; pennies only when there are any. */
export function fmtMoney(n: number, ar: boolean): string {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return `${v.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${ar ? "ج.م" : "EGP"}`;
}

/** "5 Jan 2027" / "٥ يناير ٢٠٢٧" from YYYY-MM-DD, read as a calendar day (no time zone shift). */
export function fmtDay(ymd: string, ar: boolean): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd || "")) return ymd || "—";
  const d = new Date(`${ymd}T00:00:00Z`);
  return d.toLocaleDateString(ar ? "ar-EG" : "en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/**
 * The server answers in both languages, "English. / عربي." — show the half the person reads.
 * Anything else (a network failure, a bug) falls back to a plain sentence in their language.
 */
export function errorText(err: unknown, ar: boolean): string {
  // Only the server's own refusals are shown as written; anything else ("Failed to fetch") is not
  // a sentence for the desk.
  const raw = err instanceof MoneyApiError ? err.message : "";
  if (!raw) return ar ? "حصلت مشكلة ومفيش حاجة اتحفظت." : "Something went wrong. Nothing was saved.";
  const parts = raw.split(" / ");
  if (parts.length === 2) return (ar ? parts[1] : parts[0]).trim();
  return raw;
}

/** A whole number or a money figure from an input; NaN for blank or text. */
export function readNumber(v: string): number {
  const t = v.trim();
  return t === "" ? NaN : Number(t);
}

const STATUS: Record<Instalment["status"], { en: string; ar: string; cls: string }> = {
  paid: { en: "Paid", ar: "مدفوع", cls: "bg-ok-tint text-ok" },
  part: { en: "Part paid", ar: "مدفوع جزء", cls: "bg-info-tint text-info" },
  late: { en: "Late", ar: "متأخر", cls: "bg-danger-tint text-danger" },
  due: { en: "Due today", ar: "مستحق النهارده", cls: "bg-warn-tint text-warn" },
  future: { en: "Coming", ar: "قادم", cls: "bg-surface-muted text-ink-muted" },
  dropped: { en: "Dropped", ar: "اتلغى", cls: "bg-surface-muted text-ink-faint line-through" },
};

export function StatusChip({ status, ar }: { status: Instalment["status"]; ar: boolean }) {
  const s = STATUS[status];
  return <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-bold whitespace-nowrap ${s.cls}`}>{ar ? s.ar : s.en}</span>;
}

/** The instalment table: the down payment, each month, and a stop's closing amount when there is one. */
export function InstalmentTable({ rows, months, ar }: { rows: Instalment[]; months: number; ar: boolean }) {
  const name = (n: number) =>
    n === 0 ? (ar ? "المقدم" : "Down payment") : n > months ? (ar ? "المبلغ النهائي" : "Final amount") : ar ? `قسط ${n}` : `Month ${n}`;
  return (
    <div className="overflow-x-auto rounded-2xl border border-line">
      <table className="w-full text-start text-[15px]">
        <thead className="bg-surface-subtle text-xs font-bold text-ink-muted">
          <tr>
            <th className="px-4 py-3 text-start">{ar ? "القسط" : "Instalment"}</th>
            <th className="px-4 py-3 text-start">{ar ? "ميعاده" : "Due on"}</th>
            <th className="px-4 py-3 text-end">{ar ? "المبلغ" : "Amount"}</th>
            <th className="px-4 py-3 text-end">{ar ? "اتدفع" : "Paid"}</th>
            <th className="px-4 py-3 text-start">{ar ? "الحالة" : "Status"}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.n} className={`border-t border-line ${r.status === "late" ? "bg-danger-tint/40" : ""}`}>
              <td className="px-4 py-3 font-bold text-ink">{name(r.n)}</td>
              <td className="px-4 py-3 text-ink-body whitespace-nowrap">{fmtDay(r.due, ar)}</td>
              <td className="px-4 py-3 text-end font-figure font-bold text-ink whitespace-nowrap">{fmtMoney(r.amount, ar)}</td>
              <td className="px-4 py-3 text-end font-figure text-ink-body whitespace-nowrap">{r.paid > 0 ? fmtMoney(r.paid, ar) : "—"}</td>
              <td className="px-4 py-3"><StatusChip status={r.status} ar={ar} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One labelled field. The label sits above, large enough to read without glasses. */
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-bold text-ink-strong">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-muted">{hint}</span>}
    </label>
  );
}

export const inputCls =
  "w-full min-h-12 rounded-xl border border-line-strong bg-surface px-4 text-[16px] font-bold text-ink outline-none focus:border-ink focus:ring-2 focus:ring-accent/40 disabled:bg-surface-muted";

/** The panel a form opens in, under the buttons: a title, the form, and a way out. */
export function Panel({ title, onClose, ar, tone = "neutral", children }: { title: string; onClose: () => void; ar: boolean; tone?: "neutral" | "money"; children: ReactNode }) {
  return (
    <section className={`rounded-2xl border p-5 md:p-6 animate-in slide-in-from-top-2 ${tone === "money" ? "border-green-100 bg-green-50/50" : "border-line bg-surface-subtle"}`}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h4 className={`text-base font-black ${tone === "money" ? "text-green-800" : "text-ink"}`}>{title}</h4>
        <button type="button" onClick={onClose} aria-label={ar ? "قفل" : "Close"} className="grid h-10 w-10 place-items-center rounded-full text-ink-muted hover:bg-surface-muted">
          <X size={18} />
        </button>
      </div>
      {children}
    </section>
  );
}

/** The one main button of a form. */
export function SaveButton({ busy, children, tone = "ink", disabled }: { busy: boolean; children: ReactNode; tone?: "ink" | "money" | "danger"; disabled?: boolean }) {
  const cls =
    tone === "money"
      ? "bg-green-600 text-white hover:bg-green-700 shadow-md shadow-green-100"
      : tone === "danger"
        ? "bg-danger text-white hover:opacity-90"
        : "bg-ink-slab text-white hover:bg-ink";
  return (
    <button type="submit" disabled={busy || disabled} className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-6 text-[15px] font-black transition-all active:scale-[0.98] disabled:opacity-50 ${cls}`}>
      {children}
    </button>
  );
}
