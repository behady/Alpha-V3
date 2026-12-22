"use client";

import { useMemo } from "react";
import { Bars, ChartFrame, Figure, INK, MARK } from "@/components/reports/chartKit";
import { DeltaFigure, MonthBars, Note, fmt, fmtPct } from "@/components/reports/reportKit";
import { patientSourceLabel } from "@/lib/patientSourceLabel";
import type { ReportProps } from "@/components/reports/types";
import { rangeText } from "@/lib/reportHelpers";
import { incomeSources, INCOME_LABELS_AR, INCOME_LABELS_EN, type SourceGroup } from "@/lib/reports/financeStats";
import { totalsByMonth } from "@/lib/reports/ledgerStats";
import { monthTitle, previousRange, trailingMonths } from "@/lib/reports/periods";
import { countText, pctText } from "@/lib/reports/wording";

const EMPTY: never[] = [];

/**
 * Where the money came from.
 *
 * The Service, Dentist, Payers, Methods and Sources tabs each answer one slice of this question
 * on their own screen. This one puts the six slices side by side for the same period, each with
 * its share of the total and how it moved against the period before — so "income is up 8%" comes
 * with "because Instagram patients doubled and the insurer paid on time".
 *
 * A slice that earned last period and nothing this period is kept on the list at zero, in red:
 * a source that quietly disappeared is exactly what an owner opens this for.
 */
export default function IncomeSourcesReport({ ledger, allPatients, range, isAr, data }: ReportProps) {
  const labels = isAr ? INCOME_LABELS_AR : INCOME_LABELS_EN;
  const prevRange = useMemo(() => previousRange(range), [range]);
  const src = useMemo(() => incomeSources(ledger, data.ledgerPrev || EMPTY, allPatients, range, prevRange, labels), [ledger, data.ledgerPrev, allPatients, range, prevRange, labels]);
  const { months } = useMemo(() => trailingMonths(range.end, 12), [range.end]);
  const trend = useMemo(() => totalsByMonth(data.ledgerMonths12 || EMPTY, months), [data.ledgerMonths12, months]);
  const withYear = months[0].slice(0, 4) !== months[months.length - 1].slice(0, 4);
  const egp = isAr ? "ج.م" : "EGP";
  const against = rangeText(prevRange, isAr);
  // The biggest one with a name. "Unknown" as the top channel says nobody filled the box in, not where patients come from.
  const unnamed = new Set([labels.unassigned, labels.unknownChannel]);
  const top = (label: string, groups: SourceGroup[]) => {
    const g = groups.find((x) => x.total > 0 && !unnamed.has(x.name));
    const value = g ? patientSourceLabel(g.name, isAr) : groups.some((x) => x.total > 0) ? (isAr ? "مش متسجّل" : "Not recorded") : "—";
    return <div className="rounded-2xl border border-line bg-surface p-4"><Figure value={value} sub={g ? `${pctText(g.share)} ${isAr ? "من الدخل" : "of income"}` : undefined} label={label} tone="muted" /></div>;
  };
  const newShare = src.newness.find((g) => g.name === labels.newPatient)?.share ?? 0;

  const moved = (g: SourceGroup) =>
    g.delta.pct === null ? (isAr ? "جديد" : "new")
    : g.delta.abs === 0 ? (isAr ? "زي ما هو" : "no change")
    : `${g.delta.abs > 0 ? (isAr ? "زاد" : "up") : (isAr ? "قل" : "down")} ${pctText(Math.abs(g.delta.pct))}`;
  /** One that stopped paying: what it brought last time says more than "0% · down 100%". */
  const gone = (g: SourceGroup) => (isAr ? `الفترة اللي فاتت كان ${fmt(g.prev)} ${egp}` : `Was ${fmt(g.prev)} ${egp} last period`);
  const slice = (title: string, rows: SourceGroup[], note?: string) => (
    <ChartFrame title={title} note={note}>
      {rows.length === 0 ? (
        <p className="text-sm font-semibold text-ink-faint">—</p>
      ) : (
        <Bars
          rows={[...rows].sort((a, b) => Number(unnamed.has(a.name)) - Number(unnamed.has(b.name))).map((r, i) => ({
            label: patientSourceLabel(r.name, isAr),
            value: r.total,
            text: `${fmt(r.total)} ${egp}`,
            sub: r.total === 0 && r.prev > 0 ? gone(r) : [r.count ? countText(r.count, "payment", isAr) : "", `${pctText(r.share)} ${isAr ? "من الدخل" : "of income"}`, moved(r)].filter(Boolean).join(" · "),
            color: i === 0 ? MARK : INK,
            warn: r.total === 0 && r.prev > 0,
            quiet: unnamed.has(r.name),
          }))}
        />
      )}
    </ChartFrame>
  );

  return (
    <div className="space-y-8">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <div className="max-md:col-span-2"><DeltaFigure label={isAr ? "الدخل" : "Income"} value={src.total} delta={src.total || src.prevTotal ? { from: src.prevTotal, to: src.total, abs: src.total - src.prevTotal, pct: src.prevTotal > 0 ? Number((((src.total - src.prevTotal) / src.prevTotal) * 100).toFixed(1)) : null } : null} isAr={isAr} format={(n) => `${fmt(n)} ${egp}`} against={against} /></div>
        <div className="rounded-2xl border border-line bg-surface p-4"><Figure value={fmtPct(newShare, 0)} label={isAr ? "من الدخل جه من مرضى جدد" : "of income from new patients"} tone="muted" /></div>
        {top(isAr ? "أكتر علاج جاب دخل" : "Top treatment", src.services)}
        {top(isAr ? "أكتر دكتور جاب دخل" : "Top dentist", src.dentists)}
        {top(isAr ? "أكتر مصدر مرضى جاب دخل" : "Top channel", src.channels)}
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {slice(isAr ? "حسب العلاج" : "By treatment", src.services)}
        {slice(isAr ? "حسب الدكتور" : "By dentist", src.dentists, isAr ? "الدفعة اللي من غير دكتور بتاخد دكتور العلاج." : "A payment with no dentist borrows the treatment's.")}
        {slice(isAr ? "جديد ولا راجع" : "New or returning", src.newness, isAr ? "جديد = الملف اتفتح جوه الفترة." : "New = the file was opened inside the period.")}
        {slice(isAr ? "المرضى عرفونا منين" : "By channel", src.channels, isAr ? "من خانة المصدر في ملف المريض." : "From the source on the patient's file.")}
        {slice(isAr ? "حسب جهة الدفع" : "By payer", src.payers)}
        {slice(isAr ? "حسب طريقة الدفع" : "By payment method", src.methods)}
      </div>

      <ChartFrame title={isAr ? "الدخل شهر بشهر" : "Income, month by month"} note={isAr ? "آخر 12 شهر." : "The last twelve months."}>
        <MonthBars isAr={isAr} data={trend.map((m) => ({ label: monthTitle(m.month, isAr, withYear), value: m.income }))} name={isAr ? "الدخل" : "Income"} />
      </ChartFrame>

      <Note>
        {isAr
          ? `الدخل = الفلوس اللي دخلت فعلاً. النسبة المئوية من إجمالي الفترة؛ الزيادة والنقصان عن ${against}. المصدر اللي جاب فلوس المرة اللي فاتت ومجابش المرة دي بيفضل في القائمة بصفر، بالأحمر.`
          : `Income is cash actually received. Shares are of the period's total; arrows are against ${against}. A source that paid last time and nothing this time stays on the list at zero, in red.`}
      </Note>
    </div>
  );
}
