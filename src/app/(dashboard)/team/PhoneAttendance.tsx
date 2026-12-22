"use client";

import { useRef, useState } from "react";
import { ChevronDown, Edit2, FileSpreadsheet, Loader2, Trash2 } from "lucide-react";
import { matchesFilter, type AttendanceSheet, type SheetFilter, type SheetRow } from "@/lib/attendanceSheet";
import { useRailActiveInView } from "@/lib/useRailActiveInView";
import { btnDark, btnGhost, daysWords, distanceWords, fieldInput, fieldLabel, hoursShort, hoursWords, inputValue, locale, money, Section, timeOf } from "./profileKit";
import PhoneEmpty from "./PhoneEmpty";

/** The sheet's own filters, with "forgot to clock out" and "the system closed it" told apart. */
export type PhoneFilter = Exclude<SheetFilter, "open"> | "forgot" | "auto";

const matches = (r: SheetRow, f: PhoneFilter): boolean =>
  f === "forgot" ? r.kind === "shift" && r.forgot : f === "auto" ? r.kind === "shift" && r.autoClosed : matchesFilter(r, f);

const TAG = {
  bad: "bg-danger-tint text-danger",
  wait: "bg-[#FFF3D6] text-[#8A4B00]",
  good: "bg-ok-tint text-ok",
  plain: "bg-surface-muted text-ink-body",
};

/**
 * The clock-in sheet on a phone. The same rows, figures and writes as AttendanceTab; a day is one
 * line of the grid with its labels on a second line, instead of under the date in a narrow column.
 */
export default function PhoneAttendance({
  sheet,
  filter,
  onFilter,
  baseSalary,
  overtimeMultiplier,
  scheduleAssumed,
  canEdit,
  isAr,
  onEditLog,
  onDeleteLog,
  onOvertime,
  onExport,
}: {
  sheet: AttendanceSheet;
  filter: PhoneFilter;
  onFilter: (filter: PhoneFilter) => void;
  baseSalary: number;
  overtimeMultiplier: number;
  scheduleAssumed: boolean;
  canEdit: boolean;
  isAr: boolean;
  onEditLog: (logId: string, checkIn: string, checkOut: string) => void;
  onDeleteLog: (logId: string) => void;
  onOvertime: (logId: string, decision: "approved" | "rejected") => void;
  onExport: (team: boolean) => Promise<void>;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ in: string; out: string } | null>(null);
  const [exporting, setExporting] = useState<"person" | "team" | null>(null);

  const filters: { id: PhoneFilter; label: string }[] = [
    { id: "all", label: isAr ? "الكل" : "All days" },
    { id: "late", label: isAr ? "متأخر" : "Late" },
    { id: "extra", label: isAr ? "وقت زيادة" : "Extra time" },
    { id: "forgot", label: isAr ? "انصراف متسجلش" : "No clock-out" },
    { id: "auto", label: isAr ? "انصراف تلقائي" : "Auto clock-out" },
    { id: "far", label: isAr ? "بعيد عن العيادة" : "Away from clinic" },
    { id: "absent", label: isAr ? "غياب" : "Missed days" },
  ];
  const count = (f: PhoneFilter) => sheet.rows.filter((r) => matches(r, f)).length;
  // A filter whose last line went away (a decision taken, a time fixed) falls back to everything.
  const active: PhoneFilter = count(filter) === 0 ? "all" : filter;
  const rows = sheet.rows.filter((r) => matches(r, active));
  const pay = sheet.payShown;
  const mult = overtimeMultiplier || 1.5;

  const railRef = useRef<HTMLDivElement>(null);
  useRailActiveInView(railRef, active, '[aria-pressed="true"]');

  const exportAs = async (team: boolean) => {
    if (exporting) return;
    setExporting(team ? "team" : "person");
    try {
      await onExport(team);
    } finally {
      setExporting(null);
    }
  };

  const grid = pay
    ? "grid grid-cols-[1.12fr_1.05fr_1.05fr_1fr_.8fr_16px] items-center gap-1 px-3"
    : "grid grid-cols-[1.25fr_1.05fr_1.05fr_1.05fr_16px] items-center gap-1 px-3";
  const dayCell = (ymd: string) => {
    const d = new Date(`${ymd}T12:00:00`);
    return (
      <span className="min-w-0">
        <span className="block whitespace-nowrap font-semibold text-ink">{d.toLocaleDateString(locale(isAr), { day: "numeric", month: "short" })}</span>
        <span className="block whitespace-nowrap text-[12px] font-medium leading-tight text-ink-muted">{d.toLocaleDateString(locale(isAr), { weekday: isAr ? "long" : "short" })}</span>
      </span>
    );
  };

  return (
    <Section
      title={isAr ? "شيت الحضور" : "Clock-in sheet"}
      action={
        <div className="flex gap-1.5">
          <button type="button" onClick={() => void exportAs(false)} disabled={!!exporting} aria-label={isAr ? "تنزيل Excel" : "Download Excel"} className={`${btnGhost} disabled:opacity-50`}>
            {exporting === "person" ? <Loader2 size={16} className="animate-spin" /> : <FileSpreadsheet size={16} />}
            Excel
          </button>
          <button type="button" onClick={() => void exportAs(true)} disabled={!!exporting} aria-label={isAr ? "Excel للفريق كله" : "Excel for the whole team"} className={`${btnGhost} disabled:opacity-50`}>
            {exporting === "team" && <Loader2 size={16} className="animate-spin" />}
            {isAr ? "الفريق كله" : "Whole team"}
          </button>
        </div>
      }
    >
      {pay && (
        <details className="rounded-xl bg-surface-subtle px-3 py-2.5 text-[12.5px] font-medium text-ink-body">
          <summary className="min-h-6 cursor-pointer font-semibold text-ink">{isAr ? "أجر اليوم بيتحسب إزاي؟" : "How is a day's pay worked out?"}</summary>
          <p className="mt-1 leading-relaxed">
            {isAr ? "سعر الساعة " : "Hour price "}
            <b className="font-figure font-bold text-ink">{sheet.hourlyRate.toFixed(1)}</b>
            {isAr ? " ج.م = المرتب " : " EGP = salary "}
            {money(baseSalary)} ÷ {Math.round(sheet.monthlyHours)}
            {isAr ? " ساعة في الشهر." : " hours a month."}{" "}
            {isAr
              ? `الوقت جوه الوردية بيتحسب بسعر الساعة، فالتأخير بيقلّل الأجر. الوقت الزيادة بيتحسب ×${mult} بعد موافقتك بس.`
              : `Time inside the shift is paid at the hour price, so coming in late pays less. Extra time is paid at ${mult}× only after you approve it.`}
          </p>
        </details>
      )}
      {pay && scheduleAssumed && (
        <p className="mt-2 rounded-xl bg-[#FFF3D6] px-3 py-2 text-[12.5px] font-medium text-[#8A4B00]">
          {isAr ? "مفيش ورديات متسجلة، فالأجر تقريبي على مواعيد العيادة العادية." : "No shifts set, so the pay is estimated on the clinic's usual hours."}
        </p>
      )}

      <div ref={railRef} className="no-scrollbar -mx-3.5 my-2.5 flex gap-1.5 overflow-x-auto px-3.5 py-0.5">
        {filters
          .filter((f) => f.id === "all" || count(f.id) > 0)
          .map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={active === f.id}
              onClick={() => {
                onFilter(f.id);
                setOpenId(null);
                setEditing(null);
              }}
              className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-[13px] font-semibold ${active === f.id ? "border-ink-slab bg-ink-slab text-white" : "border-line text-ink-body"}`}
            >
              {f.label}
              <span className="font-figure opacity-75">{count(f.id)}</span>
            </button>
          ))}
      </div>

      {sheet.rows.length === 0 ? (
        <PhoneEmpty icon="calendar" text={isAr ? "مفيش حضور متسجل في الفترة دي" : "No clock-ins in this period"} />
      ) : (
        <div className="-mx-3.5 border-y border-line text-[12.5px]">
          <div className={`${grid} bg-surface-subtle py-1.5 text-[12px] font-semibold text-ink-muted`}>
            <span>{isAr ? "اليوم" : "Day"}</span>
            <span>{isAr ? "دخول" : "In"}</span>
            <span>{isAr ? "خروج" : "Out"}</span>
            <span>{isAr ? "الساعات" : "Hours"}</span>
            {pay && <span>{isAr ? "الأجر" : "Pay"}</span>}
          </div>
          {rows.map((r) => {
            if (r.kind === "absent") {
              return (
                <div key={r.id} className={`${grid} min-h-12 border-t border-line/70 bg-danger-tint py-1.5`}>
                  {dayCell(r.date)}
                  <span className="col-start-2 -col-end-1 font-bold text-danger">{isAr ? "غياب، مفيش تسجيل" : "Missed, no clock-in"}</span>
                </div>
              );
            }
            const open = openId === r.id;
            const where =
              r.distanceM == null
                ? r.branchName
                : r.branchName
                  ? r.far ? `${r.branchName} · ${distanceWords(r.distanceM, isAr)}` : r.branchName
                  : distanceWords(r.distanceM, isAr);
            const tags: { tone: keyof typeof TAG; text: string }[] = [];
            if (r.late > 0) tags.push({ tone: "bad", text: `${isAr ? "تأخير" : "Late"} ${hoursShort(r.late, isAr)}` });
            if (r.extraDecision) {
              const said = {
                approved: isAr ? "هتتدفع" : "will be paid",
                rejected: isAr ? "مش هتتدفع" : "not paid",
                pending: isAr ? "مستنية قرارك" : "waiting for you",
              }[r.extraDecision];
              tags.push({
                tone: r.extraDecision === "approved" ? "good" : r.extraDecision === "rejected" ? "plain" : "wait",
                text: `${isAr ? "زيادة" : "Extra"} ${hoursShort(r.extra, isAr)} · ${said}`,
              });
            }
            if (r.forgot) tags.push({ tone: "wait", text: isAr ? "انصراف متسجلش" : "No clock-out" });
            if (r.autoClosed) tags.push({ tone: "wait", text: isAr ? "انصراف تلقائي" : "Auto clock-out" });
            if (r.stillIn) tags.push({ tone: "good", text: isAr ? "في الشغل دلوقتي" : "At work now" });
            if (r.far) tags.push({ tone: "bad", text: isAr ? "بعيد عن العيادة" : "Away from clinic" });

            const decision = (value: "approved" | "rejected") => {
              const on = r.extraDecision === value;
              const text =
                value === "approved"
                  ? on ? (isAr ? "هتتدفع ✓" : "Will be paid ✓") : isAr ? `ادفعها ×${mult}` : `Pay it ×${mult}`
                  : on ? (isAr ? "مش هتتدفع ✓" : "Not paid ✓") : isAr ? "متدفعهاش" : "Don't pay";
              return (
                <button
                  type="button"
                  disabled={on}
                  onClick={() => onOvertime(r.id, value)}
                  className={
                    on
                      ? `inline-flex min-h-[42px] items-center justify-center rounded-xl text-[13px] font-bold ${value === "approved" ? TAG.good : TAG.plain}`
                      : `${value === "approved" ? btnDark : btnGhost} min-h-[42px]`
                  }
                >
                  {text}
                </button>
              );
            };

            return (
              <div key={r.id} className={`border-t border-line/70 ${open ? "bg-surface-subtle" : ""}`}>
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => {
                    setOpenId(open ? null : r.id);
                    setEditing(null);
                  }}
                  className={`${grid} min-h-12 w-full py-1.5 text-start text-ink-body`}
                >
                  {dayCell(r.date)}
                  <span className="whitespace-nowrap font-figure">{timeOf(r.checkIn, isAr)}</span>
                  <span className="whitespace-nowrap font-figure">{r.checkOut ? timeOf(r.checkOut, isAr) : "—"}</span>
                  <span className="whitespace-nowrap font-figure">{r.worked > 0 ? hoursShort(r.worked, isAr) : "—"}</span>
                  {pay && <span className="font-figure font-bold text-ink">{money(r.pay ?? 0)}</span>}
                  <ChevronDown size={16} aria-hidden className={`text-ink-muted transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
                  {tags.length > 0 && (
                    <span className="col-span-full flex flex-wrap gap-1.5 pt-0.5">
                      {tags.map((t) => (
                        <span key={t.text} className={`rounded-full px-2.5 py-px text-[12px] font-semibold ${TAG[t.tone]}`}>{t.text}</span>
                      ))}
                    </span>
                  )}
                </button>

                {open && (
                  <div className="px-3 pb-3.5 pt-1">
                    {editing ? (
                      <form
                        className="grid gap-3"
                        onSubmit={(e) => {
                          e.preventDefault();
                          onEditLog(r.id, editing.in, editing.out);
                          setEditing(null);
                        }}
                      >
                        <label className="block">
                          <span className={fieldLabel}>{isAr ? "وقت الدخول" : "Clocked in at"}</span>
                          <input type="datetime-local" required value={editing.in} onChange={(e) => setEditing({ ...editing, in: e.target.value })} className={fieldInput} />
                        </label>
                        <label className="block">
                          <span className={fieldLabel}>{isAr ? "وقت الخروج (فاضي = لسه في الشغل)" : "Clocked out at (empty = still in)"}</span>
                          <input type="datetime-local" value={editing.out} onChange={(e) => setEditing({ ...editing, out: e.target.value })} className={fieldInput} />
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <button type="submit" className={`${btnDark} min-h-[42px]`}>{isAr ? "حفظ" : "Save"}</button>
                          <button type="button" onClick={() => setEditing(null)} className={`${btnGhost} min-h-[42px]`}>{isAr ? "إلغاء" : "Cancel"}</button>
                        </div>
                      </form>
                    ) : (
                      <>
                        <dl className="mb-3 grid grid-cols-[auto_1fr] gap-x-3.5 gap-y-0.5 text-[13px] [&_dd]:font-semibold [&_dd]:text-ink [&_dt]:text-ink-muted">
                          {r.worked > 0 && (
                            <>
                              <dt>{isAr ? "وقت الشغل" : "Worked"}</dt>
                              <dd>
                                {hoursWords(r.worked, isAr)}
                                {r.extra > 0 ? (isAr ? `، منها ${hoursWords(r.regular, true)} جوه الوردية` : `, ${hoursWords(r.regular, false)} inside the shift`) : ""}
                              </dd>
                            </>
                          )}
                          {r.late > 0 && (
                            <>
                              <dt>{isAr ? "التأخير" : "Late"}</dt>
                              <dd className="!text-danger">{isAr ? `${hoursWords(r.late, true)} بعد ميعاد الوردية` : `${hoursWords(r.late, false)} after the shift started`}</dd>
                            </>
                          )}
                          {where && (
                            <>
                              <dt>{isAr ? "مكان التسجيل" : "Clocked in"}</dt>
                              <dd className={r.far ? "!text-danger" : ""}>{where}</dd>
                            </>
                          )}
                          {pay && (
                            <>
                              <dt>{isAr ? "أجر اليوم" : "Day's pay"}</dt>
                              <dd><span className="font-figure">{money(r.pay ?? 0)}</span> {isAr ? "ج.م" : "EGP"}</dd>
                            </>
                          )}
                        </dl>
                        {(r.forgot || r.autoClosed) && (
                          <p className="mb-2 rounded-xl border border-line bg-surface p-3 text-[12.5px] font-medium text-ink-body">
                            {r.forgot
                              ? isAr ? "الوردية دي لسه مفتوحة ومش محسوبة. اضغط تعديل الوقت وحط وقت الخروج." : "This shift is still open and pays nothing. Press Change the time and enter when they left."
                              : isAr ? "السيستم قفل الوردية دي لوحده. لو الوقت مش مظبوط، عدّله." : "The system closed this shift. If the time is wrong, change it."}
                          </p>
                        )}
                        {r.extraDecision && (
                          <div className="mb-2 rounded-xl border border-line bg-surface p-3">
                            <p className="mb-2 text-[13px] font-semibold text-ink">{isAr ? `${hoursWords(r.extra, true)} زيادة عن الوردية` : `${hoursWords(r.extra, false)} past the shift`}</p>
                            {canEdit && <div className="grid grid-cols-2 gap-2">{decision("approved")}{decision("rejected")}</div>}
                          </div>
                        )}
                        {canEdit && (
                          <div className="grid grid-cols-2 gap-2">
                            <button type="button" onClick={() => setEditing({ in: inputValue(r.checkIn), out: inputValue(r.checkOut) })} className={`${btnGhost} min-h-[42px] bg-surface`}>
                              <Edit2 size={16} /> {isAr ? "تعديل الوقت" : "Change the time"}
                            </button>
                            <button type="button" onClick={() => onDeleteLog(r.id)} className={`${btnGhost} min-h-[42px] bg-surface !text-danger`}>
                              <Trash2 size={16} /> {isAr ? "حذف" : "Delete"}
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {/* The totals are the whole period, whatever filter is on. */}
          <div className={`${grid} bg-ink-slab py-2.5 font-bold text-white`}>
            <span className="col-span-3">{isAr ? "الإجمالي" : "Total"} · {daysWords(sheet.totals.days, isAr)}</span>
            <span className="whitespace-nowrap font-figure">{hoursShort(sheet.totals.worked, isAr)}</span>
            {pay && <span className="col-span-2 font-figure">{money(sheet.totals.pay)}</span>}
          </div>
        </div>
      )}
      {active !== "all" && (
        <p className="mt-2 text-[12px] font-medium text-ink-muted">{isAr ? "الإجمالي للفترة كلها، مش للفلتر بس." : "The totals cover the whole period, not just this filter."}</p>
      )}
    </Section>
  );
}
