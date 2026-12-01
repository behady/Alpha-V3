"use client";

/**
 * The month in five figures — Spent, New people, Paying patients, Money, Return — each with its
 * arrow against the month before when that month has a summary. Only a move the wrong way is red
 * (DeltaFigure's rule); spending more or less is neither, so Spent has no colour at all.
 */
import { DeltaFigure, FigureRow, fmt } from "@/components/reports/reportKit";
import { returnOn } from "@/lib/marketing/analysis";
import type { Ladder } from "@/lib/marketing/analysisTypes";
import { delta } from "@/lib/reports/ledgerStats";
import { analysisText, moneyText, returnText } from "./text";

export default function BigNumbers({
  totals,
  previous,
  isAr,
  spendUnit,
  returnKnown,
}: {
  totals: Ladder;
  /** Last month's totals, or null for no arrows (no summary, or a branch on screen). */
  previous: Ladder | null;
  isAr: boolean;
  /** "EGP", or the ad account's currency while its rate is not set. */
  spendUnit: string;
  /** False while spend is in another currency: money ÷ spend would mix pounds and dollars. */
  returnKnown: boolean;
}) {
  const t = analysisText(isAr);
  const ret = returnKnown ? returnOn(totals.money, totals.spend) : null;
  const prevRet = previous && returnKnown ? returnOn(previous.money, previous.spend) : null;
  const change = (now: number | null, before: number | null | undefined) =>
    previous && now !== null && before !== null && before !== undefined ? delta(before, now) : null;

  return (
    <FigureRow>
      <DeltaFigure
        label={t.spent}
        value={totals.spend ?? 0}
        format={(n) => (totals.spend === null ? "—" : moneyText(n, spendUnit))}
        delta={change(totals.spend, previous?.spend)}
        goodWhen="none"
        isAr={isAr}
        against={t.lastMonth}
      />
      <DeltaFigure label={t.newPeople} value={totals.people} format={fmt} delta={change(totals.people, previous?.people)} isAr={isAr} against={t.lastMonth} />
      <DeltaFigure label={t.payingPatients} value={totals.paid} format={fmt} delta={change(totals.paid, previous?.paid)} isAr={isAr} against={t.lastMonth} />
      <DeltaFigure
        label={t.money}
        value={totals.money}
        format={(n) => moneyText(n, t.egp)}
        delta={change(totals.money, previous?.money)}
        isAr={isAr}
        against={t.lastMonth}
      />
      <DeltaFigure
        label={t.returnLabel}
        value={ret ?? 0}
        format={(n) => (ret === null ? "—" : returnText(n))}
        delta={change(ret, prevRet)}
        isAr={isAr}
        against={t.lastMonth}
      />
    </FigureRow>
  );
}
