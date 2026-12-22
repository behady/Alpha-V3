"use client";

/**
 * The building blocks the twenty newer reports are assembled from.
 *
 * chartKit.tsx sets the visual language (one ink, one mark, red means bad, no pies). This file
 * adds the FORMS that language is spoken in when a report compares, lists or grids things:
 *
 *   - `DeltaFigure` — a figure with how it moved. Colour only when the move is bad.
 *   - `DataTable`   — one table component with a header, aligned columns, a totals row and an
 *                     export button, so twenty tables cannot drift into twenty styles.
 *   - `MonthBars`   — twelve months as bars, the best one marked; on a phone, one line per month.
 *   - `HeatGrid`    — a 7 × N grid shaded in one ink, which is what a "when" question needs; on a
 *                     phone it stands on its side, so the whole week is on screen.
 *   - `Note`        — a quiet line under a section saying what the numbers are and are not.
 *
 * All text is bilingual through `isAr`; all numbers are set in the figures font.
 */

import { type ReactNode, useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, FileSpreadsheet, Minus } from "lucide-react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Cell } from "recharts";
import { exportToExcel } from "./reportExcelUtils";
import { BAD, GRID, INK, MARK, ReportTip, TICK, TICK_NUM } from "@/components/reports/chartKit";
import type { Delta } from "@/lib/reports/ledgerStats";
import { WEEKDAYS_AR, WEEKDAYS_AR_SHORT, WEEKDAYS_EN } from "@/lib/reports/periods";
import { hourLabel, ltr } from "@/lib/reports/wording";

export const fmt = (n: number) => Math.round(n).toLocaleString();
export const fmtPct = (n: number | null, digits = 0) => (n === null ? "—" : `${n.toFixed(digits)}%`);

// --- a figure and how it moved -------------------------------------------------------------------

/**
 * "12,400 · ▲ 8% on last month".
 *
 * `goodWhen` says which direction is welcome: income up, expenses down, no-shows down. Only the
 * unwelcome direction is coloured, because red means bad and green would mean "category".
 */
export function DeltaFigure({
  label,
  value,
  delta,
  goodWhen = "up",
  isAr,
  format = fmt,
  against,
}: {
  label: string;
  value: number;
  delta?: Delta | null;
  goodWhen?: "up" | "down" | "none";
  isAr: boolean;
  format?: (n: number) => string;
  /** "last month", "same period last year" — the thing the arrow is relative to. */
  against?: string;
}) {
  const move = delta ? Math.sign(delta.abs) : 0;
  const bad = goodWhen !== "none" && move !== 0 && (goodWhen === "up" ? move < 0 : move > 0);
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-2xl border border-line bg-surface p-4">
      <span className="text-[11px] font-semibold leading-tight text-ink-muted">{label}</span>
      <span className="font-figure text-[clamp(16px,4.8vw,24px)] font-extrabold leading-tight text-ink sm:text-[24px] sm:leading-none">{format(value)}</span>
      {delta && (
        <>
          <span className={`mt-1 inline-flex items-center gap-1 font-figure text-[12px] font-bold ${bad ? "text-danger" : "text-ink-body"}`}>
            {move > 0 ? <ArrowUpRight size={12} /> : move < 0 ? <ArrowDownRight size={12} /> : <Minus size={12} />}
            {delta.pct === null ? (isAr ? "جديد" : "new") : move === 0 ? (isAr ? "زي ما هو" : "No change") : ltr(`${Math.abs(delta.pct)}%`)}
          </span>
          {/* What it was, in words, on its own line: "(+1,200 ج.م)" turned its brackets around in
              Arabic and wrapped into the date beside it. */}
          {(against || delta.pct !== null) && (
            <span className="text-[11.5px] font-semibold leading-snug text-ink-muted">
              {delta.pct === null ? (isAr ? "كان صفر في " : "Was zero in ") : ""}
              {move === 0 && against ? (isAr ? "مقارنة بـ" : "Compared with ") : ""}
              {delta.pct !== null && move !== 0 ? (isAr ? `${move > 0 ? "أكتر" : "أقل"} بـ ${format(Math.abs(delta.abs))} ` : `${format(Math.abs(delta.abs))} ${move > 0 ? "more" : "less"} `) : ""}
              {against ? (delta.pct !== null && move !== 0 ? `${isAr ? "عن" : "than"} ${against}` : against) : ""}
            </span>
          )}
        </>
      )}
    </div>
  );
}

/** A grid of DeltaFigures or Figures, however many fit. */
export function FigureRow({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">{children}</div>;
}

// --- one table, everywhere -----------------------------------------------------------------------

export type Column<T> = {
  key: string;
  label: string;
  align?: "start" | "end" | "center";
  /** What to draw in the cell. Defaults to the string of `row[key]`. */
  render?: (row: T) => ReactNode;
  /** What to put in the spreadsheet. Defaults to `row[key]`. */
  exportValue?: (row: T) => string | number;
  /** In the spreadsheet only, not on screen — a detail the screen already shows another way. */
  exportOnly?: boolean;
  /** The totals-row cell. Omit for blank. */
  total?: ReactNode;
  className?: string;
};

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  isAr,
  title,
  exportName,
  emptyText,
  onRowClick,
  expanded,
  renderExpanded,
  maxRows,
  dense,
}: {
  columns: Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  isAr: boolean;
  title?: string;
  exportName?: string;
  emptyText?: string;
  onRowClick?: (row: T) => void;
  expanded?: string | null;
  renderExpanded?: (row: T) => ReactNode;
  /** Rows per page. Every table pages past this; the export always takes every row. */
  maxRows?: number;
  dense?: boolean;
}) {
  const pageSize = maxRows || 20;
  // The page is remembered together with the list length it was turned on. A new list — a
  // filter, a new range — comes back on page one rather than on an empty page, without an effect.
  const [paging, setPaging] = useState({ page: 1, len: rows.length });
  const page = paging.len === rows.length ? paging.page : 1;
  const setPage = (p: number) => setPaging({ page: p, len: rows.length });
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pages);
  const shown = rows.slice((current - 1) * pageSize, current * pageSize);
  const hasTotals = columns.some((c) => c.total !== undefined);
  const screenColumns = columns.filter((c) => !c.exportOnly);
  const doExport = () =>
    exportToExcel(
      rows.map((r) => {
        const out: Record<string, string | number> = {};
        for (const c of columns) {
          const v = c.exportValue ? c.exportValue(r) : (r as Record<string, unknown>)[c.key];
          out[c.label] = typeof v === "number" ? v : String(v ?? "");
        }
        return out;
      }),
      `${exportName}_${new Date().toISOString().slice(0, 10)}`,
      isAr,
    );
  const align = (a?: Column<T>["align"]) => (a === "end" ? "text-end" : a === "center" ? "text-center" : "text-start");
  // On a phone's card two number columns share a line; words, and a long column name, take their own.
  const half = (c: Column<T>) => c.align === "end" && c.label.length <= 14;
  /** Which of these columns take the whole line: the long ones, and a number left without a pair. */
  const wide = (list: Column<T>[]) => {
    const out = new Set<string>();
    let open: string | null = null;
    for (const c of list) {
      if (half(c)) open = open === null ? c.key : null;
      else {
        out.add(c.key);
        if (open !== null) out.add(open);
        open = null;
      }
    }
    if (open !== null) out.add(open);
    return out;
  };
  const totalled = screenColumns.slice(1).filter((c) => c.total !== undefined && c.total !== null && c.total !== "");
  const totalWide = wide(totalled);
  const pad = dense ? "px-3 py-2" : "px-3 py-2.5";

  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-surface">
      {(title || exportName) && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <h3 className="text-sm font-black tracking-tight text-ink">{title}</h3>
          {exportName && rows.length > 0 && (
            <button
              type="button"
              onClick={doExport}
              className="inline-flex items-center gap-1.5 rounded-xl border border-line px-3 py-1.5 text-[11.5px] font-black text-ink-body transition-colors hover:text-ink"
            >
              <FileSpreadsheet size={13} />
              {isAr ? "تصدير" : "Export"} ({rows.length})
            </button>
          )}
        </div>
      )}
      {rows.length === 0 ? (
        <p className="px-4 py-8 text-center text-[12.5px] font-medium text-ink-faint">{emptyText || (isAr ? "مفيش بيانات في الفترة دي." : "Nothing in this period.")}</p>
      ) : (
        <>
        {/*
          Phones: one card per row — the first column is the card's title, every other column a
          "label · value" pair, numbers two to a line. The tables run to seven or eight columns, and at 340px the scroll box
          showed the first two and hid the money. Same cells, same click/expand, same totals.
        */}
        <ul className="divide-y divide-line border-t border-line md:hidden">
          {shown.map((r) => {
            const k = rowKey(r);
            const open = expanded === k;
            const cell = (c: Column<T>) => (c.render ? c.render(r) : String((r as Record<string, unknown>)[c.key] ?? ""));
            const [head, ...rest] = screenColumns;
            const restWide = wide(rest);
            return (
              <li key={k} className={open ? "bg-surface-subtle" : ""}>
                <div
                  role={onRowClick ? "button" : undefined}
                  tabIndex={onRowClick ? 0 : undefined}
                  onClick={onRowClick ? () => onRowClick(r) : undefined}
                  onKeyDown={onRowClick ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onRowClick(r); } } : undefined}
                  className={`px-4 py-3 ${onRowClick ? "cursor-pointer active:bg-surface-subtle" : ""}`}
                >
                  {head && <div className={`min-w-0 break-words text-[13.5px] font-bold text-ink ${head.className || ""}`}>{cell(head)}</div>}
                  {rest.length > 0 && (
                    <dl className="mt-1.5 grid grid-cols-2 gap-x-6 gap-y-1">
                      {rest.map((c) => (
                        <div key={c.key} className={`flex min-w-0 items-baseline justify-between gap-2 ${restWide.has(c.key) ? "col-span-2" : ""}`}>
                          {c.label ? <dt className="shrink-0 text-[11.5px] font-semibold text-ink-muted">{c.label}</dt> : null}
                          <dd className={`min-w-0 break-words text-end text-[12.5px] text-ink-body ${c.label ? "" : "w-full"}`}>{cell(c)}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>
                {open && renderExpanded && <div className="border-t border-line bg-surface-subtle/60">{renderExpanded(r)}</div>}
              </li>
            );
          })}
          {hasTotals && (
            <li className="bg-surface-subtle px-4 py-3">
              <p className="text-[11px] font-black uppercase tracking-wider text-ink-muted">{isAr ? "الإجمالي" : "Total"}</p>
              <dl className="mt-1.5 grid grid-cols-2 gap-x-6 gap-y-1">
                {/* The first column's total cell is the table's own "Total" label; the card says it
                    already, above, so it is left out here. */}
                {totalled.map((c) => (
                  <div key={c.key} className={`flex min-w-0 items-baseline justify-between gap-2 ${totalWide.has(c.key) ? "col-span-2" : ""}`}>
                    <dt className="shrink-0 text-[11.5px] font-semibold text-ink-muted">{c.label}</dt>
                    <dd className="min-w-0 break-words text-end font-figure text-[12.5px] font-bold text-ink">{c.total}</dd>
                  </div>
                ))}
              </dl>
            </li>
          )}
        </ul>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-y border-line bg-surface-subtle">
                {screenColumns.map((c) => (
                  <th key={c.key} className={`${pad} whitespace-nowrap text-[10.5px] font-black uppercase tracking-wider text-ink-muted ${align(c.align)}`}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const k = rowKey(r);
                const open = expanded === k;
                return (
                  <RowPair key={k}>
                    <tr
                      onClick={onRowClick ? () => onRowClick(r) : undefined}
                      className={`border-b border-line ${onRowClick ? "cursor-pointer transition-colors hover:bg-surface-subtle" : ""} ${open ? "bg-surface-subtle" : ""}`}
                    >
                      {screenColumns.map((c) => (
                        <td key={c.key} className={`${pad} text-[12.5px] text-ink-body ${align(c.align)} ${c.className || ""}`}>
                          {c.render ? c.render(r) : String((r as Record<string, unknown>)[c.key] ?? "")}
                        </td>
                      ))}
                    </tr>
                    {open && renderExpanded && (
                      <tr className="border-b border-line bg-surface-subtle/60">
                        <td colSpan={screenColumns.length} className="p-0">
                          {renderExpanded(r)}
                        </td>
                      </tr>
                    )}
                  </RowPair>
                );
              })}
            </tbody>
            {hasTotals && (
              <tfoot>
                <tr className="border-t-2 border-line bg-surface-subtle">
                  {screenColumns.map((c, i) => (
                    <td key={c.key} className={`${pad} font-figure text-[12.5px] font-bold text-ink ${align(c.align)}`}>
                      {c.total !== undefined ? c.total : i === 0 ? <span className="font-sans text-[11px] font-black uppercase tracking-wider text-ink-muted">{isAr ? "الإجمالي" : "Total"}</span> : ""}
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        </>
      )}
      {rows.length > pageSize && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-2.5">
          <p className="font-figure text-[12px] text-ink-faint">
            {isAr ? `${(current - 1) * pageSize + 1}–${Math.min(rows.length, current * pageSize)} من ${rows.length}` : `${(current - 1) * pageSize + 1}–${Math.min(rows.length, current * pageSize)} of ${rows.length}`}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage(Math.max(1, current - 1))}
              disabled={current <= 1}
              aria-label={isAr ? "السابق" : "Previous"}
              className="grid size-8 place-items-center rounded-xl border border-line text-ink-body transition-colors hover:text-ink disabled:opacity-40 max-md:size-10"
            >
              {isAr ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
            </button>
            <span className="font-figure text-[12.5px] font-bold text-ink-body">{current} / {pages}</span>
            <button
              type="button"
              onClick={() => setPage(Math.min(pages, current + 1))}
              disabled={current >= pages}
              aria-label={isAr ? "التالي" : "Next"}
              className="grid size-8 place-items-center rounded-xl border border-line text-ink-body transition-colors hover:text-ink disabled:opacity-40 max-md:size-10"
            >
              {isAr ? <ChevronLeft size={14} /> : <ChevronRight size={14} />}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function RowPair({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

/** A number cell in the figures font. */
export function Num({ v, bold, bad, muted, format = fmt }: { v: number; bold?: boolean; bad?: boolean; muted?: boolean; format?: (n: number) => string }) {
  return <span className={`font-figure text-[12.5px] ${bad ? "text-danger" : muted ? "text-ink-faint" : bold ? "font-bold text-ink" : "text-ink-body"}`}>{ltrIfNegative(format(v), v)}</span>;
}

/** A change cell: the arrow and the percentage, red only when it is the wrong way. */
export function DeltaCell({ d, goodWhen = "up", isAr }: { d: Delta; goodWhen?: "up" | "down"; isAr: boolean }) {
  const move = Math.sign(d.abs);
  const bad = move !== 0 && (goodWhen === "up" ? move < 0 : move > 0);
  return (
    <span className={`inline-flex items-center gap-0.5 font-figure text-[12px] font-bold ${bad ? "text-danger" : move === 0 ? "text-ink-faint" : "text-ink-body"}`}>
      {move > 0 ? <ArrowUpRight size={11} /> : move < 0 ? <ArrowDownRight size={11} /> : <Minus size={11} />}
      {d.pct === null ? (isAr ? "جديد" : "new") : `${Math.abs(d.pct)}%`}
    </span>
  );
}

// --- months as bars ------------------------------------------------------------------------------

/** The fewest months worth drawing: below this a new clinic's chart is one bar in an empty box. */
const MIN_MONTHS = 6;

/**
 * A month under its bar, the year beneath it only where the year starts or changes. The year was
 * glued to every name, and twelve of "ديسمبر 26" ran into each other.
 */
function MonthTick({ x = 0, y = 0, payload, index = 0, labels }: { x?: number; y?: number; payload?: { value?: string }; index?: number; labels: string[] }) {
  const [name, year] = String(payload?.value ?? "").split(" ");
  const before = index > 0 ? labels[index - 1].split(" ")[1] : undefined;
  return (
    <text x={x} y={y + 10} textAnchor="middle" fontSize={TICK.fontSize} fontWeight={TICK.fontWeight} fill={TICK.fill}>
      <tspan x={x}>{name}</tspan>
      {year && year !== before && <tspan x={x} dy={13}>{year}</tspan>}
    </text>
  );
}

/** In a right-to-left line a bare "-73.0%" puts its minus at the far end; isolated, it stays put. */
const ltrIfNegative = (text: string, n: number) => (n < 0 ? text.replace(/^-[\d,.]+%?/, (m) => ltr(m)) : text);

export function MonthBars({
  data,
  isAr,
  fmtValue = (n) => `${fmt(n)} ${isAr ? "ج.م" : "EGP"}`,
  height = 220,
  markMax = true,
  name,
}: {
  data: { label: string; value: number }[];
  isAr: boolean;
  fmtValue?: (n: number) => string;
  height?: number;
  markMax?: boolean;
  name?: string;
}) {
  const max = Math.max(0, ...data.map((d) => d.value));
  const reach = Math.max(0, ...data.map((d) => Math.abs(d.value)));
  if (reach === 0) return <p className="py-8 text-center text-[12.5px] font-medium text-ink-faint">—</p>;
  // The months before the first figure are the months before the clinic started here.
  const first = data.findIndex((d) => d.value !== 0);
  const rows = data.slice(Math.max(0, Math.min(first, data.length - MIN_MONTHS)));
  const phoneRows = data.slice(first);
  // A top shared by most of the months is not a top: 100%, 100%, 100% marks nothing.
  const tops = data.filter((d) => d.value === max).length;
  const colour = (v: number) => (v < 0 ? BAD : markMax && v === max && tops <= 2 ? MARK : INK);
  const labels = rows.map((d) => d.label);
  return (
    <>
      {/* Phones: a line per month, newest first, with its figure written beside it. Twelve names do
          not fit across 300px, and a bar there had to be tapped to be read. */}
      <ul className="flex flex-col gap-2 md:hidden">
        {[...phoneRows].reverse().map((d) => (
          <li key={d.label} className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-2.5">
            <span className="text-[12px] font-bold text-ink">{d.label}</span>
            <span className="h-2.5 overflow-hidden rounded bg-surface-muted">
              <span className="block h-full rounded" style={{ width: `${(Math.abs(d.value) / reach) * 100}%`, background: colour(d.value) }} />
            </span>
            <span className={`text-end font-figure text-[12px] font-bold ${d.value < 0 ? "text-danger" : d.value === 0 ? "text-ink-faint" : "text-ink"}`}>{ltrIfNegative(fmtValue(d.value), d.value)}</span>
          </li>
        ))}
      </ul>
      <div className="max-md:hidden">
        <ResponsiveContainer width="100%" height={height}>
          {/* The axis sits on the right in Arabic, so the margin that tucks it in has to move with it:
              on the left it pushed the newest month off the edge. */}
          <BarChart data={rows} margin={{ top: 6, right: isAr ? -12 : 6, bottom: 0, left: isAr ? 6 : -12 }}>
            <CartesianGrid stroke={GRID} strokeDasharray="0" vertical={false} />
            <XAxis dataKey="label" tick={<MonthTick labels={labels} />} height={34} tickLine={false} axisLine={false} interval={0} reversed={isAr} />
            <YAxis tick={TICK_NUM} tickLine={false} axisLine={false} width={54} orientation={isAr ? "right" : "left"} tickFormatter={(v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} />
            <Tooltip cursor={{ fill: GRID, opacity: 0.4 }} content={(props) => <ReportTip {...props} isAr={isAr} fmt={fmtValue} />} />
            <Bar dataKey="value" name={name || (isAr ? "القيمة" : "Value")} radius={[4, 4, 0, 0]} maxBarSize={44} isAnimationActive={false}>
              {rows.map((d, i) => (
                <Cell key={i} fill={colour(d.value)} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </>
  );
}

// --- when: a weekday × hour grid -----------------------------------------------------------------

const days7 = [0, 1, 2, 3, 4, 5, 6];

export function HeatGrid({
  cells,
  isAr,
  fmtValue = fmt,
  unit,
  numbers = false,
}: {
  cells: { weekday: number; hour: number; value: number; count: number }[];
  isAr: boolean;
  fmtValue?: (n: number) => string;
  unit?: string;
  /** Write the figure in the square. For counts; money does not fit and is read by tapping. */
  numbers?: boolean;
}) {
  const [picked, setPicked] = useState<{ d: number; h: number } | null>(null);
  const grid = useMemo(() => {
    const m = new Map<string, number>();
    let max = 0;
    let from = 24;
    let to = -1;
    for (const c of cells) {
      if (c.hour < 0) continue;
      const k = `${c.weekday}:${c.hour}`;
      const v = (m.get(k) || 0) + c.value;
      m.set(k, v);
      if (v > max) max = v;
      if (v > 0) { from = Math.min(from, c.hour); to = Math.max(to, c.hour); }
    }
    return { m, max, from, to };
  }, [cells]);
  if (grid.max === 0) return <p className="py-8 text-center text-[12.5px] font-medium text-ink-faint">—</p>;

  // Only the hours something happened in: a clinic open 4–10 was reading eight empty columns.
  const hourList = Array.from({ length: grid.to - grid.from + 1 }, (_, i) => grid.from + i);
  // One payment saved at 3 in the morning stretched a phone's grid to nineteen rows, most of them bare.
  const phoneHours = hourList.length > 12 ? hourList.filter((h) => days7.some((d) => (grid.m.get(`${d}:${h}`) || 0) > 0)) : hourList;
  const days = isAr ? WEEKDAYS_AR : WEEKDAYS_EN;
  const shortDays = isAr ? WEEKDAYS_AR_SHORT : WEEKDAYS_EN;
  const rowTotals = Array.from({ length: 7 }, (_, d) => cells.filter((c) => c.weekday === d).reduce((s, c) => s + c.value, 0));
  const best = Math.max(...rowTotals);
  const withUnit = (v: number) => `${fmtValue(v)}${unit ? ` ${unit}` : ""}`;

  const square = (d: number, h: number) => {
    const v = grid.m.get(`${d}:${h}`) || 0;
    const t = v / grid.max;
    const top = v === grid.max;
    const on = picked?.d === d && picked.h === h;
    const what = `${days[d]} ${hourLabel(h, isAr)} · ${withUnit(v)}`;
    return (
      <button
        type="button"
        title={what}
        aria-label={what}
        onClick={() => setPicked(on ? null : { d, h })}
        className={`grid h-7 w-full place-items-center rounded-[5px] font-figure text-[11px] font-bold max-md:h-8 ${on ? "ring-2 ring-ink ring-offset-1" : ""}`}
        style={{
          background: v === 0 ? "var(--surface-muted)" : top ? MARK : `rgba(17, 19, 24, ${(0.15 + t * 0.8).toFixed(2)})`,
          color: top || t < 0.4 ? INK : "#fff",
        }}
      >
        {numbers && v > 0 ? fmtValue(v) : ""}
      </button>
    );
  };

  return (
    <div>
      {/* Phones: days across, hours down. Laid the other way the day names scrolled off the side. */}
      <table className="w-full table-fixed border-collapse md:hidden">
        <thead>
          <tr>
            <th className="w-10" />
            {shortDays.map((day) => <th key={day} className="whitespace-nowrap pb-1.5 text-center text-[10px] font-bold tracking-tight text-ink">{day}</th>)}
          </tr>
        </thead>
        <tbody>
          {phoneHours.map((h) => (
            <tr key={h}>
              <th className="whitespace-nowrap pe-1 text-start font-figure text-[11.5px] font-semibold text-ink-muted">{hourLabel(h, isAr)}</th>
              {days.map((day, d) => <td key={day} className="p-[2px]">{square(d, h)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>

      <div className="overflow-x-auto max-md:hidden">
        <table className="w-full table-fixed border-collapse" style={{ minWidth: `${hourList.length * 34 + 170}px` }}>
          <thead>
            <tr>
              <th className="sticky start-0 z-[1] w-20 bg-surface" />
              {hourList.map((h) => <th key={h} className="whitespace-nowrap pb-1.5 text-center font-figure text-[11px] font-semibold text-ink-muted">{hourLabel(h, isAr)}</th>)}
              <th className="w-[5.5rem] whitespace-nowrap pb-1.5 text-end text-[11px] font-bold text-ink-muted">{isAr ? "إجمالي اليوم" : "Day total"}</th>
            </tr>
          </thead>
          <tbody>
            {days.map((day, d) => (
              <tr key={day}>
                <th className="sticky start-0 z-[1] bg-surface pe-2 text-start text-[12px] font-bold text-ink">{day}</th>
                {hourList.map((h) => <td key={h} className="p-[2px]">{square(d, h)}</td>)}
                <td className={`whitespace-nowrap ps-2 text-end font-figure text-[12px] ${rowTotals[d] === best && best > 0 ? "font-bold text-ink" : "text-ink-muted"}`}>{fmtValue(rowTotals[d])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[11.5px] font-semibold text-ink-muted">
        <span className="inline-flex items-center gap-1.5">
          {isAr ? "أقل" : "Less"}
          {[0.25, 0.5, 0.75, 0.95].map((o) => <span key={o} className="size-3.5 rounded-[3px]" style={{ background: `rgba(17, 19, 24, ${o})` }} />)}
          {isAr ? "أكتر" : "More"}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-3.5 rounded-[3px]" style={{ background: MARK }} />
          {isAr ? "أعلى ساعة" : "The busiest"}
        </span>
        <span className={picked ? "font-bold text-ink" : ""} aria-live="polite">
          {picked
            ? `${days[picked.d]} ${hourLabel(picked.h, isAr)}: ${withUnit(grid.m.get(`${picked.d}:${picked.h}`) || 0)}`
            : isAr ? "اضغط أي مربع تشوف رقمه." : "Tap a square to see its figure."}
        </span>
      </div>
    </div>
  );
}

// --- the quiet sentence under a section ----------------------------------------------------------

export function Note({ children }: { children: ReactNode }) {
  return <p className="mt-2 px-1 text-[12px] font-medium leading-relaxed text-ink-muted">{children}</p>;
}

/** A section heading in the reports' small-caps style. */
export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3 px-1">
      <h3 className="font-display text-[11px] font-black uppercase tracking-[0.18em] text-ink-muted">{children}</h3>
      {aside}
    </div>
  );
}

/** A patient's name that opens their file, used in every table that names one. */
export function PatientLink({ id, name, isAr }: { id: string; name: string; isAr: boolean }) {
  const label = name || (isAr ? "بدون اسم" : "Unnamed");
  if (!id) return <span className="text-[13px] font-bold text-ink">{label}</span>;
  return (
    <a href={`/patients/${id}`} onClick={(e) => e.stopPropagation()} className="text-[13px] font-bold text-ink hover:underline">
      {label}
    </a>
  );
}

/** A phone that dials. */
export function Phone({ value }: { value: string }) {
  if (!value) return <span className="text-ink-faint">—</span>;
  return (
    <a href={`tel:${value}`} dir="ltr" onClick={(e) => e.stopPropagation()} className="font-figure text-[12px] text-ink-muted hover:text-ink">
      {value}
    </a>
  );
}

/** The state a whole report is in before its data has arrived, or when a module is not enabled. */
export function ReportState({ kind, isAr, text }: { kind: "loading" | "locked" | "empty" | "error"; isAr: boolean; text?: string }) {
  const message =
    text ||
    {
      loading: isAr ? "بنحمّل البيانات…" : "Loading…",
      locked: isAr ? "الوحدة دي مش مفعّلة في اشتراك العيادة." : "This module is not enabled on the clinic's plan.",
      empty: isAr ? "مفيش بيانات في الفترة دي." : "Nothing recorded in this period.",
      error: isAr ? "مقدرناش نحمّل البيانات." : "The data could not be loaded.",
    }[kind];
  return (
    <div className={`rounded-2xl border border-dashed border-line bg-surface-subtle px-6 py-12 text-center text-sm font-bold ${kind === "error" ? "text-danger" : "text-ink-muted"}`}>{message}</div>
  );
}
