"use client";

/**
 * Starting an ortho case: the plan's numbers, the orthodontist, and the table it makes, drawn live
 * before anything is saved so the desk can read it to the patient first.
 */

import { useMemo, useState } from "react";
import { AlertTriangle, Check, Loader2 } from "lucide-react";
import { localYmd } from "@/lib/clinicDate";
import { orthoState } from "@/lib/ortho/schedule";
import type { OrthoCase } from "@/lib/ortho/types";
import { startOrthoCase } from "@/lib/orthoApi";
import { useUI } from "@/context/UIContext";
import { Field, InstalmentTable, Panel, SaveButton, errorText, fmtMoney, inputCls, readNumber } from "./orthoUi";

export type OrthoDoctor = { id: string; name: string; hasOrthoPay: boolean };

export default function OrthoStartForm({ patientId, doctors, ar, onDone, onCancel }: {
  patientId: string;
  doctors: OrthoDoctor[];
  ar: boolean;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { showToast } = useUI();
  const today = localYmd();
  const [total, setTotal] = useState("");
  const [down, setDown] = useState("");
  const [months, setMonths] = useState("12");
  const [dueDay, setDueDay] = useState(String(Math.min(28, Number(today.slice(8, 10)) || 1)));
  const [startDate, setStartDate] = useState(today);
  const [doctorId, setDoctorId] = useState(doctors.length === 1 ? doctors[0].id : "");
  const [paidBefore, setPaidBefore] = useState(false);
  const [opening, setOpening] = useState("");
  const [busy, setBusy] = useState(false);

  const plan = {
    total: readNumber(total),
    down: down.trim() === "" ? 0 : readNumber(down),
    months: readNumber(months),
    dueDay: readNumber(dueDay),
    opening: paidBefore && opening.trim() !== "" ? readNumber(opening) : 0,
  };

  // The same checks the server makes, in the same words, so a mistake shows before Save.
  const problem = ((): string | null => {
    if (!Number.isFinite(plan.total) || plan.total <= 0) return ar ? "اكتب إجمالي أكبر من صفر." : "Enter a total greater than zero.";
    if (!Number.isFinite(plan.down) || plan.down < 0 || plan.down > plan.total) return ar ? "المقدم لازم يكون بين صفر والإجمالي." : "The down payment must be between 0 and the total.";
    if (!Number.isInteger(plan.months) || plan.months < 1 || plan.months > 60) return ar ? "عدد الشهور لازم يكون رقم صحيح من 1 لـ 60." : "Months must be a whole number from 1 to 60.";
    if (!Number.isFinite(plan.opening) || plan.opening < 0 || plan.opening > plan.total) return ar ? "المدفوع قبل كده لازم يكون بين صفر والإجمالي." : "Already paid must be between 0 and the total.";
    // A case may start on a later day (owner, 2026-12-09); the down payment can still be taken today.
    if (!startDate) return ar ? "اكتب تاريخ البداية." : "Enter the start date.";
    return null;
  })();

  const preview = useMemo(() => {
    if (problem) return null;
    const draft: OrthoCase = {
      id: "draft", patientId, patientName: "", doctorId, doctorName: "", doctorHistory: [],
      total: plan.total, downPayment: plan.down, months: plan.months, dueDay: plan.dueDay, startDate,
      openingPaid: plan.opening, labBills: [], status: "active",
    };
    return orthoState(draft, [], [], today);
  }, [problem, patientId, doctorId, plan.total, plan.down, plan.months, plan.dueDay, plan.opening, startDate, today]);

  const doctor = doctors.find((d) => d.id === doctorId);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (problem) return showToast(problem, "error");
    if (!doctorId) return showToast(ar ? "اختار أخصائي التقويم." : "Choose the orthodontist.", "error");
    setBusy(true);
    try {
      await startOrthoCase({
        patientId, doctorId, total: plan.total, downPayment: plan.down, months: plan.months, dueDay: plan.dueDay, startDate,
        ...(plan.opening > 0 ? { openingPaid: plan.opening } : {}),
      });
      showToast(ar ? "حالة التقويم بدأت" : "Ortho case started", "success");
      onDone();
    } catch (err) {
      showToast(errorText(err, ar), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title={ar ? "بداية حالة تقويم" : "Start an ortho case"} onClose={onCancel} ar={ar}>
      <form onSubmit={save} className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label={ar ? "إجمالي الحالة" : "Total for the case"}>
            <input type="number" inputMode="decimal" min={0} value={total} onChange={(e) => setTotal(e.target.value)} placeholder="30000" className={inputCls} />
          </Field>
          <Field label={ar ? "المقدم" : "Down payment"} hint={ar ? "مستحق يوم البداية، وممكن يتدفع قبلها" : "Due on the start day; you can take it earlier"}>
            <input type="number" inputMode="decimal" min={0} value={down} onChange={(e) => setDown(e.target.value)} placeholder="0" className={inputCls} />
          </Field>
          <Field label={ar ? "عدد الشهور" : "Months"} hint={ar ? "من 1 لـ 60" : "1 to 60"}>
            <input type="number" inputMode="numeric" min={1} max={60} step={1} value={months} onChange={(e) => setMonths(e.target.value)} className={inputCls} />
          </Field>
          <Field label={ar ? "يوم القسط في الشهر" : "Instalment day of the month"}>
            <select value={dueDay} onChange={(e) => setDueDay(e.target.value)} className={inputCls}>
              {Array.from({ length: 28 }, (_, i) => String(i + 1)).map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </Field>
          <Field label={ar ? "تاريخ البداية" : "Start date"} hint={ar ? "ممكن يبقى يوم جاي" : "Can be a later day"}>
            <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={inputCls} />
          </Field>
          <Field label={ar ? "أخصائي التقويم" : "Orthodontist"}>
            <select value={doctorId} onChange={(e) => setDoctorId(e.target.value)} className={inputCls}>
              <option value="" disabled>{ar ? "اختار…" : "Choose…"}</option>
              {doctors.map((d) => <option key={d.id} value={d.id}>{d.name || d.id}</option>)}
            </select>
          </Field>
        </div>

        {doctor && !doctor.hasOrthoPay && <NoOrthoPayNote name={doctor.name} ar={ar} />}

        <div className="rounded-xl border border-line bg-surface p-4">
          <label className="flex min-h-10 cursor-pointer items-center gap-3 text-[15px] font-bold text-ink">
            <input type="checkbox" checked={paidBefore} onChange={(e) => setPaidBefore(e.target.checked)} className="h-5 w-5 accent-[var(--ink-slab)]" />
            {ar ? "المريض دفع جزء قبل كده (قبل ما الحالة تتسجّل هنا)" : "The patient already paid some before (before the case was entered here)"}
          </label>
          {paidBefore && (
            <div className="mt-3 max-w-xs">
              <Field label={ar ? "المدفوع قبل كده" : "Already paid before"} hint={ar ? "مش هيتسجّل كدفعة النهارده" : "Not recorded as a payment today"}>
                <input type="number" inputMode="decimal" min={0} value={opening} onChange={(e) => setOpening(e.target.value)} className={inputCls} />
              </Field>
            </div>
          )}
        </div>

        {preview ? (
          <div className="space-y-3">
            <p className="text-sm font-bold text-ink-body">
              {ar ? "الجدول قبل الحفظ" : "The table before saving"} ·{" "}
              <span className="text-ink">{ar ? "الباقي" : "Remaining"}: <span className="font-figure">{fmtMoney(preview.remaining, ar)}</span></span>
            </p>
            <InstalmentTable rows={preview.instalments} months={plan.months} ar={ar} />
          </div>
        ) : (
          total.trim() !== "" && problem && <p className="text-sm font-bold text-danger">{problem}</p>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <SaveButton busy={busy} disabled={!!problem || !doctorId}>
            {busy ? <Loader2 size={18} className="animate-spin" /> : <Check size={18} />} {ar ? "ابدأ الحالة" : "Start the case"}
          </SaveButton>
          <button type="button" onClick={onCancel} className="min-h-12 rounded-xl px-5 text-[15px] font-bold text-ink-body hover:bg-surface-muted">
            {ar ? "إلغاء" : "Cancel"}
          </button>
        </div>
      </form>
    </Panel>
  );
}

/** "Dr X has no ortho pay set": payments still work, but give the orthodontist no share. */
export function NoOrthoPayNote({ name, ar }: { name: string; ar: boolean }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-warn/30 bg-warn-tint px-4 py-3 text-sm font-bold text-warn">
      <AlertTriangle size={18} className="mt-0.5 shrink-0" />
      <span>
        {ar
          ? `${name || "الأخصائي ده"} مالوش نسبة تقويم متسجّلة، فالدفعات مش هتديله نصيب. حدّدها من صفحة الفريق.`
          : `${name || "This orthodontist"} has no ortho pay set, so payments give them no share. Set it on the Team page.`}
      </span>
    </div>
  );
}
