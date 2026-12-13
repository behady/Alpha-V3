"use client";

/**
 * The patient file's Receipts tab (الإيصالات): every receipt printed for this patient, newest first.
 *
 * Each one shows its number, date, amount, what it covered (services, or money on account), who
 * printed it and when. «طباعة مرة أخرى» prints it exactly as it was — same number, same date, same
 * amount — and only counts the reprint (lib/receiptRecordClient). Read straight from Firestore;
 * only /api/finance/receipts writes these.
 */

import { useEffect, useMemo, useState } from "react";
import { onSnapshot, query, where } from "firebase/firestore";
import { Loader2, Printer, Receipt } from "lucide-react";
import { useClinic } from "@/context/ClinicContext";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import { getClinicCollection } from "@/lib/db-utils";
import { currencyUnit } from "@/lib/currencyUnit";
import { hasFeature } from "@/lib/subscriptions";
import { createdMillis, paymentRowMoney, sortReceiptsNewestFirst, type PrintedReceipt } from "@/lib/printedReceipts";
import { serviceAndTeeth } from "@/lib/receiptShare";
import { reprintSavedReceipt } from "@/lib/receiptRecordClient";
import { usePrintedReceipts } from "@/components/finance/usePrintedReceipts";

type Row = { id: string; type?: string; description?: string; date?: string; procedureId?: string | null; paid?: number; amount?: number; status?: string };

const slipDate = (v: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : v || "";
};

export default function PatientReceiptsTab({ patientId, patientName }: { patientId: string; patientName: string }) {
  const { language } = useLanguage();
  const ar = language === "ar";
  const { clinic } = useClinic();
  const { showToast } = useUI();
  const { receipts, loaded, failed } = usePrintedReceipts(patientId);
  const [rows, setRows] = useState<Row[]>([]);
  const [printingId, setPrintingId] = useState<string | null>(null);

  // The account's rows: to name the services on each receipt (the receipt itself stores only ids).
  useEffect(() => {
    if (!patientId) return;
    return onSnapshot(
      query(getClinicCollection("ledger"), where("patientId", "==", patientId)),
      (snap) => setRows(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Row, "id">) }))),
      (error) => console.error("Ledger for the Receipts tab could not be read", error),
    );
  }, [patientId]);

  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const list = useMemo(() => sortReceiptsNewestFirst(receipts), [receipts]);
  const unit = currencyUnit((clinic as { currency?: string } | null)?.currency, ar);
  const fmt = (n: number) => (Number(n) || 0).toLocaleString(ar ? "ar-EG" : "en-US", { maximumFractionDigits: 2 });
  const when = (v: unknown) => {
    const ms = createdMillis(v);
    if (!ms) return "";
    return new Date(ms).toLocaleString(ar ? "ar-EG" : "en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  };

  /** What a receipt covered, in a few words: each payment's service (with tooth), or "on account". */
  const linesOf = (r: PrintedReceipt) =>
    r.paymentIds.map((id) => {
      const pay = byId.get(id);
      const proc = pay?.procedureId ? byId.get(pay.procedureId) : undefined;
      const name = proc ? serviceAndTeeth(proc.description) : { service: "" };
      return {
        id,
        label: name.service ? `${name.service}${name.teeth ? ` (${ar ? "سن" : "tooth"} ${name.teeth})` : ""}` : ar ? "دفعة تحت الحساب" : "On account",
        date: pay?.date || "",
        amount: pay ? paymentRowMoney(pay) : null,
        gone: !pay || pay.status === "deleted" || pay.status === "cancelled",
      };
    });

  const printAgain = async (r: PrintedReceipt) => {
    if (printingId) return;
    setPrintingId(r.id);
    try {
      const result = await reprintSavedReceipt(patientId, { ...r, createdAt: createdMillis(r.createdAt) }, {
        fallbackName: patientName,
        language: ar ? "ar" : "en",
        orthoOn: hasFeature(clinic, "orthoPlans"),
      });
      if (!result.ok) showToast(result.message, "error");
    } finally {
      setPrintingId(null);
    }
  };

  return (
    <section dir={ar ? "rtl" : "ltr"} className="space-y-3">
      <div className="flex items-center gap-2">
        <Receipt size={18} className="text-ink-muted" aria-hidden />
        <h3 className="text-base font-black text-ink">{ar ? "الإيصالات المطبوعة" : "Printed receipts"}</h3>
        {list.length > 0 && <span className="text-xs font-bold text-ink-muted tabular-nums">({fmt(list.length)})</span>}
      </div>
      <p className="text-xs font-medium text-ink-muted">
        {ar
          ? "كل إيصال اتطبع للمريض ده. «طباعة مرة أخرى» تطبعه زي ما هو: نفس الرقم والتاريخ والمبلغ."
          : "Every receipt printed for this patient. Print again prints it as it was: same number, date and amount."}
      </p>

      {!loaded && !failed && (
        <div className="grid place-items-center py-10 text-ink-muted">
          <Loader2 size={22} className="animate-spin" aria-hidden />
        </div>
      )}
      {failed && (
        <p className="rounded-xl border border-line bg-surface px-4 py-6 text-center text-sm font-semibold text-ink-muted">
          {ar ? "تعذّر تحميل الإيصالات. حدّث الصفحة." : "The receipts could not be loaded. Refresh the page."}
        </p>
      )}
      {loaded && !failed && list.length === 0 && (
        <p className="rounded-xl border border-dashed border-line bg-surface px-4 py-8 text-center text-sm font-semibold text-ink-muted">
          {ar ? "لم يُطبع أي إيصال لهذا المريض بعد. اطبع من تبويب المالية ← «طباعة إيصال»." : "No receipt printed for this patient yet. Print one from Finance → Print receipt."}
        </p>
      )}

      <ul className="space-y-2.5">
        {list.map((r) => {
          const lines = linesOf(r);
          return (
            <li key={r.id} className="rounded-2xl border border-line bg-surface p-4 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-bold text-ink-muted">{ar ? "إيصال رقم" : "Receipt no."}</p>
                  <p className="font-mono text-base font-black tabular-nums text-ink" dir="ltr">{r.receiptNumber || "—"}</p>
                  <p className="mt-0.5 text-xs font-bold text-ink-muted">
                    <span className="tabular-nums" dir="ltr">{slipDate(r.date)}</span>
                    {r.mintedNew && (
                      <span className="ms-2">
                        · {ar ? "إيصال مجمّع" : "Combined receipt"}
                        {(r.receiptCount ?? 0) > 1 && <span> ({ar ? `${fmt(r.receiptCount ?? 0)} إيصالات` : `${r.receiptCount} receipts`})</span>}
                      </span>
                    )}
                  </p>
                </div>
                <div className="text-end">
                  <p className="text-xl font-black tabular-nums text-ink">{fmt(r.amount)}</p>
                  <p className="text-[11px] font-bold text-ink-muted">{unit}</p>
                </div>
              </div>

              <ul className="mt-3 space-y-1 border-t border-dashed border-line pt-3">
                {lines.map((l) => (
                  <li key={l.id} className="flex items-baseline justify-between gap-3 text-sm">
                    <span className={`min-w-0 break-words font-semibold ${l.gone ? "text-ink-muted line-through" : "text-ink-body"}`}>
                      {l.label}
                      {l.date && <span className="ms-1.5 text-[11px] font-bold text-ink-muted tabular-nums" dir="ltr">{slipDate(l.date)}</span>}
                    </span>
                    {l.amount !== null && <span className="shrink-0 font-bold tabular-nums text-ink-body">{fmt(l.amount)}</span>}
                  </li>
                ))}
              </ul>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <p className="text-[11px] font-semibold leading-relaxed text-ink-muted">
                  {ar ? "طبعه" : "Printed by"} {r.createdBy?.name || (ar ? "—" : "—")}
                  {when(r.createdAt) && <span> · {when(r.createdAt)}</span>}
                  {(r.reprints ?? 0) > 0 && <span> · {ar ? `اتطبع تاني ${fmt(r.reprints ?? 0)} مرة` : `printed again ${fmt(r.reprints ?? 0)}×`}</span>}
                </p>
                <button
                  type="button"
                  onClick={() => void printAgain(r)}
                  disabled={printingId === r.id}
                  className="flex min-h-11 items-center gap-2 rounded-xl border border-line bg-surface px-4 text-sm font-black text-ink transition hover:bg-surface-muted disabled:opacity-50"
                >
                  {printingId === r.id ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Printer size={16} aria-hidden />}
                  {ar ? "طباعة مرة أخرى" : "Print again"}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
