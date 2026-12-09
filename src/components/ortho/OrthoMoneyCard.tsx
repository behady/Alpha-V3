"use client";

/**
 * The patient's ortho case on the Money tab: its own card, in the ortho colour, above the normal
 * account (owner, 2026-12-09, overturning R10). It never touches the account's charged / paid /
 * owes boxes or its rows, and the Money tab's date / services filter does not apply to it: it is
 * always the case as of today.
 *
 * The figures come from `patientOrthoSummaries` (the same engine as the Ortho tab). Taking a
 * payment reuses the Ortho tab's own panel, with the same permission checks.
 */

import { useMemo, useState } from "react";
import { AlertTriangle, CalendarClock, CreditCard, Loader2, Printer, ArrowUpRight } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useClinic } from "@/context/ClinicContext";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import { listHoldsPermission } from "@/config/permissionsCatalog";
import { mainOrthoSummary, type PatientOrthoSummary } from "@/lib/ortho/patientSummary";
import { orthoReceiptLines } from "@/lib/ortho/receiptLines";
import { readOrthoPay } from "@/lib/ortho/share";
import { groupOrthoPayments } from "@/lib/ortho/workRows";
import type { OrthoCase, OrthoPayment } from "@/lib/ortho/types";
import { printPaymentReceipt } from "@/lib/printPatientReceipt";
import { loadReceiptSettings } from "@/lib/receiptSettingsClient";
import { TakePaymentPanel } from "./OrthoActionPanels";
import type { OrthoDoctor } from "./OrthoStartForm";
import { ORTHO_LABEL, ORTHO_SURFACE, errorText, fmtDay, fmtMoney } from "./orthoUi";

/** How many of the case's payments the Money tab lists; the Ortho tab has them all. */
const PAYMENTS_SHOWN = 6;

export default function OrthoMoneyCard({ patientId, today, cases, summaries, orthoRows, staff, readOnly, onOpenOrtho }: {
  patientId: string;
  today: string;
  cases: readonly OrthoCase[];
  summaries: readonly PatientOrthoSummary[];
  /** The patient's ortho ledger rows (payments and refunds), as stored. */
  orthoRows: readonly Record<string, unknown>[];
  /** Staff documents, to know whether the orthodontist has an ortho pay set. */
  staff: readonly Record<string, unknown>[];
  /** Chair mode: shown, never written. */
  readOnly: boolean;
  /** Switches the patient page to the Ortho tab. */
  onOpenOrtho?: () => void;
}) {
  const { language } = useLanguage();
  const ar = language === "ar";
  const { user } = useAuth();
  const { isAdmin, isReadOnly } = useClinic();
  const { showToast } = useUI();
  const [paying, setPaying] = useState(false);
  const [justPaid, setJustPaid] = useState<{ id: string; date: string; amount: number } | null>(null);
  const [printing, setPrinting] = useState(false);

  const main = mainOrthoSummary(summaries);
  const shown = main ?? summaries[0] ?? null;
  const c = shown ? cases.find((x) => x.id === shown.caseId) ?? null : null;

  const { paymentsByCase, refundsByCase } = useMemo(() => groupOrthoPayments(orthoRows), [orthoRows]);
  const payments: OrthoPayment[] = c ? paymentsByCase[c.id] || [] : [];
  const refunds: OrthoPayment[] = c ? refundsByCase[c.id] || [] : [];

  if (!shown || !c) return null;

  const statusWord = shown.status === "active" ? (ar ? "شغّالة" : "Active") : shown.status === "finished" ? (ar ? "خلصت" : "Finished") : ar ? "متوقّفة" : "Stopped";
  const owes = shown.remaining > 0.005;
  const openButton = onOpenOrtho && (
    <button
      type="button"
      onClick={onOpenOrtho}
      className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-ortho-line bg-surface px-5 text-[15px] font-bold text-ink-strong hover:bg-surface-subtle"
    >
      <ArrowUpRight size={18} className="rtl:-scale-x-100" /> {ar ? "افتح التقويم" : "Open ortho"}
    </button>
  );

  // --- a finished or stopped case with nothing to pay: one line ----------------------------------
  if (shown.status !== "active" && !owes) {
    return (
      <section className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-4 ${ORTHO_SURFACE}`}>
        <p className="flex flex-wrap items-center gap-2 text-[15px] font-bold text-ink">
          <span className={ORTHO_LABEL}>{ar ? "تقويم" : "Ortho"}</span>
          <span>{statusWord}</span>
          <span className="text-ink-body">·</span>
          <span>
            {ar ? "اتدفع" : "Paid"} <span className="font-figure">{fmtMoney(shown.totalPaid, ar)}</span> {ar ? "من" : "of"}{" "}
            <span className="font-figure">{fmtMoney(shown.total, ar)}</span>
          </span>
        </p>
        {openButton}
      </section>
    );
  }

  const canAdd = !readOnly && !isReadOnly && (isAdmin || listHoldsPermission(user?.permissions, "finance.add"));
  // The Ortho tab's own rule: a stopped case that still owes money (kept owed, or a final amount) can still take it.
  const canPay = canAdd && owes && (c.status === "active" || (c.status === "stopped" && c.stop?.ending !== "refund"));
  const notStarted = c.startDate > today;
  const staffDoc = staff.find((s) => String(s.id) === c.doctorId);
  const doctor: OrthoDoctor | undefined = staffDoc
    ? { id: c.doctorId, name: typeof staffDoc.name === "string" ? staffDoc.name : c.doctorName, hasOrthoPay: readOrthoPay(staffDoc) !== null }
    : undefined;
  const suggested = shown.lateAmount > 0 ? shown.lateAmount : shown.nextDue?.amount ?? 0;
  const list = shown.payments.filter((p) => p.amount > 0);

  const printReceipt = async (paid: { id: string; date: string; amount: number }) => {
    setPrinting(true);
    try {
      // The payment just taken may not have reached the listener yet: count it in.
      const all = payments.some((p) => p.id === paid.id) ? payments : [...payments, { ...paid, createdAtMs: Date.now() }];
      const ortho = orthoReceiptLines(c, all, refunds, paid.id);
      const result = await printPaymentReceipt(patientId, paid.id, { fallbackName: c.patientName, language, ...(ortho ? { ortho } : {}) });
      if (!result.ok) showToast(result.message, "error");
    } catch (err) {
      showToast(errorText(err, ar), "error");
    } finally {
      setPrinting(false);
    }
  };

  const onPaid = async (paid: { id: string; date: string; amount: number }) => {
    setPaying(false);
    setJustPaid(paid);
    // As the ledger screens do: a desk with a printer beside it gets the receipt as the money is saved.
    const settings = await loadReceiptSettings().catch(() => null);
    if (settings?.autoPrintAfterPayment) void printReceipt(paid);
  };

  return (
    <div className="space-y-4">
      <section className={`rounded-[1.5rem] p-5 md:p-6 ${ORTHO_SURFACE}`} aria-label={ar ? "حالة التقويم" : "Ortho case"}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="flex flex-wrap items-center gap-2 text-lg font-black text-ink">
            <span className={ORTHO_LABEL}>{ar ? "تقويم" : "Ortho"}</span>
            <span>{shown.doctorName ? `${ar ? "د." : "Dr"} ${shown.doctorName.replace(/^(Dr\.?|د\.)\s*/i, "")}` : ar ? "حالة التقويم" : "Ortho case"}</span>
            {shown.status !== "active" && (
              <span className="rounded-full bg-danger-tint px-3 py-1 text-xs font-bold text-danger">{statusWord}</span>
            )}
          </h3>
        </div>

        {notStarted && shown.status === "active" && (
          <p className="mt-4 flex items-center gap-2 rounded-xl border border-ortho-line bg-surface px-4 py-3 text-[15px] font-bold text-ink">
            <CalendarClock size={18} className="shrink-0 text-ortho" />
            {ar ? `الحالة هتبدأ يوم ${fmtDay(c.startDate, ar)}` : `Starts on ${fmtDay(c.startDate, ar)}`}
          </p>
        )}

        <dl className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-ortho-line/70 bg-surface px-4 py-3">
            <dt className="text-sm font-bold text-ink-muted">{ar ? "اتدفع" : "Paid"}</dt>
            <dd className="mt-1 font-figure text-2xl font-black text-ink">{fmtMoney(shown.totalPaid, ar)}</dd>
            <dd className="text-sm text-ink-body">{ar ? "من" : "of"} <span className="font-figure">{fmtMoney(shown.total, ar)}</span></dd>
          </div>
          <div className="rounded-2xl border border-ink-slab/15 bg-surface-accent px-4 py-3">
            <dt className="text-sm font-bold text-ink-muted">{ar ? "الباقي" : "Remaining"}</dt>
            <dd className="mt-1 font-figure text-2xl font-black text-ink">{owes ? fmtMoney(shown.remaining, ar) : ar ? "خالص" : "Paid up"}</dd>
          </div>
          <div className="rounded-2xl border border-ortho-line/70 bg-surface px-4 py-3">
            <dt className="text-sm font-bold text-ink-muted">{ar ? "القسط الجاي" : "Next instalment"}</dt>
            <dd className="mt-1 font-figure text-2xl font-black text-ink">{shown.nextDue ? fmtMoney(shown.nextDue.amount, ar) : "—"}</dd>
            {shown.nextDue && <dd className="text-sm text-ink-body">{fmtDay(shown.nextDue.date, ar)}</dd>}
          </div>
        </dl>

        {shown.lateCount > 0 && (
          <div className="mt-4 flex items-start gap-3 rounded-xl border border-danger/20 bg-danger-tint px-4 py-3 text-[15px] font-bold text-danger">
            <AlertTriangle size={20} className="mt-0.5 shrink-0" />
            <span>
              {ar
                ? `${shown.lateCount === 1 ? "قسط متأخر" : `${shown.lateCount} أقساط متأخرة`} — ${fmtMoney(shown.lateAmount, ar)}`
                : `${shown.lateCount} instalment${shown.lateCount === 1 ? "" : "s"} late — ${fmtMoney(shown.lateAmount, ar)}`}
            </span>
          </div>
        )}

        {/* --- the case's payments, newest first ------------------------------------------------ */}
        <div className="mt-5">
          <h4 className="mb-2 text-sm font-bold text-ink-muted">{ar ? "دفعات التقويم" : "Ortho payments"}</h4>
          {list.length === 0 ? (
            <p className="rounded-xl border border-ortho-line/70 bg-surface px-4 py-3 text-[15px] text-ink-muted">{ar ? "لسه مفيش دفعات." : "No payments yet."}</p>
          ) : (
            <ul className="divide-y divide-line overflow-hidden rounded-xl border border-ortho-line/70 bg-surface">
              {list.slice(0, PAYMENTS_SHOWN).map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[15px]">
                  <span className="text-ink-body">{fmtDay(p.date, ar)}</span>
                  <span className="font-figure font-black text-ink">{fmtMoney(p.amount, ar)}</span>
                </li>
              ))}
              {list.length > PAYMENTS_SHOWN && (
                <li className="px-4 py-2.5 text-sm text-ink-muted">
                  {ar ? `و${list.length - PAYMENTS_SHOWN} دفعات قبلهم — في صفحة التقويم` : `${list.length - PAYMENTS_SHOWN} earlier — on the Ortho tab`}
                </li>
              )}
            </ul>
          )}
        </div>

        {(canPay || openButton) && (
          <div className="mt-5 flex flex-wrap gap-2">
            {canPay && (
              <button
                type="button"
                onClick={() => { setJustPaid(null); setPaying((x) => !x); }}
                aria-expanded={paying}
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-green-600 px-6 text-[15px] font-black text-white shadow-md shadow-green-100 hover:bg-green-700"
              >
                <CreditCard size={18} /> {ar ? "استلام دفعة تقويم" : "Take ortho payment"}
              </button>
            )}
            {openButton}
          </div>
        )}

        {justPaid && !paying && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-green-100 bg-green-50/60 px-4 py-3">
            <span className="text-[15px] font-bold text-green-800">
              {ar ? `اتسجّلت دفعة تقويم ${fmtMoney(justPaid.amount, ar)}` : `Ortho payment of ${fmtMoney(justPaid.amount, ar)} saved`}
            </span>
            <button
              type="button"
              onClick={() => printReceipt(justPaid)}
              disabled={printing}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-surface px-4 text-[15px] font-bold text-ink-strong shadow-sm hover:bg-surface-muted"
            >
              {printing ? <Loader2 size={18} className="animate-spin" /> : <Printer size={18} />} {ar ? "اطبع الإيصال" : "Print receipt"}
            </button>
          </div>
        )}
      </section>

      {paying && canPay && (
        <TakePaymentPanel c={c} remaining={shown.remaining} suggested={suggested} doctor={doctor} ar={ar} onPaid={onPaid} onCancel={() => setPaying(false)} />
      )}
    </div>
  );
}
