"use client";

import { signalLater } from "@/lib/historySignalLater";
import { useMemo, useRef, useState } from "react";
import { Download, UserCheck, FileSpreadsheet } from "lucide-react";
import { exportToExcel, parseMoney } from "./reportExcelUtils";
import { ledgerCashValue } from "@/lib/reportHelpers";
import { currencyUnit } from "@/lib/currencyUnit";
import { htmlToPdfBlob, buildReportHtmlBase } from "./reportPdfHtmlUtils";
import { useUI } from "@/context/UIContext";
import Protect from "@/components/Protect";
import { Bars, INK, MARK } from "@/components/reports/chartKit";
import PatientDrilldown from "@/components/reports/PatientDrilldown";
import { doctorLabel, partitionRows, rollupPatients, type ReportPatient } from "@/lib/reportPatients";

interface ProcStat { name: string; count: number; income: number; }

interface DentistStat {
  name: string;
  procedures: ProcStat[];
  totalIncome: number;
  commission: number;
  labFee: number;
  netToClinic: number;
}

interface Props {
  procedures: Record<string, unknown>[];
  payments?: Record<string, unknown>[];
  allPatients?: ReportPatient[];
  rangeLabel: string;
  isAr: boolean;
}

export default function DentistReport({ procedures, payments, allPatients, rangeLabel, isAr }: Props) {
  const { showToast } = useUI();
  const chartRef = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState(false);
  const [selectedDentist, setSelectedDentist] = useState<string>("");
  /*
    Display-only wording. "Unassigned" and "General" are the grouping keys below (and what the
    exports carry), so they stay as they are in the data; only what is drawn on screen changes.
  */
  const cur = currencyUnit("EGP", isAr);
  const docName = (name: string) =>
    name === "Unassigned" ? (isAr ? "بدون طبيب" : "Unassigned") : isAr ? `د. ${name}` : `Dr. ${name}`;
  const svcName = (name: string) => (isAr && name === "General" ? "عام" : name);

  const patientMap = useMemo(() => {
    const m: Record<string, ReportPatient> = {};
    (allPatients || []).forEach((p) => { if (p.id) m[p.id] = p; });
    return m;
  }, [allPatients]);

  /**
   * Each dentist's rows, keyed the way the cards below are keyed (lib/reportPatients.doctorLabel
   * is the same normalisation), so the drawer under Dr Omar's card lists Dr Omar's patients.
   */
  const rowsByDentist = useMemo(
    () => partitionRows(procedures, payments || [], (row) => doctorLabel(row)),
    [procedures, payments],
  );

  const stats: DentistStat[] = useMemo(() => {
    const map: Record<string, { procedures: Record<string, { count: number; income: number }>; commission: number; labFee: number; income: number }> = {};
    
    // 1. Procedures for Counts and Lab Fees
    procedures.forEach((proc) => {
      const doc = String(proc.doctor || proc.doctorName || "Unassigned").replace(/^Dr\.?\s*/i, "").trim() || "Unassigned";
      if (!map[doc]) map[doc] = { procedures: {}, commission: 0, labFee: 0, income: 0 };
      const svc = String(proc.description || proc.procedure || "General").split("(")[0].trim() || "General";
      if (!map[doc].procedures[svc]) map[doc].procedures[svc] = { count: 0, income: 0 };
      
      map[doc].procedures[svc].count += 1;
      map[doc].labFee += parseMoney(proc.labFee);
    });

    // 2. Payments for Cash Income and Doctor Commissions
    payments?.forEach((pay) => {
      if (pay.type === "expense") return;
      const doc = String(pay.doctor || pay.doctorName || "Unassigned").replace(/^Dr\.?\s*/i, "").trim() || "Unassigned";
      if (!map[doc]) map[doc] = { procedures: {}, commission: 0, labFee: 0, income: 0 };

      let svc = "General";
      const desc = String(pay.description || "");
      if (desc.includes("Payment for ")) {
        svc = desc.replace("Payment for ", "").split("(")[0].trim();
      } else if (desc.includes("دفعة مقابل ")) {
        svc = desc.replace("دفعة مقابل ", "").split("(")[0].trim();
      } else if (pay.procedureName) {
        svc = String(pay.procedureName).split("(")[0].trim();
      } else if (pay.category === "Treatment" && desc) {
        svc = desc.split("(")[0].trim() || "General";
      }

      if (!map[doc].procedures[svc]) map[doc].procedures[svc] = { count: 0, income: 0 };

      const inc = ledgerCashValue(pay);
      map[doc].procedures[svc].income += inc;
      map[doc].income += inc;
      map[doc].commission += parseMoney(pay.doctorCommissionAmount);
    });

    return Object.entries(map)
      .map(([name, d]) => ({
        name,
        procedures: Object.entries(d.procedures)
          .map(([svc, s]) => ({ name: svc, count: s.count, income: s.income }))
          .sort((a, b) => b.count - a.count),
        totalIncome: d.income,
        commission: d.commission,
        labFee: d.labFee,
        netToClinic: d.income - d.commission - d.labFee,
      }))
      .sort((a, b) => b.totalIncome - a.totalIncome);
  }, [procedures, payments]);

  const activeDentist = stats.find((s) => s.name === selectedDentist) || stats[0];
  const dentistNames = stats.map((s) => s.name);

  const activePatients = useMemo(() => {
    if (!activeDentist) return [];
    const group = rowsByDentist.get(activeDentist.name);
    if (!group) return [];
    return rollupPatients(group.procedures, group.payments, patientMap, {
      unknownName: isAr ? "بدون اسم" : "Unknown",
    });
  }, [activeDentist, rowsByDentist, patientMap, isAr]);

  const handleExcelExport = () => {
    setExporting(true);
    try {
      const exportData = stats.map(s => ({
        [isAr ? "الطبيب" : "Dentist"]: `Dr. ${s.name}`,
        [isAr ? "عدد الإجراءات" : "Procedures"]: s.procedures.reduce((acc, p) => acc + p.count, 0),
        [isAr ? "إجمالي الدخل" : "Total Income (EGP)"]: s.totalIncome,
        [isAr ? "العمولة" : "Commission"]: s.commission,
        [isAr ? "مصاريف المعمل" : "Lab Fee"]: s.labFee,
        [isAr ? "صافي العيادة" : "Net to Clinic"]: s.netToClinic,
      }));

      // Add a totals row
      const totalProcs = stats.reduce((acc, s) => acc + s.procedures.reduce((acc2, p) => acc2 + p.count, 0), 0);
      const totalIncome = stats.reduce((acc, s) => acc + s.totalIncome, 0);
      const totalComm = stats.reduce((acc, s) => acc + s.commission, 0);
      const totalLab = stats.reduce((acc, s) => acc + s.labFee, 0);
      const totalNet = stats.reduce((acc, s) => acc + s.netToClinic, 0);

      exportData.push({
        [isAr ? "الطبيب" : "Dentist"]: isAr ? "الإجمالي" : "TOTAL",
        [isAr ? "عدد الإجراءات" : "Procedures"]: totalProcs,
        [isAr ? "إجمالي الدخل" : "Total Income (EGP)"]: totalIncome,
        [isAr ? "العمولة" : "Commission"]: totalComm,
        [isAr ? "مصاريف المعمل" : "Lab Fee"]: totalLab,
        [isAr ? "صافي العيادة" : "Net to Clinic"]: totalNet,
      });

      exportToExcel(exportData, `Dentist_Report_${new Date().toISOString().slice(0, 10)}`, isAr);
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
          <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${isAr ? 'right' : 'left'}; font-weight: 700;">Dr. ${s.name}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${isAr ? 'right' : 'left'};">${s.procedures.reduce((acc, p) => acc + p.count, 0)}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${isAr ? 'right' : 'left'}; font-weight: 700; color: #059669;">${s.totalIncome.toLocaleString()}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${isAr ? 'right' : 'left'}; color: #ea580c;">${s.commission.toLocaleString()}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${isAr ? 'right' : 'left'}; color: #ef4444;">${s.labFee.toLocaleString()}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${isAr ? 'right' : 'left'}; font-weight: 700; color: #2563eb;">${s.netToClinic.toLocaleString()}</td>
        </tr>
      `).join("");

      const totalProcs = stats.reduce((acc, s) => acc + s.procedures.reduce((acc2, p) => acc2 + p.count, 0), 0);
      const totalIncome = stats.reduce((acc, s) => acc + s.totalIncome, 0);
      const totalComm = stats.reduce((acc, s) => acc + s.commission, 0);
      const totalLab = stats.reduce((acc, s) => acc + s.labFee, 0);
      const totalNet = stats.reduce((acc, s) => acc + s.netToClinic, 0);

      const totalsHtml = `
        <tr style="background: #f1f5f9; font-weight: 800;">
          <td style="padding: 10px 12px; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "الإجمالي" : "TOTAL"}</td>
          <td style="padding: 10px 12px; text-align: ${isAr ? 'right' : 'left'};">${totalProcs}</td>
          <td style="padding: 10px 12px; text-align: ${isAr ? 'right' : 'left'}; color: #059669;">${totalIncome.toLocaleString()}</td>
          <td style="padding: 10px 12px; text-align: ${isAr ? 'right' : 'left'}; color: #ea580c;">${totalComm.toLocaleString()}</td>
          <td style="padding: 10px 12px; text-align: ${isAr ? 'right' : 'left'}; color: #ef4444;">${totalLab.toLocaleString()}</td>
          <td style="padding: 10px 12px; text-align: ${isAr ? 'right' : 'left'}; color: #2563eb;">${totalNet.toLocaleString()}</td>
        </tr>
      `;

      const tableHtml = `
        <div style="margin-bottom: 24px; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
          <table style="width: 100%; border-collapse: collapse; font-size: 12px;">
            <thead>
              <tr>
                <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "الطبيب" : "Dentist"}</th>
                <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "الإجراءات" : "Procedures"}</th>
                <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "إجمالي الدخل" : "Income"}</th>
                <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "العمولة" : "Commission"}</th>
                <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "المعمل" : "Lab Fee"}</th>
                <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "صافي العيادة" : "Net to Clinic"}</th>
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
            <div style="font-size: 18px; font-weight: 800; color: #ea580c;">${totalComm.toLocaleString()} EGP</div>
          </div>
          <div style="flex: 1; min-width: 120px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px;">
            <div style="font-size: 11px; color: #64748b; font-weight: 700; margin-bottom: 4px;">${isAr ? "مصاريف المعمل" : "Lab Fees"}</div>
            <div style="font-size: 18px; font-weight: 800; color: #ef4444;">${totalLab.toLocaleString()} EGP</div>
          </div>
          <div style="flex: 1; min-width: 120px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px;">
            <div style="font-size: 11px; color: #64748b; font-weight: 700; margin-bottom: 4px;">${isAr ? "صافي العيادة" : "Net to Clinic"}</div>
            <div style="font-size: 18px; font-weight: 800; color: #2563eb;">${totalNet.toLocaleString()} EGP</div>
          </div>
        </div>
      `;

      const title = isAr ? "تقرير الأطباء" : "Dentist Performance Report";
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
      signalLater({ kind: "export", action: "report_pdf", label: "Dentist report" });
      a.download = `Dentist_Report_${new Date().toISOString().slice(0, 10)}.pdf`;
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

  const handleDentistPdfExport = async () => {
    if (!activeDentist) return;
    setExporting(true);
    try {
      const rowsHtml = activeDentist.procedures.map(p => `
        <tr>
          <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${isAr ? 'right' : 'left'}; font-weight: 700;">${p.name}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${isAr ? 'right' : 'left'};">${p.count}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${isAr ? 'right' : 'left'}; font-weight: 700; color: #059669;">${p.income.toLocaleString()} EGP</td>
        </tr>
      `).join("");

      const totalsHtml = `
        <tr style="background: #f1f5f9; font-weight: 800;">
          <td style="padding: 10px 12px; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "الإجمالي" : "TOTAL"}</td>
          <td style="padding: 10px 12px; text-align: ${isAr ? 'right' : 'left'};">${activeDentist.procedures.reduce((a, p) => a + p.count, 0)}</td>
          <td style="padding: 10px 12px; text-align: ${isAr ? 'right' : 'left'}; color: #059669;">${activeDentist.procedures.reduce((a, p) => a + p.income, 0).toLocaleString()} EGP</td>
        </tr>
      `;

      const tableHtml = `
        <div style="margin-bottom: 24px; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
          <table style="width: 100%; border-collapse: collapse; font-size: 12px;">
            <thead>
              <tr>
                <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "الإجراء" : "Procedure"}</th>
                <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "العدد" : "Count"}</th>
                <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${isAr ? 'right' : 'left'};">${isAr ? "الدخل" : "Income"}</th>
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
            <div style="font-size: 18px; font-weight: 800; color: #059669;">${activeDentist.totalIncome.toLocaleString()} EGP</div>
          </div>
          <div style="flex: 1; min-width: 120px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px;">
            <div style="font-size: 11px; color: #64748b; font-weight: 700; margin-bottom: 4px;">${isAr ? "العمولة المستحقة" : "Commission"}</div>
            <div style="font-size: 18px; font-weight: 800; color: #ea580c;">${activeDentist.commission.toLocaleString()} EGP</div>
          </div>
          <div style="flex: 1; min-width: 120px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px;">
            <div style="font-size: 11px; color: #64748b; font-weight: 700; margin-bottom: 4px;">${isAr ? "مصاريف المعمل" : "Lab Fees"}</div>
            <div style="font-size: 18px; font-weight: 800; color: #ef4444;">${activeDentist.labFee.toLocaleString()} EGP</div>
          </div>
        </div>
      `;

      const title = isAr ? `تفاصيل عمولة الطبيب: ${activeDentist.name}` : `Dentist Commission Details: ${activeDentist.name}`;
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
      signalLater({ kind: "export", action: "report_pdf", label: "Dentist report" });
      a.download = `Dentist_Details_${activeDentist.name.replace(/\s+/g, '_')}_${new Date().toISOString().slice(0, 10)}.pdf`;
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
        <UserCheck size={40} className="mb-3 opacity-30" />
        <p className="font-bold text-ink-muted">{isAr ? "لا توجد بيانات أطباء في هذه الفترة" : "No dentist data in this period"}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Overview cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
        {stats.map((s) => (
          <button
            key={s.name}
            type="button"
            onClick={() => setSelectedDentist(s.name)}
            className={`text-start p-4 rounded-2xl border transition-all ${
              activeDentist?.name === s.name
                ? "bg-ink-strong border-ink-strong text-white shadow-xl"
                : "bg-white border-slate-200 hover:border-slate-300 shadow-sm"
            }`}
          >
            <div className="flex items-center gap-2 mb-3">
              <p dir="auto" className={`text-xs font-black uppercase tracking-wide ${activeDentist?.name === s.name ? "text-slate-300" : "text-slate-500"}`}>
                {docName(s.name)}
              </p>
            </div>
            <p className={`text-xl font-black tabular-nums ${activeDentist?.name === s.name ? "text-white" : "text-emerald-600"}`}>
              {s.totalIncome.toLocaleString()} <span className="text-xs font-bold">{cur}</span>
            </p>
            <div className={`flex justify-between mt-2 text-xs font-semibold ${activeDentist?.name === s.name ? "text-slate-400" : "text-slate-500"}`}>
              <span>{s.procedures.reduce((a, p) => a + p.count, 0)} {isAr ? "إجراء" : "procedures"}</span>
              <span className={activeDentist?.name === s.name ? "text-amber-300" : "text-amber-600"}>
                {isAr ? "العمولة:" : "Comm:"} {s.commission.toLocaleString()}
              </span>
            </div>
          </button>
        ))}
      </div>

      {/* Dentist drill-down */}
      {activeDentist && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Pie Chart */}
          <div className="xl:col-span-5 bg-surface rounded-2xl border border-line p-5 shadow-sm">
            <h3 dir="auto" className="text-sm font-black text-ink mb-1">{docName(activeDentist.name)}</h3>
            {/* Export hint. The button is in the Procedure Detail card — beside this one on a wide
                screen, below it on a phone — so the hint names the card instead of "above". */}
            <div className="flex items-center gap-2 text-[11px] text-slate-400 font-medium pt-2">
              <FileSpreadsheet size={14} className="shrink-0" />
              <span>{isAr ? "زرار Excel في «الإجراءات بالتفصيل» بيصدّر ملخص أداء الأطباء كجدول بيانات." : "The Excel button on Procedure Detail exports a summary of dentist performance as a spreadsheet."}</span>
            </div>
            {/*
              Was a donut of how MANY treatments each dentist did, which answers the less
              interesting half of the question: twelve consultations and one implant are not
              comparable quantities. The money is what the rest of this tab is about.
            */}
            <p className="text-xs text-slate-400 font-medium mb-4">
              {isAr ? "شغله حسب الدخل" : "Their work, by income"}
            </p>
            <div ref={chartRef}>
              <Bars
                rows={activeDentist.procedures.slice(0, 8).map((p, i) => ({
                  label: svcName(p.name),
                  value: p.income,
                  text: `${p.count} × · ${p.income.toLocaleString()} ${cur}`,
                  color: i === 0 ? MARK : INK,
                }))}
              />
            </div>
            {/* KPI row */}
            <div className="grid grid-cols-3 gap-2 mt-4 border-t border-slate-100 pt-4">
              {[
                { l: isAr ? "الدخل" : "Income", v: `${activeDentist.totalIncome.toLocaleString()}`, c: "text-emerald-600" },
                { l: isAr ? "العمولة" : "Comm.", v: `${activeDentist.commission.toLocaleString()}`, c: "text-amber-600" },
                { l: isAr ? "الصافي" : "Net", v: `${activeDentist.netToClinic.toLocaleString()}`, c: "text-ink" },
              ].map((k) => (
                <div key={k.l} className="text-center">
                  <p className="text-[9px] font-black text-slate-400 uppercase">{k.l}</p>
                  <p className={`text-sm font-black tabular-nums ${k.c}`}>{k.v}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Bar chart per procedure */}
          <div className="xl:col-span-7 bg-surface rounded-2xl border border-line p-5 shadow-sm">
            {/* Wraps on a phone: the picker takes a full row, the three exports wrap under it.
                Unwrapped they ran ~600px wide and the buttons sat off the screen (off the left in
                Arabic). Unchanged on a wide screen. */}
            <div className="flex flex-wrap justify-between items-center gap-2 mb-4">
              <h3 className="text-sm font-black text-ink">
                {isAr ? "الإجراءات بالتفصيل" : "Procedure Detail"}
              </h3>
              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                <select
                  value={selectedDentist || dentistNames[0]}
                  onChange={(e) => setSelectedDentist(e.target.value)}
                  className="w-full max-w-full px-3 py-1.5 rounded-xl border border-line text-xs font-bold bg-surface outline-none max-sm:min-h-10 sm:w-auto"
                >
                  {dentistNames.map((n) => <option key={n} value={n}>{docName(n)}</option>)}
                </select>
                <Protect permission="reports.export">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={handleDentistPdfExport}
                      disabled={exporting}
                      className="px-4 py-2 bg-indigo-600 text-white text-sm font-bold rounded-xl hover:bg-indigo-700 transition-colors flex items-center gap-2 disabled:opacity-50"
                    >
                      <Download size={16} />
                      {exporting ? (isAr ? "جاري التصدير..." : "Exporting...") : (isAr ? "تصدير تفاصيل الطبيب" : "Export Details")}
                    </button>
                    <button
                      onClick={handlePdfExport}
                      disabled={exporting}
                      className="px-4 py-2 bg-ink-slab text-white text-sm font-bold rounded-xl hover:bg-ink-strong transition-colors flex items-center gap-2 disabled:opacity-50"
                    >
                      <Download size={16} />
                      {exporting ? (isAr ? "جاري التصدير..." : "Exporting...") : (isAr ? "الكل (PDF)" : "All (PDF)")}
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
                </Protect>
              </div>
            </div>
            {/*
              Was a recharts bar chart with a category axis, and its labels could not be read: 9px,
              reserved 80px of width INSIDE an 80px left margin so the axis and the plot fought over
              the same strip, and every treatment name longer than fourteen characters was cut with
              an ellipsis and then wrapped on top of the bar beside it. In Arabic it was worse, and
              it was drawn in a blue that appears nowhere else on the page.

              The same list, with each name on its own line above its own bar. Counts here and money
              on the card opposite: how OFTEN against how MUCH, which are the two halves of the
              question and are worth seeing side by side.
            */}
            <Bars
              rows={activeDentist.procedures.slice(0, 10).map((p, i) => ({
                label: svcName(p.name),
                value: p.count,
                text: isAr ? `${p.count} مرة` : `${p.count}×`,
                color: i === 0 ? MARK : INK,
              }))}
            />
          </div>

          {/* Who the work was on. The card says how much; this says for whom, and opens on demand
              because the payroll question above it is the one asked more often. */}
          <div className="xl:col-span-12">
            <PatientDrilldown
              rows={activePatients}
              isAr={isAr}
              title={activeDentist.name === "Unassigned" ? (isAr ? "مرضى بدون طبيب" : "Patients with no dentist") : isAr ? `مرضى د. ${activeDentist.name}` : `Patients of Dr. ${activeDentist.name}`}
              note={isAr ? `اللي اتعالجوا أو دفعوا عند الدكتور في الفترة دي (${rangeLabel})` : `Treated by or paid to this dentist in ${rangeLabel}`}
              exportName={`Dentist_Patients_${activeDentist.name.replace(/[^\p{L}\p{N}]+/gu, "_")}`}
            />
          </div>
        </div>
      )}
    </div>
  );
}
