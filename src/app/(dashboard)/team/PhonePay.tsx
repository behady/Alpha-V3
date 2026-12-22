"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Edit2, Loader2 } from "lucide-react";
import { weeklyMinutes, type Schedule } from "@/lib/hrClient";
import { useUI } from "@/context/UIContext";
import PhoneSheet, { sheetButton, sheetButtonOn } from "@/components/shared/PhoneSheet";
import { clockText, DAYS_AR, DAYS_EN, fieldInput, fieldLabel, hoursShort, Section, type PayDraft } from "./profileKit";
import type { LeaveGuard } from "./StaffProfile";

/** The Egyptian working week starts on Saturday. */
const WEEK = [6, 0, 1, 2, 3, 4, 5];
const OFF = { active: false, start: "13:00", end: "21:00" };
const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

type NumberKey = "baseSalary" | "commissionPercentage" | "overtimeMultiplier" | "discountLimitPercent";

/**
 * Salary, rates and shifts on a phone, edited in place: there is no "edit mode" to find first. What
 * was changed is kept apart from what is stored until Save, a bar says so for as long as that is
 * true, and leaving the tab or the person asks first (`leaveGuardRef`). One Save, the desktop's own.
 */
export default function PhonePay({
  saved,
  dentist,
  staffIsAdmin,
  scheduleAssumed,
  saving,
  isAr,
  onSave,
  leaveGuardRef,
  focusSalary,
  onSalaryFocused,
}: {
  /** What is stored now. */
  saved: PayDraft;
  dentist: boolean;
  /** The Owner and Admins have no discount limit, so they are not offered one. */
  staffIsAdmin: boolean;
  scheduleAssumed: boolean;
  saving: boolean;
  isAr: boolean;
  onSave: (draft: PayDraft) => Promise<boolean>;
  leaveGuardRef: LeaveGuard;
  focusSalary: boolean;
  onSalaryFocused: () => void;
}) {
  const { showToast } = useUI();
  // Only the fields that were touched, so a rate saved elsewhere on this tab is never put back.
  const [patch, setPatch] = useState<Partial<PayDraft>>({});
  /** The number boxes as typed ("12.", ""), which a number cannot hold. */
  const [typed, setTyped] = useState<Partial<Record<NumberKey, string>>>({});
  const [openDay, setOpenDay] = useState<number | null>(null);
  /** "Apply to all" was the last change: the save bar says so, where the next tap belongs. */
  const [applied, setApplied] = useState(false);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const salaryRef = useRef<HTMLInputElement>(null);

  const draft: PayDraft = { ...saved, ...patch };
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const days = isAr ? DAYS_AR : DAYS_EN;
  const dayOf = (i: number) => draft.schedule[i] ?? OFF;

  useEffect(() => {
    leaveGuardRef.current = dirty ? (go) => setLeaving(() => go) : null;
    return () => {
      leaveGuardRef.current = null;
    };
  }, [dirty, leaveGuardRef]);

  useEffect(() => {
    if (!focusSalary) return;
    salaryRef.current?.scrollIntoView({ block: "center" });
    salaryRef.current?.focus({ preventScroll: true });
    salaryRef.current?.select();
    onSalaryFocused();
  }, [focusSalary, onSalaryFocused]);

  const setDay = (i: number, change: Partial<Schedule[number]>) => {
    setApplied(false);
    setPatch((p) => {
      const schedule = p.schedule ?? saved.schedule;
      return { ...p, schedule: { ...schedule, [i]: { ...(schedule[i] ?? OFF), ...change } } };
    });
  };
  const reset = () => {
    setPatch({});
    setTyped({});
    setOpenDay(null);
    setApplied(false);
  };
  const save = async (): Promise<boolean> => {
    const limit = draft.discountLimitPercent;
    const ratesOk =
      draft.baseSalary >= 0 &&
      draft.commissionPercentage >= 0 &&
      draft.commissionPercentage <= 100 &&
      draft.overtimeMultiplier >= 1 &&
      (limit === null || (limit >= 0 && limit <= 100));
    if (!ratesOk) {
      showToast(isAr ? "راجع الأرقام: النسبة من 0 لـ 100، والساعة الزيادة 1 أو أكتر" : "Check the numbers: rates run from 0 to 100, and extra hours from 1", "error");
      return false;
    }
    const ok = await onSave(draft);
    if (ok) reset();
    return ok;
  };

  /** The hours "apply to all" copies: the day that is open, else the week's first working day. */
  const source = openDay !== null && dayOf(openDay).active ? openDay : WEEK.find((i) => dayOf(i).active);
  const span = (d: Schedule[number]) => <bdi className="font-figure">{clockText(d.start, isAr)} – {clockText(d.end, isAr)}</bdi>;
  const applyAll = () => {
    if (source === undefined) return;
    const { start, end } = dayOf(source);
    const schedule = { ...draft.schedule };
    for (const i of WEEK) if (dayOf(i).active) schedule[i] = { ...dayOf(i), start, end };
    if (JSON.stringify(schedule) === JSON.stringify(draft.schedule)) {
      showToast(isAr ? "كل أيام الشغل على نفس المواعيد" : "Every working day already has these hours", "info");
      return;
    }
    setPatch((p) => ({ ...p, schedule }));
    setApplied(true);
  };

  const number = (key: NumberKey, label: string, unit: string, placeholder?: string) => (
    <label className="block min-w-0">
      <span className={fieldLabel}>{label}</span>
      <span className="flex min-h-[42px] items-center rounded-xl border border-line-strong bg-surface px-3 focus-within:border-ink-slab focus-within:ring-2 focus-within:ring-accent">
        <input
          ref={key === "baseSalary" ? salaryRef : undefined}
          type="number"
          min={0}
          step="any"
          inputMode="decimal"
          value={typed[key] ?? String(saved[key] ?? "")}
          placeholder={placeholder}
          onChange={(e) => {
            const raw = e.target.value;
            setTyped((t) => ({ ...t, [key]: raw }));
            setPatch((p) => ({ ...p, [key]: raw === "" ? (key === "discountLimitPercent" ? null : 0) : Number(raw) }));
          }}
          className="min-h-10 w-full min-w-0 bg-transparent font-figure text-[16px] font-semibold text-ink outline-none [appearance:textfield] placeholder:text-[13px] placeholder:font-medium [&::-webkit-inner-spin-button]:appearance-none"
        />
        <span className="shrink-0 text-[12.5px] font-medium text-ink-muted">{unit}</span>
      </span>
    </label>
  );

  return (
    <>
      <Section title={isAr ? "المرتب والنسب" : "Pay and rates"}>
        <div className="grid grid-cols-2 gap-3">
          {number("baseSalary", isAr ? "المرتب الشهري" : "Monthly salary", isAr ? "ج.م" : "EGP")}
          {dentist && number("commissionPercentage", isAr ? "نسبة العمولة" : "Commission", "%")}
          {number("overtimeMultiplier", isAr ? "الساعة الزيادة" : "Extra hours at", "×")}
          {!staffIsAdmin && number("discountLimitPercent", isAr ? "أقصى خصم" : "Discount limit", "%", isAr ? "قاعدة العيادة" : "Clinic rule")}
          {dentist && (
            <label className="block min-w-0">
              <span className={fieldLabel}>{isAr ? "التخصص" : "Speciality"}</span>
              <input value={draft.speciality} onChange={(e) => setPatch((p) => ({ ...p, speciality: e.target.value }))} placeholder={isAr ? "مثال: تقويم" : "e.g. Orthodontics"} className={fieldInput} />
            </label>
          )}
        </div>
        {/* The money routes re-read the rate when a payment is edited, so a new one can move old work. */}
        {dentist && draft.commissionPercentage !== saved.commissionPercentage && (
          <p className="mt-3 rounded-xl bg-surface-subtle px-3 py-2 text-[12.5px] font-medium leading-relaxed text-ink-body">
            {isAr
              ? "النسبة الجديدة بتتطبّق على الشغل الجديد. لو دفعة قديمة اتعدّلت بعد كده، هتتحسب بالنسبة الجديدة."
              : "A new commission rate applies to new work. If an older payment is edited later, it is recalculated at the new rate."}
          </p>
        )}
      </Section>

      <Section
        title={isAr ? "أيام ومواعيد الشغل" : "Working days and hours"}
        action={
          <span className="text-[13px] font-semibold text-ink">
            <span className="font-figure">{hoursShort(weeklyMinutes(draft.schedule), isAr)}</span> {isAr ? "في الأسبوع" : "a week"}
          </span>
        }
        note={dentist ? (isAr ? "بوت الواتساب بيعرض مواعيد الدكتور من هنا." : "The WhatsApp bot offers this dentist's free times from here.") : undefined}
      >
        {scheduleAssumed && (
          <div className="mb-2 rounded-xl bg-[#FFF3D6] px-3 py-2.5 text-[12.5px] font-medium leading-relaxed text-[#8A4B00]">
            <p className="flex gap-2">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
              {isAr ? "مفيش ورديات متسجلة. دي مواعيد العيادة العادية، راجعها واحفظها." : "No shifts are set. These are the clinic's usual hours: check them and save."}
            </p>
            {!dirty && (
              <button type="button" disabled={saving} onClick={() => void save()} className={`${sheetButton} mt-2 w-full`}>
                {isAr ? "احفظ المواعيد دي" : "Save these hours"}
              </button>
            )}
          </div>
        )}
        {source !== undefined && (
          <button type="button" onClick={applyAll} className="min-h-[42px] w-full rounded-xl border border-[#E9C42C] bg-accent-tint px-3 text-[13.5px] font-semibold text-ink">
            {isAr ? "طبّق " : "Apply "}
            <b className="font-bold">{span(dayOf(source))}</b>
            {isAr ? " على الكل" : " to all"}
          </button>
        )}
        <ul className="mt-2 space-y-[7px]">
          {WEEK.map((i) => {
            const d = dayOf(i);
            const open = openDay === i && d.active;
            return (
              <li key={i} className={`rounded-[14px] border border-line ${d.active ? "" : "bg-surface-subtle"}`}>
                <div className="flex min-h-11 items-center pe-3">
                  <label className="flex shrink-0 cursor-pointer items-center gap-2.5 px-3 py-2.5 text-[13.5px] font-semibold text-ink">
                    <input
                      type="checkbox"
                      checked={d.active}
                      onChange={(e) => {
                        setDay(i, { active: e.target.checked });
                        setOpenDay(e.target.checked ? i : null);
                      }}
                      className="size-5 shrink-0 accent-[#111318]"
                    />
                    {days[i]}
                  </label>
                  {d.active ? (
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-label={`${days[i]}: ${clockText(d.start, isAr)} – ${clockText(d.end, isAr)}`}
                      onClick={() => setOpenDay(open ? null : i)}
                      className="flex min-h-11 flex-1 items-center justify-end gap-2 whitespace-nowrap text-[13.5px] font-semibold text-ink"
                    >
                      {span(d)}
                      <Edit2 size={15} className="shrink-0 text-ink-muted" />
                    </button>
                  ) : (
                    <span className="flex-1 text-end text-[13px] font-medium text-ink-muted">{isAr ? "أجازة" : "Day off"}</span>
                  )}
                </div>
                {open && (
                  <div className="grid gap-2 px-3 pb-3">
                    {(["start", "end"] as const).map((k) => (
                      <label key={k} className="block">
                        <span className={fieldLabel}>{k === "start" ? (isAr ? "من" : "From") : isAr ? "لـ" : "To"}</span>
                        <input type="time" value={d[k]} onChange={(e) => e.target.value && setDay(i, { [k]: e.target.value })} className={`${fieldInput} font-figure`} />
                      </label>
                    ))}
                  </div>
                )}
                {d.active && minutes(d.end) <= minutes(d.start) && (
                  <p className="px-3 pb-2.5 text-[12px] font-medium text-[#8A4B00]">
                    {isAr ? "وقت الخروج قبل الدخول، فاليوم ده مش محسوب في الساعات." : "This day ends before it starts, so it adds no hours."}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </Section>

      {dirty && (
        <div className="fixed inset-x-4 bottom-[88px] z-[70] flex items-center gap-2 rounded-2xl border-2 border-ink-slab bg-surface px-3 py-2 shadow-[0_10px_30px_rgba(0,0,0,0.2)]">
          <span role="status" className="me-auto text-[13px] font-semibold leading-tight text-ink">{applied
              ? isAr ? "اتطبقت على كل أيام الشغل. اضغط حفظ" : "Applied to all days. Press Save"
              : isAr ? "تعديلات لسه متحفظتش" : "Changes not saved yet"}</span>
          <button type="button" onClick={reset} disabled={saving} className={sheetButton}>{isAr ? "إلغاء" : "Cancel"}</button>
          <button type="button" onClick={() => void save()} disabled={saving} className={`${sheetButtonOn} min-w-16 disabled:opacity-50`}>
            {saving ? <Loader2 size={16} className="animate-spin" /> : isAr ? "حفظ" : "Save"}
          </button>
        </div>
      )}

      {leaving && (
        <PhoneSheet title={isAr ? "فيه تعديلات لسه متحفظتش" : "There are unsaved changes"} onClose={() => setLeaving(null)}>
          <button
            type="button"
            disabled={saving}
            onClick={async () => {
              const go = leaving;
              const ok = await save();
              setLeaving(null);
              if (ok) go();
            }}
            className={sheetButtonOn}
          >
            {isAr ? "احفظ وكمّل" : "Save and continue"}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              const go = leaving;
              reset();
              setLeaving(null);
              go();
            }}
            className={`${sheetButton} !text-danger`}
          >
            {isAr ? "سيبها من غير حفظ" : "Leave without saving"}
          </button>
          <button type="button" onClick={() => setLeaving(null)} className={sheetButton}>{isAr ? "ارجع للتعديل" : "Go back"}</button>
        </PhoneSheet>
      )}
    </>
  );
}
