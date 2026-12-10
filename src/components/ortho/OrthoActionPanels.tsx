"use client";

/**
 * The Ortho card's smaller forms: take a payment, add a lab bill, change the plan, move the case
 * to another orthodontist. Each opens under the card's buttons; the server checks everything again.
 */

import { useMemo, useState } from "react";
import { Check, CreditCard, Loader2 } from "lucide-react";
import { localYmd } from "@/lib/clinicDate";
import { orthoState } from "@/lib/ortho/schedule";
import type { OrthoCase, OrthoPayment } from "@/lib/ortho/types";
import { addOrthoLabBill, changeOrthoPlan, editOrthoPayment, moveOrthoDoctor, takeOrthoPayment } from "@/lib/orthoApi";
import { tellIfMovedToNextDay } from "@/lib/moneyApi";
import { sendPatientOrthoPaymentWhatsApp } from "@/lib/sendPatientPaymentWhatsAppClient";
import { useUI } from "@/context/UIContext";
import { Field, InstalmentTable, Panel, SaveButton, errorText, fmtDay, fmtMoney, inputCls, readNumber } from "./orthoUi";
import { NoOrthoPayNote, type OrthoDoctor } from "./OrthoStartForm";

const METHODS: { id: string; en: string; ar: string }[] = [
  { id: "Cash", en: "Cash", ar: "كاش" },
  { id: "Visa", en: "Card", ar: "كارت" },
  { id: "InstaPay", en: "InstaPay", ar: "InstaPay" },
];

/** A saved payment method in the reader's language; an unknown one is shown as saved. */
export function methodLabel(id: string, ar: boolean): string {
  const m = METHODS.find((x) => x.id === id);
  return m ? (ar ? m.ar : m.en) : id;
}

const cancelCls = "min-h-12 rounded-xl px-5 text-[15px] font-bold text-ink-body hover:bg-surface-muted";

// ---------------------------------------------------------------------------------------------

export function TakePaymentPanel({ c, remaining, suggested, doctor, ar, onPaid, onCancel }: {
  c: OrthoCase;
  remaining: number;
  /** What to fill in: the late money, else the next instalment. */
  suggested: number;
  doctor: OrthoDoctor | undefined;
  ar: boolean;
  onPaid: (paid: { id: string; date: string; amount: number }) => void;
  onCancel: () => void;
}) {
  const { showToast } = useUI();
  const today = localYmd();
  const [amount, setAmount] = useState(suggested > 0 ? String(Math.min(suggested, remaining)) : "");
  const [date, setDate] = useState(today);
  const [method, setMethod] = useState("Cash");
  const [busy, setBusy] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = readNumber(amount);
    if (!Number.isFinite(n) || n < 0.01) return showToast(ar ? "اكتب مبلغ أكبر من صفر." : "Enter an amount greater than zero.", "error");
    if (n > remaining + 0.005) return showToast(ar ? `المبلغ ده أكتر من ${fmtMoney(remaining, ar)} الباقيين على الحالة.` : `This is more than the ${fmtMoney(remaining, ar)} left on the case.`, "error");
    setBusy(true);
    try {
      const res = await takeOrthoPayment(c.id, { amount: n, method, ...(date !== today ? { date } : {}) });
      showToast(ar ? "الدفعة اتسجّلت" : "Payment saved", "success");
      // Close the day moved it to another day's sheet: say so, as the ledger screens do.
      tellIfMovedToNextDay(res);
      // The patient's ortho message (its own template, never the normal receipt as well). Not
      // awaited: the payment is saved either way; a failed send is said, as the Money tab says it.
      void sendPatientOrthoPaymentWhatsApp({ patientId: c.patientId, ledgerId: res.id, patientName: c.patientName }).then((wa) => {
        if (wa.error) showToast(`${ar ? "فشل إرسال واتساب" : "WhatsApp send failed"}: ${wa.error}`.trim(), "error");
      });
      onPaid({ id: res.id, date: res.date || date, amount: n });
    } catch (err) {
      showToast(errorText(err, ar), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title={ar ? "استلام دفعة تقويم" : "Take an ortho payment"} onClose={onCancel} ar={ar} tone="money">
      <form onSubmit={save} className="space-y-5">
        <p className="text-sm font-bold text-green-800">
          {ar ? "الباقي على الحالة" : "Left on the case"}: <span className="font-figure">{fmtMoney(remaining, ar)}</span>
        </p>
        {doctor && !doctor.hasOrthoPay && <NoOrthoPayNote name={doctor.name} ar={ar} />}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={ar ? "المبلغ" : "Amount"}>
            <input type="number" inputMode="decimal" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} className={`${inputCls} border-green-200 focus:border-green-500`} autoFocus />
          </Field>
          <Field label={ar ? "التاريخ" : "Date"}>
            {/* A case may start on a later day and take money before it (owner, 2026-12-09); the server holds the exact earliest day. */}
            <input type="date" min={c.startDate <= today ? c.startDate : undefined} max={today} value={date} onChange={(e) => setDate(e.target.value)} className={`${inputCls} border-green-200 focus:border-green-500`} />
          </Field>
        </div>
        <div>
          <span className="mb-1.5 block text-sm font-bold text-ink-strong">{ar ? "طريقة الدفع" : "Paid by"}</span>
          <div role="radiogroup" className="flex flex-wrap gap-2">
            {METHODS.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={method === m.id}
                onClick={() => setMethod(m.id)}
                className={`min-h-12 rounded-xl border px-5 text-[15px] font-black transition-all ${method === m.id ? "border-green-600 bg-green-600 text-white shadow-sm" : "border-green-200 bg-white text-green-700 hover:border-green-300"}`}
              >
                {ar ? m.ar : m.en}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SaveButton busy={busy} tone="money">
            {busy ? <Loader2 size={18} className="animate-spin" /> : <CreditCard size={18} />} {ar ? "سجّل الدفعة" : "Save payment"}
          </SaveButton>
          <button type="button" onClick={onCancel} className={cancelCls}>{ar ? "إلغاء" : "Cancel"}</button>
        </div>
      </form>
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------

export function LabBillPanel({ caseId, ar, onDone, onCancel }: { caseId: string; ar: boolean; onDone: () => void; onCancel: () => void }) {
  const { showToast } = useUI();
  const today = localYmd();
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = readNumber(amount);
    if (!Number.isFinite(n) || n < 0.01) return showToast(ar ? "اكتب مبلغ أكبر من صفر." : "Enter an amount greater than zero.", "error");
    setBusy(true);
    try {
      await addOrthoLabBill(caseId, { amount: n, date, ...(note.trim() ? { note: note.trim() } : {}) });
      showToast(ar ? "فاتورة المعمل اتضافت" : "Lab bill added", "success");
      onDone();
    } catch (err) {
      showToast(errorText(err, ar), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title={ar ? "إضافة فاتورة معمل" : "Add a lab bill"} onClose={onCancel} ar={ar}>
      <form onSubmit={save} className="space-y-5">
        <p className="text-sm text-ink-body">
          {ar ? "فاتورة المعمل بتتخصم من أول فلوس تدخل قبل نسبة الأخصائي." : "A lab bill comes off the first money in, before the orthodontist's percentage."}
        </p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field label={ar ? "المبلغ" : "Amount"}>
            <input type="number" inputMode="decimal" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} autoFocus />
          </Field>
          <Field label={ar ? "التاريخ" : "Date"}>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
          </Field>
          <Field label={ar ? "ملاحظة (اختياري)" : "Note (optional)"}>
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} className={inputCls} />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SaveButton busy={busy}>{busy ? <Loader2 size={18} className="animate-spin" /> : <Check size={18} />} {ar ? "أضف" : "Add"}</SaveButton>
          <button type="button" onClick={onCancel} className={cancelCls}>{ar ? "إلغاء" : "Cancel"}</button>
        </div>
      </form>
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------

export function ChangePlanPanel({ c, payments, refunds, ar, onDone, onCancel }: {
  c: OrthoCase; payments: OrthoPayment[]; refunds: OrthoPayment[]; ar: boolean; onDone: () => void; onCancel: () => void;
}) {
  const { showToast } = useUI();
  const today = localYmd();
  const [total, setTotal] = useState(String(c.total));
  const [months, setMonths] = useState(String(c.months));
  const [dueDay, setDueDay] = useState(String(c.dueDay));
  const [busy, setBusy] = useState(false);

  const paid = c.openingPaid + payments.reduce((a, p) => a + p.amount, 0);
  const next = { total: readNumber(total), months: readNumber(months), dueDay: readNumber(dueDay) };
  const problem = ((): string | null => {
    if (!Number.isFinite(next.total) || next.total <= 0) return ar ? "اكتب إجمالي أكبر من صفر." : "Enter a total greater than zero.";
    if (next.total < c.downPayment) return ar ? "الإجمالي مينفعش يبقى أقل من المقدم." : "The total can't be less than the down payment.";
    if (next.total < paid - 0.005) return ar ? `الإجمالي مينفعش يبقى أقل من ${fmtMoney(paid, ar)} اتدفعوا بالفعل.` : `The total can't be less than the ${fmtMoney(paid, ar)} already paid.`;
    if (!Number.isInteger(next.months) || next.months < 1 || next.months > 60) return ar ? "عدد الشهور لازم يكون رقم صحيح من 1 لـ 60." : "Months must be a whole number from 1 to 60.";
    return null;
  })();
  const preview = useMemo(
    () => (problem ? null : orthoState({ ...c, total: next.total, months: next.months, dueDay: next.dueDay }, payments, refunds, today)),
    [problem, c, next.total, next.months, next.dueDay, payments, refunds, today],
  );

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (problem) return showToast(problem, "error");
    const change: { total?: number; months?: number; dueDay?: number } = {};
    if (next.total !== c.total) change.total = next.total;
    if (next.months !== c.months) change.months = next.months;
    if (next.dueDay !== c.dueDay) change.dueDay = next.dueDay;
    if (Object.keys(change).length === 0) return onCancel();
    setBusy(true);
    try {
      await changeOrthoPlan(c.id, change);
      showToast(ar ? "الخطة اتغيّرت" : "Plan changed", "success");
      onDone();
    } catch (err) {
      showToast(errorText(err, ar), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title={ar ? "تغيير الخطة" : "Change the plan"} onClose={onCancel} ar={ar}>
      <form onSubmit={save} className="space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field label={ar ? "إجمالي الحالة" : "Total for the case"}>
            <input type="number" inputMode="decimal" min={0} value={total} onChange={(e) => setTotal(e.target.value)} className={inputCls} />
          </Field>
          <Field label={ar ? "عدد الشهور" : "Months"}>
            <input type="number" inputMode="numeric" min={1} max={60} step={1} value={months} onChange={(e) => setMonths(e.target.value)} className={inputCls} />
          </Field>
          <Field label={ar ? "يوم القسط في الشهر" : "Instalment day of the month"}>
            <select value={dueDay} onChange={(e) => setDueDay(e.target.value)} className={inputCls}>
              {Array.from({ length: 28 }, (_, i) => String(i + 1)).map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </Field>
        </div>
        {preview ? (
          <div className="space-y-3">
            <p className="text-sm font-bold text-ink-body">{ar ? "الجدول الجديد، والدفعات اللي فاتت متوزّعة عليه" : "The new table, with the payments so far applied to it"}</p>
            <InstalmentTable rows={preview.instalments} months={next.months} ar={ar} />
          </div>
        ) : (
          problem && <p className="text-sm font-bold text-danger">{problem}</p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <SaveButton busy={busy} disabled={!!problem}>{busy ? <Loader2 size={18} className="animate-spin" /> : <Check size={18} />} {ar ? "احفظ الخطة" : "Save the plan"}</SaveButton>
          <button type="button" onClick={onCancel} className={cancelCls}>{ar ? "إلغاء" : "Cancel"}</button>
        </div>
      </form>
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------

export function MoveDoctorPanel({ c, doctors, ar, onDone, onCancel }: { c: OrthoCase; doctors: OrthoDoctor[]; ar: boolean; onDone: () => void; onCancel: () => void }) {
  const { showToast } = useUI();
  const today = localYmd();
  // Not before the start or the last move.
  const earliest = c.doctorHistory.reduce((a, h) => (typeof h.from === "string" && h.from > a ? h.from : a), c.startDate);
  const others = doctors.filter((d) => d.id !== c.doctorId);
  const [doctorId, setDoctorId] = useState(others.length === 1 ? others[0].id : "");
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const chosen = doctors.find((d) => d.id === doctorId);
  // Not started yet: the new orthodontist takes the case from its start, in place of the first one.
  const notStarted = c.startDate > today;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!doctorId) return showToast(ar ? "اختار أخصائي التقويم." : "Choose the orthodontist.", "error");
    setBusy(true);
    try {
      await moveOrthoDoctor(c.id, doctorId, notStarted ? undefined : date);
      showToast(ar ? "الحالة اتنقلت" : "Case moved", "success");
      onDone();
    } catch (err) {
      showToast(errorText(err, ar), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title={ar ? "نقل الحالة لأخصائي تاني" : "Move to another orthodontist"} onClose={onCancel} ar={ar}>
      <form onSubmit={save} className="space-y-5">
        <p className="text-sm text-ink-body">
          {ar
            ? `دلوقتي مع ${c.doctorName || "—"}. الدفعات اللي فاتت بتفضل بنصيبها؛ الجديدة تروح للأخصائي الجديد.`
            : `Now with ${c.doctorName || "—"}. Past payments keep their share; new ones go to the new orthodontist.`}
        </p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={ar ? "الأخصائي الجديد" : "New orthodontist"}>
            <select value={doctorId} onChange={(e) => setDoctorId(e.target.value)} className={inputCls}>
              <option value="" disabled>{ar ? "اختار…" : "Choose…"}</option>
              {others.map((d) => <option key={d.id} value={d.id}>{d.name || d.id}</option>)}
            </select>
          </Field>
          {notStarted ? (
            <p className="self-end rounded-xl border border-line bg-surface px-4 py-3 text-[15px] font-bold text-ink">
              {ar ? `الحالة لسه مبدأتش: الأخصائي الجديد هياخدها من البداية (${fmtDay(c.startDate, ar)}).` : `The case has not started: the new orthodontist takes it from the start (${fmtDay(c.startDate, ar)}).`}
            </p>
          ) : (
            <Field label={ar ? "من تاريخ" : "From"} hint={ar ? `من ${fmtDay(earliest, ar)} لحد النهارده` : `${fmtDay(earliest, ar)} to today`}>
              <input type="date" min={earliest} max={today} value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
            </Field>
          )}
        </div>
        {chosen && !chosen.hasOrthoPay && <NoOrthoPayNote name={chosen.name} ar={ar} />}
        <div className="flex flex-wrap items-center gap-3">
          <SaveButton busy={busy} disabled={!doctorId}>{busy ? <Loader2 size={18} className="animate-spin" /> : <Check size={18} />} {ar ? "انقل" : "Move"}</SaveButton>
          <button type="button" onClick={onCancel} className={cancelCls}>{ar ? "إلغاء" : "Cancel"}</button>
        </div>
      </form>
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------

/** Correcting an ortho payment (R27): its amount, day or method. The table and the share redraw. */
export function EditPaymentPanel({ c, payment, method: oldMethod, maxAmount, ar, onDone, onCancel }: {
  c: OrthoCase;
  payment: OrthoPayment;
  method: string;
  /** What the case still owes without this payment: the most it may now be. */
  maxAmount: number;
  ar: boolean;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { showToast } = useUI();
  const today = localYmd();
  const [amount, setAmount] = useState(String(payment.amount));
  const [date, setDate] = useState(payment.date);
  const [method, setMethod] = useState(oldMethod || "Cash");
  const [busy, setBusy] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = readNumber(amount);
    if (!Number.isFinite(n) || n < 0.01) return showToast(ar ? "اكتب مبلغ أكبر من صفر." : "Enter an amount greater than zero.", "error");
    if (n > maxAmount + 0.005) return showToast(ar ? `المبلغ ده أكتر من ${fmtMoney(maxAmount, ar)} الباقيين على الحالة.` : `This is more than the ${fmtMoney(maxAmount, ar)} left on the case.`, "error");
    const change: { amount?: number; date?: string; method?: string } = {};
    if (n !== payment.amount) change.amount = n;
    if (date !== payment.date) change.date = date;
    if (method !== oldMethod) change.method = method;
    if (Object.keys(change).length === 0) return onCancel();
    setBusy(true);
    try {
      await editOrthoPayment(payment.id, change);
      showToast(ar ? "الدفعة اتعدّلت" : "Payment changed", "success");
      onDone();
    } catch (err) {
      showToast(errorText(err, ar), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title={ar ? "تعديل دفعة تقويم" : "Edit an ortho payment"} onClose={onCancel} ar={ar} tone="money">
      <form onSubmit={save} className="space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={ar ? "المبلغ" : "Amount"} hint={ar ? `لحد ${fmtMoney(maxAmount, ar)}` : `Up to ${fmtMoney(maxAmount, ar)}`}>
            <input type="number" inputMode="decimal" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} className={`${inputCls} border-green-200 focus:border-green-500`} autoFocus />
          </Field>
          <Field label={ar ? "التاريخ" : "Date"}>
            {/* A payment taken before a later start keeps its own day as a valid choice; the server holds the exact earliest day. */}
            <input type="date" min={c.startDate <= today ? (payment.date < c.startDate ? payment.date : c.startDate) : undefined} max={today} value={date} onChange={(e) => setDate(e.target.value)} className={`${inputCls} border-green-200 focus:border-green-500`} />
          </Field>
        </div>
        <div>
          <span className="mb-1.5 block text-sm font-bold text-ink-strong">{ar ? "طريقة الدفع" : "Paid by"}</span>
          <div role="radiogroup" className="flex flex-wrap gap-2">
            {METHODS.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={method === m.id}
                onClick={() => setMethod(m.id)}
                className={`min-h-12 rounded-xl border px-5 text-[15px] font-black transition-all ${method === m.id ? "border-green-600 bg-green-600 text-white shadow-sm" : "border-green-200 bg-white text-green-700 hover:border-green-300"}`}
              >
                {ar ? m.ar : m.en}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SaveButton busy={busy} tone="money">{busy ? <Loader2 size={18} className="animate-spin" /> : <Check size={18} />} {ar ? "احفظ التعديل" : "Save the change"}</SaveButton>
          <button type="button" onClick={onCancel} className={cancelCls}>{ar ? "إلغاء" : "Cancel"}</button>
        </div>
      </form>
    </Panel>
  );
}
