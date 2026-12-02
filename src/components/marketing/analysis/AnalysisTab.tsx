"use client";

/**
 * The Marketing page's Analysis tab: which sources and ads brought people, how far they got, what
 * they paid and what they cost, read from the nightly summary through the API (the summary sits in
 * a collection no browser may read).
 *
 * Top to bottom: the month and "Updated 03:10 · Refresh now"; five big numbers; the AI advice; four
 * charts; the source → campaign → ad table with each ad's patients; data warnings; the spend typed in
 * by hand. A month with nobody and no spend is one calm line, no charts.
 *
 * Every call sends the clinic on screen and the person's ID token. The branch is the one the app is
 * set to (`scopeBranchId`, "" = the whole clinic), except that a clinic with one branch or none is
 * always the whole clinic (`analysisBranch`). Nothing is asked for until the branch list is read,
 * so a branch-limited person never sees the whole clinic for a moment first.
 */
import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2, RefreshCw } from "lucide-react";
import { auth } from "@/lib/firebase";
import type { Advice } from "@/lib/marketing/advice";
import type { Ladder, Slice } from "@/lib/marketing/analysisTypes";
import type { TreatmentRow } from "@/lib/marketing/patientTreatments";
import { usageDay } from "@/lib/usage";
import { useActiveBranch } from "@/lib/useActiveBranch";
import AdviceCard from "./AdviceCard";
import AnalysisCharts from "./AnalysisCharts";
import BigNumbers from "./BigNumbers";
import DataWarnings from "./DataWarnings";
import ManualSpendCard from "./ManualSpendCard";
import SourceTable from "./SourceTable";
import {
  type RefreshNote,
  analysisBranch,
  analysisText,
  isEmptyMonth,
  momentText,
  monthLabel,
  previousTotals,
  rateMissing,
  refreshButton,
  REFRESH_PROBLEMS,
  shiftMonth,
} from "./text";

/** What `GET /api/marketing/analysis` answers. */
export type AnalysisData = {
  month: string;
  slice: Slice;
  advice: Advice | null;
  advicePaused: string | null;
  builtAt: number | null;
  refreshAvailable: boolean;
  currency: { account: string | null; rate: number | null };
  metaConnected: boolean;
  history: Array<{ month: string; totals: Ladder }>;
};

type Reply = { status: number; json: Record<string, unknown> };

/** One authed call to the analysis API. A signed-out person gets a 401 without a network trip. */
async function api(path: string, send?: { method: "POST" | "PUT"; body: unknown }): Promise<Reply> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) return { status: 401, json: {} };
  const res = await fetch(path, {
    method: send?.method ?? "GET",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    ...(send ? { body: JSON.stringify(send.body) } : {}),
  });
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: res.status, json: json ?? {} };
}

type Loaded = { key: string; data: AnalysisData | null };

export default function AnalysisTab({
  clinicId,
  isAr,
  canEditSpend,
}: {
  clinicId: string;
  isAr: boolean;
  /** Owner or Admin: types the spend and sets the currency rate. */
  canEditSpend: boolean;
}) {
  const t = analysisText(isAr);
  const { branches, scopeBranchId, ready } = useActiveBranch();
  const branch = analysisBranch(branches.length, scopeBranchId);
  const [thisMonth] = useState(() => usageDay().slice(0, 7));
  const [month, setMonth] = useState(thisMonth);
  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const view = `${clinicId}|${month}|${branch}`;
  const key = `${view}|${reloads}`;

  // A refresh note belongs to the month and branch it was given on: another view starts clean.
  const [noteFor, setNoteFor] = useState<{ view: string; note: RefreshNote } | null>(null);
  const refreshNote = noteFor?.view === view ? noteFor.note : null;

  useEffect(() => {
    if (!ready || !clinicId) return;
    let alive = true;
    const qs = new URLSearchParams({ clinicId, month, branch });
    api(`/api/marketing/analysis?${qs}`)
      .then(({ status, json }) => {
        if (alive) setLoaded({ key, data: status === 200 && json.ok === true ? (json as unknown as AnalysisData) : null });
      })
      .catch(() => {
        if (alive) setLoaded({ key, data: null });
      });
    return () => {
      alive = false;
    };
  }, [key, ready, clinicId, month, branch]);

  // While the same month is read again (after Refresh now or a new rate) the old numbers stay up.
  const current = loaded?.key === key ? loaded : null;
  const data = current ? current.data : loaded?.key.startsWith(`${view}|`) ? loaded.data : null;
  const failed = current !== null && current.data === null;

  const runRefresh = async () => {
    // It costs the clinic credits: said, and agreed to, before anything runs.
    if (!window.confirm(t.refreshConfirm)) return;
    const at = view;
    const note = (n: RefreshNote) => setNoteFor({ view: at, note: n });
    setRefreshing(true);
    setNoteFor(null);
    try {
      const { status, json } = await api("/api/marketing/analysis/refresh", { method: "POST", body: { clinicId, month } });
      if (status === 200 && json.ok === true) {
        note(Number(json.credits) > 0 ? "refreshCharged" : "refreshNotCharged");
        setReloads((n) => n + 1);
      } else if (status === 402) note("refreshNoCredits");
      else if (status === 429) {
        note("refreshedToday");
        setReloads((n) => n + 1);
      } else if (status === 403 && json.reason === "clinic_inactive") note("subscriptionEnded");
      else note("refreshFailed");
    } catch {
      note("refreshFailed");
    } finally {
      setRefreshing(false);
    }
  };

  const saveRate = async (rate: number): Promise<boolean> => {
    try {
      const { status, json } = await api("/api/marketing/analysis/settings", { method: "PUT", body: { clinicId, currencyRate: rate } });
      if (status !== 200 || json.ok !== true) return false;
      setReloads((n) => n + 1);
      return true;
    } catch {
      return false;
    }
  };

  const loadTreatments = useCallback(
    async (patientId: string): Promise<TreatmentRow[]> => {
      const { status, json } = await api(`/api/marketing/analysis/patient?${new URLSearchParams({ clinicId, patientId })}`);
      if (status !== 200 || json.ok !== true || !Array.isArray(json.rows)) throw new Error("treatments");
      return json.rows as TreatmentRow[];
    },
    [clinicId],
  );

  const { disabled: refreshDisabled, usedTodayLine: usedToday } = refreshButton({
    refreshAvailable: data ? data.refreshAvailable : null,
    refreshing,
    note: refreshNote,
  });
  const prevIcon = isAr ? <ChevronRight size={16} /> : <ChevronLeft size={16} />;
  const nextIcon = isAr ? <ChevronLeft size={16} /> : <ChevronRight size={16} />;

  return (
    <div className="space-y-6">
      {/* The month, and how fresh it is. */}
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMonth((m) => shiftMonth(m, -1))}
            aria-label={t.prevMonth}
            className="grid size-9 place-items-center rounded-full border border-line bg-surface text-ink-body transition-colors hover:text-ink max-lg:size-10"
          >
            {prevIcon}
          </button>
          <h2 className="min-w-[9.5rem] text-center text-lg font-black tracking-tight text-ink">{monthLabel(month, isAr)}</h2>
          <button
            type="button"
            onClick={() => setMonth((m) => shiftMonth(m, 1))}
            disabled={month >= thisMonth}
            aria-label={t.nextMonth}
            className="grid size-9 place-items-center rounded-full border border-line bg-surface text-ink-body transition-colors hover:text-ink disabled:opacity-30 max-lg:size-10"
          >
            {nextIcon}
          </button>
        </div>

        <div className="flex flex-col items-start gap-1 lg:items-end">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] font-semibold text-ink-muted">
            {data && <span>{data.builtAt ? t.updated(momentText(data.builtAt, isAr)) : t.notBuilt}</span>}
            {data && <span aria-hidden className="text-ink-faint">·</span>}
            {refreshing ? (
              <span className="inline-flex items-center gap-1.5 text-ink-body">
                <Loader2 size={13} className="animate-spin" /> {t.refreshing}
              </span>
            ) : (
              <button
                type="button"
                onClick={runRefresh}
                disabled={refreshDisabled}
                title={usedToday ? t.refreshUsed : undefined}
                aria-describedby={usedToday ? "analysis-refresh-used" : undefined}
                className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 font-black text-ink-body transition-colors hover:text-ink disabled:opacity-40 max-lg:min-h-10"
              >
                <RefreshCw size={13} /> {t.refresh}
                <span className="font-semibold text-ink-muted">· {t.refreshPrice}</span>
              </button>
            )}
          </div>
          {/* Said in words, not only in a tooltip: owners read this on a phone, where nothing hovers. */}
          {usedToday && (
            <p id="analysis-refresh-used" className="text-[11.5px] font-semibold text-ink-muted">
              {t.refreshUsed}
            </p>
          )}
        </div>
      </header>

      {refreshNote && (
        <p className={`text-[12.5px] font-semibold ${REFRESH_PROBLEMS.has(refreshNote) ? "text-danger" : "text-ink-muted"}`}>{t[refreshNote]}</p>
      )}

      {!data ? (
        failed ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-line bg-surface-subtle px-6 py-12 text-center">
            <p className="text-sm font-bold text-danger">{t.loadFailed}</p>
            <button
              type="button"
              onClick={() => setReloads((n) => n + 1)}
              className="rounded-full border border-line bg-surface px-4 py-1.5 text-[12px] font-black text-ink-body hover:text-ink"
            >
              {t.retry}
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-dashed border-line bg-surface-subtle px-6 py-12 text-sm font-bold text-ink-muted">
            <Loader2 size={16} className="animate-spin" /> {t.loading}
          </div>
        )
      ) : (
        <AnalysisBody
          data={data}
          month={month}
          isAr={isAr}
          branchSelected={branch !== ""}
          canEditSpend={canEditSpend}
          saveRate={saveRate}
          loadTreatments={loadTreatments}
        />
      )}
    </div>
  );
}

function AnalysisBody({
  data,
  month,
  isAr,
  branchSelected,
  canEditSpend,
  saveRate,
  loadTreatments,
}: {
  data: AnalysisData;
  month: string;
  isAr: boolean;
  branchSelected: boolean;
  canEditSpend: boolean;
  saveRate: (rate: number) => Promise<boolean>;
  loadTreatments: (patientId: string) => Promise<TreatmentRow[]>;
}) {
  const t = analysisText(isAr);
  const { slice } = data;
  // Until a rate is set, Meta spend is in the ad account's own currency: say so, and never divide
  // pounds of money by dollars of spend.
  const inAccount = rateMissing(data.currency) ? (data.currency.account ?? "").trim() : null;
  const spendUnit = inAccount ?? t.egp;
  const spendSources = slice.sources.map((s) => s.source);
  const spendCard = (
    <ManualSpendCard month={month} isAr={isAr} canEdit={canEditSpend} sources={spendSources} metaConnected={data.metaConnected} />
  );

  if (isEmptyMonth(slice)) {
    return (
      <>
        <div className="rounded-2xl border border-dashed border-line bg-surface-subtle px-6 py-12 text-center text-sm font-bold text-ink-muted">
          {t.empty}
        </div>
        {spendCard}
      </>
    );
  }

  return (
    <>
      <div className="space-y-2">
        <BigNumbers
          totals={slice.totals}
          previous={branchSelected ? null : previousTotals(data.history, month)}
          isAr={isAr}
          spendUnit={spendUnit}
          returnKnown={inAccount === null}
        />
        {branchSelected && <p className="px-1 text-[11.5px] font-medium text-ink-faint">{t.branchCost}</p>}
      </div>
      <AdviceCard advice={data.advice} paused={data.advicePaused} isAr={isAr} />
      <AnalysisCharts
        slice={slice}
        history={data.history}
        month={month}
        isAr={isAr}
        spendUnit={spendUnit}
        spendInAccount={inAccount}
        branchSelected={branchSelected}
      />
      <SourceTable slice={slice} isAr={isAr} spendUnit={spendUnit} returnKnown={inAccount === null} loadTreatments={loadTreatments} />
      <DataWarnings
        slice={slice}
        metaConnected={data.metaConnected}
        currency={data.currency}
        canSetRate={canEditSpend}
        isAr={isAr}
        onSaveRate={saveRate}
      />
      {spendCard}
    </>
  );
}
