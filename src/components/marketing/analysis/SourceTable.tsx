"use client";

/**
 * The month's people, source → campaign → ad, with the ladder in columns. A tap opens the level
 * below; an opened ad shows the patients it brought (AdPatients). Under it, the people who were
 * already patients on their own line — never added to the total — and the total.
 *
 * PC (lg and up): one table, the levels indented. Phone: the same rows as cards, so the money is
 * never pushed off the side of the screen.
 */
import { Fragment, useState } from "react";
import { ChevronDown } from "lucide-react";
import { fmt } from "@/components/reports/reportKit";
import { costPer, returnOn } from "@/lib/marketing/analysis";
import type { AdLine, Ladder, Slice } from "@/lib/marketing/analysisTypes";
import type { TreatmentRow } from "@/lib/marketing/patientTreatments";
import AdPatients from "./AdPatients";
import { analysisText, lineName, moneyText, returnText, sourceName } from "./text";

type Row = {
  id: string;
  level: 0 | 1 | 2;
  name: string;
  ladder: Ladder;
  expandable: boolean;
  ad?: AdLine;
};

type Cell = { key: string; label: string; value: string; bad?: boolean };

export default function SourceTable({
  slice,
  isAr,
  spendUnit,
  returnKnown,
  loadTreatments,
}: {
  slice: Slice;
  isAr: boolean;
  spendUnit: string;
  returnKnown: boolean;
  loadTreatments: (patientId: string) => Promise<TreatmentRow[]>;
}) {
  const t = analysisText(isAr);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Only what is open is listed: a closed source hides its campaigns, a closed campaign its ads.
  const rows: Row[] = [];
  for (const s of slice.sources) {
    const sid = `s|${s.source}`;
    rows.push({ id: sid, level: 0, name: sourceName(s.source, isAr), ladder: s.ladder, expandable: s.campaigns.length > 0 });
    if (!open.has(sid)) continue;
    for (const c of s.campaigns) {
      const cid = `${sid}|c|${c.key}`;
      rows.push({ id: cid, level: 1, name: lineName(c.key, c.name, isAr), ladder: c.ladder, expandable: c.ads.length > 0 });
      if (!open.has(cid)) continue;
      for (const a of c.ads) {
        rows.push({ id: `${cid}|a|${a.key}`, level: 2, name: lineName(a.key, a.name, isAr), ladder: a.ladder, expandable: true, ad: a });
      }
    }
  }
  const showReturning = slice.returning.people > 0;

  /** The numbers of one line, in column order. */
  const cells = (l: Ladder): Cell[] => {
    const perPaying = costPer(l.spend, l.paid);
    return [
      { key: "people", label: t.colPeople, value: fmt(l.people) },
      { key: "talked", label: t.stepTalked, value: fmt(l.talkedBack) },
      { key: "booked", label: t.stepBooked, value: fmt(l.booked) },
      { key: "came", label: t.stepCame, value: fmt(l.came) },
      { key: "paid", label: t.stepPaid, value: fmt(l.paid) },
      { key: "money", label: t.money, value: moneyText(l.money, t.egp) },
      { key: "spent", label: t.spent, value: moneyText(l.spend, spendUnit) },
      { key: "perPaying", label: t.colPerPaying, value: moneyText(perPaying, spendUnit) },
      { key: "return", label: t.returnLabel, value: returnText(returnKnown ? returnOn(l.money, l.spend) : null) },
    ];
  };
  const headers = cells(slice.totals);

  const chevron = (row: Row) =>
    row.expandable ? (
      <ChevronDown size={14} className={`shrink-0 text-ink-muted transition-transform ${open.has(row.id) ? "" : "ltr:-rotate-90 rtl:rotate-90"}`} />
    ) : (
      <span className="w-3.5 shrink-0" />
    );
  const nameClass = (row: Row) =>
    row.level === 0 ? "text-[13px] font-black text-ink" : row.level === 1 ? "text-[12.5px] font-bold text-ink" : "text-[12.5px] font-semibold text-ink-body";

  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-surface">
      <div className="px-5 pb-3 pt-4">
        <h3 className="text-sm font-black tracking-tight text-ink">{t.tableTitle}</h3>
        <p className="mt-0.5 text-[11px] font-semibold text-ink-muted">{t.tableNote}</p>
      </div>

      {/* PC */}
      <div className="hidden overflow-x-auto lg:block">
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-y border-line bg-surface-subtle">
              <th className="px-3 py-2.5 text-start text-[10.5px] font-black uppercase tracking-wider text-ink-muted">{t.colSource}</th>
              {headers.map((c) => (
                <th key={c.key} className="whitespace-nowrap px-3 py-2.5 text-end text-[10.5px] font-black uppercase tracking-wider text-ink-muted">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Fragment key={row.id}>
                <tr className={`border-b border-line ${open.has(row.id) ? "bg-surface-subtle" : ""}`}>
                  <td className="py-2.5 pe-3" style={{ paddingInlineStart: 12 + row.level * 22 }}>
                    <button
                      type="button"
                      onClick={row.expandable ? () => toggle(row.id) : undefined}
                      disabled={!row.expandable}
                      aria-expanded={row.expandable ? open.has(row.id) : undefined}
                      className="flex w-full items-center gap-1.5 text-start disabled:cursor-default"
                    >
                      {chevron(row)}
                      <span dir="auto" className={`min-w-0 break-words ${nameClass(row)}`}>{row.name}</span>
                    </button>
                  </td>
                  {cells(row.ladder).map((c) => (
                    <td key={c.key} className="whitespace-nowrap px-3 py-2.5 text-end font-figure text-[12.5px] text-ink-body">
                      {c.value}
                    </td>
                  ))}
                </tr>
                {row.ad && open.has(row.id) && (
                  <tr className="border-b border-line bg-surface-subtle/60">
                    <td colSpan={headers.length + 1} className="p-0">
                      <AdPatients patients={row.ad.patients} isAr={isAr} loadTreatments={loadTreatments} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            {showReturning && (
              <tr className="border-b border-line">
                <td className="py-2.5 pe-3 ps-3">
                  <span className="flex items-center gap-1.5">
                    <span className="w-3.5 shrink-0" />
                    <span>
                      <span className="block text-[12.5px] font-bold text-ink-muted">{t.returning}</span>
                      <span className="block text-[11px] font-medium text-ink-faint">{t.returningNote}</span>
                    </span>
                  </span>
                </td>
                {cells(slice.returning).map((c) => (
                  <td key={c.key} className="whitespace-nowrap px-3 py-2.5 text-end font-figure text-[12.5px] text-ink-muted">
                    {c.value}
                  </td>
                ))}
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-line bg-surface-subtle">
              <td className="px-3 py-2.5 text-[11px] font-black uppercase tracking-wider text-ink-muted">{t.total}</td>
              {cells(slice.totals).map((c) => (
                <td key={c.key} className="whitespace-nowrap px-3 py-2.5 text-end font-figure text-[12.5px] font-bold text-ink">
                  {c.value}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Phone */}
      <ul className="divide-y divide-line border-t border-line lg:hidden">
        {rows.map((row) => (
          <li key={row.id} className={open.has(row.id) ? "bg-surface-subtle" : ""}>
            {/* A div, not a button: a card holds lists, which a button may not. */}
            <div
              role={row.expandable ? "button" : undefined}
              tabIndex={row.expandable ? 0 : undefined}
              aria-expanded={row.expandable ? open.has(row.id) : undefined}
              onClick={row.expandable ? () => toggle(row.id) : undefined}
              onKeyDown={
                row.expandable
                  ? (e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        toggle(row.id);
                      }
                    }
                  : undefined
              }
              className={`py-3 pe-4 ${row.expandable ? "cursor-pointer active:bg-surface-subtle" : ""}`}
              style={{ paddingInlineStart: 16 + row.level * 16 }}
            >
              <LineCard name={row.name} nameClass={nameClass(row)} cells={cells(row.ladder)} lead={chevron(row)} />
            </div>
            {row.ad && open.has(row.id) && (
              <div className="border-t border-line">
                <AdPatients patients={row.ad.patients} isAr={isAr} loadTreatments={loadTreatments} />
              </div>
            )}
          </li>
        ))}
        {showReturning && (
          <li className="px-4 py-3">
            <LineCard name={t.returning} note={t.returningNote} nameClass="text-[12.5px] font-bold text-ink-muted" cells={cells(slice.returning)} />
          </li>
        )}
        <li className="bg-surface-subtle px-4 py-3">
          <LineCard name={t.total} nameClass="text-[11px] font-black uppercase tracking-wider text-ink-muted" cells={cells(slice.totals)} />
        </li>
      </ul>
    </section>
  );
}

/** One line as a card: the name and its money, then the ladder, then what it cost. */
function LineCard({
  name,
  note,
  nameClass,
  cells,
  lead,
}: {
  name: string;
  note?: string;
  nameClass: string;
  cells: Cell[];
  lead?: React.ReactNode;
}) {
  const by = new Map(cells.map((c) => [c.key, c]));
  const ladder = ["people", "talked", "booked", "came", "paid"].map((k) => by.get(k)!);
  const cost = ["spent", "perPaying", "return"].map((k) => by.get(k)!);
  const money = by.get("money")!;
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <span className="flex min-w-0 items-center gap-1.5">
          {lead}
          <span className="min-w-0">
            <span dir="auto" className={`block break-words ${nameClass}`}>{name}</span>
            {note && <span className="block text-[11px] font-medium text-ink-faint">{note}</span>}
          </span>
        </span>
        <span className="shrink-0 font-figure text-[13px] font-bold text-ink">{money.value}</span>
      </div>
      <dl className="mt-2 grid grid-cols-5 gap-1.5">
        {ladder.map((c) => (
          <div key={c.key} className="min-w-0">
            <dt className="break-words text-[10.5px] font-semibold leading-tight text-ink-muted">{c.label}</dt>
            <dd className="font-figure text-[12.5px] font-bold text-ink-body">{c.value}</dd>
          </div>
        ))}
      </dl>
      <dl className="mt-1.5 grid grid-cols-3 gap-1.5">
        {cost.map((c) => (
          <div key={c.key} className="min-w-0">
            <dt className="break-words text-[10.5px] font-semibold leading-tight text-ink-muted">{c.label}</dt>
            <dd className="break-words font-figure text-[12px] text-ink-body">{c.value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
