"use client";

/**
 * The Finance page's "Ortho" tab: the owner's view of instalment money.
 *
 * - Filters: month (or all time), orthodontist, payment method, patient name.
 * - Three figures for the chosen month and orthodontist (due, collected, still to come over every
 *   case), worked out by `orthoFilteredSummary`. With the current month and no orthodontist they are
 *   exactly the figures this tab always showed.
 * - The patients who are late, largest first, each with Call and WhatsApp the way the Recover
 *   Payments screen has them. WhatsApp only opens the chat with a reminder typed in; the staff
 *   member decides whether to send it.
 * - Payments: every ortho payment and refund the filters keep, newest first. Refunds are marked and
 *   never taken off collected.
 * - Cases: every case with total, paid, remaining and the next instalment, filtered by status.
 * - Excel: exactly the two lists on screen, one sheet each.
 *
 * The lists come from the pure `@/lib/ortho/financeList`. Phones are read here, once, for the late
 * patients only. Numbers and dates use 0-9 in Arabic too, like every ortho screen.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, FileSpreadsheet, Loader2, MessageCircle, Phone, PhoneOff, Search } from "lucide-react";
import { getDocs, query, where, documentId } from "firebase/firestore";
import { useLanguage } from "@/context/LanguageContext";
import { useClinic } from "@/context/ClinicContext";
import { useUI } from "@/context/UIContext";
import { getClinicCollection } from "@/lib/db-utils";
import { pickPatientPhone } from "@/lib/patientPhone";
import { openWhatsAppWithText } from "@/lib/whatsappManual";
import { currencyUnit } from "@/lib/currencyUnit";
import { sheetDay } from "@/lib/dailySheet";
import { methodLabel } from "@/components/ortho/OrthoActionPanels";
import type { OrthoLateLine } from "@/lib/ortho/financeSummary";
import type { OrthoCase } from "@/lib/ortho/types";
import {
  ALL_TIME,
  defaultOrthoFinanceFilters,
  nameMatches,
  orthoCaseLines,
  orthoCaseTotals,
  orthoDoctorOptions,
  orthoExcelFileName,
  orthoExcelSheets,
  orthoFilteredSummary,
  orthoMonthOptions,
  orthoPaymentLines,
  orthoPaymentTotals,
  type OrthoCaseStatusFilter,
  type OrthoFinanceFilters,
} from "@/lib/ortho/financeList";

type Contact = { phone: string; whatsappOptOut: boolean };

const control =
  "w-full min-h-11 bg-surface-subtle border border-line rounded-xl px-3 py-2.5 text-sm font-bold text-ink-body outline-none cursor-pointer focus:border-accent-soft";

export default function OrthoFinanceTab({
  cases,
  rows,
  today,
  isLoading,
}: {
  /** The ortho cases on the branch on screen. */
  cases: OrthoCase[];
  /** Every ortho payment and refund ledger row. */
  rows: Record<string, unknown>[];
  /** The clinic's today, yyyy-mm-dd. */
  today: string;
  isLoading: boolean;
}) {
  const { language } = useLanguage();
  const { clinic } = useClinic();
  const { showToast } = useUI();
  const ar = language === "ar";
  const unit = currencyUnit("EGP", ar);
  const fmt = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const money = (v: number) => `${fmt(v)} ${unit}`;
  const monthLabel = (key: string) => {
    const [y, m] = key.split("-").map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString(ar ? "ar-EG-u-nu-latn" : "en-GB", { month: "long", year: "numeric" });
  };

  const [filters, setFilters] = useState<OrthoFinanceFilters>(() => defaultOrthoFinanceFilters(today));
  const set = <K extends keyof OrthoFinanceFilters>(k: K, v: OrthoFinanceFilters[K]) => setFilters((f) => ({ ...f, [k]: v }));
  const currentMonth = today.slice(0, 7);
  // A page left open into a new month moves with it, unless someone chose another month.
  const [shownMonth, setShownMonth] = useState(currentMonth);
  if (shownMonth !== currentMonth) {
    setShownMonth(currentMonth);
    if (filters.month === shownMonth) setFilters((f) => ({ ...f, month: currentMonth }));
  }

  const monthOptions = useMemo(() => orthoMonthOptions(cases, rows, today), [cases, rows, today]);
  const doctorOptions = useMemo(() => orthoDoctorOptions(cases), [cases]);
  const methodOptions = useMemo(() => {
    const ids = new Set<string>();
    for (const r of rows) if (typeof r.method === "string" && r.method.trim()) ids.add(r.method.trim());
    return [...ids].sort();
  }, [rows]);

  const summary = useMemo(() => orthoFilteredSummary(cases, rows, filters, today), [cases, rows, filters, today]);
  const late = useMemo(() => summary.late.filter((l) => nameMatches(l.patientName, filters.search)), [summary, filters.search]);
  const payments = useMemo(() => orthoPaymentLines(cases, rows, filters), [cases, rows, filters]);
  const payTotals = useMemo(() => orthoPaymentTotals(payments), [payments]);
  const caseLines = useMemo(() => orthoCaseLines(cases, rows, filters, today), [cases, rows, filters, today]);
  const caseTotals = useMemo(() => orthoCaseTotals(caseLines), [caseLines]);

  // Phones for every late patient (whatever the filters), read in chunks of 30 (Firestore's "in"
  // limit), so changing a filter reads nothing more.
  const allLate = useMemo(() => orthoFilteredSummary(cases, rows, { month: currentMonth, doctorId: "" }, today).late, [cases, rows, currentMonth, today]);
  const lateIds = Array.from(new Set(allLate.map((l) => l.patientId))).sort().join(",");
  const [contacts, setContacts] = useState<Record<string, Contact>>({});
  const [phonesFailed, setPhonesFailed] = useState(false);
  useEffect(() => {
    if (!lateIds) return;
    let cancelled = false;
    const ids = lateIds.split(",");
    (async () => {
      const found: Record<string, Contact> = {};
      for (let i = 0; i < ids.length; i += 30) {
        const snap = await getDocs(query(getClinicCollection("patients"), where(documentId(), "in", ids.slice(i, i + 30))));
        for (const d of snap.docs) {
          const data = d.data() as Record<string, unknown>;
          found[d.id] = { phone: pickPatientPhone(data), whatsappOptOut: Boolean(data.whatsappOptOut) };
        }
      }
      if (cancelled) return;
      setContacts(found);
      setPhonesFailed(false);
    })().catch((err) => {
      console.error("Ortho late list: phones could not be read", err);
      if (!cancelled) setPhonesFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [lateIds]);

  const clinicName = clinic?.name || (ar ? "العيادة" : "our clinic");
  const reminder = (l: OrthoLateLine) =>
    ar
      ? `أهلاً ${l.patientName}، حابين نفكّر حضرتك إن فيه ${Math.round(l.amount)} جنيه من أقساط التقويم مستحقين في ${clinicName}. ياريت تكلّمنا عشان نرتّب الدفع. شكراً لحضرتك.`
      : `Hello ${l.patientName}, a friendly reminder that ${Math.round(l.amount)} EGP of your orthodontic instalments is due at ${clinicName}. Please get in touch to arrange payment. Thank you.`;

  const allTime = filters.month === ALL_TIME;
  const thisMonth = filters.month === currentMonth;
  const periodName = allTime ? (ar ? "كل الوقت" : "all time") : monthLabel(filters.month);
  const figures = [
    {
      label: allTime ? (ar ? "مستحق لحد النهارده" : "Due to date") : thisMonth ? (ar ? "مستحق الشهر ده" : "Due this month") : ar ? `مستحق في ${periodName}` : `Due in ${periodName}`,
      value: summary.dueThisMonth,
      tone: "text-white",
    },
    {
      label: allTime ? (ar ? "اتحصّل كله" : "Collected, all time") : thisMonth ? (ar ? "اتحصّل الشهر ده" : "Collected this month") : ar ? `اتحصّل في ${periodName}` : `Collected in ${periodName}`,
      value: summary.collectedThisMonth,
      tone: "text-emerald-300",
    },
    { label: ar ? "باقي على كل الحالات" : "Still to come, all cases", value: summary.stillToCome, tone: "text-white" },
  ];

  const [exporting, setExporting] = useState(false);
  const exportExcel = async () => {
    setExporting(true);
    try {
      const { default: XLSX } = await import("xlsx-js-style");
      const wb = XLSX.utils.book_new();
      for (const sheet of orthoExcelSheets(payments, caseLines, ar, methodLabel)) {
        const ws = XLSX.utils.aoa_to_sheet(sheet.rows);
        ws["!cols"] = sheet.rows[0].map((h) => ({ wch: Math.max(12, String(h).length + 4) }));
        ws["!cols"][1] = { wch: 28 };
        for (let c = 0; c < sheet.rows[0].length; c++) {
          const cell = ws[XLSX.utils.encode_cell({ r: 0, c })];
          if (cell) cell.s = { font: { bold: true } };
        }
        if (ar) ws["!views"] = [{ RTL: true }];
        XLSX.utils.book_append_sheet(wb, ws, sheet.name);
      }
      if (ar) wb.Workbook = { ...(wb.Workbook || {}), Views: [{ RTL: true }] };
      XLSX.writeFile(wb, orthoExcelFileName(filters.month), { compression: true });
    } catch (err) {
      console.error("Ortho Excel export failed:", err);
      showToast(ar ? "مقدرناش نجهّز ملف الإكسل" : "Could not make the Excel file", "error");
    } finally {
      setExporting(false);
    }
  };

  const statusText = (s: OrthoCase["status"]) =>
    s === "active" ? (ar ? "شغّالة" : "Active") : s === "finished" ? (ar ? "خلصت" : "Finished") : ar ? "متوقفة" : "Stopped";
  const statusCls = (s: OrthoCase["status"]) =>
    s === "active" ? "bg-ortho-tint text-ortho border-ortho-line" : s === "finished" ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-surface-muted text-ink-muted border-line";
  const fileHref = (patientId: string) => `/patients/${encodeURIComponent(patientId)}?tab=ortho`;
  // A refund shows as a minus amount; the <bdi dir="ltr"> keeps the minus in front in Arabic too.
  const signed = (kind: "payment" | "refund", amount: number) => (kind === "refund" ? <bdi dir="ltr">−{fmt(amount)}</bdi> : fmt(amount));
  const anyFilter = filters.doctorId !== "" || filters.method !== "" || filters.search.trim() !== "" || filters.month !== currentMonth;

  const loading = (
    <div className="flex flex-col items-center justify-center text-slate-400 min-h-[160px]">
      <Loader2 size={28} className="animate-spin mb-3 text-accent-soft" />
      <p className="font-bold text-sm text-ink-muted">{ar ? "جاري التحميل..." : "Loading..."}</p>
    </div>
  );
  const empty = (text: string) => (
    <div className="flex flex-col items-center justify-center text-center px-6 py-12">
      <p className="font-bold text-ink-body">{text}</p>
      {anyFilter && <p className="text-sm text-ink-muted mt-1">{ar ? "جرّب تغيّر الفلاتر." : "Try other filters."}</p>}
    </div>
  );

  return (
    <div className="flex flex-col gap-4 xl:gap-6 flex-1">
      {/* Filters */}
      <div className="bg-surface rounded-2xl border border-slate-200/80 shadow-sm p-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <label className="flex flex-col gap-1 min-w-0">
          <span className="text-sm font-bold text-ink-muted">{ar ? "الشهر" : "Month"}</span>
          <select value={filters.month} onChange={(e) => set("month", e.target.value)} className={control}>
            {monthOptions.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
            {filters.month !== ALL_TIME && !monthOptions.includes(filters.month) ? <option value={filters.month}>{monthLabel(filters.month)}</option> : null}
            <option value={ALL_TIME}>{ar ? "كل الوقت" : "All time"}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 min-w-0">
          <span className="text-sm font-bold text-ink-muted">{ar ? "أخصائي التقويم" : "Orthodontist"}</span>
          <select value={filters.doctorId} onChange={(e) => set("doctorId", e.target.value)} className={control}>
            <option value="">{ar ? "كل الأخصائيين" : "Every orthodontist"}</option>
            {doctorOptions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 min-w-0">
          <span className="text-sm font-bold text-ink-muted">{ar ? "طريقة الدفع" : "Payment method"}</span>
          <select value={filters.method} onChange={(e) => set("method", e.target.value)} className={control}>
            <option value="">{ar ? "كل الطرق" : "Every method"}</option>
            {methodOptions.map((m) => (
              <option key={m} value={m}>
                {methodLabel(m, ar)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 min-w-0">
          <span className="text-sm font-bold text-ink-muted">{ar ? "اسم المريض" : "Patient name"}</span>
          <span className="relative">
            <Search size={16} className="absolute top-1/2 -translate-y-1/2 start-3 text-slate-400 pointer-events-none" />
            <input
              type="search"
              value={filters.search}
              onChange={(e) => set("search", e.target.value)}
              placeholder={ar ? "اكتب الاسم..." : "Type a name..."}
              className="w-full min-h-11 bg-surface-subtle border border-line rounded-xl ps-10 pe-3 py-2.5 text-sm font-semibold text-ink outline-none focus:border-accent-soft focus:ring-2 focus:ring-accent-soft/15"
            />
          </span>
        </label>
      </div>

      <div className="rounded-2xl xl:rounded-3xl bg-ink-slab text-white p-5 xl:p-7 shadow-xl shadow-slate-900/20">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-bold uppercase tracking-widest text-white/50">{ar ? "التقويم" : "Ortho"}</p>
            <p className="mt-1 text-sm font-medium text-white/60">
              {ar
                ? `أقساط التقويم في ${allTime ? "كل الوقت" : periodName}. المرتجعات لا تُخصم من المحصّل.`
                : `Ortho instalments for ${periodName}. Refunds are not taken off collected.`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void exportExcel()}
            disabled={isLoading || exporting}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-bold text-ink-on-accent shadow-md hover:bg-accent-strong disabled:opacity-50 transition-colors"
          >
            {exporting ? <Loader2 size={16} className="animate-spin" /> : <FileSpreadsheet size={16} />}
            Excel
          </button>
        </div>
        <dl className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-4">
          {figures.map((f) => (
            <div key={f.label} className="min-w-0">
              <dt className="text-sm font-bold text-white/60">{f.label}</dt>
              <dd className={`mt-1 font-figure text-2xl xl:text-3xl font-black ${f.tone}`}>
                {isLoading ? "—" : fmt(f.value)} <span className="text-sm font-bold text-white/50">{unit}</span>
              </dd>
            </div>
          ))}
        </dl>
        {!isLoading && summary.skipped > 0 && (
          <p className="mt-4 border-t border-white/10 pt-4 text-sm font-semibold text-amber-200">
            {ar
              ? `${fmt(summary.skipped)} ${summary.skipped === 1 ? "حالة تقويم مش مقروءة ومتسابة" : "حالات تقويم مش مقروءة ومتسابة"} برّه المستحق والمتأخر والباقي.`
              : `${summary.skipped} ortho case${summary.skipped === 1 ? "" : "s"} could not be read and ${summary.skipped === 1 ? "is" : "are"} left out of due / late / still to come.`}
          </p>
        )}
      </div>

      {/* Late on instalments */}
      <div className="bg-surface rounded-2xl xl:rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden flex flex-col ring-1 ring-slate-100">
        <div className="px-5 py-4 border-b border-slate-100">
          <h2 className="font-black text-ink">{ar ? "متأخرين في الأقساط" : "Late on instalments"}</h2>
          <p className="text-sm font-semibold text-ink-muted mt-0.5">{ar ? "الأكبر مبلغاً أولاً." : "Largest amount first."}</p>
          {phonesFailed && (
            <p className="text-sm font-bold text-rose-600 mt-1">
              {ar ? "مقدرناش نقرأ أرقام التليفونات. افتح ملف المريض للاتصال." : "Phone numbers could not be loaded. Open the patient's file to call."}
            </p>
          )}
        </div>
        {isLoading ? (
          loading
        ) : late.length === 0 ? (
          empty(ar ? "مفيش حد متأخر." : "Nobody is late.")
        ) : (
          <ul className="divide-y divide-slate-100">
            {late.map((l) => {
              const c = contacts[l.patientId];
              const phone = c?.phone || "";
              return (
                <li key={l.caseId} className="p-4 md:p-5 flex flex-wrap items-center gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="font-black text-ink truncate"><bdi>{l.patientName}</bdi></p>
                    <p className="text-sm font-semibold text-ink-muted mt-1">
                      {l.doctorName ? <><bdi>{l.doctorName}</bdi> · </> : null}
                      {ar ? `${fmt(l.count)} ${l.count === 1 ? "قسط" : "أقساط"} متأخرة` : `${l.count} instalment${l.count === 1 ? "" : "s"} late`}
                    </p>
                    {c && !phone ? (
                      <p className="text-sm font-bold text-rose-500 inline-flex items-center gap-1.5 mt-1">
                        <PhoneOff size={16} /> {ar ? "لا يوجد رقم هاتف في الملف" : "No phone number on file"}
                      </p>
                    ) : null}
                  </div>
                  <p className="basis-full sm:basis-auto text-xl font-black text-ink font-figure">{money(l.amount)}</p>
                  <div className="basis-full sm:basis-auto flex flex-wrap items-center gap-2 sm:shrink-0">
                    <a
                      href={phone ? `tel:${phone}` : undefined}
                      aria-disabled={!phone}
                      className={`grow sm:grow-0 justify-center inline-flex items-center gap-1.5 px-4 py-2 min-h-11 rounded-xl text-sm font-black border transition-colors ${
                        phone ? "bg-teal-50 text-teal-700 border-teal-200 hover:bg-teal-100" : "bg-surface-subtle text-slate-300 border-line cursor-not-allowed pointer-events-none"
                      }`}
                    >
                      <Phone size={16} /> {ar ? "اتصال" : "Call"}
                    </a>
                    <button
                      type="button"
                      onClick={() => phone && openWhatsAppWithText(phone, reminder(l))}
                      disabled={!phone || c?.whatsappOptOut}
                      title={c?.whatsappOptOut ? (ar ? "طلب عدم المراسلة" : "Opted out of messages") : "WhatsApp"}
                      className="grow sm:grow-0 justify-center inline-flex items-center gap-1.5 px-4 py-2 min-h-11 rounded-xl text-sm font-black border bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 disabled:bg-surface-subtle disabled:text-slate-300 disabled:border-line disabled:cursor-not-allowed transition-colors"
                    >
                      <MessageCircle size={16} /> {ar ? "واتساب" : "WhatsApp"}
                    </button>
                    <Link
                      href={fileHref(l.patientId)}
                      className="grow sm:grow-0 justify-center inline-flex items-center gap-1.5 px-4 py-2 min-h-11 rounded-xl text-sm font-black border bg-surface-subtle text-ink-body border-line hover:bg-surface-muted transition-colors"
                    >
                      {ar ? "الملف" : "File"} <ArrowUpRight size={16} />
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Payments */}
      <div className="bg-surface rounded-2xl xl:rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden flex flex-col ring-1 ring-slate-100">
        <div className="px-5 py-4 border-b border-slate-100">
          <h2 className="font-black text-ink">{ar ? "المدفوعات" : "Payments"}</h2>
          <p className="text-sm font-semibold text-ink-muted mt-0.5">
            {ar ? `مدفوعات ومرتجعات التقويم في ${periodName}، الأحدث أولاً.` : `Ortho payments and refunds for ${periodName}, newest first.`}
          </p>
        </div>
        {isLoading ? (
          loading
        ) : payments.length === 0 ? (
          empty(ar ? "مفيش مدفوعات تقويم هنا." : "No ortho payments here.")
        ) : (
          <>
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-sm font-black text-ink-muted">
                    <th className="text-start py-3 ps-5 pe-3 whitespace-nowrap">{ar ? "التاريخ" : "Date"}</th>
                    <th className="text-start py-3 px-3">{ar ? "المريض" : "Patient"}</th>
                    <th className="text-start py-3 px-3">{ar ? "أخصائي التقويم" : "Orthodontist"}</th>
                    <th className="text-end py-3 px-3">{ar ? "المبلغ" : "Amount"}</th>
                    <th className="text-start py-3 px-3">{ar ? "طريقة الدفع" : "Method"}</th>
                    <th className="text-start py-3 pe-5 ps-3">{ar ? "استلمها" : "Received by"}</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((l) => (
                    <tr key={l.id} className="border-b border-slate-100 last:border-0 even:bg-surface-subtle">
                      <td className="py-3 ps-5 pe-3 font-figure font-bold text-ink-body whitespace-nowrap">{sheetDay(l.date)}</td>
                      <td className="py-3 px-3 font-semibold text-ink">
                        <Link href={fileHref(l.patientId)} className="hover:underline underline-offset-2"><bdi>{l.patientName || "—"}</bdi></Link>
                        {l.kind === "refund" && <RefundTag ar={ar} />}
                      </td>
                      <td className="py-3 px-3 text-ink-body"><bdi>{l.doctorName || "—"}</bdi></td>
                      <td className={`py-3 px-3 text-end font-figure font-black whitespace-nowrap ${l.kind === "refund" ? "text-rose-600" : "text-emerald-700"}`}>{signed(l.kind, l.amount)}</td>
                      <td className="py-3 px-3 text-ink-body whitespace-nowrap">{l.method ? methodLabel(l.method, ar) : "—"}</td>
                      <td className="py-3 pe-5 ps-3 text-ink-body"><bdi>{l.receivedBy || "—"}</bdi></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="lg:hidden divide-y divide-slate-100">
              {payments.map((l) => (
                <li key={l.id} className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link href={fileHref(l.patientId)} className="font-bold text-ink hover:underline underline-offset-2"><bdi>{l.patientName || "—"}</bdi></Link>
                      {l.kind === "refund" && <RefundTag ar={ar} />}
                      <p className="mt-1 text-sm text-ink-muted">
                        <span className="font-figure font-bold">{sheetDay(l.date)}</span>
                        {l.doctorName ? <> · <bdi>{l.doctorName}</bdi></> : null}
                      </p>
                      <p className="mt-0.5 text-sm text-ink-muted">
                        {l.method ? methodLabel(l.method, ar) : "—"}
                        {l.receivedBy ? <> · <bdi>{l.receivedBy}</bdi></> : null}
                      </p>
                    </div>
                    <p className={`shrink-0 font-figure text-base font-black ${l.kind === "refund" ? "text-rose-600" : "text-emerald-700"}`}>{signed(l.kind, l.amount)}</p>
                  </div>
                </li>
              ))}
            </ul>
            <div className="border-t-2 border-slate-200 bg-surface-subtle px-5 py-3 flex flex-wrap gap-x-8 gap-y-1 text-sm font-bold text-ink-body">
              <span>
                {ar ? "المحصّل" : "Collected"} <span className="font-figure font-black text-emerald-700">{money(payTotals.collected)}</span>
                <span className="text-ink-muted"> ({fmt(payTotals.payments)} {ar ? "دفعة" : payTotals.payments === 1 ? "payment" : "payments"})</span>
              </span>
              {payTotals.refundCount > 0 && (
                <span>
                  {ar ? "المرتجعات" : "Refunds"} <span className="font-figure font-black text-rose-600"><bdi dir="ltr">−{fmt(payTotals.refunds)}</bdi> {unit}</span>
                  <span className="text-ink-muted"> ({ar ? "مش متخصومة من المحصّل" : "not taken off collected"})</span>
                </span>
              )}
            </div>
          </>
        )}
      </div>

      {/* Cases */}
      <div className="bg-surface rounded-2xl xl:rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden flex flex-col ring-1 ring-slate-100">
        <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-black text-ink">{ar ? "الحالات" : "Cases"}</h2>
            <p className="text-sm font-semibold text-ink-muted mt-0.5">{ar ? "كل حالة مع أخصائي التقويم اللي ماسكها دلوقتي." : "Each case with the orthodontist who holds it now."}</p>
          </div>
          <div className="flex max-w-full bg-surface-muted p-1 rounded-xl border border-slate-200/60 overflow-x-auto no-scrollbar" role="group" aria-label={ar ? "حالة الحالة" : "Case status"}>
            {(["active", "finished", "stopped", "all"] as OrthoCaseStatusFilter[]).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => set("status", s)}
                aria-pressed={filters.status === s}
                className={`shrink-0 px-3.5 py-2 min-h-10 rounded-lg text-sm font-bold whitespace-nowrap transition-all ${
                  filters.status === s ? "bg-slate-900 text-white shadow-sm" : "text-ink-muted"
                }`}
              >
                {s === "all" ? (ar ? "الكل" : "All") : statusText(s)}
              </button>
            ))}
          </div>
        </div>
        {isLoading ? (
          loading
        ) : caseLines.length === 0 ? (
          empty(ar ? "مفيش حالات هنا." : "No cases here.")
        ) : (
          <>
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-sm font-black text-ink-muted">
                    <th className="text-start py-3 ps-5 pe-3">{ar ? "المريض" : "Patient"}</th>
                    <th className="text-start py-3 px-3">{ar ? "أخصائي التقويم" : "Orthodontist"}</th>
                    <th className="text-end py-3 px-3">{ar ? "الإجمالي" : "Total"}</th>
                    <th className="text-end py-3 px-3">{ar ? "المدفوع" : "Paid"}</th>
                    <th className="text-end py-3 px-3">{ar ? "الباقي" : "Remaining"}</th>
                    <th className="text-start py-3 px-3 whitespace-nowrap">{ar ? "القسط الجاي" : "Next instalment"}</th>
                    <th className="text-start py-3 pe-5 ps-3">{ar ? "الحالة" : "Status"}</th>
                  </tr>
                </thead>
                <tbody>
                  {caseLines.map((l) => (
                    <tr key={l.caseId} className="border-b border-slate-100 last:border-0 even:bg-surface-subtle">
                      <td className="py-3 ps-5 pe-3 font-semibold text-ink">
                        <Link href={fileHref(l.patientId)} className="hover:underline underline-offset-2"><bdi>{l.patientName || "—"}</bdi></Link>
                      </td>
                      <td className="py-3 px-3 text-ink-body"><bdi>{l.doctorName || "—"}</bdi></td>
                      <td className="py-3 px-3 text-end font-figure font-bold text-ink-body">{fmt(l.total)}</td>
                      <td className="py-3 px-3 text-end font-figure font-bold text-emerald-700">{fmt(l.paid)}</td>
                      <td className={`py-3 px-3 text-end font-figure font-black ${l.remaining > 0.009 ? "text-ink" : "text-ink-muted"}`}>{fmt(l.remaining)}</td>
                      <td className="py-3 px-3 font-figure text-ink-body whitespace-nowrap">{l.nextDue ? `${sheetDay(l.nextDue.date)} · ${fmt(l.nextDue.amount)}` : "—"}</td>
                      <td className="py-3 pe-5 ps-3"><span className={`inline-flex rounded-full border px-2.5 py-0.5 text-sm font-bold ${statusCls(l.status)}`}>{statusText(l.status)}</span></td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-200 bg-surface-subtle font-black">
                    <td colSpan={2} className="py-3 ps-5 pe-3 text-ink">{ar ? `الإجمالي (${fmt(caseLines.length)})` : `Total (${caseLines.length})`}</td>
                    <td className="py-3 px-3 text-end font-figure text-ink-body">{fmt(caseTotals.total)}</td>
                    <td className="py-3 px-3 text-end font-figure text-emerald-700">{fmt(caseTotals.paid)}</td>
                    <td className="py-3 px-3 text-end font-figure text-ink">{fmt(caseTotals.remaining)}</td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>
            <ul className="lg:hidden divide-y divide-slate-100">
              {caseLines.map((l) => (
                <li key={l.caseId} className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link href={fileHref(l.patientId)} className="font-bold text-ink hover:underline underline-offset-2"><bdi>{l.patientName || "—"}</bdi></Link>
                      <p className="mt-1 text-sm text-ink-muted"><bdi>{l.doctorName || "—"}</bdi></p>
                    </div>
                    <span className={`shrink-0 inline-flex rounded-full border px-2.5 py-0.5 text-sm font-bold ${statusCls(l.status)}`}>{statusText(l.status)}</span>
                  </div>
                  <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm font-semibold text-ink-muted">
                    <span>{ar ? "الإجمالي" : "Total"} <span className="font-figure font-black text-ink">{fmt(l.total)}</span></span>
                    <span>{ar ? "المدفوع" : "Paid"} <span className="font-figure font-black text-emerald-700">{fmt(l.paid)}</span></span>
                    <span>{ar ? "الباقي" : "Remaining"} <span className="font-figure font-black text-ink">{fmt(l.remaining)}</span></span>
                  </p>
                  {l.nextDue && (
                    <p className="mt-1 text-sm font-semibold text-ink-muted">
                      {ar ? "القسط الجاي" : "Next instalment"} <span className="font-figure font-bold text-ink-body">{sheetDay(l.nextDue.date)} · {fmt(l.nextDue.amount)}</span>
                    </p>
                  )}
                </li>
              ))}
            </ul>
            <div className="lg:hidden border-t-2 border-slate-200 bg-surface-subtle px-4 py-3 flex flex-wrap gap-x-4 gap-y-1 text-sm font-bold text-ink-body">
              <span>{ar ? `الإجمالي (${fmt(caseLines.length)})` : `Total (${caseLines.length})`} <span className="font-figure font-black">{fmt(caseTotals.total)}</span></span>
              <span>{ar ? "المدفوع" : "Paid"} <span className="font-figure font-black text-emerald-700">{fmt(caseTotals.paid)}</span></span>
              <span>{ar ? "الباقي" : "Remaining"} <span className="font-figure font-black">{fmt(caseTotals.remaining)}</span></span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function RefundTag({ ar }: { ar: boolean }) {
  return <span className="ms-2 inline-flex rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-sm font-bold text-rose-700">{ar ? "مرتجع" : "Refund"}</span>;
}
