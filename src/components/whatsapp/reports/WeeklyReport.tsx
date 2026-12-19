"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Lightbulb, Loader2, RefreshCw } from "lucide-react";
import { useClinic } from "@/context/ClinicContext";
import { useLanguage } from "@/context/LanguageContext";
import type { FollowUpRow, FollowUpState } from "@/lib/whatsappReport/followUp";
import type { InsightItem } from "@/lib/whatsappReport/insights";
import { isMonthReport, listReports, makeItNow, type ReportDoc } from "./reportsApi";

/**
 * WhatsApp → Reports: one saved week (or month) at a time. The numbers are exact (counted, not guessed);
 * the lists and tips are the AI's reading of the chats, each backed by chats you can open.
 */

const chatHref = (id: string) => `/chats?chat=${encodeURIComponent(id)}`;

function weekLabel(r: ReportDoc, isAr: boolean): string {
  if (isMonthReport(r)) return new Date(r.startMs + 12 * 3_600_000).toLocaleDateString(isAr ? "ar-EG" : "en-GB", { month: "long", year: "numeric", timeZone: "Africa/Cairo" });
  const fmt = (ms: number) => new Date(ms).toLocaleDateString(isAr ? "ar-EG" : "en-GB", { day: "numeric", month: "short", timeZone: "Africa/Cairo" });
  return `${fmt(r.startMs)} – ${fmt(r.endMs - 1)}`;
}

function Delta({ now, before, goodUp, isAr, month }: { now: number; before: number | undefined; goodUp: boolean; isAr: boolean; month: boolean }) {
  if (before === undefined) return null;
  const d = now - before;
  if (d === 0) {
    const same = month ? (isAr ? "زي الشهر اللي فات" : "same as last month") : isAr ? "زي الأسبوع اللي فات" : "same as last week";
    return <span className="text-[11px] font-bold text-ink-muted">{same}</span>;
  }
  const good = goodUp ? d > 0 : d < 0;
  const Icon = d > 0 ? ArrowUp : ArrowDown;
  return (
    <span className={`inline-flex items-center gap-0.5 text-[11px] font-black ${good ? "text-emerald-700" : "text-rose-700"}`}>
      <Icon size={11} />
      {Math.abs(d).toLocaleString(isAr ? "ar-EG" : "en-US")}
    </span>
  );
}

function ItemList({ title, items, isAr, empty }: { title: string; items: InsightItem[]; isAr: boolean; empty: string }) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-4 shadow-sm">
      <h3 className="mb-3 text-sm font-black text-ink">{title}</h3>
      {items.length === 0 ? (
        <p className="text-xs text-ink-muted">{empty}</p>
      ) : (
        <ol className="space-y-3">
          {items.map((it, i) => (
            <li key={`${it.label}-${i}`}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm font-bold text-ink" dir="auto">{it.label}</span>
                <span className="shrink-0 rounded-full bg-surface-subtle px-2 py-0.5 text-[11px] font-black text-ink-body">
                  {it.count.toLocaleString(isAr ? "ar-EG" : "en-US")} {isAr ? "محادثة" : it.count === 1 ? "chat" : "chats"}
                </span>
              </div>
              {it.quotes.length > 0 && (
                <ul className="mt-1.5 space-y-1">
                  {it.quotes.map((q, j) => (
                    <li key={j}>
                      <Link href={chatHref(q.chatId)} className="block border-s-2 border-line ps-2 text-xs text-ink-muted hover:border-ink hover:text-ink" dir="auto">
                        «{q.quote}»
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

const STATE_LABEL: Record<FollowUpState, { ar: string; en: string; cls: string }> = {
  came: { ar: "جه", en: "Came", cls: "bg-emerald-50 text-emerald-800" },
  coming: { ar: "لسه جاي", en: "Still coming", cls: "bg-sky-50 text-sky-800" },
  missed: { ar: "مجاش", en: "Didn't come", cls: "bg-rose-50 text-rose-800" },
  cancelled: { ar: "لغى", en: "Cancelled", cls: "bg-surface-subtle text-ink-body" },
  unknown: { ar: "مفيش ميعاد", en: "No visit", cls: "bg-surface-subtle text-ink-muted" },
};

function BookedPeople({ rows, isAr, num, money, refreshedAtMs }: { rows: FollowUpRow[]; isAr: boolean; num: (n: number) => string; money: (n: number) => string; refreshedAtMs: number }) {
  const day = (d: string) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString(isAr ? "ar-EG" : "en-GB", { weekday: "short", day: "numeric", month: "short" }) : "—");
  const refreshed = new Date(refreshedAtMs).toLocaleDateString(isAr ? "ar-EG" : "en-GB", { day: "numeric", month: "short", timeZone: "Africa/Cairo" });
  return (
    <section className="rounded-2xl border border-line bg-surface p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-black text-ink">{isAr ? "اللي حجزوا من الواتساب" : "Booked from WhatsApp"}</h3>
        <span className="text-[11px] text-ink-muted">{isAr ? `اتحدّث ${refreshed}` : `Updated ${refreshed}`}</span>
      </div>
      <ul className="divide-y divide-line">
        {rows.map((r, i) => {
          const st = STATE_LABEL[r.state];
          return (
            <li key={r.patientId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
              <Link href={`/patients/${encodeURIComponent(r.patientId)}`} className="min-w-0 flex-1 truncate text-sm font-bold text-ink hover:underline" dir="auto">
                {r.name || (isAr ? `مريض ${num(i + 1)}` : `Patient ${i + 1}`)}
              </Link>
              <span className="text-xs text-ink-muted">{day(r.visitDate)}</span>
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${st.cls}`}>{isAr ? st.ar : st.en}</span>
              <span className="w-20 whitespace-nowrap text-end text-sm font-black text-ink">{r.paid ? money(r.paid) : "—"}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default function WeeklyReport() {
  const { clinicId } = useClinic();
  const { language } = useLanguage();
  const isAr = language === "ar";
  const num = (n: number) => n.toLocaleString(isAr ? "ar-EG" : "en-US");
  const money = (n: number) => `${num(Math.round(n))} ${isAr ? "ج" : "EGP"}`;

  const [reports, setReports] = useState<ReportDoc[] | null>(null);
  const [weekId, setWeekId] = useState<string>("");
  const [period, setPeriod] = useState<"week" | "month">("week");
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [showUnanswered, setShowUnanswered] = useState(false);

  const apply = useCallback((list: ReportDoc[] | null, want?: { period?: "week" | "month"; id?: string }) => {
    if (!list) {
      setReports([]);
      setLoadError(true);
      return;
    }
    setReports(list);
    setLoadError(false);
    const fromUrl = new URLSearchParams(window.location.search).get("week") || "";
    const wanted = want?.id || (want ? "" : fromUrl);
    const kind = want?.period || (wanted.startsWith("month-") ? "month" : "week");
    const shown = list.filter((r) => isMonthReport(r) === (kind === "month"));
    setPeriod(kind);
    setWeekId(shown.some((r) => r.weekId === wanted) ? wanted : shown[0]?.weekId || "");
  }, []);
  const load = useCallback(async (want?: { period?: "week" | "month"; id?: string }) => apply(await listReports().catch(() => null), want), [apply]);

  // The page mounts this with key={clinicId}, so a clinic switch starts from a fresh `null`.
  useEffect(() => {
    if (!clinicId) return;
    let live = true;
    listReports()
      .catch(() => null)
      .then((list) => {
        if (live) apply(list);
      });
    return () => {
      live = false;
    };
  }, [clinicId, apply]);

  const isMonth = period === "month";
  const shown = useMemo(() => (reports || []).filter((r) => isMonthReport(r) === isMonth), [reports, isMonth]);
  const report = useMemo(() => shown.find((r) => r.weekId === weekId) ?? null, [shown, weekId]);

  function switchTo(p: "week" | "month") {
    if (p === period) return;
    setPeriod(p);
    setShowUnanswered(false);
    setNotice("");
    setWeekId((reports || []).find((r) => isMonthReport(r) === (p === "month"))?.weekId || "");
  }

  async function onMakeItNow() {
    if (!clinicId || busy) return;
    setBusy(true);
    setNotice("");
    const r = await makeItNow(clinicId, period);
    setBusy(false);
    if (!r.ok) {
      setNotice(r.error || (isAr ? "معرفناش نعمل التقرير دلوقتي. جرّب تاني." : "Couldn't build the report. Try again."));
      return;
    }
    setNotice(isMonth ? (isAr ? "اتعمل تقرير الشهر لحد دلوقتي." : "This month so far is ready.") : isAr ? "اتعمل تقرير الأسبوع لحد دلوقتي." : "This week so far is ready.");
    await load({ period });
  }

  const toolbar = (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <div className="inline-flex rounded-xl border border-line bg-surface p-0.5" role="tablist" aria-label={isAr ? "أسبوعي أو شهري" : "Weekly or monthly"}>
        {(["week", "month"] as const).map((p) => (
          <button
            key={p}
            type="button"
            role="tab"
            aria-selected={period === p}
            onClick={() => switchTo(p)}
            className={`rounded-lg px-3 py-1.5 text-xs font-black ${period === p ? "bg-ink-slab text-white" : "text-ink-body hover:text-ink"}`}
          >
            {p === "week" ? (isAr ? "أسبوعي" : "Weekly") : isAr ? "شهري" : "Monthly"}
          </button>
        ))}
      </div>
      {shown.length > 0 && (
        <select
          value={weekId}
          onChange={(e) => { setWeekId(e.target.value); setShowUnanswered(false); }}
          className="rounded-xl border border-line bg-surface px-3 py-2 text-sm font-bold text-ink"
          aria-label={isMonth ? (isAr ? "الشهر" : "Month") : isAr ? "الأسبوع" : "Week"}
        >
          {shown.map((r) => (
            <option key={r.weekId} value={r.weekId}>
              {weekLabel(r, isAr)}{r.partial ? (isAr ? " (لحد دلوقتي)" : " (so far)") : ""}
            </option>
          ))}
        </select>
      )}
      <button
        type="button"
        onClick={onMakeItNow}
        disabled={busy}
        className="inline-flex items-center gap-1.5 rounded-xl bg-ink-slab px-3 py-2 text-xs font-black text-white disabled:opacity-40"
      >
        {busy ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
        {isAr ? "اعمله دلوقتي" : "Make it now"}
      </button>
      {busy && <span className="text-xs text-ink-muted">{isAr ? "بنقرا المحادثات… ممكن ياخد دقيقة." : "Reading the chats… this can take a minute."}</span>}
      {notice && !busy && <span className="text-xs font-bold text-ink-body" dir="auto">{notice}</span>}
    </div>
  );

  if (reports === null) {
    return <div className="flex justify-center py-16"><Loader2 className="animate-spin text-ink-muted" /></div>;
  }

  if (!report) {
    return (
      <div>
        {toolbar}
        <p className="rounded-2xl border border-dashed border-line bg-surface p-6 text-center text-sm text-ink-muted">
          {loadError
            ? isAr ? "معرفناش نفتح التقارير. اعمل تحديث للصفحة." : "Couldn't open the reports. Refresh the page."
            : isMonth
              ? isAr
                ? "تقرير الشهر بيتعمل صباح يوم ١ من كل شهر. دوس «اعمله دلوقتي» تشوف الشهر ده لحد دلوقتي."
                : "The monthly report is built on the morning of the 1st. Press “Make it now” to see this month so far."
              : isAr
                ? "أول تقرير بيتعمل صباح السبت. دوس «اعمله دلوقتي» تشوف الأسبوع ده لحد دلوقتي."
                : "The first report is built Saturday morning. Press “Make it now” to see this week so far."}
        </p>
      </div>
    );
  }

  const c = report.counts!;
  const p = report.prev ?? undefined;
  const cards: Array<{ key: string; label: string; value: number; before?: number; goodUp: boolean; onClick?: () => void }> = [
    { key: "chats", label: isAr ? "المحادثات" : "Chats", value: c.chats, before: p?.chats, goodUp: true },
    { key: "booked", label: isAr ? "اتحجز" : "Booked", value: c.booked, before: p?.booked, goodUp: true },
    { key: "answered", label: isAr ? "اترد عليها" : "Answered", value: c.answered, before: p?.answered, goodUp: true },
    { key: "notAnswered", label: isAr ? "من غير رد" : "Not answered", value: c.notAnswered, before: p?.notAnswered, goodUp: false, onClick: c.notAnswered ? () => setShowUnanswered((v) => !v) : undefined },
  ];
  const ins = report.insights;
  const nothingClear = isMonth ? (isAr ? "مفيش حاجة واضحة الشهر ده." : "Nothing clear this month.") : isAr ? "مفيش حاجة واضحة الأسبوع ده." : "Nothing clear this week.";
  const fu = report.followUp ?? null;
  const adFollowUp = (key: string) => (Array.isArray(fu?.byAd) ? fu.byAd.find((a) => a.key === key) : undefined);

  return (
    <div className="space-y-4">
      {toolbar}

      {(report.partial || report.status === "numbers_only") && (
        <div className="flex flex-wrap gap-2">
          {report.partial && <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-black text-amber-800">{isMonth ? (isAr ? "لحد دلوقتي — تقرير الشهر الكامل بيتعمل يوم ١" : "So far — the full month is built on the 1st") : isAr ? "لحد دلوقتي — التقرير الكامل بيتعمل السبت" : "So far — the full week is built on Saturday"}</span>}
          {report.status === "numbers_only" && <span className="rounded-full bg-surface-subtle px-3 py-1 text-xs font-black text-ink-body">{isAr ? "جزء الذكاء الاصطناعي مش جاهز — الأرقام مظبوطة" : "The AI part isn't ready — the numbers are exact"}</span>}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map((k) => {
          const body = (
            <>
              <p className="text-xs font-black text-ink-muted">{k.label}</p>
              <p className="mt-1 text-2xl font-black text-ink">{num(k.value)}</p>
              <Delta now={k.value} before={k.before} goodUp={k.goodUp} isAr={isAr} month={isMonth} />
            </>
          );
          return k.onClick ? (
            <button key={k.key} type="button" onClick={k.onClick} className={`rounded-2xl border bg-surface p-4 text-start shadow-sm ${showUnanswered ? "border-ink" : "border-line hover:border-ink"}`}>
              {body}
              <p className="mt-1 text-[11px] font-bold text-ink-body underline">{isAr ? "وريني مين" : "Show who"}</p>
            </button>
          ) : (
            <div key={k.key} className="rounded-2xl border border-line bg-surface p-4 shadow-sm">{body}</div>
          );
        })}
      </div>

      {fu && c.booked > 0 && (
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-2xl border border-line bg-surface p-4 shadow-sm">
            <p className="text-xs font-black text-ink-muted">{isAr ? "جم العيادة" : "Came in"}</p>
            <p className="mt-1 text-2xl font-black text-ink">{num(fu.came)} <span className="text-sm font-bold text-ink-muted">{isAr ? `من ${num(c.booked)}` : `of ${c.booked}`}</span></p>
          </div>
          <div className="rounded-2xl border border-line bg-surface p-4 shadow-sm">
            <p className="text-xs font-black text-ink-muted">{isAr ? "اتحصّل منهم" : "Collected from them"}</p>
            <p className="mt-1 text-2xl font-black text-ink">{money(fu.paid)}</p>
          </div>
        </div>
      )}

      {showUnanswered && (
        <section className="rounded-2xl border border-line bg-surface p-4 shadow-sm">
          <h3 className="mb-2 text-sm font-black text-ink">{isAr ? "محادثات محدش رد عليها" : "Chats nobody answered"}</h3>
          <div className="flex flex-wrap gap-2">
            {c.notAnsweredIds.map((id, i) => (
              <Link key={id} href={chatHref(id)} className="rounded-lg border border-line px-3 py-1.5 text-xs font-bold text-ink hover:border-ink">
                {isAr ? `افتح المحادثة ${num(i + 1)}` : `Open chat ${i + 1}`}
              </Link>
            ))}
          </div>
          {c.notAnswered > c.notAnsweredIds.length && (
            <p className="mt-2 text-xs text-ink-muted">{isAr ? `بنعرض أول ${num(c.notAnsweredIds.length)} بس.` : `Showing the first ${c.notAnsweredIds.length}.`}</p>
          )}
        </section>
      )}

      {c.campaigns.length > 0 && (
        <section className="rounded-2xl border border-line bg-surface p-4 shadow-sm">
          <h3 className="text-sm font-black text-ink">{isAr ? "الإعلانات" : "Ads"}</h3>
          <p className="mb-3 mt-0.5 text-[11px] text-ink-muted">
            {isAr ? "من غير إعلان = ناس كتبوا على الواتساب لوحدهم، مش من دوسة على إعلان." : "“No ad” = people who wrote on WhatsApp by themselves, not from tapping an ad."}
          </p>
          {/* Phone: one small card per ad, so nothing is squeezed. */}
          <ul className="space-y-2 sm:hidden">
            {c.campaigns.map((row) => {
              const stats: Array<[string, string, boolean?]> = [
                [isAr ? "محادثات" : "Chats", num(row.chats)],
                [isAr ? "حجز" : "Booked", num(row.booked)],
                [isAr ? "نسبة الحجز" : "Rate", row.ratePct === null ? "—" : `${num(row.ratePct)}٪`],
                ...(fu
                  ? ([
                      [isAr ? "جم" : "Came", num(adFollowUp(row.key)?.came ?? 0)],
                      [isAr ? "اتحصّل" : "Collected", adFollowUp(row.key)?.paid ? money(adFollowUp(row.key)!.paid) : "—", true],
                    ] as Array<[string, string, boolean?]>)
                  : []),
              ];
              return (
                <li key={row.key} className="rounded-xl bg-surface-subtle p-3">
                  <p className="text-sm font-bold leading-snug text-ink" dir="auto">{row.key === "__none__" ? (isAr ? "من غير إعلان" : "No ad") : row.label}</p>
                  <dl className="mt-2 grid grid-cols-3 gap-x-2 gap-y-1.5">
                    {stats.map(([label, value, wide]) => (
                      <div key={label} className={wide ? "col-span-2" : ""}>
                        <dt className="text-[10px] font-bold text-ink-muted">{label}</dt>
                        <dd className="whitespace-nowrap text-sm font-black text-ink">{value}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              );
            })}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-ink-muted">
                  <th className="py-1 text-start font-black">{isAr ? "الإعلان" : "Ad"}</th>
                  <th className="py-1 text-end font-black">{isAr ? "محادثات" : "Chats"}</th>
                  <th className="py-1 text-end font-black">{isAr ? "حجز" : "Booked"}</th>
                  <th className="py-1 text-end font-black">{isAr ? "نسبة الحجز" : "Booking rate"}</th>
                  {fu && <th className="py-1 text-end font-black">{isAr ? "جم" : "Came"}</th>}
                  {fu && <th className="py-1 text-end font-black">{isAr ? "اتحصّل" : "Collected"}</th>}
                </tr>
              </thead>
              <tbody>
                {c.campaigns.map((row) => (
                  <tr key={row.key} className="border-t border-line">
                    <td className="py-2 font-bold text-ink" dir="auto">{row.key === "__none__" ? (isAr ? "من غير إعلان" : "No ad") : row.label}</td>
                    <td className="py-2 text-end text-ink-body">{num(row.chats)}</td>
                    <td className="py-2 text-end text-ink-body">{num(row.booked)}</td>
                    <td className="py-2 text-end font-black text-ink">{row.ratePct === null ? "—" : `${num(row.ratePct)}٪`}</td>
                    {fu && <td className="py-2 text-end text-ink-body">{num(adFollowUp(row.key)?.came ?? 0)}</td>}
                    {fu && <td className="whitespace-nowrap py-2 text-end font-black text-ink">{adFollowUp(row.key)?.paid ? money(adFollowUp(row.key)!.paid) : "—"}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {fu && fu.rows.length > 0 && <BookedPeople rows={fu.rows} isAr={isAr} num={num} money={money} refreshedAtMs={fu.refreshedAtMs} />}

      {ins && (
        <>
          <div className="grid gap-4 lg:grid-cols-3">
            <ItemList title={isAr ? "أكتر خدمات اتسأل عنها" : "Most asked-about services"} items={ins.services} isAr={isAr} empty={nothingClear} />
            <ItemList title={isAr ? "أكتر حاجات قلقاهم" : "Top worries"} items={ins.worries} isAr={isAr} empty={nothingClear} />
            <ItemList title={isAr ? "إيه اللي خلاهم يمشوا" : "What turned people away"} items={ins.turnOffs} isAr={isAr} empty={nothingClear} />
          </div>
          {ins.tips.length > 0 && (
            <section className="rounded-2xl border border-line bg-surface p-4 shadow-sm">
              <h3 className="mb-3 inline-flex items-center gap-1.5 text-sm font-black text-ink">
                <Lightbulb size={15} />
                {isMonth ? (isAr ? "نصايح الشهر" : "This month's tips") : isAr ? "نصايح الأسبوع" : "This week's tips"}
              </h3>
              <ul className="space-y-2">
                {ins.tips.map((t, i) => (
                  <li key={i} className="rounded-xl bg-surface-subtle p-3">
                    <p className="text-sm font-bold text-ink" dir="auto">{t.text}</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {t.chatIds.slice(0, 5).map((id, j) => (
                        <Link key={id} href={chatHref(id)} className="text-[11px] font-bold text-ink-body underline hover:text-ink">
                          {isAr ? `محادثة ${num(j + 1)}` : `chat ${j + 1}`}
                        </Link>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      <p className="text-[11px] text-ink-muted">
        {isAr
          ? `الأرقام محسوبة من المحادثات نفسها. الذكاء الاصطناعي قرا ${num(report.chatsRead ?? 0)} محادثة، وكل كلام منقول هنا موجود فعلاً في المحادثة.`
          : `The numbers are counted from the chats themselves. The AI read ${report.chatsRead ?? 0} chats, and every quote here is really in its chat.`}
      </p>
    </div>
  );
}
