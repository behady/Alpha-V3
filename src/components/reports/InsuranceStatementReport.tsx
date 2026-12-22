"use client";

/**
 * Insurance Statement — one insurer, one month, in the insurer's own layout.
 *
 * The receptionist used to retype every month's insured cases into the sheet the insurer accepts
 * (docs/samples/insurance-statement-nextcare-2026-02.xlsx). This tab builds that sheet from the
 * ledger: pick the insurer and the month, check the cases on screen, press Excel.
 *
 * Nothing here writes to Firestore. The three header lines (clinic and doctor, address, phones)
 * are typed once and remembered in this browser (`insuranceStatementHeader`, shared with the
 * Insurance page); a member number is recorded on the patient's own file, which this tab links to
 * when one is missing.
 *
 * MetLife's statement is not built here: it comes from the saved approvals on the Insurance page,
 * which this tab links to.
 */

import { signalLater } from "@/lib/historySignalLater";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowUpRight, FileSpreadsheet, Loader2 } from "lucide-react";
import { useClinic } from "@/context/ClinicContext";
import { useActiveBranch } from "@/lib/useActiveBranch";
import { rowInScope } from "@/lib/branchAccess";
import type { ReportProps } from "@/components/reports/types";
import { Note, PatientLink, ReportState, SectionTitle } from "@/components/reports/reportKit";
import { PRIVATE_PAYER_ID, isInsurerFormat, type Payer } from "@/lib/payers";
import { readMemberNumbers } from "@/lib/patientInsurance";
import { buildInsuranceStatement, caseLabel, type StatementRowLite } from "@/lib/insuranceStatement";
import { companyStatement, type SheetCharge } from "@/lib/insurance/companySheet";
import { useCompanyCharges, useCompanySheet } from "@/components/insurance/useCompanySheet";
import { tr } from "@/components/insurance/text";
import { monthLongLabel } from "@/lib/reports/periods";
import { countText } from "@/lib/reports/wording";
import { useStatementHeader } from "@/lib/insuranceStatementHeader";

const TEXT = {
  insurer: { en: "Insurer", ar: "شركة التأمين" },
  month: { en: "Month", ar: "الشهر" },
  header: { en: "Statement header", ar: "ترويسة الكشف" },
  headerHint: {
    en: "Printed at the top of the sheet, exactly as typed. Remembered on this computer.",
    ar: "تُطبع أعلى الكشف كما هي مكتوبة. تُحفظ على هذا الجهاز.",
  },
  line1: { en: "Clinic and doctor", ar: "العيادة والطبيب" },
  line2: { en: "Address", ar: "العنوان" },
  line3: { en: "Phones", ar: "الهواتف" },
  excel: { en: "Excel", ar: "Excel" },
  preparing: { en: "Preparing…", ar: "جارٍ التجهيز…" },
  noInsurers: {
    en: "No insurer is configured yet. Add one in Settings → Payers, give it a price list, and record treatments under it.",
    ar: "لا توجد شركة تأمين بعد. أضفها من الإعدادات ← جهات الدفع، واربطها بقائمة أسعار، وسجّل العلاجات عليها.",
  },
  noCases: { en: "No treatments were recorded under this insurer in this month.", ar: "لا توجد علاجات مسجلة على هذه الشركة في هذا الشهر." },
  missing: { en: "No member number yet — open the file and add it under Insurance member numbers:", ar: "بدون رقم عضوية — افتح الملف وأضفه في أرقام العضوية في التأمين:" },
  serial: { en: "#", ar: "م" },
  caseName: { en: "Case", ar: "اسم الحالة" },
  service: { en: "Service", ar: "بيان الخدمة" },
  value: { en: "Value", ar: "قيمة الخدمة" },
  subtotal: { en: "Subtotal", ar: "الاجمالي" },
  total: { en: "Grand total", ar: "الاجمالي الكلي" },
  cases: { en: "cases", ar: "حالة" },
  preview: { en: "Statement", ar: "الكشف" },
  failed: { en: "Could not build the file. Try again.", ar: "تعذّر إنشاء الملف. حاول مرة أخرى." },
  metlifeHere: { en: "MetLife, NextCare and AXA statements are built from approvals on the Insurance page", ar: "كشوف ميتلايف ونكست كير وأكسا بتطلع من الموافقات في صفحة التأمين" },
  metlifeOpen: { en: "Open Insurance", ar: "افتح التأمين" },
} as const;

function lastDayOf(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

const money = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });

export default function InsuranceStatementReport({ procedures, allPatients, range, setRange, isAr, payers }: ReportProps & { payers: Payer[] }) {
  const t = (k: keyof typeof TEXT) => (isAr ? TEXT[k].ar : TEXT[k].en);
  const { clinicId } = useClinic();
  const { scopeBranchId } = useActiveBranch();

  const insurers = useMemo(() => payers.filter((p) => p.id !== PRIVATE_PAYER_ID && p.active), [payers]);
  const [payerId, setPayerId] = useState<string>("");
  useEffect(() => {
    if (!payerId && insurers[0]) setPayerId(insurers[0].id);
  }, [insurers, payerId]);
  const payer = insurers.find((p) => p.id === payerId) || null;

  // The month is the page's own range: picking one here moves the range to the whole month, so the
  // rows arrive through the same loader every other report uses.
  const month = range.start.slice(0, 7);
  const pickMonth = (m: string) => {
    if (!/^\d{4}-\d{2}$/.test(m) || !setRange) return;
    setRange({ start: `${m}-01`, end: lastDayOf(m) });
  };

  const [header, editHeader] = useStatementHeader(clinicId);

  const memberNumbers = useMemo(() => {
    const map = new Map<string, string>();
    if (!payerId) return map;
    for (const p of allPatients) {
      const numbers = readMemberNumbers(p as Record<string, unknown>);
      if (numbers[payerId]) map.set(String(p.id), numbers[payerId]);
    }
    return map;
  }, [allPatients, payerId]);

  // A contract company (no approval paper, e.g. GASCO) prints from the same finished-month sheet as the
  // Insurance page: every charge of the company, all branches, read live; approval insurers are untouched.
  const isContract = !!payer && !isInsurerFormat(payer.format);
  const { charges: liveCharges, failed: chargesFailed } = useCompanyCharges(isContract ? payerId : null);
  const sheetCharges = useMemo(
    () => (liveCharges ? liveCharges.map((c) => ({ ...c, amount: Number(c.cost) || Number(c.amount) || 0 }) as SheetCharge) : null),
    [liveCharges]
  );
  const { inputs: sheetInputs, failed: inputsFailed } = useCompanySheet(clinicId, payerId, isContract ? sheetCharges : null);
  const sheetFailed = isContract && (chargesFailed || inputsFailed);
  const sheetWaiting = isContract && !sheetFailed && !sheetInputs;

  const payerName = payer ? (isAr ? payer.nameAr || payer.name : payer.name) : "";
  const statement = useMemo(() => {
    if (isContract) {
      if (sheetInputs) {
        // The branch on screen narrows the printed lists; "all branches" ("") keeps everything.
        return companyStatement({
          ...sheetInputs,
          payerId,
          payerName,
          range: { start: `${month}-01`, end: lastDayOf(month) },
          memberNumbers,
          keep: (c) => rowInScope(c, scopeBranchId),
        }).statement;
      }
      // Not answered yet, or could not be read: nothing to show (and no Excel) rather than a half sheet.
      return buildInsuranceStatement({ rows: [], payerId, payerName, month, memberNumbers });
    }
    return buildInsuranceStatement({ rows: procedures as unknown as StatementRowLite[], payerId, payerName, month, memberNumbers });
  }, [isContract, sheetInputs, procedures, payerId, payerName, month, memberNumbers, scopeBranchId]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const download = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      // The styled writer is 2.7 MB; it is fetched only when somebody actually presses the button.
      const [{ default: XLSX }, { statementToWorkbook, statementFileName }] = await Promise.all([
        import("xlsx-js-style"),
        import("@/lib/insuranceStatementXlsx"),
      ]);
      signalLater({ kind: "export", action: "insurance_statement", label: statementFileName(statement) });
      XLSX.writeFile(statementToWorkbook(statement, header), statementFileName(statement), { compression: true });
    } catch {
      setError(t("failed"));
    } finally {
      setBusy(false);
    }
  };

  if (insurers.length === 0) {
    return <ReportState kind="empty" isAr={isAr} text={t("noInsurers")} />;
  }

  const inputClass =
    "w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 text-sm font-bold text-ink outline-none transition-colors focus:border-accent focus:bg-surface";

  return (
    <div className="space-y-6">
      {/* --- MetLife lives on the Insurance page ---------------------------------------------- */}
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-2xl border border-line bg-surface-subtle px-4 py-3 text-[12px] font-semibold text-ink-body">
        <span>{t("metlifeHere")}</span>
        <Link href="/insurance" className="inline-flex items-center gap-1 font-black text-ink hover:underline">
          {t("metlifeOpen")} <ArrowUpRight size={13} />
        </Link>
      </p>

      {/* --- controls ------------------------------------------------------------------------ */}
      <section className="grid gap-4 rounded-2xl border border-line bg-surface p-5 lg:grid-cols-[14rem_11rem_1fr]">
        <label className="block">
          <span className="mb-1 block text-[10.5px] font-black uppercase tracking-wider text-ink-muted">{t("insurer")}</span>
          <select value={payerId} onChange={(e) => setPayerId(e.target.value)} className={inputClass} data-tour="insurance-payer">
            {insurers.map((p) => (
              <option key={p.id} value={p.id}>{isAr ? p.nameAr || p.name : p.name}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-[10.5px] font-black uppercase tracking-wider text-ink-muted">{t("month")}</span>
          <input type="month" value={month} onChange={(e) => pickMonth(e.target.value)} className={inputClass} data-tour="insurance-month" />
        </label>
        <div>
          <span className="mb-1 block text-[10.5px] font-black uppercase tracking-wider text-ink-muted">{t("header")}</span>
          <div className="grid gap-2">
            <textarea value={header.line1} dir="auto" onChange={(e) => editHeader("line1", e.target.value)} placeholder={t("line1")} rows={2} className={inputClass} />
            <input value={header.line2} dir="auto" onChange={(e) => editHeader("line2", e.target.value)} placeholder={t("line2")} className={inputClass} />
            <input value={header.line3} dir="ltr" onChange={(e) => editHeader("line3", e.target.value)} placeholder={t("line3")} className={`${inputClass} ${isAr ? "text-right" : ""}`} />
          </div>
          <Note>{t("headerHint")}</Note>
        </div>
      </section>

      {/* --- missing member numbers ---------------------------------------------------------- */}
      {statement.missingMemberNumber.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-2xl border border-line bg-surface-subtle px-4 py-3 text-[12px] font-semibold text-ink-body">
          <AlertTriangle size={14} className="shrink-0 text-ink-muted" />
          <span>{t("missing")}</span>
          {statement.missingMemberNumber.map((m) => (
            <PatientLink key={m.patientId} id={m.patientId} name={m.patientName} isAr={isAr} />
          ))}
        </p>
      )}

      {/* --- the statement ------------------------------------------------------------------- */}
      <section>
        <SectionTitle
          aside={
            <button
              type="button"
              onClick={download}
              disabled={busy || sheetWaiting || sheetFailed || statement.cases.length === 0}
              data-tour="insurance-excel"
              className="inline-flex items-center gap-1.5 rounded-xl border border-line px-3 py-1.5 text-[11.5px] font-black text-ink-body transition-colors hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? <Loader2 size={13} className="animate-spin" /> : <FileSpreadsheet size={13} />}
              {busy ? t("preparing") : t("excel")}
            </button>
          }
        >
          {t("preview")} · {statement.payerName} · {monthLongLabel(month, isAr)} · {countText(statement.cases.length, "treatment", isAr)}
        </SectionTitle>
        {error && <Note>{error}</Note>}

        {sheetWaiting ? (
          <Note>{tr(isAr)("sheetLoading")}</Note>
        ) : sheetFailed ? (
          <Note>{tr(isAr)("sheetLoadFailed")}</Note>
        ) : statement.cases.length === 0 ? (
          <ReportState kind="empty" isAr={isAr} text={t("noCases")} />
        ) : (
          <>
          {/* Phones: one card per case. The 40rem table showed only # and CASE at 340px — the
              services and the values, which are the statement, were off the edge. */}
          <ul className="divide-y divide-line rounded-2xl border border-line bg-surface md:hidden">
            {statement.cases.map((c) => (
              <li key={`${c.patientId}-${c.serial}`} className="px-4 py-3">
                <div className="flex items-start gap-3">
                  <span className="shrink-0 font-display text-[13px] font-black tabular-nums text-ink-muted">{c.serial}</span>
                  <div className="min-w-0 flex-1">
                    <PatientLink id={c.patientId} name={caseLabel(c)} isAr={isAr} />
                    <div className="text-[11px] font-semibold text-ink-faint">{c.date}</div>
                  </div>
                </div>
                <ul className="mt-2 space-y-1">
                  {c.lines.map((line) => (
                    <li key={line.rowId} className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 break-words text-[13px] font-semibold text-ink-body">{line.text}</span>
                      <span className="shrink-0 text-[13px] font-bold tabular-nums text-ink">{money(line.amount)}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-2 flex items-baseline justify-between gap-3 border-t border-line pt-2">
                  <span className="text-[11px] font-black uppercase tracking-wider text-ink-muted">{t("subtotal")}</span>
                  <span className="text-[13px] font-black tabular-nums text-ink">{money(c.subtotal)}</span>
                </div>
              </li>
            ))}
            <li className="flex items-baseline justify-between gap-3 bg-surface-subtle px-4 py-3">
              <span className="text-[12px] font-black uppercase tracking-wider text-ink">{t("total")}</span>
              <span className="font-display text-[15px] font-black tabular-nums text-ink">{money(statement.total)}</span>
            </li>
          </ul>
          <div className="hidden overflow-x-auto rounded-2xl border border-line bg-surface md:block">
            <table className="w-full min-w-[40rem] border-collapse">
              <thead>
                <tr className="border-b border-line bg-surface-subtle">
                  {[t("serial"), t("caseName"), t("service"), t("value")].map((h, i) => (
                    <th key={h} className={`px-3 py-3 text-[10.5px] font-black uppercase tracking-wider text-ink-muted ${i === 3 ? "text-end" : "text-start"}`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {statement.cases.map((c) => (
                  <CaseRows key={`${c.patientId}-${c.serial}`} c={c} isAr={isAr} subtotalLabel={t("subtotal")} />
                ))}
                <tr className="bg-surface-subtle">
                  <td colSpan={3} className="px-3 py-3 text-[12px] font-black uppercase tracking-wider text-ink">{t("total")}</td>
                  <td className="px-3 py-3 text-end font-display text-[15px] font-black tabular-nums text-ink">{money(statement.total)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>
    </div>
  );
}

function CaseRows({ c, isAr, subtotalLabel }: { c: ReturnType<typeof buildInsuranceStatement>["cases"][number]; isAr: boolean; subtotalLabel: string }) {
  const span = c.lines.length + 1;
  return (
    <>
      {c.lines.map((line, i) => (
        <tr key={line.rowId} className="border-t border-line">
          {i === 0 && (
            <>
              <td rowSpan={span} className="px-3 py-2 align-top font-display text-[13px] font-black tabular-nums text-ink-muted">{c.serial}</td>
              <td rowSpan={span} className="px-3 py-2 align-top">
                <PatientLink id={c.patientId} name={caseLabel(c)} isAr={isAr} />
                <div className="text-[11px] font-semibold text-ink-faint">{c.date}</div>
              </td>
            </>
          )}
          <td className="px-3 py-2 text-[13px] font-semibold text-ink-body">{line.text}</td>
          <td className="px-3 py-2 text-end text-[13px] font-bold tabular-nums text-ink">{money(line.amount)}</td>
        </tr>
      ))}
      <tr className="border-t border-line bg-surface-subtle/60">
        <td className="px-3 py-2 text-[11px] font-black uppercase tracking-wider text-ink-muted">{subtotalLabel}</td>
        <td className="px-3 py-2 text-end text-[13px] font-black tabular-nums text-ink">{money(c.subtotal)}</td>
      </tr>
    </>
  );
}
