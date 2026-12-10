"use client";

/**
 * Bill on the Plan tab (dentist web part 8): take the payment for the ticked jobs' charges.
 *
 * The same door, the same rules as the Money tab and the visit's money tab: one payment row per
 * charge through `createPayment` (lib/moneyApi, the ledger route), Cash / Card / Instapay, a part
 * payment leaves the rest on the balance, and one amount over several jobs is spread oldest charge
 * first (`allocateOldestFirst`). The server re-checks every figure; this only asks.
 */

import { useState } from "react";
import { Loader2, X } from "lucide-react";
import { parseNumberInput } from "./builderState";
import type { BillRow } from "./jobActions";
import type { Lang } from "@/lib/plansV2";

/** Cash, and the two things Egyptian clinics are handed instead of it (as on the visit's money tab). */
const METHODS = [
  { id: "Cash", en: "Cash", ar: "كاش" },
  { id: "Card", en: "Card", ar: "فيزا" },
  { id: "Instapay", en: "Instapay", ar: "انستاباي" },
];

const fmt = (n: number) => (Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export default function BillDialog({
  rows,
  currencyLabel,
  lang,
  onClose,
  onPay,
}: {
  rows: BillRow[];
  currencyLabel: string;
  lang: Lang;
  onClose: () => void;
  /** Resolves true when the payment was recorded (the dialog then closes). */
  onPay: (amount: number, method: string) => Promise<boolean>;
}) {
  const ar = lang === "ar";
  const due = r2(rows.reduce((a, r) => a + r.balance, 0));
  const [text, setText] = useState(due ? String(due) : "");
  const [method, setMethod] = useState("Cash");
  const [busy, setBusy] = useState(false);
  const amount = Math.max(0, parseNumberInput(text) ?? 0);
  const over = amount > due + 0.009;
  const part = amount > 0 && amount < due - 0.009;
  const title = rows.length > 1 ? (ar ? `الدفع · ${rows.length} علاجات` : `Bill · ${rows.length} treatments`) : `${ar ? "الدفع" : "Bill"} · ${rows[0]?.name || ""}`;

  const pay = async () => {
    if (busy || !(amount > 0) || over) return;
    setBusy(true);
    try {
      if (await onPay(r2(amount), method)) onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[210] flex items-center justify-center bg-ink-slab/40 p-4" role="dialog" aria-modal="true" aria-label={title} dir={ar ? "rtl" : "ltr"}>
      <div className="w-full max-w-[440px] rounded-2xl border border-line bg-surface shadow-2xl">
        <div className="flex items-center gap-3 border-b border-line px-5 py-4">
          <span className="flex-1 text-[16px] font-black text-ink">{title}</span>
          <button type="button" onClick={onClose} aria-label={ar ? "اقفل" : "Close"} className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-subtle">
            <X size={16} aria-hidden />
          </button>
        </div>
        <div className="space-y-1.5 px-5 py-4">
          {rows.map((r) => (
            <div key={r.chargeId} className="flex items-baseline gap-3 text-[13.5px]">
              <span className="min-w-0 flex-1 truncate font-semibold text-ink">{r.name}</span>
              <span className="tabular-nums font-bold text-ink">{fmt(r.charged)}</span>
              {r.paid > 0 && <span className="tabular-nums text-[12px] font-medium text-ink-muted">− {fmt(r.paid)}</span>}
            </div>
          ))}
          <div className="mt-3 flex items-baseline justify-between border-t border-line pt-3">
            <span className="text-[12.5px] font-bold uppercase tracking-wider text-ink-muted">{ar ? "المطلوب دلوقتي" : "To pay now"}</span>
            <span className="text-[18px] font-black tabular-nums text-ink">
              {fmt(due)} {currencyLabel}
            </span>
          </div>
        </div>
        <div className="space-y-3 border-t border-line px-5 py-4">
          <input
            inputMode="decimal"
            aria-label={ar ? "المبلغ" : "Amount"}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="h-11 w-full rounded-xl border border-line bg-surface px-3 text-end text-[16px] font-black tabular-nums text-ink outline-none focus:border-ink-slab"
          />
          <div className="flex gap-2">
            {METHODS.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMethod(m.id)}
                aria-pressed={method === m.id}
                className={`h-9 flex-1 rounded-xl border text-[13px] font-bold ${method === m.id ? "border-ink-slab bg-ink-slab text-white" : "border-line bg-surface text-ink"}`}
              >
                {ar ? m.ar : m.en}
              </button>
            ))}
          </div>
          {part && (
            <p className="text-[12.5px] font-medium text-ink-muted">
              {ar ? `دفعة جزئية · ${fmt(r2(due - amount))} هيفضلوا على الحساب` : `Part payment · ${fmt(r2(due - amount))} will stay on the balance`}
            </p>
          )}
          {over && <p className="text-[12.5px] font-bold text-danger">{ar ? "المبلغ أكبر من المطلوب" : "That is more than is owed"}</p>}
          <button
            type="button"
            onClick={pay}
            disabled={busy || !(amount > 0) || over}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent text-[14px] font-bold text-ink-on-accent hover:bg-accent-strong disabled:opacity-45"
          >
            {busy && <Loader2 size={15} className="animate-spin" aria-hidden />}
            {ar ? `خد الدفعة · ${fmt(Math.min(amount, due))}` : `Take payment · ${fmt(Math.min(amount, due))}`}
          </button>
        </div>
      </div>
    </div>
  );
}
