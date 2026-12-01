"use client";

/**
 * Four charts in the Reports' language (chartKit.tsx): one ink, the yellow fill on one thing per
 * chart, red only for the costliest ad, no pies.
 *
 *   - The ladder: a straight narrowing bar list — the steps are cumulative (Ruling 13), so each bar
 *     is never longer than the one above it. "Paid" is the step being read.
 *   - Spent and money for the 6 months ending at this one: spend in the grid's grey, money in ink,
 *     this month's money in yellow. Always the whole clinic (that is what the history holds).
 *   - Money by source, the best source marked.
 *   - Cost per paying patient per ad, the costliest in red when there are two or more to compare.
 */
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ANIM, Bars, ChartFrame, GRID, INK, MARK, ReportTip, TICK } from "@/components/reports/chartKit";
import { fmt } from "@/components/reports/reportKit";
import { costPer } from "@/lib/marketing/analysis";
import type { Ladder, Slice } from "@/lib/marketing/analysisTypes";
import { analysisText, lineName, monthLabel, moneyText, shiftMonth, sourceName } from "./text";

const HISTORY_MONTHS = 6;
const MAX_ADS = 10;

export default function AnalysisCharts({
  slice,
  history,
  month,
  isAr,
  spendUnit,
  spendInAccount,
  branchSelected,
}: {
  slice: Slice;
  history: ReadonlyArray<{ month: string; totals: Ladder }>;
  month: string;
  isAr: boolean;
  spendUnit: string;
  /** The ad account's currency while no rate is set; null when spend is in EGP. */
  spendInAccount: string | null;
  branchSelected: boolean;
}) {
  const t = analysisText(isAr);
  const tot = slice.totals;

  // --- the ladder
  const pct = (n: number) => (tot.people > 0 ? Math.round((n / tot.people) * 100) : 0);
  const steps = [
    { label: t.stepPeople, value: tot.people },
    { label: t.stepTalked, value: tot.talkedBack },
    { label: t.stepBooked, value: tot.booked },
    { label: t.stepCame, value: tot.came },
    { label: t.stepPaid, value: tot.paid },
  ];
  const ladderRows = steps.map((s, i) => ({
    label: s.label,
    value: s.value,
    text: i === 0 ? fmt(s.value) : `${fmt(s.value)} · ${pct(s.value)}%`,
    color: i === steps.length - 1 ? MARK : INK,
  }));
  const graded = tot.hot + tot.warm + tot.cold > 0;

  // --- six months
  const byMonth = new Map(history.map((h) => [h.month, h.totals]));
  const sixMonths = Array.from({ length: HISTORY_MONTHS }, (_, i) => shiftMonth(month, i - (HISTORY_MONTHS - 1))).map((m) => {
    const totals = byMonth.get(m);
    return { label: monthLabel(m, isAr, "short"), spend: totals?.spend ?? null, money: totals ? totals.money : null, current: m === month };
  });
  const sixNote = [t.spendMoneyNote, branchSelected ? t.wholeClinic : "", spendInAccount ? t.spendInAccount(spendInAccount) : ""]
    .filter(Boolean)
    .join(" · ");

  // --- money by source
  const sourceRows = slice.sources
    .filter((s) => s.ladder.money > 0)
    .sort((a, b) => b.ladder.money - a.ladder.money)
    .map((s, i) => ({ label: sourceName(s.source, isAr), value: s.ladder.money, text: moneyText(s.ladder.money, t.egp), color: i === 0 ? MARK : INK }));

  // --- cost per paying patient, per ad
  const ads = slice.sources.flatMap((s) => s.campaigns.flatMap((c) => c.ads));
  const costed = ads
    .map((ad) => ({ ad, cost: costPer(ad.ladder.spend, ad.ladder.paid) }))
    .filter((x): x is { ad: (typeof ads)[number]; cost: number } => x.cost !== null)
    .sort((a, b) => b.cost - a.cost);
  const adRows = costed.slice(0, MAX_ADS).map((x, i) => ({
    label: lineName(x.ad.key, x.ad.name, isAr),
    value: x.cost,
    text: moneyText(x.cost, spendUnit),
    warn: i === 0 && costed.length > 1,
  }));
  const spentNobodyPaid = ads.filter((a) => a.ladder.spend !== null && a.ladder.spend > 0 && a.ladder.paid === 0).length;

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <ChartFrame title={t.ladderTitle} note={t.ladderNote}>
        <Bars rows={ladderRows} max={Math.max(1, tot.people)} />
        {graded && <p className="mt-3 font-figure text-[11.5px] font-semibold text-ink-muted">{t.grades(tot.hot, tot.warm, tot.cold)}</p>}
      </ChartFrame>

      <ChartFrame title={t.spendMoneyTitle} note={sixNote}>
        <ResponsiveContainer width="100%" height={220}>
          <BarChart data={sixMonths} margin={{ top: 6, right: 6, bottom: 0, left: -18 }} barGap={3}>
            <CartesianGrid stroke={GRID} strokeDasharray="0" vertical={false} />
            <XAxis dataKey="label" tick={TICK} tickLine={false} axisLine={false} interval={0} reversed={isAr} />
            <YAxis
              tick={TICK}
              tickLine={false}
              axisLine={false}
              width={54}
              orientation={isAr ? "right" : "left"}
              tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))}
            />
            <Tooltip cursor={{ fill: GRID, opacity: 0.4 }} content={(props) => <ReportTip {...props} isAr={isAr} fmt={fmt} />} />
            <Bar dataKey="spend" name={t.spent} fill={GRID} radius={[4, 4, 0, 0]} animationDuration={ANIM} />
            <Bar dataKey="money" name={t.money} radius={[4, 4, 0, 0]} animationDuration={ANIM}>
              {sixMonths.map((m, i) => (
                <Cell key={i} fill={m.current ? MARK : INK} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
        <div className="mt-3 flex flex-wrap gap-4 text-[11px] font-semibold text-ink-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm border border-line" style={{ background: GRID }} />
            {t.spent}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm" style={{ background: INK }} />
            {t.money}
          </span>
        </div>
      </ChartFrame>

      <ChartFrame title={t.moneyBySourceTitle}>
        <Bars rows={sourceRows} />
      </ChartFrame>

      <ChartFrame title={t.costPerAdTitle} note={branchSelected ? t.branchCost : adRows.some((r) => r.warn) ? t.costPerAdNote : undefined}>
        {adRows.length === 0 ? (
          <p className="text-[13px] font-semibold text-ink-muted">{branchSelected ? "—" : t.costPerAdNone}</p>
        ) : (
          <Bars rows={adRows} />
        )}
        {costed.length > MAX_ADS && <p className="mt-3 text-[11.5px] font-semibold text-ink-muted">{t.moreAds(costed.length - MAX_ADS)}</p>}
        {!branchSelected && spentNobodyPaid > 0 && (
          <p className="mt-3 text-[11.5px] font-semibold text-ink-muted">{t.noPayerAds(spentNobodyPaid)}</p>
        )}
      </ChartFrame>
    </div>
  );
}
