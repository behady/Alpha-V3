"use client";

// "Ortho pay" on a dentist's Settings tab: how much the orthodontist earns from each ortho payment
// (staff.orthoPay, read by the ortho payment route through readOrthoPay). Only shown when the
// clinic has Ortho instalment plans switched on. A percent of each payment, or a fixed amount from
// the down payment plus a fixed amount from each instalment.
import { useState } from "react";
import { Edit2, Save } from "lucide-react";
import { orthoPayFormFrom, orthoPayLine, toOrthoPay, type OrthoPayFormState } from "@/lib/ortho/orthoPayForm";
import type { OrthoPay } from "@/lib/ortho/share";
import { btnDark, btnGhost, fieldInput, fieldLabel, Section } from "./profileKit";

export default function OrthoPaySection({
  current,
  canEdit,
  isAr,
  onSave,
}: {
  current: OrthoPay | null;
  canEdit: boolean;
  isAr: boolean;
  /** Save the whole setting to staff.orthoPay. Resolves true when it was saved. */
  onSave: (pay: OrthoPay) => Promise<boolean>;
}) {
  const [form, setForm] = useState<OrthoPayFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const pay = form ? toOrthoPay(form) : null;

  const open = () => {
    setForm(orthoPayFormFrom(current));
    setTried(false);
  };

  const submit = async () => {
    setTried(true);
    if (!pay) return;
    setSaving(true);
    try {
      if (await onSave(pay)) setForm(null);
    } finally {
      setSaving(false);
    }
  };

  const choice = (mode: OrthoPayFormState["mode"], label: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={form?.mode === mode}
      onClick={() => form && setForm({ ...form, mode })}
      className={form?.mode === mode ? btnDark : btnGhost}
    >
      {label}
    </button>
  );

  const box = (key: "pct" | "fromDown" | "perInstalment", label: string, suffix?: string) => (
    <label key={key} className="block">
      <span className={fieldLabel}>{label}</span>
      <span className="relative block">
        <input
          type="number"
          min={0}
          max={key === "pct" ? 100 : undefined}
          step={key === "pct" ? "0.5" : "1"}
          inputMode="decimal"
          value={form?.[key] ?? ""}
          onChange={(e) => form && setForm({ ...form, [key]: e.target.value })}
          className={`${fieldInput} font-figure ${suffix ? "pe-9" : ""}`}
        />
        {suffix && (
          <span className="pointer-events-none absolute end-3.5 top-1/2 -translate-y-1/2 text-[14px] font-bold text-ink-muted">{suffix}</span>
        )}
      </span>
    </label>
  );

  return (
    <Section
      title={isAr ? "أجر التقويم" : "Ortho pay"}
      note={
        isAr
          ? "اللي بياخده الدكتور من كل دفعة في حالة تقويم: نسبة من الدفعة، أو مبلغ ثابت من المقدم ومن كل قسط."
          : "What this dentist earns from each payment on an ortho case: a percent of the payment, or a fixed amount from the down payment and from each instalment."
      }
      action={
        canEdit && !form ? (
          <button type="button" onClick={open} className={btnDark}>
            <Edit2 size={16} /> {isAr ? "تعديل" : "Change"}
          </button>
        ) : undefined
      }
    >
      {!form ? (
        <p className="text-[16px] font-extrabold text-ink">{orthoPayLine(current, isAr)}</p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          className="space-y-5"
        >
          <div role="radiogroup" aria-label={isAr ? "طريقة الأجر" : "How they are paid"} className="flex flex-wrap gap-2.5">
            {choice("percent", isAr ? "نسبة" : "Percent")}
            {choice("fixed", isAr ? "مبلغ ثابت" : "Fixed amount")}
          </div>

          {form.mode === "percent" ? (
            <div className="max-w-xs">{box("pct", isAr ? "% من كل دفعة" : "% of each payment", "%")}</div>
          ) : (
            <div className="grid max-w-xl grid-cols-1 gap-4 sm:grid-cols-2">
              {box("fromDown", isAr ? "من المقدم" : "From the down payment")}
              {box("perInstalment", isAr ? "من كل قسط" : "From each instalment")}
            </div>
          )}

          {tried && !pay && (
            <p role="alert" className="text-[14px] font-bold text-danger">
              {form.mode === "percent"
                ? isAr ? "اكتب نسبة من 0 لـ 100." : "Type a percent from 0 to 100."
                : isAr ? "اكتب المبلغين، صفر أو أكتر." : "Type both amounts, 0 or more."}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-accent px-6 py-3 text-[15px] font-bold text-ink disabled:opacity-50"
            >
              <Save size={16} /> {isAr ? "حفظ" : "Save"}
            </button>
            <button type="button" onClick={() => setForm(null)} className={`${btnGhost} px-5 py-3 text-[15px]`}>
              {isAr ? "إلغاء" : "Cancel"}
            </button>
          </div>
        </form>
      )}
    </Section>
  );
}
