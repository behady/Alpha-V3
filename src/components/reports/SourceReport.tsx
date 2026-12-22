"use client";

import { signalLater } from "@/lib/historySignalLater";
import { useMemo, useRef, useState } from "react";
import { Network, ChevronDown, ChevronRight, FileSpreadsheet, Download } from "lucide-react";
import { patientSourceLabel } from "@/lib/patientSourceLabel";
import { countText } from "@/lib/reports/wording";
import { exportToExcel, parseMoney } from "./reportExcelUtils";
import { htmlToPdfBlob, buildReportHtmlBase } from "./reportPdfHtmlUtils";
import { ledgerCashValue } from "@/lib/reportHelpers";
import { currencyUnit } from "@/lib/currencyUnit";
import { useUI } from "@/context/UIContext";
import { attributeService, buildProcedureIndex } from "@/lib/serviceAttribution";
import { Bars, ChartFrame, GHOST, INK, MARK } from "@/components/reports/chartKit";
import PatientDrilldown from "@/components/reports/PatientDrilldown";
import { partitionRows, rollupPatients } from "@/lib/reportPatients";

interface SourceStat {
  name: string;
  patientCount: number;
  totalIncome: number;
  commission: number;
  netIncome: number;
  services: { name: string; count: number; income: number }[];
}

interface PatientData {
  id: string;
  name?: string;
  phone?: string;
  referral?: string;
  /** Written by the online booking endpoint from a tagged link's ?src= — see patientChannel. */
  source?: string;
}

/**
 * Which channel a patient came through.
 *
 * `referral` is what the clinic types into the new-patient form, so it wins. `source` is what the
 * public booking endpoint writes from a tagged link (?src=meta); without this fallback every
 * online booking landed in "Unknown / Walk-in" and the tagged links tracked nothing.
 */
function patientChannel(patient: PatientData | null, rowReferral: unknown): string {
  const raw = String(patient?.referral || patient?.source || rowReferral || "").trim();
  return raw || UNKNOWN_SOURCE;
}

/** The group key for patients with no channel. Stays English (it is the key and the export value); */
const UNKNOWN_SOURCE = "Unknown / Walk-in";
/** …only the label on screen is translated. */
const sourceLabel = (name: string, isAr: boolean) => (isAr && name === UNKNOWN_SOURCE ? "غير معروف / حضور مباشر" : patientSourceLabel(name, isAr));

interface Props {
  procedures: Record<string, unknown>[];
  payments?: Record<string, unknown>[];
  allPatients: PatientData[];
  rangeLabel: string;
  isAr: boolean;
}

export default function SourceReport({ procedures, payments, allPatients, rangeLabel, isAr }: Props) {
  const { showToast } = useUI();
  const chartRef = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const cur = currencyUnit("EGP", isAr);

  const patientMap = useMemo(() => {
    const m: Record<string, PatientData> = {};
    allPatients.forEach((p) => { if (p.id) m[p.id] = p; });
    return m;
  }, [allPatients]);

  const stats: SourceStat[] = useMemo(() => {
    const map: Record<string, {
      patientIds: Set<string>;
      services: Record<string, { name: string; count: number; income: number }>;
      commission: number;
      income: number;
    }> = {};

    const procedureIndex = buildProcedureIndex(procedures);

    // 1. Procedures for counts
    procedures.forEach((proc) => {
      const pid = String(proc.patientId || "");
      const patient = pid ? patientMap[pid] : null;
      const source = patientChannel(patient, proc.patientReferral);

      if (!map[source]) {
        map[source] = { patientIds: new Set(), services: {}, commission: 0, income: 0 };
      }
      // Keyed on the catalogue id when the row has one — see lib/serviceAttribution.
      const svc = attributeService(proc, procedureIndex);

      if (pid) map[source].patientIds.add(pid);
      if (!map[source].services[svc.key]) map[source].services[svc.key] = { name: svc.name, count: 0, income: 0 };
      map[source].services[svc.key].count += 1;
    });

    // 2. Payments for cash income
    payments?.forEach((pay) => {
      if (pay.type === "expense") return;
      const pid = String(pay.patientId || "");
      const patient = pid ? patientMap[pid] : null;
      const source = patientChannel(patient, pay.patientReferral);

      if (!map[source]) {
        map[source] = { patientIds: new Set(), services: {}, commission: 0, income: 0 };
      }

      // A payment is attributed through the procedure it settles, not by re-reading its own
      // "Payment for …" prose.
      const svc = attributeService(pay, procedureIndex);

      if (!map[source].services[svc.key]) map[source].services[svc.key] = { name: svc.name, count: 0, income: 0 };

      const inc = ledgerCashValue(pay);

      map[source].services[svc.key].income += inc;
      map[source].income += inc;
      map[source].commission += parseMoney(pay.doctorCommissionAmount);
      if (pid) map[source].patientIds.add(pid);
    });

    return Object.entries(map)
      .map(([name, d]) => ({
        name,
        patientCount: d.patientIds.size,
        totalIncome: d.income,
        commission: d.commission,
        netIncome: d.income - d.commission,
        services: Object.values(d.services)
          .map((s) => ({ name: s.name, count: s.count, income: s.income }))
          .sort((a, b) => b.income - a.income),
      }))
      .sort((a, b) => b.totalIncome - a.totalIncome);
  }, [procedures, payments, patientMap]);

  /**
   * Every patient a channel brought, not the ten who paid most.
   *
   * The old list was built off payments alone and cut at ten, so a patient who had treatment and
   * has not paid yet — the one the desk most needs to see — was missing, and a channel with
   * thirty patients showed a third of them. Same channel rule as the figures above.
   */
  const patientsBySource = useMemo(() => {
    const keyOf = (row: Record<string, unknown>) => {
      const pid = String(row.patientId || "");
      return patientChannel(pid ? patientMap[pid] : null, row.patientReferral);
    };
    const groups = partitionRows(procedures, payments || [], keyOf);
    const out = new Map<string, ReturnType<typeof rollupPatients>>();
    groups.forEach((g, source) => {
      out.set(source, rollupPatients(g.procedures, g.payments, patientMap, { unknownName: isAr ? "بدون اسم" : "Unknown" }));
    });
    return out;
  }, [procedures, payments, patientMap, isAr]);

  const totalPatients = stats.reduce((a, s) => a + s.patientCount, 0);
  const totalIncome = stats.reduce((a, s) => a + s.totalIncome, 0);

  const handleExcelExport = () => {
    setExporting(true);
    try {
      const exportData = stats.map(s => ({
        [isAr ? "المصدر" : "Source"]: s.name,
        [isAr ? "عدد المرضى" : "Patients"]: s.patientCount,
        [isAr ? "الدخل (ج.م)" : "Income (EGP)"]: s.totalIncome,
        [isAr ? "العمولة" : "Commission"]: s.commission,
        [isAr ? "الصافي" : "Net"]: s.netIncome,
      }));

      const totalCommission = stats.reduce((sum, s) => sum + s.commission, 0);
      const totalNet = stats.reduce((sum, s) => sum + s.netIncome, 0);

      // Add totals
      exportData.push({
        [isAr ? "المصدر" : "Source"]: isAr ? "الإجمالي" : "TOTAL",
        [isAr ? "عدد المرضى" : "Patients"]: totalPatients,
        [isAr ? "الدخل (ج.م)" : "Income (EGP)"]: totalIncome,
        [isAr ? "العمولة" : "Commission"]: totalCommission,
        [isAr ? "الصافي" : "Net"]: totalNet,
      });

      exportToExcel(
        exportData, 
        `Source_Report_${new Date().toISOString().slice(0, 10)}`,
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
          <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${isAr ? 'right' : 'left'};">${s.patientCount}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${isAr ? 'right' : 'left'}; font-weight: 700; color: #059669;">${s.totalIncome.toLocaleString()}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${isAr ? 'right' : 'left'}; color: #ea580c;">${s.commission.toLocaleString()}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${isAr ? 'right' : 'left'}; font-weight: 700; color: #2563eb;">${s.netIncome.toLocaleString()}</td>
        </tr>
      `).join("");

      const totalIncome = stats.reduce((acc, s) => acc + s.totalIncome, 0);
      const totalCommission = stats.reduce((acc, s) => acc + s.commission, 0);
      const totalNet = stats.reduce((acc, s) => acc + s.netIncome, 0);
      const totalPatients = stats.reduce((acc, s) => acc + s.patientCount, 0);

      const totalsHtml = `
        <tr style="background: #f1f5f9; font-weight: 800;">
          <td style="padding: 10px 12px; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "الإجمالي" : "TOTAL"}</td>
          <td style="padding: 10px 12px; text-align: ${isAr ? 'right' : 'left'};">${totalPatients}</td>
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
                <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "المصدر" : "Source"}</th>
                <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "المرضى" : "Patients"}</th>
                <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "إجمالي الدخل" : "Income"}</th>
                <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "العمولات" : "Commissions"}</th>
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
            <div style="font-size: 11px; color: #64748b; font-weight: 700; margin-bottom: 4px;">${isAr ? "المرضى" : "Patients"}</div>
            <div style="font-size: 18px; font-weight: 800; color: #8b5cf6;">${totalPatients}</div>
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

      const title = isAr ? "تقرير المصادر التسويقية" : "Marketing Source Report";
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
      signalLater({ kind: "export", action: "report_pdf", label: "Source report" });
      a.download = `Source_Report_${new Date().toISOString().slice(0, 10)}.pdf`;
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

  if (stats.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-slate-400">
        <Network size={40} className="mb-3 opacity-30" />
        <p className="font-bold text-ink-muted">{isAr ? "لا توجد بيانات مصادر في هذه الفترة" : "No source data in this period"}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-3 gap-3">
        {[
          { l: isAr ? "المصادر" : "Sources", v: stats.length.toString(), c: "text-ink" },
          { l: isAr ? "عدد المرضى" : "Patients (active)", v: totalPatients.toString(), c: "text-ink" },
          { l: isAr ? "إجمالي الدخل" : "Total Income", v: `${totalIncome.toLocaleString()} ${cur}`, c: "text-ink" },
        ].map((k) => (
          <div key={k.l} className="min-w-0 bg-surface border border-line shadow-sm rounded-2xl p-3 sm:p-4">
            <p className="text-[11.5px] font-semibold text-ink-muted">{k.l}</p>
            <p className={`text-[clamp(15px,4.5vw,20px)] sm:text-xl font-black tabular-nums mt-1 break-words ${k.c}`}>{k.v}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/*
          The donut drew every source while its legend listed six, so the ring and the list below it
          described different things. One labelled list now, with the remainder stated rather than
          drawn and left unnamed.
        */}
        <div className="xl:col-span-4" ref={chartRef}>
          <ChartFrame
            title={isAr ? "الدخل حسب المصدر" : "Income by source"}
            note={
              stats.length > 6
                ? isAr
                  ? `أعلى 6 من ${stats.length} مصدر.`
                  : `The top 6 of ${stats.length} sources.`
                : undefined
            }
          >
            <Bars
              rows={[
                ...stats.slice(0, 6).map((s, i) => ({
                  label: sourceLabel(s.name, isAr),
                  value: s.totalIncome,
                  text: `${s.totalIncome.toLocaleString()} ${isAr ? "ج.م" : "EGP"}`,
                  color: i === 0 ? MARK : INK,
                })),
                ...(stats.length > 6
                  ? [{
                      label: isAr ? `باقي المصادر (${stats.length - 6})` : `Other sources (${stats.length - 6})`,
                      value: stats.slice(6).reduce((n, s) => n + s.totalIncome, 0),
                      text: `${stats.slice(6).reduce((n, s) => n + s.totalIncome, 0).toLocaleString()} ${isAr ? "ج.م" : "EGP"}`,
                      color: GHOST,
                    }]
                  : []),
              ]}
            />
          </ChartFrame>
        </div>

        {/* Sources table with expandable rows */}
        <div className="xl:col-span-8 bg-surface rounded-2xl border border-line shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap justify-between items-center gap-2">
            <h3 className="text-sm font-black text-ink">{isAr ? "تفاصيل المصادر" : "Source Details"}</h3>
            <div className="flex items-center gap-2">
              <button
                onClick={handlePdfExport}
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
          <div className="divide-y divide-slate-100">
            {stats.map((s) => (
              <div key={s.name}>
                <button
                  type="button"
                  onClick={() => setExpanded(expanded === s.name ? null : s.name)}
                  className="w-full flex items-center gap-3 px-5 py-3.5 hover:bg-surface-subtle transition-colors text-start"
                >
                  <span className="flex-1 min-w-0 break-words font-bold text-sm text-slate-800" dir="auto">{sourceLabel(s.name, isAr)}</span>
                  <span className="text-xs text-ink-muted font-semibold">{countText(s.patientCount, "patient", isAr)}</span>
                  <span className="text-xs font-black text-ink tabular-nums w-24 text-end">{s.totalIncome.toLocaleString()} {cur}</span>
                  {expanded === s.name ? <ChevronDown size={15} className="text-slate-400 shrink-0" /> : <ChevronRight size={15} className="text-slate-400 shrink-0 rtl:rotate-180" />}
                </button>

                {expanded === s.name && (
                  <div className="px-5 pb-5 bg-slate-50/60 space-y-4">
                    {/* Services */}
                    <div>
                      <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider mb-2">{isAr ? "الخدمات" : "Services"}</p>
                      <div className="bg-surface rounded-xl border border-line overflow-hidden">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="bg-surface-subtle text-[9px] font-black text-ink-muted uppercase">
                              <th className="text-start py-2 px-3">{isAr ? "الخدمة" : "Service"}</th>
                              <th className="text-center py-2 px-3">{isAr ? "العدد" : "Count"}</th>
                              <th className="text-end py-2 px-3">{isAr ? "الدخل" : "Income"}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-50">
                            {s.services.map((svc, j) => (
                              <tr key={j}>
                                <td className="py-2 px-3 font-semibold text-slate-700">{svc.name}</td>
                                <td className="py-2 px-3 text-center font-bold text-ink-body">{svc.count}</td>
                                <td className="py-2 px-3 text-end font-bold text-ink tabular-nums">{svc.income.toLocaleString()}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Patients — all of them, with a file link, a phone and what they had. */}
                    <div>
                      <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider mb-2">
                        {isAr ? `المرضى من ${sourceLabel(s.name, isAr)}` : `Patients from ${s.name}`}
                      </p>
                      <div className="bg-surface rounded-xl border border-line overflow-hidden">
                        <PatientDrilldown
                          embedded
                          rows={patientsBySource.get(s.name) || []}
                          isAr={isAr}
                          exportName={`Source_Patients_${s.name.replace(/[^\p{L}\p{N}]+/gu, "_")}`}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
