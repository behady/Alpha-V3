"use client";

import { useMemo, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Info } from "lucide-react";
import { buildPayerReport, byDoctor, type LedgerRowLite } from "@/lib/payerReport";
import { PRIVATE_PAYER_ID, type Payer } from "@/lib/payers";
import InsurerBadge from "@/components/shared/InsurerBadge";
import { ChartFrame, Figure, GHOST, INK } from "@/components/reports/chartKit";
import { DataTable, Note, Num, PatientLink, SectionTitle, fmt } from "@/components/reports/reportKit";
import { countText, pctText } from "@/lib/reports/wording";

/**
 * Insurance, as the clinic's books see it.
 *
 * Two tables, because the owner asks two different questions and merging them helps neither:
 *
 *  - **By payer** — how much work each insurer sent, what it was worth, what the lab and the
 *    dentists took out of it, and what the clinic actually kept.
 *  - **By dentist** — the payroll view. One row per dentist, one column per payer, so "what do I
 *    owe Dr Omar, and how much of it is insurance work" is one line rather than an addition.
 *
 * Charged and collected are shown side by side and never blended. On private work they track each
 * other; on insurance work the distance between them is the number worth looking at, and a report
 * that picked one would be hiding exactly the thing it was built to show.
 *
 * Every figure is read off the rows as they were written — the payer, the dentist, the rate and
 * the commission are stamped when the money moves. Nothing here recomputes a payout, so changing a
 * rate in Settings can never rewrite a month that has already been paid.
 */

interface Props {
  procedures: LedgerRowLite[];
  payments: LedgerRowLite[];
  payers: Payer[];
  rangeLabel: string;
  isAr: boolean;
}

export default function PayerReport({ procedures, payments, payers, rangeLabel, isAr }: Props) {
  const report = useMemo(
    () => buildPayerReport(procedures, payments, payers),
    [procedures, payments, payers],
  );
  const payroll = useMemo(() => byDoctor(report), [report]);
  /** On-screen name only: "Private" (the stored/default payer name) and insurers' Arabic names. */
  const payerLabel = (p: { payerId: string; payerName: string }) =>
    !isAr
      ? p.payerName
      : p.payerId === PRIVATE_PAYER_ID
        ? "خاص"
        : payers.find((x) => x.id === p.payerId)?.nameAr || p.payerName;
  const [open, setOpen] = useState<string | null>(null);
  /**
   * What an expanded insurer shows. "Which patients came from this insurance" is the owner's
   * second question and it used to need a different screen; it is a tab here instead.
   */
  const [detail, setDetail] = useState<"doctors" | "patients">("doctors");

  const columns = report.payers;
  const hasInsurance = columns.some((c) => c.payerId !== PRIVATE_PAYER_ID);

  type PayerLine = (typeof columns)[number];
  const dentistName = (name: string) => name || (isAr ? "بدون اسم" : "Unnamed");

  if (report.totals.cases === 0 && report.totals.collected === 0) {
    return (
      <p className="rounded-2xl border border-line bg-surface px-4 py-10 text-center text-[13px] font-medium text-ink-faint">
        {isAr ? "مفيش شغل في الفترة دي." : "No work in this period."}
      </p>
    );
  }

  /**
   * Charged against collected, one insurer per row.
   *
   * This is the only question the table cannot answer at a glance, and it is the question insurance
   * work exists to raise: private patients pay on the day, so the two figures sit on top of each
   * other; an insurer's do not, and the GAP between the bars is the money the clinic has done the
   * work for and not yet seen. On a private-only clinic the bars line up and the chart quietly says
   * "nothing to watch here", which is the correct answer rather than an empty panel.
   */
  const chartRows = columns
    .filter((p) => p.charged > 0 || p.collected > 0)
    .sort((a, b) => b.charged - a.charged)
    .slice(0, 8);
  const chartMax = Math.max(1, ...chartRows.map((p) => Math.max(p.charged, p.collected)));
  const unstamped = [
    report.unstamped.procedures ? countText(report.unstamped.procedures, "treatment", isAr) : "",
    report.unstamped.payments ? countText(report.unstamped.payments, "payment", isAr) : "",
  ].filter(Boolean);
  const owedAll = Math.max(0, report.totals.charged - report.totals.collected);

  /** What a payer's row opens to: its dentists, or the patients who came through it. */
  const payerDetail = (p: PayerLine) => (
    <div className="space-y-3 p-3 sm:px-6">
      <span className="inline-flex gap-1 rounded-full bg-surface p-1">
        {(["doctors", "patients"] as const).map((view) => (
          <button
            key={view}
            type="button"
            onClick={() => setDetail(view)}
            className={`rounded-full px-3.5 py-1.5 text-[12px] font-black transition-colors ${detail === view ? "bg-ink-slab text-white" : "text-ink-muted hover:text-ink"}`}
          >
            {view === "doctors" ? (isAr ? "الأطباء" : "Dentists") : isAr ? `المرضى (${p.patients})` : `Patients (${p.patients})`}
          </button>
        ))}
      </span>
      {detail === "patients" ? (
        <DataTable
          isAr={isAr}
          dense
          rows={p.patientList}
          rowKey={(x) => x.patientId}
          columns={[
            { key: "patientName", label: isAr ? "المريض" : "Patient", render: (x) => <PatientLink id={x.patientId} name={x.patientName} isAr={isAr} /> },
            { key: "cases", label: isAr ? "العلاجات" : "Treatments", align: "end", render: (x) => <Num v={x.cases} /> },
            { key: "charged", label: isAr ? "المطلوب" : "Charged", align: "end", render: (x) => <Num v={x.charged} /> },
            { key: "collected", label: isAr ? "المحصّل" : "Collected", align: "end", render: (x) => <Num v={x.collected} bold /> },
          ]}
        />
      ) : (
        <DataTable
          isAr={isAr}
          dense
          rows={p.doctors}
          rowKey={(x) => x.doctorId}
          emptyText={isAr ? "مفيش علاج متسجل باسم دكتور هنا." : "No treatment here is attributed to a dentist."}
          columns={[
            {
              key: "doctorName",
              label: isAr ? "الدكتور" : "Dentist",
              // Who the work was for, under the name: three names, then a count, so a busy dentist
              // does not push the table sideways.
              render: (x) => (
                <div>
                  <span className="text-[13px] font-bold text-ink">{dentistName(x.doctorName)}</span>
                  {x.patients.length > 0 && (
                    <p className="mt-0.5 text-[11.5px] font-medium text-ink-muted">
                      {x.patients.slice(0, 3).join(isAr ? "، " : ", ")}
                      {x.patients.length > 3 && (isAr ? ` و${x.patients.length - 3} كمان` : ` and ${x.patients.length - 3} more`)}
                    </p>
                  )}
                </div>
              ),
            },
            { key: "cases", label: isAr ? "العلاجات" : "Treatments", align: "end", render: (x) => <Num v={x.cases} /> },
            { key: "charged", label: isAr ? "المطلوب" : "Charged", align: "end", render: (x) => <Num v={x.charged} /> },
            { key: "collected", label: isAr ? "المحصّل" : "Collected", align: "end", render: (x) => <Num v={x.collected} bold /> },
            { key: "ratePct", label: isAr ? "النسبة" : "Rate", align: "end", render: (x) => <span className="font-figure text-[12.5px]">{x.ratePct === null ? "—" : `${x.ratePct}%`}</span> },
            { key: "commission", label: isAr ? "نصيب الدكتور" : "Commission", align: "end", render: (x) => <Num v={x.commission} bold /> },
          ]}
        />
      )}
    </div>
  );

  return (
    <div className="space-y-8">
      {/* Why the Private column may be bigger than it looks. Said once, plainly, at the top. */}
      {report.unstamped.procedures + report.unstamped.payments > 0 && (
        <p className="flex items-start gap-2 rounded-2xl border border-line bg-surface-subtle px-4 py-3 text-[12px] font-medium leading-relaxed text-ink-muted">
          <Info size={14} className="mt-0.5 shrink-0" />
          <span>
            {isAr
              ? `${unstamped.join(" و")} اتسجلوا قبل ما تظبّط جهات الدفع، فمحسوبين على «خاص» لأن مفيش طريقة نعرف بيها كانوا على مين.`
              : `${unstamped.join(" and ")} recorded before payers were set up, so counted as Private: there is no way to know whose they were.`}
          </span>
        </p>
      )}

      {/* --- the shape of it, before the table ---------------------------------------------- */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_auto]">
        <ChartFrame
          title={isAr ? "المطلوب مقابل المحصّل" : "Charged against collected"}
          note={
            isAr
              ? "الشريط كله هو المطلوب، والغامق منه هو اللي اتحصّل."
              : "The whole bar is what was charged; the dark part is what was collected."
          }
        >
          <div className="flex flex-col gap-4">
            {chartRows.map((p) => {
              const owed = Math.max(0, p.charged - p.collected);
              return (
                <div key={p.payerId}>
                  <p className="mb-1.5 flex min-w-0 items-center gap-2 text-[13px] font-bold text-ink">
                    <InsurerBadge name={p.payerName} isPrivate={p.payerId === PRIVATE_PAYER_ID} size={18} />
                    <bdi className="min-w-0 break-words">{payerLabel(p)}</bdi>
                  </p>
                  {/* Collected drawn INSIDE charged rather than beside it: what is being read is how
                      much of the first the second fills. Both sit on one full-width track, so one
                      payer's bar can be read against the next. */}
                  <div className="relative h-3 overflow-hidden rounded bg-surface-muted">
                    <div className="absolute inset-y-0 start-0 rounded" style={{ width: `${(p.charged / chartMax) * 100}%`, background: GHOST }} />
                    <div className="absolute inset-y-0 start-0 rounded transition-[width] duration-700 ease-out" style={{ width: `${(p.collected / chartMax) * 100}%`, background: INK }} />
                  </div>
                  <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] font-semibold text-ink-muted">
                    <span>{isAr ? "المطلوب" : "Charged"} <span className="font-figure font-bold text-ink">{fmt(p.charged)}</span></span>
                    <span>{isAr ? "المحصّل" : "Collected"} <span className="font-figure font-bold text-ink">{fmt(p.collected)}</span></span>
                    {owed > 0 && <span className="text-danger">{isAr ? "باقي" : "Outstanding"} <span className="font-figure font-bold">{fmt(owed)}</span></span>}
                  </p>
                </div>
              );
            })}
          </div>
        </ChartFrame>

        {/* The three figures the chart is an argument about. */}
        <div className="grid grid-cols-3 items-start gap-3 rounded-2xl border border-line bg-surface p-4 sm:p-5 lg:flex lg:w-56 lg:flex-col lg:gap-7">
          <Figure value={fmt(report.totals.charged)} label={isAr ? "المطلوب" : "Charged"} />
          <Figure value={fmt(report.totals.collected)} label={isAr ? "المحصّل" : "Collected"} />
          <Figure value={fmt(owedAll)} label={isAr ? "لسه مجاش" : "Still owed"} tone={owedAll > 0 ? "bad" : "muted"} />
        </div>
      </div>

      {/* --- by payer ----------------------------------------------------------------------- */}
      <section>
        <DataTable<PayerLine>
          isAr={isAr}
          title={isAr ? "حسب جهة الدفع" : "By payer"}
          exportName="Payers"
          rows={columns}
          rowKey={(p) => p.payerId}
          expanded={open}
          onRowClick={(p) => setOpen(open === p.payerId ? null : p.payerId)}
          renderExpanded={payerDetail}
          columns={[
            {
              key: "payerName",
              label: isAr ? "جهة الدفع" : "Payer",
              exportValue: (p) => p.payerName,
              render: (p) => (
                <span className="flex items-center gap-1.5 text-[13.5px] font-bold text-ink">
                  {open === p.payerId ? <ChevronDown size={14} className="shrink-0" /> : isAr ? <ChevronLeft size={14} className="shrink-0" /> : <ChevronRight size={14} className="shrink-0" />}
                  <InsurerBadge name={p.payerName} isPrivate={p.payerId === PRIVATE_PAYER_ID} size={22} />
                  <bdi className="min-w-0 break-words">{payerLabel(p)}</bdi>
                </span>
              ),
            },
            { key: "patients", label: isAr ? "المرضى" : "Patients", align: "end", render: (p) => <Num v={p.patients} />, total: <Num v={report.totals.patients} bold /> },
            { key: "cases", label: isAr ? "العلاجات" : "Treatments", align: "end", render: (p) => <Num v={p.cases} />, total: <Num v={report.totals.cases} bold /> },
            { key: "charged", label: isAr ? "المطلوب" : "Charged", align: "end", render: (p) => <Num v={p.charged} />, total: <Num v={report.totals.charged} bold /> },
            { key: "collected", label: isAr ? "المحصّل" : "Collected", align: "end", render: (p) => <Num v={p.collected} bold />, total: <Num v={report.totals.collected} bold /> },
            { key: "labFees", label: isAr ? "المعمل" : "Lab", align: "end", render: (p) => <Num v={p.labFees} />, total: <Num v={report.totals.labFees} bold /> },
            { key: "commission", label: isAr ? "نِسَب الأطباء" : "Commission", align: "end", render: (p) => <Num v={p.commission} />, total: <Num v={report.totals.commission} bold /> },
            { key: "clinicNet", label: isAr ? "صافي العيادة" : "Clinic net", align: "end", render: (p) => <Num v={p.clinicNet} bold />, total: <Num v={report.totals.clinicNet} bold /> },
          ]}
        />
        <Note>
          {isAr
            ? "اضغط أي جهة تشوف أطبائها ومرضاها. «المطلوب» هو سعر العلاجات، و«المحصّل» هو اللي دخل فعلاً. النِسَب بتتحسب على المحصّل."
            : "Click a payer for its dentists and patients. Charged is what the treatments came to; collected is money actually received. Commission is calculated on what was collected."}
        </Note>
      </section>

      {/* --- by dentist: the payroll view ---------------------------------------------------- */}
      {payroll.length > 0 && (
        <section>
          <SectionTitle>{isAr ? "نصيب كل دكتور، حسب الجهة" : "What each dentist earned, by payer"}</SectionTitle>
          <DataTable
            isAr={isAr}
            rows={payroll}
            rowKey={(row) => row.doctorId}
            columns={[
              {
                key: "doctorName",
                label: isAr ? "الدكتور" : "Dentist",
                render: (row) => (
                  <span className="text-[13.5px] font-bold text-ink">
                    <bdi>{dentistName(row.doctorName)}</bdi>
                    <span className="ms-2 text-[11.5px] font-medium text-ink-muted">{countText(row.totalCases, "treatment", isAr)}</span>
                  </span>
                ),
              },
              ...columns.map((p) => ({
                key: p.payerId,
                label: payerLabel(p),
                align: "end" as const,
                render: (row: (typeof payroll)[number]) => {
                  const cell = row.byPayer[p.payerId];
                  if (!cell) return <span className="font-figure text-[12.5px] text-ink-faint">—</span>;
                  return (
                    <>
                      <Num v={cell.commission} />
                      {cell.ratePct !== null && <span className="ms-1.5 font-figure text-[11px] text-ink-muted">{pctText(cell.ratePct)}</span>}
                    </>
                  );
                },
              })),
              { key: "totalCommission", label: isAr ? "الإجمالي" : "Total", align: "end", render: (row) => <Num v={row.totalCommission} bold /> },
            ]}
          />
          {!hasInsurance && (
            <Note>
              {isAr
                ? "لسه مفيش شركات تأمين متسجلة — ضيفها من الإعدادات ← التأمين وجهات الدفع وهتتقسم هنا لوحدها."
                : "No insurers set up yet — add them under Settings → Payers & Insurance and the split appears here on its own."}
            </Note>
          )}
        </section>
      )}
    </div>
  );
}
