"use client";

/**
 * The patient file's Ortho tab (part 1): start an instalment case, see its table, take payments
 * and close it. Spec: docs/superpowers/specs/2026-12-07-ortho-money-design.md §5.
 *
 * Reads stay live on Firestore (the patient's `ortho_plans` and ledger rows); every write goes to
 * /api/ortho, which checks it all again. The table is never stored: it is drawn here from the plan
 * and the payments, by the same engine the server uses.
 */

import { useEffect, useMemo, useState } from "react";
import { onSnapshot, getDocs, query, where } from "firebase/firestore";
import {
  AlertTriangle, ArrowRightLeft, Pencil, CalendarClock, CheckCircle2, CreditCard, FlaskConical, Loader2, OctagonX, Plus, Printer, SlidersHorizontal,
} from "lucide-react";
import { getClinicCollection } from "@/lib/db-utils";
import { useLanguage } from "@/context/LanguageContext";
import { useAuth } from "@/context/AuthContext";
import { useClinic } from "@/context/ClinicContext";
import { useUI } from "@/context/UIContext";
import { listHoldsPermission } from "@/config/permissionsCatalog";
import { localYmd } from "@/lib/clinicDate";
import { isDentistStaff } from "@/lib/staffRoles";
import { orthoCaseFromDoc } from "@/lib/ortho/caseDoc";
import { NOT_LOADED, readConfirmed, takeSnapshot, type ConfirmedRows } from "@/lib/ortho/confirmedRows";
import { orthoPaymentOrder } from "@/lib/ortho/schedule";
import { hasOrthoPaySet } from "@/lib/ortho/share";
import { groupOrthoPayments, orthoPaymentFromLedger, ORTHO_REFUND_CATEGORY, safeOrthoState } from "@/lib/ortho/workRows";
import { orthoReceiptLines } from "@/lib/ortho/receiptLines";
import type { OrthoCase, OrthoPayment } from "@/lib/ortho/types";
import { finishOrthoCase } from "@/lib/orthoApi";
import { printPaymentReceipt } from "@/lib/printPatientReceipt";
import { loadReceiptSettings } from "@/lib/receiptSettingsClient";
import OrthoStartForm, { NoOrthoPayNote, type OrthoDoctor } from "./OrthoStartForm";
import OrthoStopDialog, { stopEndingTitle } from "./OrthoStopDialog";
import { ChangePlanPanel, EditPaymentPanel, LabBillPanel, MoveDoctorPanel, TakePaymentPanel, methodLabel } from "./OrthoActionPanels";
import { usePatientOrthoRows } from "./usePatientOrthoRows";
import { InstalmentTable, NBSP, ORTHO_SURFACE, errorText, fmtDay, fmtMoney } from "./orthoUi";

type CaseRow = OrthoCase & { finishedAt?: string; createdMs: number };
type Open = "start" | "pay" | "lab" | "plan" | "move" | "stop" | null;

const NO_ROWS: Record<string, unknown>[] = [];

const createdMs = (v: unknown): number =>
  v && typeof v === "object" && "toMillis" in v && typeof (v as { toMillis: unknown }).toMillis === "function" ? (v as { toMillis: () => number }).toMillis() : 0;

export default function OrthoCaseCard({ patientId }: { patientId: string }) {
  const { language } = useLanguage();
  const ar = language === "ar";
  const { user } = useAuth();
  const { isAdmin, isReadOnly } = useClinic();
  const { showToast, confirm } = useUI();
  const today = localYmd();

  const canAdd = !isReadOnly && (isAdmin || listHoldsPermission(user?.permissions, "finance.add"));
  const canManage = !isReadOnly && (isAdmin || listHoldsPermission(user?.permissions, "ortho.manage"));
  const canEdit = !isReadOnly && (isAdmin || listHoldsPermission(user?.permissions, "finance.edit"));

  const [caseState, setCaseState] = useState<ConfirmedRows<CaseRow>>(NOT_LOADED);
  const { rows: cases, failed: casesFailed } = readConfirmed(caseState, patientId);
  const { rows: loadedRows, failed: rowsFailed } = usePatientOrthoRows(patientId);
  const rows = loadedRows ?? NO_ROWS;
  const [staff, setStaff] = useState<Record<string, Record<string, unknown>>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [justPaid, setJustPaid] = useState<{ id: string; date: string; amount: number } | null>(null);
  const [finishing, setFinishing] = useState(false);
  /** The payment being corrected (R27), by ledger id. */
  const [editingId, setEditingId] = useState<string | null>(null);

  useEffect(() => {
    const unsubCases = onSnapshot(
      query(getClinicCollection("ortho_plans"), where("patientId", "==", patientId)),
      // An unconfirmed empty list would offer "Start" to a patient who already has a case.
      { includeMetadataChanges: true },
      (snap) => {
        const list = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            ...orthoCaseFromDoc(d.id, data),
            ...(typeof data.finishedAt === "string" ? { finishedAt: data.finishedAt } : {}),
            createdMs: createdMs(data.createdAt),
          };
        });
        setCaseState((prev) => takeSnapshot(prev, patientId, list, snap.metadata.fromCache));
      },
      (error) => {
        // Not "no case": a Start button here could open a second case for a patient who has one.
        console.error("Ortho cases snapshot failed", error);
        setCaseState({ key: patientId, rows: null, failed: true });
      },
    );
    getDocs(getClinicCollection("staff"))
      .then((snap) => setStaff(Object.fromEntries(snap.docs.map((d) => [d.id, { id: d.id, ...d.data() }]))))
      .catch(() => setStaff({}));
    return unsubCases;
  }, [patientId]);

  const doctors: OrthoDoctor[] = useMemo(
    () =>
      Object.values(staff)
        .filter((s) => isDentistStaff(s as Parameters<typeof isDentistStaff>[0]))
        .map((s) => ({ id: String(s.id), name: typeof s.name === "string" ? s.name : "", hasOrthoPay: hasOrthoPaySet(s) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [staff],
  );

  // Active first, then newest first (start date, then when entered, then id, so the order never flips).
  const sorted = useMemo(
    () =>
      [...(cases || [])].sort(
        (a, b) =>
          Number(b.status === "active") - Number(a.status === "active") ||
          b.startDate.localeCompare(a.startDate) ||
          b.createdMs - a.createdMs ||
          (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      ),
    [cases],
  );
  const activeCase = sorted.find((c) => c.status === "active") || null;
  const c = sorted.find((x) => x.id === selectedId) || sorted[0] || null;

  const { paymentsByCase, refundsByCase } = useMemo(() => groupOrthoPayments(rows), [rows]);
  const payments = useMemo<OrthoPayment[]>(() => (c ? paymentsByCase[c.id] || [] : []), [c, paymentsByCase]);
  const refunds = useMemo<OrthoPayment[]>(() => (c ? refundsByCase[c.id] || [] : []), [c, refundsByCase]);
  // A case document the engine cannot read gives null, never a crashed patient file.
  const state = useMemo(() => (c ? safeOrthoState(c, payments, refunds, today) : null), [c, payments, refunds, today]);
  const caseRows = useMemo(
    () =>
      c
        ? rows
            .filter((r) => r.orthoCaseId === c.id)
            .flatMap((row) => {
              const pay = orthoPaymentFromLedger(row);
              return pay ? [{ row, pay }] : [];
            })
            .sort((a, b) => orthoPaymentOrder(a.pay, b.pay))
        : [],
    [rows, c],
  );

  const doctorOf = (id: string): OrthoDoctor | undefined => {
    const s = staff[id];
    return s ? { id, name: typeof s.name === "string" ? s.name : "", hasOrthoPay: hasOrthoPaySet(s) } : undefined;
  };

  const printReceipt = async (paymentId: string, extra?: OrthoPayment) => {
    if (!c) return;
    setPrintingId(paymentId);
    try {
      // A payment just taken may not have reached the listener yet: count it in.
      const list = extra && !payments.some((p) => p.id === extra.id) ? [...payments, extra] : payments;
      const ortho = orthoReceiptLines(c, list, refunds, paymentId);
      const result = await printPaymentReceipt(patientId, paymentId, {
        fallbackName: c.patientName,
        language,
        ...(ortho ? { ortho } : {}),
      });
      if (!result.ok) showToast(result.message, "error");
    } catch (err) {
      showToast(errorText(err, ar), "error");
    } finally {
      setPrintingId(null);
    }
  };

  const onPaid = async (paid: { id: string; date: string; amount: number }) => {
    setOpen(null);
    setJustPaid(paid);
    // As the ledger screens do: a desk with a printer beside it gets the receipt as the money is saved.
    const settings = await loadReceiptSettings().catch(() => null);
    if (settings?.autoPrintAfterPayment) void printReceipt(paid.id, { ...paid, createdAtMs: Date.now() });
  };

  const finish = async () => {
    if (!c) return;
    const sure = await confirm(ar ? "قفل الحالة على إنها اتدفعت كلها؟" : "Close the case as fully paid?");
    if (!sure) return;
    setFinishing(true);
    try {
      await finishOrthoCase(c.id);
      showToast(ar ? "الحالة اتقفلت" : "Case finished", "success");
    } catch (err) {
      showToast(errorText(err, ar), "error");
    } finally {
      setFinishing(false);
    }
  };

  if (casesFailed || rowsFailed) {
    return (
      <div className="flex items-start gap-3 rounded-2xl border border-danger/20 bg-danger-tint px-5 py-5 text-[15px] font-bold text-danger">
        <AlertTriangle size={20} className="mt-0.5 shrink-0" />
        <span>{ar ? "حالات التقويم مش راضية تفتح. حدّث الصفحة، ولو فضلت كده كلّم الدعم." : "The ortho cases could not be loaded. Refresh the page; if it keeps happening, contact support."}</span>
      </div>
    );
  }

  // Both lists, or nothing: a case without its payments reads "paid 0".
  if (cases === null || loadedRows === null) {
    return <div className="flex justify-center py-16"><Loader2 className="animate-spin text-ink-muted" size={28} /></div>;
  }

  const startButton = !activeCase && canAdd && open !== "start" && (
    <button type="button" onClick={() => setOpen("start")} className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-ink-slab px-6 text-[15px] font-black text-white hover:bg-ink">
      <Plus size={18} /> {ar ? (sorted.length ? "ابدأ حالة تقويم جديدة" : "ابدأ حالة تقويم") : sorted.length ? "Start a new ortho case" : "Start ortho case"}
    </button>
  );

  const startForm = open === "start" && (
    <OrthoStartForm patientId={patientId} doctors={doctors} ar={ar} onDone={() => { setOpen(null); setSelectedId(null); }} onCancel={() => setOpen(null)} />
  );

  // --- a case that cannot be read --------------------------------------------------------------
  if (c && !state) {
    return (
      <div className="space-y-5">
        <div role="alert" className="flex items-start gap-3 rounded-2xl border border-danger/20 bg-danger-tint px-5 py-5 text-[15px] font-bold text-danger">
          <AlertTriangle size={20} className="mt-0.5 shrink-0" />
          <span>{ar ? "الحالة دي مش راضية تتقري. كلّم الدعم." : "This case could not be read. Please contact support."}</span>
        </div>
        {sorted.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {sorted.filter((x) => x.id !== c.id).map((x) => (
              <button key={x.id} type="button" onClick={() => { setOpen(null); setJustPaid(null); setEditingId(null); setSelectedId(x.id); }} className="min-h-11 rounded-xl border border-line bg-surface px-4 text-sm font-bold text-ink-strong hover:bg-surface-muted">
                {fmtDay(x.startDate, ar)} · {fmtMoney(x.total, ar)}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // --- no case yet ------------------------------------------------------------------------------
  if (!c || !state) {
    return (
      <div className="space-y-5">
        {open !== "start" && (
          <div className="rounded-2xl border border-dashed border-line-strong bg-surface-subtle px-6 py-10 text-center">
            <CalendarClock size={32} className="mx-auto mb-3 text-ink-faint" />
            <p className="text-lg font-black text-ink">{ar ? "مفيش حالة تقويم للمريض ده" : "No ortho case for this patient"}</p>
            <p className="mx-auto mt-1 max-w-md text-sm text-ink-body">
              {ar ? "ابدأ حالة: الإجمالي والمقدم وعدد الشهور، والجدول بيطلع لوحده." : "Start one: the total, the down payment and the months — the table works itself out."}
            </p>
            {startButton && <div className="mt-5">{startButton}</div>}
            {!canAdd && <p className="mt-4 text-sm text-ink-muted">{ar ? "محتاج صلاحية إضافة مدفوعات." : "Needs permission to add payments."}</p>}
          </div>
        )}
        {startForm}
      </div>
    );
  }

  const active = c.status === "active";
  // A case may start on a later day (owner, 2026-12-09): it shows "Starts on" until then.
  const notStarted = c.startDate > today;
  // A stopped case that still owes money (kept owed, or a final amount) can still take it.
  const canPay = canAdd && state.remaining > 0.005 && (active || (c.status === "stopped" && c.stop?.ending !== "refund"));
  const doctor = doctorOf(c.doctorId);
  const suggested = state.lateAmount > 0 ? state.lateAmount : state.nextDue?.amount ?? 0;
  const paidInApp = Math.max(0, payments.reduce((a, p) => a + p.amount, 0) - refunds.reduce((a, p) => a + p.amount, 0));

  const statusPill = active
    ? { text: ar ? "شغّالة" : "Active", cls: "bg-ok-tint text-ok" }
    : c.status === "finished"
      ? { text: ar ? "خلصت" : "Finished", cls: "bg-surface-muted text-ink-body" }
      : { text: ar ? "متوقّفة" : "Stopped", cls: "bg-danger-tint text-danger" };

  const btn = "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-4 text-[15px] font-bold text-ink-strong hover:bg-surface-muted";
  const toggle = (o: Exclude<Open, null>) => { setJustPaid(null); setEditingId(null); setOpen(open === o ? null : o); };
  // R24: a case stopped with a refund is settled; its payments no longer change.
  const canEditPayments = canEdit && !(c.status === "stopped" && c.stop?.ending === "refund");
  const editing = editingId ? caseRows.find((x) => x.pay.id === editingId && x.row.category !== ORTHO_REFUND_CATEGORY) : undefined;

  return (
    <div className="space-y-6">
      {/* --- the case ------------------------------------------------------------------------- */}
      <section className={`rounded-[1.5rem] p-5 md:p-6 ${ORTHO_SURFACE}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xl font-black text-ink">{ar ? "حالة التقويم" : "Ortho case"}</h3>
              <span className={`rounded-full px-3 py-1 text-sm font-bold ${statusPill.cls}`}>{statusPill.text}</span>
            </div>
            {/* Three parts, each kept whole: a narrow phone wraps between them, never inside one. */}
            <p className="mt-1 text-sm text-ink-body">
              <span className="whitespace-nowrap">{c.doctorName || "—"}</span>
              {" · "}
              <span className="whitespace-nowrap">{notStarted ? (ar ? "هتبدأ" : "starts on") : ar ? "بدأت" : "started"} {fmtDay(c.startDate, ar)}</span>
              {" · "}
              <span className="whitespace-nowrap">{c.months} {ar ? "شهر" : "months"}</span>
            </p>
          </div>
          {startButton}
        </div>

        <dl className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Tile label={ar ? "الإجمالي" : "Total"} value={fmtMoney(c.total, ar)} />
          <Tile label={ar ? "اتدفع" : "Paid so far"} value={fmtMoney(state.totalPaid, ar)} />
          <Tile label={ar ? "الباقي" : "Remaining"} value={state.remaining > 0.005 ? fmtMoney(state.remaining, ar) : ar ? "خالص" : "Paid up"} strong />
          <Tile
            label={ar ? "القسط الجاي" : "Next due"}
            value={state.nextDue ? fmtMoney(state.nextDue.amount, ar) : "—"}
            sub={state.nextDue ? fmtDay(state.nextDue.date, ar) : undefined}
          />
        </dl>

        {notStarted && active && (
          <p className="mt-4 flex items-center gap-2 rounded-xl border border-ortho-line bg-surface px-4 py-3 text-[15px] font-bold text-ink">
            <CalendarClock size={18} className="shrink-0 text-ortho" />
            {ar ? `الحالة هتبدأ يوم ${fmtDay(c.startDate, ar)}` : `Starts on ${fmtDay(c.startDate, ar)}`}
          </p>
        )}

        {state.lateCount > 0 && (
          <div className="mt-4 flex items-start gap-3 rounded-xl border border-danger/20 bg-danger-tint px-4 py-3 text-[15px] font-bold text-danger">
            <AlertTriangle size={20} className="mt-0.5 shrink-0" />
            <span>
              {ar
                ? `${state.lateCount === 1 ? "قسط متأخر" : `${state.lateCount} أقساط متأخرة`} — ${fmtMoney(state.lateAmount, ar)}`
                : `${state.lateCount} instalment${state.lateCount === 1 ? "" : "s"} late — ${fmtMoney(state.lateAmount, ar)}`}
            </span>
          </div>
        )}

        {active && doctor && !doctor.hasOrthoPay && <div className="mt-4"><NoOrthoPayNote name={doctor.name || c.doctorName} ar={ar} /></div>}

        {!active && <ClosedSummary c={c} ar={ar} />}

        {/* --- the buttons ---------------------------------------------------------------------- */}
        {(canPay || (active && (canAdd || canManage))) && (
          <div className="mt-5 flex flex-wrap gap-2">
            {canPay && (
              <button type="button" onClick={() => toggle("pay")} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-green-600 px-6 text-[15px] font-black text-white shadow-md shadow-green-100 hover:bg-green-700">
                <CreditCard size={18} /> {ar ? "استلام دفعة" : "Take payment"}
              </button>
            )}
            {active && canAdd && (
              <button type="button" onClick={() => toggle("lab")} className={btn}><FlaskConical size={18} /> {ar ? "فاتورة معمل" : "Add lab bill"}</button>
            )}
            {active && canManage && (
              <>
                <button type="button" onClick={() => toggle("plan")} className={btn}><SlidersHorizontal size={18} /> {ar ? "تغيير الخطة" : "Change plan"}</button>
                <button type="button" onClick={() => toggle("move")} className={btn}><ArrowRightLeft size={18} /> {ar ? "نقل لأخصائي تاني" : "Move orthodontist"}</button>
                <button type="button" onClick={() => toggle("stop")} className={`${btn} text-danger`}><OctagonX size={18} /> {ar ? "توقيف" : "Stop"}</button>
              </>
            )}
            {active && canAdd && state.remaining <= 0.005 && (
              <button type="button" onClick={finish} disabled={finishing} className={`${btn} border-ok/30 text-ok`}>
                {finishing ? <Loader2 size={18} className="animate-spin" /> : <CheckCircle2 size={18} />} {ar ? "قفل الحالة" : "Finish"}
              </button>
            )}
          </div>
        )}

        {justPaid && open === null && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-green-100 bg-green-50/60 px-4 py-3">
            <span className="text-[15px] font-bold text-green-800">
              {ar ? `اتسجّلت دفعة ${fmtMoney(justPaid.amount, ar)}` : `Payment of ${fmtMoney(justPaid.amount, ar)} saved`}
            </span>
            <button
              type="button"
              onClick={() => printReceipt(justPaid.id, { ...justPaid, createdAtMs: Date.now() })}
              disabled={printingId === justPaid.id}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-surface px-4 text-[15px] font-bold text-ink-strong shadow-sm hover:bg-surface-muted"
            >
              {printingId === justPaid.id ? <Loader2 size={18} className="animate-spin" /> : <Printer size={18} />} {ar ? "اطبع الإيصال" : "Print receipt"}
            </button>
          </div>
        )}
      </section>

      {/* --- the open form --------------------------------------------------------------------- */}
      {startForm}
      {open === "pay" && canPay && (
        <TakePaymentPanel c={c} remaining={state.remaining} suggested={suggested} doctor={doctor} ar={ar} onPaid={onPaid} onCancel={() => setOpen(null)} />
      )}
      {open === "lab" && <LabBillPanel caseId={c.id} ar={ar} onDone={() => setOpen(null)} onCancel={() => setOpen(null)} />}
      {open === "plan" && <ChangePlanPanel c={c} payments={payments} refunds={refunds} ar={ar} onDone={() => setOpen(null)} onCancel={() => setOpen(null)} />}
      {open === "move" && <MoveDoctorPanel c={c} doctors={doctors} ar={ar} onDone={() => setOpen(null)} onCancel={() => setOpen(null)} />}
      {open === "stop" && (
        <OrthoStopDialog caseId={c.id} paidInApp={paidInApp} totalPaid={state.totalPaid} ar={ar} onDone={() => setOpen(null)} onCancel={() => setOpen(null)} />
      )}

      {/* --- the table -------------------------------------------------------------------------- */}
      <section className="space-y-3">
        <h4 className="text-base font-black text-ink">{ar ? "جدول الأقساط" : "Instalments"}</h4>
        <InstalmentTable rows={state.instalments} months={c.months} ar={ar} />
        {c.openingPaid > 0 && (
          <p className="text-sm text-ink-muted">
            {ar ? `منهم ${fmtMoney(c.openingPaid, ar)} اتدفعوا قبل ما الحالة تتسجّل هنا.` : `Includes ${fmtMoney(c.openingPaid, ar)} paid before the case was entered here.`}
          </p>
        )}
      </section>

      {/* --- payments --------------------------------------------------------------------------- */}
      <section className="space-y-3">
        <h4 className="text-base font-black text-ink">{ar ? "الدفعات" : "Payments"}</h4>
        {caseRows.length === 0 ? (
          <p className="rounded-xl border border-line bg-surface-subtle px-4 py-4 text-sm text-ink-muted">{ar ? "لسه مفيش دفعات." : "No payments yet."}</p>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
            {caseRows.map(({ row, pay }) => {
              const refund = row.category === ORTHO_REFUND_CATEGORY;
              const receipt = typeof row.receiptNumber === "string" ? row.receiptNumber : "";
              return (
                <li key={pay.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className={`font-figure text-[16px] font-black ${refund ? "text-danger" : "text-ink"}`}>
                      {refund ? "−" : ""}{fmtMoney(pay.amount, ar)}
                      {refund && <span className="ms-2 text-sm font-bold">{ar ? "مرتجع" : "Refund"}</span>}
                    </p>
                    <p className="text-sm text-ink-body">
                      {fmtDay(pay.date, ar)}
                      {typeof row.method === "string" && row.method ? ` · ${methodLabel(row.method, ar)}` : ""}
                      {receipt ? <> · <bdi dir="ltr" className="font-figure">{receipt}</bdi></> : null}
                    </p>
                  </div>
                  {!refund && (
                    <div className="flex flex-wrap gap-2">
                      {canEditPayments && (
                        <button
                          type="button"
                          onClick={() => { setOpen(null); setJustPaid(null); setEditingId(editingId === pay.id ? null : pay.id); }}
                          aria-pressed={editingId === pay.id}
                          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-line px-4 text-sm font-bold text-ink-strong hover:bg-surface-muted"
                        >
                          <Pencil size={16} /> {ar ? "تعديل" : "Edit"}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => printReceipt(pay.id)}
                        disabled={printingId === pay.id}
                        className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-line px-4 text-sm font-bold text-ink-strong hover:bg-surface-muted"
                      >
                        {printingId === pay.id ? <Loader2 size={16} className="animate-spin" /> : <Printer size={16} />} {ar ? "إيصال" : "Receipt"}
                      </button>
                    </div>
                  )}
                  {editing?.pay.id === pay.id && (
                    <div className="basis-full">
                      <EditPaymentPanel
                        c={c}
                        payment={editing.pay}
                        method={typeof editing.row.method === "string" ? editing.row.method : ""}
                        // The server holds only a RAISED amount to what is owed: never less than the payment itself.
                        maxAmount={Math.max(editing.pay.amount, safeOrthoState(c, payments.filter((p) => p.id !== editing.pay.id), refunds, today)?.remaining ?? 0)}
                        ar={ar}
                        onDone={() => setEditingId(null)}
                        onCancel={() => setEditingId(null)}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {c.labBills.length > 0 && (
        <section className="space-y-3">
          <h4 className="text-base font-black text-ink">{ar ? "فواتير المعمل" : "Lab bills"}</h4>
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
            {c.labBills.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className="text-ink-body">{fmtDay(b.date, ar)}{b.note ? ` · ${b.note}` : ""}</span>
                <span className="font-figure font-bold text-ink">{fmtMoney(b.amount, ar)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* --- earlier cases ---------------------------------------------------------------------- */}
      {sorted.length > 1 && (
        <section className="space-y-2">
          <h4 className="text-sm font-bold text-ink-muted">{ar ? "حالات تانية للمريض" : "Other cases for this patient"}</h4>
          <div className="flex flex-wrap gap-2">
            {sorted.filter((x) => x.id !== c.id).map((x) => (
              <button key={x.id} type="button" onClick={() => { setOpen(null); setJustPaid(null); setEditingId(null); setSelectedId(x.id); }} className="min-h-11 rounded-xl border border-line bg-surface px-4 text-sm font-bold text-ink-strong hover:bg-surface-muted">
                {fmtDay(x.startDate, ar)} · {fmtMoney(x.total, ar)} · {x.status === "active" ? (ar ? "شغّالة" : "Active") : x.status === "finished" ? (ar ? "خلصت" : "Finished") : ar ? "متوقّفة" : "Stopped"}
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function Tile({ label, value, sub, strong }: { label: string; value: string; sub?: string; strong?: boolean }) {
  return (
    <div className={`min-w-0 rounded-2xl border px-3 py-3 sm:px-4 ${strong ? "border-ink-slab/15 bg-surface-accent" : "border-ortho-line/70 bg-surface"}`}>
      <dt className="text-sm font-bold text-ink-muted">{label}</dt>
      {/* Number and unit may part on a narrow phone (a six-figure total), but neither is ever cut. */}
      <dd className="mt-1 flex flex-wrap items-baseline gap-x-1 font-figure text-lg font-black text-ink">
        {value.split(NBSP).map((part, i) => <span key={i} className={i > 0 ? "text-sm font-bold" : undefined}>{part}</span>)}
      </dd>
      {sub && <dd className="text-sm text-ink-body">{sub}</dd>}
    </div>
  );
}

/** A finished or stopped case: when, how, and why. */
function ClosedSummary({ c, ar }: { c: CaseRow; ar: boolean }) {
  if (c.status === "finished") {
    return (
      <p className="mt-4 rounded-xl border border-line bg-surface-subtle px-4 py-3 text-[15px] font-bold text-ink-body">
        {ar ? "الحالة اتقفلت واتدفعت كلها" : "Closed, fully paid"}{c.finishedAt ? ` · ${fmtDay(c.finishedAt, ar)}` : ""}
      </p>
    );
  }
  const s = c.stop;
  if (!s) return null;
  return (
    <div className="mt-4 space-y-1 rounded-xl border border-line bg-surface-subtle px-4 py-3 text-[15px] text-ink-body">
      <p className="font-bold text-ink">
        {ar ? "اتوقّفت" : "Stopped"} {fmtDay(s.date, ar)} · {stopEndingTitle(s.ending, ar)}
        {s.ending === "finalAmount" && typeof s.finalAmount === "number" ? ` · ${fmtMoney(s.finalAmount, ar)}` : ""}
        {s.ending === "refund" && typeof s.refundAmount === "number" ? ` · ${fmtMoney(s.refundAmount, ar)}` : ""}
      </p>
      {s.note && <p>{s.note}</p>}
      {s.by && <p className="text-sm text-ink-muted">{ar ? "بواسطة" : "By"} {s.by}</p>}
    </div>
  );
}
