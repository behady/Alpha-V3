"use client";

/**
 * The filter above a patient's three money boxes: From / To dates and a tick list of services.
 *
 * It only edits a `StatementFilter`; the Finance tab feeds that to `applyStatementFilter()` once, so
 * the boxes, the history list and the printed / WhatsApp statement all show the same thing.
 * The tick list opens in place under the bar (no floating menu), so it works the same on a phone.
 */

import { useState } from "react";
import { CalendarRange, ChevronDown, X } from "lucide-react";
import { parseLedgerProcedureDescription } from "@/lib/ledgerProcedureParse";
import {
  isFilterActive,
  servicesInRange,
  togglePicked,
  type StatementFilter,
  type StatementRow,
} from "@/lib/statementFilter";

type ServiceRow = StatementRow & { description?: string };

const control =
  "bg-surface-subtle border border-line rounded-xl px-3 py-2.5 text-sm font-bold text-slate-700 outline-none focus:border-accent-soft min-w-0";

// Phone browsers give a date box a fixed natural width that ignores flex shrinking, so two of them
// side by side spill out of the card. A two-column grid plus w-full / appearance-none keeps each one
// inside its half, and a fixed height stops an empty date box from collapsing.
const dateControl = `${control} block w-full h-11 appearance-none text-start`;

export default function StatementFilterBar({
  services,
  filter,
  onChange,
  generalLeftOut,
  isAr,
  currency,
}: {
  services: ServiceRow[];
  filter: StatementFilter;
  onChange: (next: StatementFilter) => void;
  generalLeftOut: number;
  isAr: boolean;
  currency: string;
}) {
  const [listOpen, setListOpen] = useState(false);
  const active = isFilterActive(filter);
  const offered = servicesInRange(services, filter.from, filter.to).sort((a, b) =>
    String(b.date || "").localeCompare(String(a.date || "")),
  );
  const offeredIds = offered.map((s) => s.id);
  const pickedCount = filter.picked ? filter.picked.length : offered.length;

  const serviceName = (s: ServiceRow) =>
    parseLedgerProcedureDescription(String(s.description || "")).procedureLine || (isAr ? "خدمة" : "Service");

  const servicesLabel = !filter.picked
    ? isAr ? "كل الخدمات" : "All services"
    : isAr ? `${pickedCount} من ${offered.length} خدمات` : `${pickedCount} of ${offered.length} services`;

  return (
    <div className="bg-surface rounded-2xl border border-gray-200 shadow-sm p-3 space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 min-w-0">
          <span className="text-[11px] font-black text-ink-muted flex items-center gap-1">
            <CalendarRange size={13} /> {isAr ? "من تاريخ" : "From"}
          </span>
          <input
            type="date"
            value={filter.from}
            max={filter.to || undefined}
            onChange={(e) => onChange({ ...filter, from: e.target.value })}
            className={dateControl}
          />
        </label>
        <label className="flex flex-col gap-1 min-w-0">
          <span className="text-[11px] font-black text-ink-muted">{isAr ? "إلى تاريخ" : "To"}</span>
          <input
            type="date"
            value={filter.to}
            min={filter.from || undefined}
            onChange={(e) => onChange({ ...filter, to: e.target.value })}
            className={dateControl}
          />
        </label>
      </div>

      <div className="flex items-stretch gap-2">
        <button
          type="button"
          onClick={() => setListOpen((o) => !o)}
          aria-expanded={listOpen}
          className={`${control} h-11 flex-1 flex items-center justify-between gap-2 cursor-pointer ${filter.picked ? "border-ink text-ink" : ""}`}
        >
          <span className="truncate">{servicesLabel}</span>
          <ChevronDown size={16} className={`shrink-0 transition-transform ${listOpen ? "rotate-180" : ""}`} />
        </button>
        {active && (
          <button
            type="button"
            onClick={() => {
              onChange({ from: "", to: "", picked: null });
              setListOpen(false);
            }}
            className="shrink-0 px-3 py-2.5 rounded-xl text-sm font-bold text-slate-700 border border-line hover:bg-surface-muted flex items-center gap-1"
          >
            <X size={15} /> {isAr ? "عرض الكل" : "Show all"}
          </button>
        )}
      </div>

      {listOpen && (
        <div className="border border-line rounded-xl divide-y divide-gray-100 max-h-72 overflow-y-auto">
          {offered.length === 0 ? (
            <div className="p-4 text-center text-sm font-bold text-ink-muted">
              {isAr ? "لا توجد خدمات في هذه الفترة" : "No services in these dates"}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between px-3 py-2 bg-surface-subtle text-xs font-bold">
                <button type="button" className="text-ink underline" onClick={() => onChange({ ...filter, picked: null })}>
                  {isAr ? "تحديد الكل" : "Tick all"}
                </button>
                <button type="button" className="text-ink-muted underline" onClick={() => onChange({ ...filter, picked: [] })}>
                  {isAr ? "إلغاء الكل" : "Untick all"}
                </button>
              </div>
              {offered.map((s) => {
                const checked = !filter.picked || filter.picked.includes(s.id);
                return (
                  <label key={s.id} className="flex items-center gap-3 px-3 py-3 cursor-pointer hover:bg-surface-muted">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => onChange({ ...filter, picked: togglePicked(filter, offeredIds, s.id) })}
                      className="w-5 h-5 shrink-0 accent-black"
                    />
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-bold text-gray-900 truncate">{serviceName(s)}</span>
                      <span className="block text-[11px] font-bold text-ink-muted tabular-nums">{s.date || "—"}</span>
                    </span>
                    <span className="text-sm font-black text-gray-900 tabular-nums shrink-0">
                      {(Number(s.cost) || 0).toLocaleString()} <span className="text-[10px] text-gray-400">{currency}</span>
                    </span>
                  </label>
                );
              })}
            </>
          )}
        </div>
      )}

      {active && (
        <div className="text-xs font-bold text-ink-muted space-y-0.5">
          <div>
            {isAr
              ? `الأرقام وكشف الحساب تعرض الخدمات المختارة فقط (${pickedCount}) ومدفوعاتها.`
              : `The boxes and the statement show ${pickedCount} service(s) and their payments only.`}
          </div>
          {generalLeftOut > 0 && (
            <div>
              {isAr
                ? `دفعات عامة (غير مربوطة بخدمة) لم تُحسب: ${generalLeftOut.toLocaleString()} ${currency}`
                : `General payments (not tied to a service) left out: ${generalLeftOut.toLocaleString()} ${currency}`}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
