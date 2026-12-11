"use client";

/**
 * The pay pop-up's "what is this payment for": the patient's services that still owe something,
 * each with a checkbox and what is left on it, and the total of the ticked ones.
 *
 * Nothing ticked is a general payment on account, exactly as before. Ticked services are filled
 * oldest first (lib/paymentSplit); `SplitPreview` shows that split live under the amount box so
 * the desk sees where the money goes before saving. Pure view: the parent holds the ticks.
 */

import { Check } from "lucide-react";
import { money2, splitPaymentOldestFirst } from "@/lib/paymentSplit";

export type PayService = {
  id: string;
  /** The treatment's name as listed (no teeth). */
  name: string;
  teeth?: string;
  /** YYYY-MM-DD. */
  date: string;
  /** What is still unpaid on it (the patient's part). */
  remaining: number;
};

const fmt = (n: number, ar: boolean) => (Number(n) || 0).toLocaleString(ar ? "ar-EG" : "en-US", { maximumFractionDigits: 2 });

export default function PayServicesPicker({
  ar,
  currencyLabel,
  services,
  ticked,
  onToggle,
  disabled = false,
}: {
  ar: boolean;
  currencyLabel: string;
  services: PayService[];
  ticked: string[];
  onToggle: (id: string) => void;
  disabled?: boolean;
}) {
  const total = money2(services.filter((s) => ticked.includes(s.id)).reduce((t, s) => t + s.remaining, 0));
  if (services.length === 0) return null;
  return (
    <div className="rounded-xl border border-line bg-surface">
      <div className="flex items-baseline justify-between gap-3 border-b border-line px-3 py-2">
        <span className="text-[11px] font-bold text-ink-muted">{ar ? "الخدمات اللي عليها مبلغ" : "Services with something unpaid"}</span>
        <span className="text-[11px] font-bold text-ink-muted">{ar ? "اختار اللي هيدفع عنها" : "Tick what this pays for"}</span>
      </div>
      <ul className="max-h-56 divide-y divide-line overflow-y-auto overscroll-contain" role="group" aria-label={ar ? "الخدمات" : "Services"}>
        {services.map((s) => {
          const on = ticked.includes(s.id);
          return (
            <li key={s.id}>
              <label className={`flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 transition-colors ${on ? "bg-surface-muted" : "hover:bg-surface-muted/60"} ${disabled ? "pointer-events-none opacity-60" : ""}`}>
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => onToggle(s.id)}
                  disabled={disabled}
                  className="size-5 shrink-0 accent-[var(--color-ink-slab)]"
                />
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-sm font-bold leading-snug text-ink">
                    {s.name}
                    {s.teeth && (
                      <span className="ms-1.5 text-[11px] font-semibold text-ink-muted">
                        {ar ? "سن" : "tooth"} <span dir="ltr" className="tabular-nums">{s.teeth}</span>
                      </span>
                    )}
                  </span>
                  <span className="block text-[11px] font-semibold tabular-nums text-ink-muted">{s.date}</span>
                </span>
                <span className="shrink-0 text-end">
                  <span className="block text-sm font-black tabular-nums text-ink">{fmt(s.remaining, ar)}</span>
                  <span className="block text-[10px] font-bold text-ink-muted">{ar ? "متبقي" : "left"}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <div className="flex items-baseline justify-between gap-3 border-t border-line px-3 py-2">
        <span className="text-xs font-bold text-ink-muted">
          {ticked.length === 0
            ? ar ? "مفيش خدمة متعلّمة — دفعة عامة تحت الحساب" : "Nothing ticked — a general payment on account"
            : ar ? `إجمالي المختار (${fmt(ticked.length, ar)})` : `Ticked total (${ticked.length})`}
        </span>
        {ticked.length > 0 && (
          <span className="text-base font-black tabular-nums text-ink">
            {fmt(total, ar)} <span className="text-[10px] font-bold text-ink-muted">{currencyLabel}</span>
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * Where the amount typed goes, live: each ticked service the money reaches (oldest first) with its
 * share, and anything beyond them as money on account. Nothing when nothing is ticked or typed.
 */
export function SplitPreview({
  ar,
  currencyLabel,
  services,
  ticked,
  amount,
}: {
  ar: boolean;
  currencyLabel: string;
  services: PayService[];
  ticked: string[];
  amount: number;
}) {
  const chosen = services.filter((s) => ticked.includes(s.id));
  const value = money2(amount);
  if (chosen.length === 0 || value <= 0) return null;
  const split = splitPaymentOldestFirst(chosen, value);
  const byId = new Map(chosen.map((s) => [s.id, s]));
  const short = money2(split.tickedTotal - value);
  return (
    <div className="mt-2 rounded-xl border border-line bg-surface px-3 py-2" aria-live="polite">
      <p className="mb-1 text-[11px] font-bold text-ink-muted">{ar ? "هيتوزّع كده (الأقدم الأول):" : "It will be shared like this (oldest first):"}</p>
      <ul className="space-y-0.5">
        {split.parts.map((p) => {
          const s = byId.get(p.procedureId)!;
          const settled = p.amount >= money2(s.remaining) - 0.005;
          return (
            <li key={p.procedureId} className="flex items-baseline justify-between gap-3 text-xs">
              <span className="min-w-0 break-words font-semibold text-ink-body">
                {s.name}
                {s.teeth && <span className="ms-1 text-ink-muted" dir="ltr">({s.teeth})</span>}
                {settled && <Check size={12} className="ms-1 inline text-emerald-600" aria-label={ar ? "اتسدّدت" : "settled"} />}
              </span>
              <span className="shrink-0 font-black tabular-nums text-ink">{fmt(p.amount, ar)}</span>
            </li>
          );
        })}
        {split.extra > 0 && (
          <li className="flex items-baseline justify-between gap-3 text-xs">
            <span className="font-semibold text-ink-body">{ar ? "الزيادة — دفعة تحت الحساب" : "The rest — on account"}</span>
            <span className="shrink-0 font-black tabular-nums text-ink">{fmt(split.extra, ar)}</span>
          </li>
        )}
      </ul>
      <p className="mt-1 border-t border-line pt-1 text-[11px] font-bold text-ink-muted">
        {ar ? "إيصال واحد بـ" : "One receipt for"} <span className="tabular-nums text-ink">{fmt(value, ar)}</span> {currencyLabel}
        {short > 0.005 && (ar ? ` · يفضل ${fmt(short, ar)} على الخدمات دي` : ` · ${fmt(short, ar)} still left on these`)}
      </p>
    </div>
  );
}
