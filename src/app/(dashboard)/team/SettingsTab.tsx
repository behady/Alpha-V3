"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, Edit2, ExternalLink, Save, ShieldCheck, Smartphone } from "lucide-react";
import { hoursText, weeklyMinutes, type Schedule } from "@/lib/hrClient";
import { formatStaffRoleLabel } from "@/lib/staffRoles";
import { allowedBranches } from "@/lib/branchAccess";
import { isFullAccessRole } from "@/lib/permissions";
import { useUI } from "@/context/UIContext";
import { settingsText } from "@/config/settingsText";
import { askConfirm } from "@/lib/confirmBridge";
import type { ClinicBranch } from "@/lib/clinicLocations";
import OrthoPaySection from "./OrthoPaySection";
import PhonePay from "./PhonePay";
import type { LeaveGuard } from "./StaffProfile";
import type { OrthoPay } from "@/lib/ortho/share";
import { btnGhost, btnDark, DAYS_AR, DAYS_EN, fieldInput, fieldLabel, money, Section, Stat, type PayDraft, type ProfileStaff, type RateRow } from "./profileKit";

/** A dentist's ortho pay as the Settings tab shows and saves it. */
export type OrthoPaySetting = {
  current: OrthoPay | null;
  /** Owners/admins holding ortho.manage. */
  canEdit: boolean;
  /** Write the whole setting to staff.orthoPay. Resolves true when it was saved. */
  onSave: (pay: OrthoPay) => Promise<boolean>;
};

/** The settings that produce every figure on the other tabs: shifts, pay, the linked phone, access. */
export default function SettingsTab({
  phone,
  leaveGuardRef,
  focusSalary,
  onSalaryFocused,
  staff,
  dentist,
  schedule,
  scheduleAssumed,
  canEdit,
  isAr,
  saving,
  onSavePay,
  onUnlinkDevice,
  rateRows,
  onSetRate,
  branches,
  onSaveBranchIds,
  onSetPaidDaily,
  orthoPay,
}: {
  /** Drawn on a phone: pay and shifts are edited in place (PhonePay) and the notes are shorter. */
  phone: boolean;
  leaveGuardRef: LeaveGuard;
  /** Put the cursor in the salary box (the hero's "set the salary" button). */
  focusSalary: boolean;
  onSalaryFocused: () => void;
  staff: ProfileStaff;
  dentist: boolean;
  schedule: Schedule;
  scheduleAssumed: boolean;
  canEdit: boolean;
  isAr: boolean;
  saving: boolean;
  onSavePay: (draft: PayDraft) => Promise<boolean>;
  onUnlinkDevice: () => void;
  /** This dentist's rate per insurance company and per price list. */
  rateRows: RateRow[];
  /** Set (or with null, clear) this dentist's own rate on one company or list. */
  onSetRate: (row: RateRow, value: number | null) => void;
  /** Every branch the clinic has. Empty = the clinic has none, and the Branches section is hidden. */
  branches: readonly ClinicBranch[];
  /** Save the branches this person may work in; null = every branch (the field is removed). */
  onSaveBranchIds: (ids: string[] | null) => void | Promise<void>;
  /** Turn "Paid daily" on or off. */
  onSetPaidDaily: (on: boolean) => Promise<void>;
  /** Ortho pay (staff.orthoPay); null when the clinic does not have Ortho instalment plans. */
  orthoPay: OrthoPaySetting | null;
}) {
  const { showToast } = useUI();
  const [payOpen, setPayOpen] = useState(false);
  const [paidDailySaving, setPaidDailySaving] = useState(false);
  const [draft, setDraft] = useState<PayDraft | null>(null);
  const days = isAr ? DAYS_AR : DAYS_EN;
  const bt = settingsText("teamBranches", isAr ? "ar" : "en");
  const staffIsAdmin = isFullAccessRole(staff.role);
  // The branches this person effectively has: no tick, or only ticks for branches since deleted,
  // means every branch — so the boxes show what is true, not the raw stored list.
  const ticked = new Set(allowedBranches(branches, { branchIds: staff.branchIds }, false).map((b) => b.id));
  const toggleBranch = (id: string) => {
    const next = branches.filter((b) => (b.id === id ? !ticked.has(id) : ticked.has(b.id))).map((b) => b.id);
    if (next.length === 0) {
      showToast(bt.branchesNone, "error");
      return;
    }
    void onSaveBranchIds(next.length === branches.length ? null : next);
  };

  /** What is stored now, in the shape the form edits. */
  const saved: PayDraft = {
    baseSalary: staff.baseSalary,
    commissionPercentage: staff.commissionPercentage,
    overtimeMultiplier: staff.overtimeMultiplier || 1.5,
    speciality: staff.speciality || "",
    schedule,
    discountLimitPercent: typeof staff.discountLimitPercent === "number" ? staff.discountLimitPercent : null,
  };

  const openPay = () => {
    setDraft({ ...saved, schedule: JSON.parse(JSON.stringify(schedule)) as Schedule });
    setPayOpen(true);
  };

  const setDay = (day: number, patch: Partial<{ active: boolean; start: string; end: string }>) =>
    setDraft((d) => (d ? { ...d, schedule: { ...d.schedule, [day]: { ...d.schedule[day], ...patch } } } : d));

  const rosterMins = draft ? weeklyMinutes(draft.schedule) : weeklyMinutes(schedule);

  return (
    <>
      {phone && canEdit ? (
        <PhonePay
          saved={saved}
          dentist={dentist}
          staffIsAdmin={staffIsAdmin}
          scheduleAssumed={scheduleAssumed}
          saving={saving}
          isAr={isAr}
          onSave={onSavePay}
          leaveGuardRef={leaveGuardRef}
          focusSalary={focusSalary}
          onSalaryFocused={onSalaryFocused}
        />
      ) : (
      <Section
        title={isAr ? "الورديات والمرتب" : "Shifts and pay"}
        note={
          isAr
            ? `الأرقام في باقي الصفحة محسوبة من هنا.${dentist ? " والورديات دي هي كمان اللي بوت الواتساب بيعرض منها مواعيد الدكتور." : ""}`
            : `The figures on the other tabs are worked out from these settings.${dentist ? " The WhatsApp bot also uses these shifts to offer this dentist's free times." : ""}`
        }
        action={
          canEdit && !payOpen ? (
            <button type="button" onClick={openPay} className={btnDark}>
              <Edit2 size={16} /> {isAr ? "تعديل" : "Change"}
            </button>
          ) : undefined
        }
      >
        {scheduleAssumed && (
          <p className="mb-5 flex items-start gap-2.5 rounded-2xl bg-accent-tint px-4 py-3 text-[14px] font-semibold leading-relaxed text-accent-ink">
            <AlertTriangle size={17} className="mt-0.5 shrink-0" />
            {isAr
              ? "مفيش ورديات متسجلة. الأرقام محسوبة على مواعيد العيادة العادية: الأحد لـ الخميس، من ١ الضهر لـ ٩ بالليل."
              : "No shifts are set. The figures assume the clinic's usual hours: Sunday to Thursday, 1pm to 9pm."}
          </p>
        )}
        {!canEdit ? (
          <p className="text-[15px] font-semibold text-ink-muted">
            {isAr ? "المالك والمديرين بس يقدروا يغيّروا دول." : "Only the owner and admins can change these."}
          </p>
        ) : !payOpen || !draft ? (
          <div className="grid grid-cols-2 gap-x-8 gap-y-6 sm:grid-cols-4">
            <Stat value={money(staff.baseSalary)} label={isAr ? "المرتب الشهري" : "Monthly salary"} />
            {dentist && <Stat value={`${staff.commissionPercentage}%`} label={isAr ? "نسبة العمولة" : "Commission rate"} />}
            <Stat value={`${staff.overtimeMultiplier || 1.5}×`} label={isAr ? "الساعة الزيادة بتتحسب" : "Extra hours are paid at"} />
            <Stat value={hoursText(weeklyMinutes(schedule), isAr)} label={isAr ? "ساعات في الأسبوع" : "Hours a week"} />
            {!staffIsAdmin && (
              <Stat
                value={typeof staff.discountLimitPercent === "number" ? `${staff.discountLimitPercent}%` : isAr ? "قاعدة العيادة" : "Clinic rule"}
                label={isAr ? "أقصى خصم" : "Discount limit"}
              />
            )}
            <div className="col-span-2 sm:col-span-4">
              <p className="text-[14px] font-bold text-ink-muted">{isAr ? "أيام الشغل" : "Working days"}</p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {days.map((label, day) => {
                  const cfg = schedule[day];
                  const on = Boolean(cfg?.active);
                  return (
                    <li
                      key={day}
                      className={`rounded-full px-3.5 py-1.5 text-[14px] font-bold ${on ? "bg-ink-slab text-white" : "border border-line text-ink-muted"}`}
                    >
                      {label}
                      {on && <span className="font-figure ms-2 text-white/60" dir="ltr">{cfg.start}–{cfg.end}</span>}
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        ) : (
          <form
            onSubmit={(e) => { e.preventDefault(); void onSavePay(draft); setPayOpen(false); }}
            className="space-y-6"
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { k: "baseSalary" as const, l: isAr ? "المرتب الشهري" : "Monthly salary", step: "1" },
                { k: "commissionPercentage" as const, l: isAr ? "نسبة العمولة %" : "Commission %", step: "0.5" },
                { k: "overtimeMultiplier" as const, l: isAr ? "الساعة الزيادة × كام" : "Extra hours paid at (×)", step: "0.1" },
              ].map((f) => (
                <label key={f.k} className="block">
                  <span className={fieldLabel}>{f.l}</span>
                  <input
                    type="number"
                    min={0}
                    step={f.step}
                    value={draft[f.k]}
                    onChange={(e) => setDraft({ ...draft, [f.k]: Number(e.target.value) })}
                    className={`${fieldInput} font-figure`}
                  />
                </label>
              ))}
              <label className="block">
                <span className={fieldLabel}>{isAr ? "التخصص" : "Speciality"}</span>
                <input
                  type="text"
                  value={draft.speciality}
                  onChange={(e) => setDraft({ ...draft, speciality: e.target.value })}
                  placeholder={isAr ? "مثال: تقويم" : "e.g. Orthodontics"}
                  className={fieldInput}
                />
              </label>
              {/* W7: above this the treatment saves without the extra discount and the owner is
                  asked. The Owner and Admins have no limit, so they are not offered one. */}
              {!staffIsAdmin && (
                <label className="block">
                  <span className={fieldLabel}>{isAr ? "أقصى خصم (%)" : "Discount limit (%)"}</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="1"
                    value={draft.discountLimitPercent ?? ""}
                    onChange={(e) => setDraft({ ...draft, discountLimitPercent: e.target.value === "" ? null : Number(e.target.value) })}
                    className={`${fieldInput} font-figure`}
                  />
                  <span className="mt-1 block text-[12px] font-semibold text-ink-muted">
                    {isAr ? "فاضي = قاعدة العيادة (الإعدادات ← قوائم الأسعار)." : "Empty = the clinic's rule (Settings → Price lists)."}
                  </span>
                </label>
              )}
            </div>

            <div>
              <div className="mb-3 flex items-center justify-between">
                <span className="text-[16px] font-extrabold text-ink">{isAr ? "أيام ومواعيد الشغل" : "Working days and hours"}</span>
                <span className="font-figure text-[15px] font-bold text-ink-body">
                  {hoursText(rosterMins, isAr)} {isAr ? "في الأسبوع" : "a week"}
                </span>
              </div>
              <div className="space-y-2">
                {days.map((label, day) => {
                  const cfg = draft.schedule[day] || { active: false, start: "13:00", end: "21:00" };
                  return (
                    <div
                      key={day}
                      className={`flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border px-3 py-3 transition-colors sm:gap-4 sm:px-4 ${
                        cfg.active ? "border-line bg-surface" : "border-line/60 bg-surface-subtle"
                      }`}
                    >
                      <label className="flex min-w-[9rem] cursor-pointer items-center gap-3">
                        <input
                          type="checkbox"
                          checked={cfg.active}
                          onChange={(e) => setDay(day, { active: e.target.checked })}
                          className="size-5 cursor-pointer accent-[#111318]"
                        />
                        <span className={`text-[16px] font-bold ${cfg.active ? "text-ink" : "text-ink-muted"}`}>{label}</span>
                      </label>
                      {cfg.active ? (
                        /* Phones: "From [time]" over "to [time]", each input as wide as the card
                           (the flex row was 377px in a 302px card and cut the end time off; two
                           inputs side by side still clipped the AM/PM mark). sm+: unchanged row. */
                        <div className="grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-2 sm:flex sm:w-auto sm:gap-2.5">
                          <span className="text-[14px] font-semibold text-ink-muted">{isAr ? "من" : "From"}</span>
                          <input
                            type="time"
                            value={cfg.start}
                            onChange={(e) => setDay(day, { start: e.target.value })}
                            className="w-full min-w-0 min-h-10 rounded-xl border border-line bg-surface px-2 py-2 font-figure text-[15px] font-bold text-ink outline-none sm:w-auto sm:px-3"
                          />
                          <span className="text-[14px] font-semibold text-ink-muted">{isAr ? "لـ" : "to"}</span>
                          <input
                            type="time"
                            value={cfg.end}
                            onChange={(e) => setDay(day, { end: e.target.value })}
                            className="w-full min-w-0 min-h-10 rounded-xl border border-line bg-surface px-2 py-2 font-figure text-[15px] font-bold text-ink outline-none sm:w-auto sm:px-3"
                          />
                        </div>
                      ) : (
                        <span className="text-[14px] font-semibold text-ink-muted">{isAr ? "أجازة" : "Day off"}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/*
              Said where the decision is made. The percentage is not only a future setting: the
              money routes re-read it from the staff record when a payment is edited, so changing it
              can move commission on work already recorded.
            */}
            {dentist && (
              <p className="flex items-start gap-2.5 rounded-2xl bg-surface-subtle px-4 py-3 text-[14px] font-semibold leading-relaxed text-ink-muted">
                <AlertTriangle size={17} className="mt-0.5 shrink-0" />
                {isAr
                  ? "النسبة الجديدة بتتطبّق على الشغل الجديد. لو دفعة قديمة اتعدّلت بعد كده، هتتحسب بالنسبة الجديدة."
                  : "A new commission rate applies to new work. If an older payment is edited later, it is recalculated at the new rate."}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="submit"
                disabled={
                  saving || draft.commissionPercentage < 0 || draft.commissionPercentage > 100 || draft.overtimeMultiplier < 1 ||
                  (draft.discountLimitPercent !== null && !(draft.discountLimitPercent >= 0 && draft.discountLimitPercent <= 100))
                }
                className="inline-flex items-center gap-2 rounded-xl bg-accent px-6 py-3 text-[15px] font-bold text-ink disabled:opacity-50"
              >
                <Save size={16} /> {isAr ? "حفظ" : "Save"}
              </button>
              <button type="button" onClick={() => setPayOpen(false)} className={`${btnGhost} px-5 py-3 text-[15px]`}>
                {isAr ? "إلغاء" : "Cancel"}
              </button>
            </div>
          </form>
        )}
      </Section>
      )}

      {/* --- paid daily: the dentist takes their share from each payment (lib/dailyPay.ts) ---- */}
      {dentist && (
        <Section
          title={phone ? (isAr ? "الدفع اليومي" : "Paid daily") : isAr ? "بياخد نصيبه إزاي" : "How their share is paid"}
          note={
            phone
              ? isAr ? "لو شغّال، النصيب بيتسجل إنه اتدفع مع كل دفعة من المريض." : "When on, their share is marked paid with every patient payment."
              : isAr
              ? "لو بياخد نصيبه من كل دفعة وقت ما المريض يدفع، شغّل ده: نصيبه بيتسجل إنه اتدفع على طول، والمالية بتنزّل سطر واحد كل يوم «نصيب اليوم». الشركات والخصومات زي ما هي."
              : "If they take their share from each payment the moment the patient pays, switch this on: their share is marked paid straight away, and Finance shows one \"Day's share\" line a day. Insurance shares and deductions work as before."
          }
        >
          <div className="flex items-center justify-between gap-3 md:flex-wrap md:gap-4">
            <div className="min-w-0">
              <p className="text-[13.5px] font-semibold text-ink md:text-[16px] md:font-extrabold">
                {phone
                  ? staff.paidDaily ? (isAr ? "النصيب بيتدفع يومي" : "Paid daily") : isAr ? "النصيب بيتجمع لحد ما تسجّل دفعة" : "Their share adds up until you record a payout"
                  : staff.paidDaily
                  ? isAr ? "بياخد نصيبه يومي — من كل دفعة" : "Paid daily — takes their share from each payment"
                  : isAr ? "نصيبه بيتجمع لحد ما تدفعله من هنا" : "Their share adds up until you pay it from here"}
              </p>
              {staff.paidDaily && staff.paidDailyFrom ? (
                <p className="mt-0.5 text-[12px] font-medium text-ink-muted md:mt-1 md:text-[14px] md:font-semibold">
                  {isAr ? "من يوم" : "Since"} <bdi className="font-figure" dir="ltr">{staff.paidDailyFrom}</bdi>
                </p>
              ) : null}
            </div>
            {canEdit ? (
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(staff.paidDaily)}
                disabled={paidDailySaving}
                onClick={async () => {
                  const next = !staff.paidDaily;
                  if (!next && !(await askConfirm({
                    ar: "توقف الدفع اليومي؟ من دلوقتي نصيبه هيتجمع كمستحق لحد ما تسجّل دفعة. الأيام اللي اتسجلت هتفضل زي ما هي.",
                    en: "Stop paying daily? From now on their share adds up as owed until you record a payout. Days already recorded stay as they are.",
                  }))) return;
                  setPaidDailySaving(true);
                  try {
                    await onSetPaidDaily(next);
                  } finally {
                    setPaidDailySaving(false);
                  }
                }}
                className={`${staff.paidDaily ? btnDark : btnGhost} disabled:opacity-50`}
              >
                {staff.paidDaily ? (isAr ? "شغّال — اقفله" : "On — turn off") : phone ? (isAr ? "شغّله" : "Turn on") : isAr ? "شغّل الدفع اليومي" : "Turn on paid daily"}
              </button>
            ) : null}
          </div>
        </Section>
      )}

      {/* --- what this dentist earns on each company and each price list ---------------------- */}
      {dentist && rateRows.length > 0 && (
        <Section
          title={isAr ? "النسبة لكل شركة وقائمة أسعار" : "Rate per company and price list"}
          note={
            phone
              ? isAr ? "سيبها فاضية تمشي بالنسبة العادية. بتتحفظ أول ما تخلص كتابة." : "Leave it blank to use the usual rate. It saves when you finish typing."
              : isAr
              ? "نسبة الخاص هي نسبته العادية. اكتب نسبة لشركة أو قائمة أسعار لو بياخد عليها غير كده؛ سيبها فاضية تمشي بالنسبة اللي جنبها."
              : "Private is their usual rate. Type a rate for a company or price list where they earn differently; leave it blank to use the rate shown beside it."
          }
        >
          <ul className="divide-y divide-line">
            {rateRows.map((r) => (
              <li key={`${r.kind}-${r.id}`} className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0 md:flex-wrap md:py-3">
                <div className="min-w-0">
                  <p className="text-[13.5px] font-semibold text-ink md:text-[15px] md:font-bold">{r.name}</p>
                  <p className="text-[12px] font-medium text-ink-muted md:text-[13px]">
                    {r.kind === "usual"
                      ? isAr
                        ? "المرضى الخاص · ونفس النسبة لأي حاجة مالهاش نسبة"
                        : "Private patients · also used wherever no other rate is set"
                      : r.kind === "payer"
                        ? isAr ? "شركة تأمين" : "Insurance company"
                        : isAr ? "قائمة أسعار" : "Price list"}
                    {r.kind !== "usual" && " · "}
                    {r.kind === "usual" ? null : r.own === null
                      ? isAr
                        ? `${phone ? "ماشي بـ" : "بياخد"} ${r.fallback}% (${r.fallbackIsCompany ? "نسبة الشركة" : "نسبته العادية"})`
                        : `earns ${r.fallback}% (${r.fallbackIsCompany ? "the company's rate" : "their usual rate"})`
                      : isAr
                        ? phone ? "نسبة خاصة" : "نسبة خاصة بيه"
                        : "a rate of their own"}
                  </p>
                </div>
                {canEdit ? (
                  <span className="relative">
                    <input
                      key={`${r.id}-${r.own ?? ""}`}
                      type="number"
                      min={0}
                      max={100}
                      step="0.5"
                      inputMode="decimal"
                      defaultValue={r.own ?? ""}
                      placeholder={String(r.fallback)}
                      aria-label={isAr ? `نسبة ${r.name}` : `Rate on ${r.name}`}
                      onBlur={(e) => {
                        const raw = e.target.value.trim();
                        const next = raw === "" ? null : Math.max(0, Math.min(100, Number(raw) || 0));
                        // The usual rate cannot be emptied; put the number back instead.
                        if (r.kind === "usual" && next === null) {
                          e.target.value = String(r.own ?? "");
                          return;
                        }
                        if (next === r.own) return;
                        onSetRate(r, next);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                      }}
                      className="w-24 rounded-xl border border-line bg-surface px-3 py-2 pe-7 text-end font-figure text-[16px] font-bold text-ink outline-none focus:border-accent"
                    />
                    <span className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-[13px] font-bold text-ink-muted">%</span>
                  </span>
                ) : (
                  <span className="font-figure text-[16px] font-bold text-ink">{r.own ?? r.fallback}%</span>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {/* --- what this dentist earns from ortho payments (only with Ortho instalment plans on) - */}
      {dentist && orthoPay && (
        <OrthoPaySection current={orthoPay.current} canEdit={orthoPay.canEdit} isAr={isAr} onSave={orthoPay.onSave} />
      )}

      {/* --- which branches they may work in --------------------------------------------------- */}
      {branches.length > 0 && (
        <Section
          title={bt.branchesLabel}
          note={staffIsAdmin ? bt.branchesAdminNote : bt.branchesHint}
        >
          {staffIsAdmin ? (
            <p className="text-[15px] font-semibold text-ink">{bt.branchesAll}</p>
          ) : (
            <ul className="grid grid-cols-2 gap-2 md:block md:space-y-2">
              {branches.map((b) => (
                <li key={b.id}>
                  <label className={`flex items-center gap-2.5 rounded-xl border border-line px-3 py-2.5 md:gap-3 md:rounded-2xl md:px-4 md:py-3 ${canEdit ? "cursor-pointer" : ""}`}>
                    <input
                      type="checkbox"
                      checked={ticked.has(b.id)}
                      disabled={!canEdit}
                      onChange={() => toggleBranch(b.id)}
                      className="size-5 shrink-0 cursor-pointer accent-[#111318]"
                    />
                    <span className="min-w-0 break-words text-[13.5px] font-semibold text-ink md:text-[16px] md:font-bold">{b.name}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      {/* --- the phone they clock in from ------------------------------------------------------ */}
      <Section
        title={isAr ? "موبايل الحضور" : "Clock-in phone"}
        note={
          phone
            ? undefined
            : isAr
            ? "الحضور بيتسجل من موبايل واحد مربوط بالشخص. لو غيّر موبايله، فك الربط وهيربط الجديد أول ما يسجّل."
            : "Clock-ins come from one phone linked to the person. If they change phones, unlink it and the new one is linked on their next clock-in."
        }
        action={
          canEdit && staff.registeredDeviceId ? (
            <button type="button" onClick={onUnlinkDevice} className={`${btnGhost} hover:text-danger`}>
              <Smartphone size={16} /> {phone ? (isAr ? "فك الربط" : "Unlink") : isAr ? "فك ربط الموبايل" : "Unlink their phone"}
            </button>
          ) : undefined
        }
      >
        <p className="flex items-center gap-2.5 text-[13px] font-medium text-ink md:text-[15px] md:font-semibold">
          <Smartphone size={18} className="shrink-0 text-ink-muted" />
          {staff.registeredDeviceId
            ? isAr ? "فيه موبايل مربوط." : "A phone is linked."
            : isAr ? "مفيش موبايل مربوط لسه. هيتربط أول ما يسجّل حضور من التطبيق." : "No phone linked yet. It links on their first clock-in from the app."}
        </p>
      </Section>

      {/* --- access ---------------------------------------------------------------------------- */}
      {canEdit && (
        <Section
          title={isAr ? "الصلاحيات" : "What they can open"}
          note={phone ? undefined : isAr ? "الدور والصلاحيات بيتغيّروا من صفحة المستخدمين." : "Role and permissions are changed on the Users page."}
          action={
            /*
              A LINK, not a second editor. Roles and permissions are changed through a server route
              with its own guards, and a copy of that panel here would be a second door onto the one
              thing in this app that can lock somebody out of their own clinic.
            */
            <Link href="/settings/users" className={btnGhost}>
              <ShieldCheck size={16} /> {isAr ? "إدارة الصلاحيات" : "Manage access"}
              <ExternalLink size={14} />
            </Link>
          }
        >
          <div className="flex flex-wrap items-end gap-x-10 gap-y-6">
            <Stat value={formatStaffRoleLabel(staff, isAr)} label={isAr ? "الدور" : "Role"} />
            <Stat value={String(staff.permissions?.length ?? 0)} label={isAr ? "صلاحية مفتوحة" : "Permissions given"} />
          </div>
        </Section>
      )}
    </>
  );
}
