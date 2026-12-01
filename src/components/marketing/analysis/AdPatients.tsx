"use client";

/**
 * The people an ad brought who booked, came or paid: name, arrival day, how far they got, their
 * money, a link to their file, and a chevron that drops down every treatment — loaded on the first
 * tap and kept for as long as the ad stays open.
 */
import { useState } from "react";
import Link from "next/link";
import { ChevronDown, Loader2 } from "lucide-react";
import type { AdPatient } from "@/lib/marketing/analysisTypes";
import type { TreatmentRow } from "@/lib/marketing/patientTreatments";
import { analysisText, dayLabel, moneyText, stepText, toothText } from "./text";

type Loaded = { status: "loading" } | { status: "ready"; rows: TreatmentRow[] } | { status: "failed" };

export default function AdPatients({
  patients,
  isAr,
  loadTreatments,
}: {
  patients: AdPatient[];
  isAr: boolean;
  loadTreatments: (patientId: string) => Promise<TreatmentRow[]>;
}) {
  const t = analysisText(isAr);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [loaded, setLoaded] = useState<Record<string, Loaded>>({});

  const toggle = (patientId: string) => {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(patientId)) next.delete(patientId);
      else next.add(patientId);
      return next;
    });
    const known = loaded[patientId];
    if (known && known.status !== "failed") return;
    setLoaded((prev) => ({ ...prev, [patientId]: { status: "loading" } }));
    loadTreatments(patientId).then(
      (rows) => setLoaded((prev) => ({ ...prev, [patientId]: { status: "ready", rows } })),
      () => setLoaded((prev) => ({ ...prev, [patientId]: { status: "failed" } })),
    );
  };

  return (
    <div className="px-4 py-4 lg:px-6">
      <p className="mb-2 font-display text-[11px] font-black uppercase tracking-[0.18em] text-ink-muted">{t.patientsTitle}</p>
      {patients.length === 0 ? (
        <p className="text-[12.5px] font-semibold text-ink-muted">{t.patientsNone}</p>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
          {patients.map((p) => {
            const isOpen = open.has(p.patientId);
            return (
              <li key={p.patientId} className="px-3.5 py-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="min-w-0 flex-1 basis-40">
                    <p dir="auto" className="truncate text-[13px] font-bold text-ink">{p.name || "—"}</p>
                    <p className="text-[11.5px] font-semibold text-ink-muted">
                      {t.arrived} {dayLabel(p.arrived, isAr)} · {stepText(p.step, isAr)}
                    </p>
                  </div>
                  <span className="font-figure text-[13px] font-bold text-ink">{moneyText(p.money, t.egp)}</span>
                  <div className="flex items-center gap-2">
                    <Link
                      href={`/patients/${p.patientId}`}
                      className="inline-flex min-h-8 items-center rounded-full border border-line px-3 text-[11.5px] font-black text-ink-body transition-colors hover:text-ink max-lg:min-h-10"
                    >
                      {t.openFile}
                    </Link>
                    <button
                      type="button"
                      onClick={() => toggle(p.patientId)}
                      aria-expanded={isOpen}
                      aria-label={t.treatments}
                      title={t.treatments}
                      className="grid size-8 place-items-center rounded-full border border-line text-ink-body transition-colors hover:text-ink max-lg:size-10"
                    >
                      <ChevronDown size={15} className={`transition-transform ${isOpen ? "rotate-180" : ""}`} />
                    </button>
                  </div>
                </div>
                {isOpen && <Treatments state={loaded[p.patientId]} isAr={isAr} />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Treatments({ state, isAr }: { state: Loaded | undefined; isAr: boolean }) {
  const t = analysisText(isAr);
  if (!state || state.status === "loading") {
    return (
      <p className="mt-3 inline-flex items-center gap-2 text-[12px] font-semibold text-ink-muted">
        <Loader2 size={13} className="animate-spin" /> {t.loading}
      </p>
    );
  }
  if (state.status === "failed") return <p className="mt-3 text-[12px] font-semibold text-danger">{t.treatmentsFailed}</p>;
  if (state.rows.length === 0) return <p className="mt-3 text-[12px] font-semibold text-ink-muted">{t.treatmentsNone}</p>;

  const money = (n: number) => moneyText(n, t.egp);
  return (
    <div className="mt-3 overflow-hidden rounded-xl border border-line bg-surface-subtle">
      {/* PC: one small table. */}
      <table className="hidden w-full border-collapse lg:table">
        <thead>
          <tr className="border-b border-line">
            {[t.colDate, t.colTreatment, t.colTooth, t.colDentist, t.colPrice, t.colPaid, t.colRemaining].map((label, i) => (
              <th
                key={label}
                className={`px-3 py-2 text-[10.5px] font-black uppercase tracking-wider text-ink-muted ${i >= 4 ? "text-end" : "text-start"}`}
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {state.rows.map((r, i) => (
            <tr key={i} className="border-b border-line last:border-0">
              <td className="whitespace-nowrap px-3 py-2 font-figure text-[12px] text-ink-muted">{dayLabel(r.date, isAr)}</td>
              <td dir="auto" className="px-3 py-2 text-[12.5px] font-bold text-ink">{r.treatment || "—"}</td>
              <td className="px-3 py-2 font-figure text-[12px] text-ink-body">{toothText(r.tooth, isAr)}</td>
              <td dir="auto" className="px-3 py-2 text-[12px] text-ink-body">{r.dentist || "—"}</td>
              <td className="whitespace-nowrap px-3 py-2 text-end font-figure text-[12px] text-ink-body">{money(r.price)}</td>
              <td className="whitespace-nowrap px-3 py-2 text-end font-figure text-[12px] text-ink-body">{money(r.paid)}</td>
              <td className={`whitespace-nowrap px-3 py-2 text-end font-figure text-[12px] font-bold ${r.remaining > 0 ? "text-danger" : "text-ink-faint"}`}>
                {money(r.remaining)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Phone: one card per treatment. */}
      <ul className="divide-y divide-line lg:hidden">
        {state.rows.map((r, i) => (
          <li key={i} className="px-3 py-2.5">
            <div className="flex items-baseline justify-between gap-3">
              <span dir="auto" className="min-w-0 break-words text-[12.5px] font-bold text-ink">{r.treatment || "—"}</span>
              <span className="shrink-0 font-figure text-[11.5px] text-ink-muted">{dayLabel(r.date, isAr)}</span>
            </div>
            <p className="mt-0.5 text-[11.5px] text-ink-muted">
              {t.colTooth} <span className="font-figure text-ink-body">{toothText(r.tooth, isAr)}</span>
              {r.dentist ? <> · <span dir="auto">{r.dentist}</span></> : null}
            </p>
            <dl className="mt-1.5 grid grid-cols-3 gap-2">
              {[
                { label: t.colPrice, value: money(r.price), bad: false },
                { label: t.colPaid, value: money(r.paid), bad: false },
                { label: t.colRemaining, value: money(r.remaining), bad: r.remaining > 0 },
              ].map((c) => (
                <div key={c.label} className="min-w-0">
                  <dt className="text-[10.5px] font-semibold text-ink-muted">{c.label}</dt>
                  <dd className={`font-figure text-[12px] font-bold ${c.bad ? "text-danger" : "text-ink-body"}`}>{c.value}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}
