"use client";

// "Ortho pay" on a dentist's Settings tab: how much the orthodontist earns from each ortho payment
// (staff.orthoPay, read by the ortho payment route through readOrthoPay). Only shown when the
// clinic has Ortho instalment plans switched on. A percent of each payment, or a fixed amount from
// the down payment plus a fixed amount from each instalment.
//
// Below it, "Ortho days": whether this dentist does ortho (he then appears in the ortho booking
// list) and on which weekdays (staff.doesOrtho, staff.orthoDays; 0 = Sunday … 6 = Saturday, none
// ticked = every working day). Saved on its own, never together with the pay.
import { useState } from "react";
import { Edit2, Save } from "lucide-react";
import { orthoPayFormFrom, orthoPayLine, toOrthoPay, type OrthoPayFormState } from "@/lib/ortho/orthoPayForm";
import type { OrthoPay } from "@/lib/ortho/share";
import { normalizeOrthoDays } from "@/lib/ortho/orthoDays";
import { btnDark, btnGhost, DAYS_AR, DAYS_EN, fieldInput, fieldLabel, Section } from "./profileKit";

/** "Does ortho" and the ortho weekdays as the Settings tab shows and saves them. */
export type OrthoDaysSetting = {
  doesOrtho: boolean;
  /** 0 = Sunday … 6 = Saturday; [] = every working day. Kept when "Does ortho" is off. */
  orthoDays: number[];
  /** Write staff.doesOrtho and staff.orthoDays. Resolves true when it was saved. */
  onSave: (doesOrtho: boolean, orthoDays: number[]) => Promise<boolean>;
};

export default function OrthoPaySection({
  current,
  canEdit,
  isAr,
  onSave,
  days,
}: {
  current: OrthoPay | null;
  canEdit: boolean;
  isAr: boolean;
  /** Save the whole setting to staff.orthoPay. Resolves true when it was saved. */
  onSave: (pay: OrthoPay) => Promise<boolean>;
  /** "Does ortho" and his ortho days; absent = not shown. */
  days?: OrthoDaysSetting | null;
}) {
  return (
    <>
      <OrthoPayBlock current={current} canEdit={canEdit} isAr={isAr} onSave={onSave} />
      {days && <OrthoDaysBlock setting={days} canEdit={canEdit} isAr={isAr} />}
    </>
  );
}

function OrthoDaysBlock({ setting, canEdit, isAr }: { setting: OrthoDaysSetting; canEdit: boolean; isAr: boolean }) {
  const [form, setForm] = useState<{ doesOrtho: boolean; orthoDays: number[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const names = isAr ? DAYS_AR : DAYS_EN;
  const stored = normalizeOrthoDays(setting.orthoDays);

  const open = () => setForm({ doesOrtho: setting.doesOrtho, orthoDays: stored });

  const submit = async () => {
    if (!form) return;
    setSaving(true);
    try {
      if (await setting.onSave(form.doesOrtho, normalizeOrthoDays(form.orthoDays))) setForm(null);
    } finally {
      setSaving(false);
    }
  };

  const toggleDay = (day: number) => {
    if (!form) return;
    const has = form.orthoDays.includes(day);
    setForm({ ...form, orthoDays: normalizeOrthoDays(has ? form.orthoDays.filter((d) => d !== day) : [...form.orthoDays, day]) });
  };

  const daysLine = (list: number[]) =>
    list.length === 0 ? (isAr ? "كل أيام الشغل" : "Every working day") : list.map((d) => names[d]).join(isAr ? "، " : ", ");

  const helper = isAr ? "من غير اختيار = كل أيام الشغل" : "No day ticked = every working day";

  return (
    <Section
      title={isAr ? "أيام التقويم" : "Ortho days"}
      note={
        isAr
          ? "لو بيعمل تقويم، هيظهر في حجز زيارات التقويم في الأيام اللي تختارها."
          : "When this dentist does ortho, he shows up when booking ortho visits, on the days you pick."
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
        <p className="text-[16px] font-extrabold text-ink">
          {setting.doesOrtho
            ? `${isAr ? "بيعمل تقويم" : "Does ortho"} — ${daysLine(stored)}`
            : isAr ? "مش بيعمل تقويم" : "Does not do ortho"}
        </p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          className="space-y-5"
        >
          <button
            type="button"
            role="switch"
            aria-checked={form.doesOrtho}
            onClick={() => setForm({ ...form, doesOrtho: !form.doesOrtho })}
            className="flex min-h-12 w-full max-w-md items-center justify-between gap-4 rounded-2xl border border-line bg-surface px-4 py-3 text-start"
          >
            <span className="text-[16px] font-extrabold text-ink">{isAr ? "بيعمل تقويم" : "Does ortho"}</span>
            <span
              aria-hidden
              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${form.doesOrtho ? "bg-ortho" : "bg-line"}`}
            >
              <span
                className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-[inset-inline-start] ${form.doesOrtho ? "start-6" : "start-1"}`}
              />
            </span>
          </button>

          {form.doesOrtho && (
            <div>
              <div role="group" aria-label={isAr ? "أيام التقويم" : "Ortho days"} className="flex flex-wrap gap-2.5">
                {names.map((label, day) => {
                  const on = form.orthoDays.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      onClick={() => toggleDay(day)}
                      className={`min-h-11 min-w-[5.5rem] rounded-xl border px-4 py-2.5 text-[15px] font-bold transition-colors ${
                        on ? "border-ortho bg-ortho text-white" : "border-line bg-surface text-ink-body"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <p className="mt-3 text-[14px] font-semibold text-ink-muted">{helper}</p>
            </div>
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

function OrthoPayBlock({
  current,
  canEdit,
  isAr,
  onSave,
}: {
  current: OrthoPay | null;
  canEdit: boolean;
  isAr: boolean;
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
