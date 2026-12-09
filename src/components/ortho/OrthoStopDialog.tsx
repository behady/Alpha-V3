"use client";

/**
 * Stopping a case before it is paid up (owner/admin): pick one of four endings, each said in plain
 * words with what it does to the money, then confirm. Spec §6.
 */

import { useState } from "react";
import { Loader2, OctagonX } from "lucide-react";
import type { OrthoStopEnding } from "@/lib/ortho/types";
import { stopOrthoCase } from "@/lib/orthoApi";
import { tellIfMovedToNextDay } from "@/lib/moneyApi";
import { useUI } from "@/context/UIContext";
import { Field, Panel, SaveButton, errorText, fmtMoney, inputCls, readNumber } from "./orthoUi";

const ENDINGS: { id: OrthoStopEnding; en: [string, string]; ar: [string, string] }[] = [
  {
    id: "keepOwed",
    en: ["Keep what's owed", "Instalments already due stay owed. The future ones are dropped."],
    ar: ["يفضل عليه المستحق", "الأقساط اللي ميعادها جه تفضل عليه. اللي جاية تتلغي."],
  },
  {
    id: "writeOff",
    en: ["Write off the rest", "Nothing more is owed. The clinic keeps what was paid."],
    ar: ["نسامحه في الباقي", "مفيش حاجة تانية عليه. العيادة تاخد اللي اتدفع بس."],
  },
  {
    id: "finalAmount",
    en: ["Agree a final amount", "The whole case comes to this amount. The patient owes it, minus what was already paid."],
    ar: ["نتفق على مبلغ نهائي", "الحالة كلها تبقى بالمبلغ ده. المريض عليه المبلغ ده، ناقص اللي اتدفع بالفعل."],
  },
  {
    id: "refund",
    en: ["Give money back", "Hand part of the payments back to the patient. Nothing more is owed."],
    ar: ["نرجّع له فلوس", "نرجّع للمريض جزء من اللي دفعه. ومفيش حاجة تانية عليه."],
  },
];

export default function OrthoStopDialog({ caseId, paidInApp, totalPaid, ar, onDone, onCancel }: {
  caseId: string;
  /** What can go back: the payments taken here (the "paid before" figure cannot). */
  paidInApp: number;
  totalPaid: number;
  ar: boolean;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { showToast, confirm } = useUI();
  const [ending, setEnding] = useState<OrthoStopEnding | "">("");
  const [finalAmount, setFinalAmount] = useState("");
  const [refundAmount, setRefundAmount] = useState("");
  const [refundMethod, setRefundMethod] = useState("Cash");
  const [takeBackShare, setTakeBackShare] = useState(true);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ending) return showToast(ar ? "اختار الحالة هتتقفل إزاي." : "Choose how the case ends.", "error");
    const fin = readNumber(finalAmount);
    const ref = readNumber(refundAmount);
    if (ending === "finalAmount" && (!Number.isFinite(fin) || fin < 0)) return showToast(ar ? "اكتب المبلغ النهائي، صفر أو أكتر." : "Enter the final amount, zero or more.", "error");
    if (ending === "refund" && (!Number.isFinite(ref) || ref < 0.01)) return showToast(ar ? "اكتب مبلغ مرتجع أكبر من صفر." : "Enter a refund greater than zero.", "error");
    if (ending === "refund" && ref > paidInApp + 0.005) {
      return showToast(ar ? `المرتجع مينفعش يبقى أكتر من ${fmtMoney(paidInApp, ar)} اتدفعوا على الحالة.` : `The refund can't be more than the ${fmtMoney(paidInApp, ar)} paid on this case.`, "error");
    }
    const chosen = ENDINGS.find((x) => x.id === ending)!;
    const sure = await confirm(
      ar
        ? `توقيف الحالة: «${chosen.ar[0]}». ده مش هيترجع فيه. متأكد؟`
        : `Stop the case: "${chosen.en[0]}". This can't be undone. Are you sure?`,
    );
    if (!sure) return;
    setBusy(true);
    try {
      const res = await stopOrthoCase(caseId, {
        ending,
        note: note.trim(),
        ...(ending === "finalAmount" ? { finalAmount: fin } : {}),
        ...(ending === "refund" ? { refundAmount: ref, refundMethod, takeBackShare } : {}),
      });
      showToast(ar ? "الحالة اتوقّفت" : "The case was stopped", "success");
      tellIfMovedToNextDay(res);
      onDone();
    } catch (err) {
      showToast(errorText(err, ar), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title={ar ? "توقيف الحالة" : "Stop the case"} onClose={onCancel} ar={ar}>
      <form onSubmit={save} className="space-y-5">
        <p className="text-sm font-bold text-ink-body">
          {ar ? `اتدفع لحد دلوقتي: ` : `Paid so far: `}
          <span className="font-figure text-ink">{fmtMoney(totalPaid, ar)}</span>
        </p>
        <div role="radiogroup" className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {ENDINGS.map((x) => {
            const on = ending === x.id;
            const [title, body] = ar ? x.ar : x.en;
            return (
              <button
                key={x.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setEnding(x.id)}
                className={`min-h-20 rounded-2xl border-2 p-4 text-start transition-all ${on ? "border-ink-slab bg-surface shadow-sm" : "border-line bg-surface hover:border-line-strong"}`}
              >
                <span className="flex items-center gap-2 text-[15px] font-black text-ink">
                  <span className={`grid h-5 w-5 place-items-center rounded-full border-2 ${on ? "border-ink-slab" : "border-line-strong"}`}>
                    {on && <span className="h-2.5 w-2.5 rounded-full bg-ink-slab" />}
                  </span>
                  {title}
                </span>
                <span className="mt-1.5 block text-sm text-ink-body">{body}</span>
              </button>
            );
          })}
        </div>

        {ending === "finalAmount" && (
          <div className="max-w-xs">
            <Field label={ar ? "المبلغ النهائي للحالة كلها" : "Final amount for the whole case"}>
              <input type="number" inputMode="decimal" min={0} value={finalAmount} onChange={(e) => setFinalAmount(e.target.value)} className={inputCls} />
            </Field>
          </div>
        )}

        {ending === "refund" && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label={ar ? "المبلغ اللي هيرجع" : "Amount to give back"} hint={ar ? `لحد ${fmtMoney(paidInApp, ar)}` : `Up to ${fmtMoney(paidInApp, ar)}`}>
                <input type="number" inputMode="decimal" min={0} value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} className={inputCls} />
              </Field>
              <Field label={ar ? "هيرجع إزاي" : "Given back by"}>
                <select value={refundMethod} onChange={(e) => setRefundMethod(e.target.value)} className={inputCls}>
                  <option value="Cash">{ar ? "كاش" : "Cash"}</option>
                  <option value="Visa">{ar ? "كارت" : "Card"}</option>
                  <option value="InstaPay">InstaPay</option>
                </select>
              </Field>
            </div>
            <label className="flex min-h-10 cursor-pointer items-start gap-3 rounded-xl border border-line bg-surface p-4 text-[15px] font-bold text-ink">
              <input type="checkbox" checked={takeBackShare} onChange={(e) => setTakeBackShare(e.target.checked)} className="mt-0.5 h-5 w-5 accent-[var(--ink-slab)]" />
              <span>
                {ar ? "نسترجع نصيب أخصائي التقويم من المبلغ ده" : "Take the orthodontist's share of this amount back"}
                <span className="mt-1 block text-xs font-normal text-ink-muted">
                  {ar ? "بيتسجّل خصم عليه في صفحة الفريق." : "Written as a deduction on the Team page."}
                </span>
              </span>
            </label>
          </div>
        )}

        <Field label={ar ? "السبب (اختياري)" : "Reason (optional)"}>
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={inputCls} placeholder={ar ? "مثلاً: المريض سافر" : "e.g. the patient moved away"} />
        </Field>

        <div className="flex flex-wrap items-center gap-3">
          <SaveButton busy={busy} tone="danger" disabled={!ending}>
            {busy ? <Loader2 size={18} className="animate-spin" /> : <OctagonX size={18} />} {ar ? "وقّف الحالة" : "Stop the case"}
          </SaveButton>
          <button type="button" onClick={onCancel} className="min-h-12 rounded-xl px-5 text-[15px] font-bold text-ink-body hover:bg-surface-muted">
            {ar ? "إلغاء" : "Cancel"}
          </button>
        </div>
      </form>
    </Panel>
  );
}

/** The ending in words, for a stopped case's summary. */
export function stopEndingTitle(ending: OrthoStopEnding, ar: boolean): string {
  const x = ENDINGS.find((e) => e.id === ending);
  return x ? (ar ? x.ar[0] : x.en[0]) : ending;
}
