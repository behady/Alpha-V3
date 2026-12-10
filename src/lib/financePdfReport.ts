// The Finance page's PDF report: picks the rows of the chosen dates, adds them up and writes the
// report as HTML. Moved out of `finance/page.tsx` as it was (no behaviour change); the page still
// turns the HTML into the PDF, downloads it and logs it. No React here, so a plain Node test can run it.
import { paymentMethodLabel } from "@/lib/dailySheet";
import { categoryLabel } from "@/lib/expenseCategories";

/** The fields of a Finance row the report reads; the page's own row type fits it. */
export interface FinancePdfRow {
  type: string;
  date: string;
  val: number;
  description?: string;
  patientName?: string;
  doctorName?: string | null;
  doctor?: string;
  method?: string;
  category?: string;
  doctorCommissionAmount?: number;
  doctorCommissionPaid?: number;
  labFee?: number;
  settlementId?: string | null;
}

/** Which parts of the report were ticked in the PDF dialog. */
export interface FinancePdfSections {
  kpis: boolean;
  income: boolean;
  expenses: boolean;
  commissions: boolean;
  charts: boolean;
}

/** What the page had in hand when it built the report, under the same names. */
export interface FinancePdfReportInput<T extends FinancePdfRow> {
  /** The rows the screen shows, filters included. */
  figureRows: readonly T[];
  pdfDateFrom: string;
  pdfDateTo: string;
  /** The day/month on screen; the fallback when no PDF dates were chosen. */
  dateRange: string;
  pdfSections: FinancePdfSections;
  language: "en" | "ar";
  /** The page's HTML escaper for a payment method word. */
  pdfText: (v: string) => string;
  /** The page's clinic-net-of-a-row helper (cash less lab fee less what was paid out). */
  rowNet: (tx: T, paid: number) => number;
  branches: readonly { id: string; name: string }[];
  scopeBranchId: string;
  user: { name?: string } | null | undefined;
  /** The "Generated:" date; today when left out (a test fixes it). */
  now?: Date;
}

export interface FinancePdfReport {
  title: string;
  /** Everything under the page frame: what `buildReportHtmlBase` takes as its third argument. */
  bodyHtml: string;
  from: string;
  to: string;
}

export function buildFinancePdfReport<T extends FinancePdfRow>(input: FinancePdfReportInput<T>): FinancePdfReport {
  const { figureRows, pdfDateFrom, pdfDateTo, dateRange, pdfSections, language, pdfText, rowNet, branches, scopeBranchId, user } = input;

      // Filter transactions by the selected pdf date range — of the rows the screen shows, filters included.
      const from = pdfDateFrom || dateRange;
      const to = pdfDateTo || pdfDateFrom || dateRange;
      const txList = figureRows.filter(tx => tx.date >= from && tx.date <= to);

      const incomeList = txList.filter(tx => tx.type !== 'expense');
      const expenseList = txList.filter(tx => tx.type === 'expense');
      const commissionList = txList.filter(tx => (tx.doctorCommissionAmount || 0) > 0);

      const totalIncome = incomeList.reduce((s, t) => s + t.val, 0);
      const totalExpenses = expenseList.reduce((s, t) => s + t.val, 0);
      const totalCommissions = commissionList.reduce((s, t) => s + (t.doctorCommissionAmount || 0), 0);
      const totalLab = incomeList.reduce((s, t) => s + (t.labFee || 0), 0);
      const staffPaid = expenseList.filter((t) => t.settlementId).reduce((s, t) => s + t.val, 0);
      const commissionsPending = Math.max(0, totalCommissions - staffPaid);
      // Commission is owed, not paid out: it comes off as a Salary expense when the owner pays.
      const netProfit = totalIncome - totalExpenses - totalLab;

      let kpiHtml = "";
      if (pdfSections.kpis) {
        kpiHtml = `
          <div style="display: flex; flex-wrap: wrap; gap: 16px; margin-bottom: 24px;">
            <div style="flex: 1; min-width: 120px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px;">
              <div style="font-size: 11px; color: #64748b; font-weight: 700; margin-bottom: 4px;">${language === 'ar' ? 'المدخول' : 'Cash In'}</div>
              <div style="font-size: 18px; font-weight: 800; color: #059669;">+${totalIncome.toLocaleString()} EGP</div>
            </div>
            <div style="flex: 1; min-width: 120px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px;">
              <div style="font-size: 11px; color: #64748b; font-weight: 700; margin-bottom: 4px;">${language === 'ar' ? 'المصروفات' : 'Expenses'}</div>
              <div style="font-size: 18px; font-weight: 800; color: #dc2626;">-${totalExpenses.toLocaleString()} EGP</div>
            </div>
            <div style="flex: 1; min-width: 120px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px;">
              <div style="font-size: 11px; color: #64748b; font-weight: 700; margin-bottom: 4px;">${language === 'ar' ? 'نِسَب الأطباء — معلّقة' : 'Commissions pending'}</div>
              <div style="font-size: 18px; font-weight: 800; color: #d97706;">${commissionsPending.toLocaleString()} EGP</div>
              <div style="font-size: 11px; color: #64748b; margin-top: 4px;">${language === 'ar' ? 'اتدفع للفريق' : 'Paid to staff'}: -${staffPaid.toLocaleString()} EGP</div>
            </div>
            <div style="flex: 1; min-width: 120px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px;">
              <div style="font-size: 11px; color: #64748b; font-weight: 700; margin-bottom: 4px;">${language === 'ar' ? 'صافي الربح' : 'Net Profit'}</div>
              <div style="font-size: 18px; font-weight: 800; color: ${netProfit >= 0 ? '#0f172a' : '#dc2626'};">${netProfit.toLocaleString()} EGP</div>
            </div>
          </div>
        `;
      }

      let chartHtml = "";
      if (pdfSections.charts) {
        chartHtml = `
          <h3 style="font-size: 15px; font-weight: 800; margin: 24px 0 12px; border-bottom: 2px solid #e2e8f0; padding-bottom: 8px;">
            ${language === 'ar' ? 'الدخل مقابل المصروفات' : 'Income vs Expenses'}
          </h3>
          <div style="background: white; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px;">
            <div style="margin-bottom: 12px;">
              <div style="display: flex; justify-content: space-between; margin-bottom: 4px; font-size: 11px; font-weight: 600; color: #059669;">
                <span>${language === 'ar' ? 'الدخل' : 'Income'}</span>
                <span>${totalIncome.toLocaleString()}</span>
              </div>
              <div style="height: 12px; background: #d1fae5; border-radius: 6px; overflow: hidden;">
                <div style="height: 100%; background: #059669; width: ${Math.min(100, (totalIncome / Math.max(totalIncome, totalExpenses, 1)) * 100)}%;"></div>
              </div>
            </div>
            <div>
              <div style="display: flex; justify-content: space-between; margin-bottom: 4px; font-size: 11px; font-weight: 600; color: #dc2626;">
                <span>${language === 'ar' ? 'المصروفات' : 'Expenses'}</span>
                <span>${totalExpenses.toLocaleString()}</span>
              </div>
              <div style="height: 12px; background: #fee2e2; border-radius: 6px; overflow: hidden;">
                <div style="height: 100%; background: #dc2626; width: ${Math.min(100, (totalExpenses / Math.max(totalIncome, totalExpenses, 1)) * 100)}%;"></div>
              </div>
            </div>
          </div>
        `;
      }

      let incomeHtml = "";
      if (pdfSections.income && incomeList.length > 0) {
        incomeHtml = `
          <h3 style="font-size: 15px; font-weight: 800; margin: 30px 0 12px; border-bottom: 2px solid #e2e8f0; padding-bottom: 8px;">
            ${language === 'ar' ? 'عمليات الدخل' : 'Income Transactions'}
          </h3>
          <div style="margin-bottom: 24px; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
            <table style="width: 100%; border-collapse: collapse; font-size: 12px;">
              <thead>
                <tr>
                  <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${language === 'ar' ? 'right' : 'left'};">${language === 'ar' ? 'التاريخ' : 'Date'}</th>
                  <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${language === 'ar' ? 'right' : 'left'};">${language === 'ar' ? 'الوصف' : 'Description'}</th>
                  <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${language === 'ar' ? 'right' : 'left'};">${language === 'ar' ? 'المريض' : 'Patient'}</th>
                  <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${language === 'ar' ? 'right' : 'left'};">${language === 'ar' ? 'الطبيب' : 'Doctor'}</th>
                  <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${language === 'ar' ? 'right' : 'left'};">${language === 'ar' ? 'طريقة الدفع' : 'Method'}</th>
                  <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${language === 'ar' ? 'left' : 'right'};">${language === 'ar' ? 'المبلغ' : 'Amount'}</th>
                </tr>
              </thead>
              <tbody>
                ${incomeList.map(tx => `
                  <tr>
                    <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${language === 'ar' ? 'right' : 'left'};">${tx.date}</td>
                    <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${language === 'ar' ? 'right' : 'left'};">${tx.description || '—'}</td>
                    <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${language === 'ar' ? 'right' : 'left'};">${tx.patientName || '—'}</td>
                    <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${language === 'ar' ? 'right' : 'left'};">${tx.doctorName || tx.doctor || '—'}</td>
                    <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${language === 'ar' ? 'right' : 'left'};">${pdfText(paymentMethodLabel(tx.method, language === 'ar')) || '—'}</td>
                    <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; font-weight: 700; color: #059669; text-align: ${language === 'ar' ? 'left' : 'right'};">+${tx.val.toLocaleString()}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }

      let expenseHtml = "";
      if (pdfSections.expenses && expenseList.length > 0) {
        expenseHtml = `
          <h3 style="font-size: 15px; font-weight: 800; margin: 30px 0 12px; border-bottom: 2px solid #e2e8f0; padding-bottom: 8px;">
            ${language === 'ar' ? 'عمليات المصروفات' : 'Expense Transactions'}
          </h3>
          <div style="margin-bottom: 24px; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
            <table style="width: 100%; border-collapse: collapse; font-size: 12px;">
              <thead>
                <tr>
                  <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${language === 'ar' ? 'right' : 'left'};">${language === 'ar' ? 'التاريخ' : 'Date'}</th>
                  <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${language === 'ar' ? 'right' : 'left'};">${language === 'ar' ? 'الوصف' : 'Description'}</th>
                  <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${language === 'ar' ? 'right' : 'left'};">${language === 'ar' ? 'الفئة' : 'Category'}</th>
                  <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${language === 'ar' ? 'right' : 'left'};">${language === 'ar' ? 'طريقة الدفع' : 'Method'}</th>
                  <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${language === 'ar' ? 'left' : 'right'};">${language === 'ar' ? 'المبلغ' : 'Amount'}</th>
                </tr>
              </thead>
              <tbody>
                ${expenseList.map(tx => `
                  <tr>
                    <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${language === 'ar' ? 'right' : 'left'};">${tx.date}</td>
                    <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${language === 'ar' ? 'right' : 'left'};">${tx.description || '—'}</td>
                    <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${language === 'ar' ? 'right' : 'left'};">${categoryLabel(tx.category, language === 'ar') || '—'}</td>
                    <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${language === 'ar' ? 'right' : 'left'};">${pdfText(paymentMethodLabel(tx.method, language === 'ar')) || '—'}</td>
                    <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; font-weight: 700; color: #dc2626; text-align: ${language === 'ar' ? 'left' : 'right'};">-${tx.val.toLocaleString()}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }

      let commissionHtml = "";
      if (pdfSections.commissions && commissionList.length > 0) {
        commissionHtml = `
          <h3 style="font-size: 15px; font-weight: 800; margin: 30px 0 12px; border-bottom: 2px solid #e2e8f0; padding-bottom: 8px;">
            ${language === 'ar' ? 'تفصيل عمولات الأطباء' : 'Doctor Commission Breakdown'}
          </h3>
          <div style="margin-bottom: 24px; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
            <table style="width: 100%; border-collapse: collapse; font-size: 12px;">
              <thead>
                <tr>
                  <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${language === 'ar' ? 'right' : 'left'};">${language === 'ar' ? 'التاريخ' : 'Date'}</th>
                  <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${language === 'ar' ? 'right' : 'left'};">${language === 'ar' ? 'الطبيب' : 'Doctor'}</th>
                  <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${language === 'ar' ? 'right' : 'left'};">${language === 'ar' ? 'المريض' : 'Patient'}</th>
                  <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${language === 'ar' ? 'right' : 'left'};">${language === 'ar' ? 'الوصف' : 'Description'}</th>
                  <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${language === 'ar' ? 'right' : 'left'};">${language === 'ar' ? 'النقد' : 'Cash'}</th>
                  <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${language === 'ar' ? 'right' : 'left'};">${language === 'ar' ? 'العمولة' : 'Commission'}</th>
                  <th style="padding: 10px 12px; background: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; border-bottom: 1px solid #e2e8f0; text-align: ${language === 'ar' ? 'left' : 'right'};">${language === 'ar' ? 'الصافي' : 'Net'}</th>
                </tr>
              </thead>
              <tbody>
                ${commissionList.map(tx => `
                  <tr>
                    <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${language === 'ar' ? 'right' : 'left'};">${tx.date}</td>
                    <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${language === 'ar' ? 'right' : 'left'};">${(tx.doctorName || tx.doctor || '—').replace(/^Dr\.\s*/i, 'Dr. ')}</td>
                    <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${language === 'ar' ? 'right' : 'left'};">${tx.patientName || '—'}</td>
                    <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${language === 'ar' ? 'right' : 'left'};">${tx.description || '—'}</td>
                    <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; text-align: ${language === 'ar' ? 'right' : 'left'};">${tx.val.toLocaleString()}</td>
                    <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; font-weight: 700; color: #d97706; text-align: ${language === 'ar' ? 'right' : 'left'};">${(tx.doctorCommissionAmount || 0).toLocaleString()}</td>
                    <td style="padding: 10px 12px; border-bottom: 1px solid #f1f5f9; font-weight: 700; color: #059669; text-align: ${language === 'ar' ? 'left' : 'right'};">${rowNet(tx, Number(tx.doctorCommissionPaid) || 0).toLocaleString()}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }

      const title = language === 'ar' ? "التقرير المالي" : "Financial Report";
      // Which branch's books these are, when the clinic has branches; a name is escaped before it goes into the page.
      const branchLabel = branches.length === 0
        ? ""
        : scopeBranchId === ""
          ? (language === 'ar' ? "كل الفروع" : "All branches")
          : `${language === 'ar' ? "الفرع" : "Branch"}: ${branches.find((b) => b.id === scopeBranchId)?.name ?? ""}`;
      const branchHtml = branchLabel.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
      const now = input.now ?? new Date();
      const headerHtml = `
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 24px; padding-bottom: 16px; border-bottom: 2px solid #e2e8f0;">
          <div>
            <h1 style="margin: 0 0 4px 0; font-size: 24px; font-weight: 800; color: #0f172a;">ALPHA DENTAL</h1>
            <p style="margin: 0; font-size: 14px; color: #64748b;">${title}</p>
          </div>
          <div style="text-align: ${language === 'ar' ? 'left' : 'right'}; font-size: 12px; color: #94a3b8;">
            <p style="margin: 0;">Period: ${from === to ? from : `${from} → ${to}`}</p>
            ${branchHtml ? `<p style="margin: 4px 0 0; font-weight: 700; color: #475569;">${branchHtml}</p>` : ""}
            <p style="margin: 4px 0 0; font-size: 10px; opacity: 0.8;">Generated: ${now.toLocaleDateString('en-GB')} by ${user?.name || 'Admin'}</p>
          </div>
        </div>
      `;

      return { title, bodyHtml: headerHtml + kpiHtml + chartHtml + incomeHtml + expenseHtml + commissionHtml, from, to };
}
