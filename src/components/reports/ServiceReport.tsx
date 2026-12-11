"use client";

import { signalLater } from "@/lib/historySignalLater";
import { Fragment, useMemo, useRef, useState } from "react";

import { ChevronDown, ChevronRight, Download, FileBarChart, Stethoscope, FileSpreadsheet } from "lucide-react";
import { exportToExcel, parseMoney } from "./reportExcelUtils";
import { htmlToPdfBlob, buildReportHtmlBase } from "./reportPdfHtmlUtils";
import { ledgerCashValue } from "@/lib/reportHelpers";
import { useUI } from "@/context/UIContext";
import { attributeService, buildProcedureIndex, type AttributableRow } from "@/lib/serviceAttribution";
import { Bars, ChartFrame, Figure, INK, MARK } from "@/components/reports/chartKit";
import PatientDrilldown from "@/components/reports/PatientDrilldown";
import { partitionRows, rollupPatients, type ReportPatient } from "@/lib/reportPatients";

interface ServiceStat {
  /** The grouping key — catalogue id or normalised label — so a row can find its own patients. */
  key: string;
  name: string;
  count: number;
  income: number;
  commission: number;
  labFee: number;
  netIncome: number;
}

interface Props {
  procedures: Record<string, unknown>[];
  payments?: Record<string, unknown>[];
  allPatients?: ReportPatient[];
  rangeLabel: string;
  isAr: boolean;
}

export default function ServiceReport({ procedures, payments, allPatients, rangeLabel, isAr }: Props) {
  const { showToast } = useUI();
  const chartRef = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState(false);
  /** Which service row is open to its patients. One at a time: the table is a summary first. */
  const [expanded, setExpanded] = useState<string | null>(null);

  const patientMap = useMemo(() => {
    const m: Record<string, ReportPatient> = {};
    (allPatients || []).forEach((p) => { if (p.id) m[p.id] = p; });
    return m;
  }, [allPatients]);

  const stats: ServiceStat[] = useMemo(() => {
    const map: Record<string, { key: string; name: string; count: number; income: number; commission: number; labFee: number }> = {};

    // Grouped on the catalogue id when the row carries one — see lib/serviceAttribution for why
    // reading the description was never a safe way to answer "how much did crowns earn".
    const procedureIndex = buildProcedureIndex(procedures);
    const bucket = (row: AttributableRow) => {
      const { key, name } = attributeService(row, procedureIndex);
      if (!map[key]) map[key] = { key, name, count: 0, income: 0, commission: 0, labFee: 0 };
      return map[key];
    };

    // 1. Procedures for Counts and Lab Fees
    procedures.forEach((proc) => {
      const row = bucket(proc);
      row.count += 1;
      row.labFee += parseMoney(proc.labFee);
    });

    // 2. Payments for Cash Income and Doctor Commissions
    payments?.forEach((pay) => {
      if (pay.type === "expense") return;
      const row = bucket(pay);
      row.income += ledgerCashValue(pay);
      row.commission += parseMoney(pay.doctorCommissionAmount);
    });

    return Object.values(map)
      .map((d) => ({
        key: d.key,
        name: d.name,
        count: d.count,
        income: d.income,
        commission: d.commission,
        labFee: d.labFee,
        netIncome: d.income - d.commission - d.labFee,
      }))
      .sort((a, b) => b.income - a.income);
  }, [procedures, payments]);

  /**
   * The people behind each service row, grouped by the SAME key the figures use, so the drawer
   * under "Crown · 4" lists the four crown patients and nobody else.
   */
  const patientsByService = useMemo(() => {
    const procedureIndex = buildProcedureIndex(procedures);
    return partitionRows(procedures, payments || [], (row) => attributeService(row, procedureIndex).key);
  }, [procedures, payments]);

  const expandedPatients = useMemo(() => {
    if (!expanded) return [];
    const group = patientsByService.get(expanded);
    if (!group) return [];
    return rollupPatients(group.procedures, group.payments, patientMap, {
      unknownName: isAr ? "بدون اسم" : "Unknown",
    });
  }, [expanded, patientsByService, patientMap, isAr]);

  const totalCount = stats.reduce((s, r) => s + r.count, 0);
  const totalIncome = stats.reduce((s, r) => s + r.income, 0);
  const totalNet = stats.reduce((s, r) => s + r.netIncome, 0);
  const totalCommission = stats.reduce((s, r) => s + r.commission, 0);

  const pieData = stats.slice(0, 8).map((s) => ({ name: s.name, value: s.income }));

  const handleExcelExport = () => {
    setExporting(true);
    try {
      const exportData = stats.map(s => ({
        [isAr ? "الخدمة" : "Service"]: s.name,
        [isAr ? "العدد" : "Count"]: s.count,
        [isAr ? "الدخل (ج.م)" : "Income (EGP)"]: s.income,
        [isAr ? "العمولة" : "Commission"]: s.commission,
        [isAr ? "صافي الدخل" : "Net Income"]: s.netIncome,
      }));

      // Add a totals row
      exportData.push({
        [isAr ? "الخدمة" : "Service"]: isAr ? "الإجمالي" : "TOTAL",
        [isAr ? "العدد" : "Count"]: totalCount,
        [isAr ? "الدخل (ج.م)" : "Income (EGP)"]: totalIncome,
        [isAr ? "العمولة" : "Commission"]: totalCommission,
        [isAr ? "صافي الدخل" : "Net Income"]: totalNet,
      });

      exportToExcel(
        exportData, 
        `Service_Report_${new Date().toISOString().slice(0, 10)}`,
        isAr
      );
    } catch (err) { 
      console.error(err);
    } finally {
      setExporting(false);
    }
  };

  const handlePdfExport = async () => {
    setExporting(true);
    try {
      const rowsHtml = stats.map(s => `
        <tr>
          <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${isAr ? 'right' : 'left'}; font-weight: 700;">${s.name}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${isAr ? 'right' : 'left'};">${s.count}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${isAr ? 'right' : 'left'}; font-weight: 700; color: #059669;">${s.income.toLocaleString()}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${isAr ? 'right' : 'left'}; color: #ea580c;">${s.commission.toLocaleString()}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${isAr ? 'right' : 'left'}; font-weight: 700; color: #2563eb;">${s.netIncome.toLocaleString()}</td>
        </tr>
      `).join("");

      const totalsHtml = `
        <tr style="background: #f1f5f9; font-weight: 800;">
          <td style="padding: 10px 12px; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "الإجمالي" : "TOTAL"}</td>
          <td style="padding: 10px 12px; text-align: ${isAr ? 'right' : 'left'};">${totalCount}</td>
          <td style="padding: 10px 12px; text-align: ${isAr ? 'right' : 'left'}; color: #059669;">${totalIncome.toLocaleString()}</td>
          <td style="padding: 10px 12px; text-align: ${isAr ? 'right' : 'left'}; color: #ea580c;">${totalCommission.toLocaleString()}</td>
          <td style="padding: 10px 12px; text-align: ${isAr ? 'right' : 'left'}; color: #2563eb;">${totalNet.toLocaleString()}</td>
        </tr>
      `;

      const tableHtml = `
        <div style="margin-bottom: 24px; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
          <table style="width: 100%; border-collapse: collapse; font-size: 12px;">
            <thead>
              <tr>
                <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "الخدمة" : "Service"}</th>
                <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "العدد" : "Count"}</th>
                <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "الدخل (ج.م)" : "Income (EGP)"}</th>
                <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "العمولة" : "Commission"}</th>
                <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "صافي الدخل" : "Net Income"}</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
              ${totalsHtml}
            </tbody>
          </table>
        </div>
      `;

      const kpiHtml = `
        <div style="display: flex; flex-wrap: wrap; gap: 16px; margin-bottom: 24px;">
          <div style="flex: 1; min-width: 120px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px;">
            <div style="font-size: 11px; color: #64748b; font-weight: 700; margin-bottom: 4px;">${isAr ? "إجمالي الدخل" : "Total Income"}</div>
            <div style="font-size: 18px; font-weight: 800; color: #059669;">${totalIncome.toLocaleString()} EGP</div>
          </div>
          <div style="flex: 1; min-width: 120px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px;">
            <div style="font-size: 11px; color: #64748b; font-weight: 700; margin-bottom: 4px;">${isAr ? "عمولات الأطباء" : "Doctor Commissions"}</div>
            <div style="font-size: 18px; font-weight: 800; color: #ea580c;">${totalCommission.toLocaleString()} EGP</div>
          </div>
          <div style="flex: 1; min-width: 120px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px;">
            <div style="font-size: 11px; color: #64748b; font-weight: 700; margin-bottom: 4px;">${isAr ? "صافي الدخل" : "Net Income"}</div>
            <div style="font-size: 18px; font-weight: 800; color: #2563eb;">${totalNet.toLocaleString()} EGP</div>
          </div>
        </div>
      `;

      const title = isAr ? "تقرير الخدمات المالية" : "Service Financial Report";
      const headerHtml = `
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 24px; padding-bottom: 16px; border-bottom: 2px solid #e2e8f0;">
          <div>
            <h1 style="margin: 0 0 4px 0; font-size: 24px; font-weight: 800; color: #0f172a;">${title}</h1>
            <p style="margin: 0; font-size: 14px; color: #64748b;">${rangeLabel}</p>
          </div>
        </div>
      `;

      const fullHtml = buildReportHtmlBase(title, isAr ? "ar" : "en", headerHtml + kpiHtml + tableHtml);
      const blob = await htmlToPdfBlob(fullHtml);
      
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      signalLater({ kind: "export", action: "report_pdf", label: "Service report" });
      a.download = `Service_Report_${new Date().toISOString().slice(0, 10)}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error("PDF generation failed:", e);
      showToast(isAr ? "فشل إنشاء ملف PDF" : "Failed to generate PDF", "error");
    } finally {
      setExporting(false);
    }
  };

  if (procedures.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-slate-400">
        <Stethoscope size={40} className="mb-3 opacity-30" />
        <p className="font-bold text-ink-muted">{isAr ? "لا توجد إجراءات في هذه الفترة" : "No procedures in this period"}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/*
        The figures, in one ink and in the figures font.
        A strip of four numbers coloured blue, green, amber and black told the reader that three of
        them were categories of something — which they are not; they are one sum broken into parts.
        Colour is kept for the one thing it means here: money going the wrong way.
      */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: isAr ? "إجمالي الإجراءات" : "Total Services", value: totalCount.toString() },
          { label: isAr ? "إجمالي الدخل" : "Total Income", value: `${totalIncome.toLocaleString()} EGP` },
          { label: isAr ? "العمولات" : "Commissions", value: `(${totalCommission.toLocaleString()}) EGP`, tone: "muted" as const },
          { label: isAr ? "صافي الدخل" : "Net Income", value: `${totalNet.toLocaleString()} EGP` },
        ].map((k) => (
          <div key={k.label} className="bg-surface border border-line shadow-sm rounded-2xl p-4">
            <Figure value={k.value} label={k.label} tone={k.tone} />
          </div>
        ))}
      </div>

      {/* Chart + Table */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/*
          Eight coloured slices and a colour-matching exercise, replaced by eight labelled bars.
          A treatment name sits against its own bar, which also means a long Arabic name is read
          rather than truncated into a legend.
        */}
        <div className="xl:col-span-5" ref={chartRef}>
          <ChartFrame
            title={isAr ? "الدخل حسب الخدمة" : "Income by service"}
            note={isAr ? "أعلى ٨ خدمات في الفترة." : "The eight biggest earners in this period."}
          >
            <Bars
              rows={pieData.map((d, i) => ({
                label: d.name,
                value: d.value,
                text: `${d.value.toLocaleString()} ${isAr ? "ج.م" : "EGP"}`,
                // One mark, on the biggest — the row the chart exists to point at.
                color: i === 0 ? MARK : INK,
              }))}
            />
          </ChartFrame>
        </div>

        {/* Table */}
        <div className="xl:col-span-7 bg-surface rounded-2xl border border-line shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap justify-between items-center gap-2">
            <h3 className="text-sm font-black text-ink">{isAr ? "تفاصيل الخدمات" : "Service Breakdown"}</h3>
            <div className="flex items-center gap-2">
            <button
              data-tour="reports-export-pdf" onClick={handlePdfExport}
              disabled={exporting}
              className="px-4 py-2 bg-ink-slab text-white text-sm font-bold rounded-xl hover:bg-ink-strong transition-colors flex items-center gap-2 disabled:opacity-50"
            >
              <Download size={16} />
              {exporting ? (isAr ? "جاري التصدير..." : "Exporting...") : "PDF"}
            </button>
            <button
              onClick={handleExcelExport}
              disabled={exporting}
              className="px-4 py-2 bg-emerald-600 text-white text-sm font-bold rounded-xl hover:bg-emerald-700 transition-colors flex items-center gap-2 disabled:opacity-50"
            >
              <FileSpreadsheet size={16} />
              Excel
            </button>
          </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-surface-subtle border-b border-slate-100 text-[10px] font-black uppercase tracking-wider text-ink-muted">
                  <th className="text-start py-3 px-4">{isAr ? "الخدمة" : "Service"}</th>
                  <th className="text-center py-3 px-3">{isAr ? "العدد" : "Count"}</th>
                  <th className="text-end py-3 px-4">{isAr ? "الدخل" : "Income"}</th>
                  <th className="text-end py-3 px-4">{isAr ? "العمولة" : "Comm."}</th>
                  <th className="text-end py-3 px-4">{isAr ? "الصافي" : "Net"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {/* Each row opens to the patients it counts. The row is the button; the chevron
                    only says so. */}
                {stats.map((s) => {
                  const isOpen = expanded === s.key;
                  return (
                    <Fragment key={s.key}>
                      <tr
                        onClick={() => setExpanded(isOpen ? null : s.key)}
                        aria-expanded={isOpen}
                        className={`cursor-pointer transition-colors ${isOpen ? "bg-surface-subtle" : "hover:bg-surface-subtle"}`}
                      >
                        <td className="py-3 px-4">
                          <span className="flex items-center gap-1.5 font-semibold text-slate-800 text-xs">
                            {isOpen ? <ChevronDown size={13} className="shrink-0 text-ink-faint" /> : <ChevronRight size={13} className="shrink-0 text-ink-faint rtl:rotate-180" />}
                            {s.name}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-center">
                          <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-blue-50 text-blue-700 text-[11px] font-black">{s.count}</span>
                        </td>
                        <td className="py-3 px-4 text-end font-bold text-emerald-600 tabular-nums text-xs">{s.income.toLocaleString()}</td>
                        <td className="py-3 px-4 text-end text-amber-600 tabular-nums text-xs">({s.commission.toLocaleString()})</td>
                        <td className="py-3 px-4 text-end font-black text-ink tabular-nums text-xs">{s.netIncome.toLocaleString()}</td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-surface-subtle/60">
                          <td colSpan={5} className="p-0">
                            <PatientDrilldown
                              embedded
                              rows={expandedPatients}
                              isAr={isAr}
                              exportName={`Service_Patients_${s.name.replace(/[^\p{L}\p{N}]+/gu, "_")}`}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-ink-strong text-white text-xs font-black">
                  <td className="py-3 px-4">{isAr ? "الإجمالي" : "TOTAL"}</td>
                  <td className="py-3 px-3 text-center">{totalCount}</td>
                  <td className="py-3 px-4 text-end tabular-nums">{totalIncome.toLocaleString()}</td>
                  <td className="py-3 px-4 text-end tabular-nums">({totalCommission.toLocaleString()})</td>
                  <td className="py-3 px-4 text-end tabular-nums">{totalNet.toLocaleString()}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>

      {/* Export hint */}
      <div className="flex items-center gap-2 text-[11px] text-slate-400 font-medium">
        <FileBarChart size={14} />
        <span>{isAr ? "اضغط على زر Excel لتصدير هذا التقرير كجدول بيانات." : "Click the Excel button above to export this report as a spreadsheet."}</span>
      </div>
    </div>
  );
}
