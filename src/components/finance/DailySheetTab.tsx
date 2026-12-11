"use client";

/**
 * The Finance page's "Daily sheet" tab: the desk's day as the clinic kept it in Excel — a numbered
 * line per patient with their file (the clinic's own, or the insurer's), how they paid, the day's
 * total, what they paid and what is left — and an Export button that writes the same sheet.
 *
 * The period is the page's (Daily / Monthly / Range), and the rows are the page's, already narrowed
 * to the branch on screen; the figures come from `dailySheet`, so the screen and the file agree.
 *
 * Close the day sits at the top: the Owner's switch and closing time, and — while the switch is
 * on — the day's Close button or its "Day closed" line. With the switch off, nobody but the Owner
 * sees anything of it.
 */

import { signalLater } from "@/lib/historySignalLater";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { onSnapshot } from "firebase/firestore";
import { CheckCircle2, FileSpreadsheet, Loader2, Lock, LockOpen } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import { useClinic } from "@/context/ClinicContext";
import Protect from "@/components/Protect";
import InsurerBadge from "@/components/shared/InsurerBadge";
import CloseDayDialog, { closeDayErrorWords } from "@/components/finance/CloseDayDialog";
import { dailySheet, sheetDay, sheetMethodLabel, type SheetLedgerRow, type SheetLine } from "@/lib/dailySheet";
import { getClinicDoc } from "@/lib/db-utils";
import { clinicTimeZone, localYmd } from "@/lib/clinicDate";
import { isOwnerRole } from "@/lib/permissions";
import { dayToOffer, previousDay } from "@/lib/dayClose";
import { closeDayLabel } from "@/lib/dayCloseText";
import {
  dayCloseStatus,
  reopenTheDay,
  saveDayCloseSettings,
  type DayCloseStatus,
} from "@/lib/moneyApi";

type PayerLite = { id: string; name: string; nameAr?: string };

export default function DailySheetTab({
  rows,
  isLoading,
  start,
  end,
  payers,
  branchName,
  branchId,
  needsBranch,
  singleDay,
  onShowDay,
}: {
  /** The period's treatment charges and cash rows, on the branch on screen. */
  rows: readonly SheetLedgerRow[];
  isLoading: boolean;
  /** The period, yyyy-mm-dd, for the file's heading and name. */
  start: string;
  end: string;
  /** Every payer the clinic has, to name an insurer by its current name. */
  payers: readonly PayerLite[];
  /** The branch on screen, when there is one, for the file's heading. */
  branchName?: string;
  /** The branch on screen's id; "" with no branches or under All branches. */
  branchId: string;
  /** The clinic has branches and All branches is on screen: a day is closed per branch. */
  needsBranch: boolean;
  /** The one day on screen (Daily view), yyyy-mm-dd; null for a month or a range. */
  singleDay: string | null;
  /** Put the page on this day (Daily view). */
  onShowDay: (day: string) => void;
}) {
  const { language } = useLanguage();
  const { showToast } = useUI();
  const ar = language === "ar";
  const [exporting, setExporting] = useState(false);

  const { lines, totals } = useMemo(() => dailySheet(rows), [rows]);

  const fmt = (v: number) => v.toLocaleString(ar ? "ar-EG" : "en-US", { maximumFractionDigits: 2 });
  /** Whose file a line is: the insurers behind the day's work, or the clinic's own. */
  const fileNames = (line: SheetLine): string[] =>
    line.payerIds.map((id, i) => {
      const p = payers.find((x) => x.id === id);
      return (p ? (ar && p.nameAr ? p.nameAr : p.name) : "") || line.payerNames[i] || id;
    });
  const fileLabel = (line: SheetLine) => fileNames(line).join(" + ") || (ar ? "ملف" : "File");
  const methodText = (line: SheetLine) => line.methods.map((m) => sheetMethodLabel(m, ar)).join(" + ") || "—";

  const exportSheet = async () => {
    setExporting(true);
    try {
      const [{ default: XLSX }, { dailySheetWorkbook, dailySheetFileName }] = await Promise.all([
        import("xlsx-js-style"),
        import("@/lib/dailySheetXlsx"),
      ]);
      const wb = dailySheetWorkbook({
        lines: lines.map((l) => ({
          n: l.n,
          date: l.date,
          file: fileLabel(l),
          patient: l.patientName,
          method: methodText(l),
          work: l.work,
          company: l.company,
          total: l.total,
          paid: l.paid,
          remaining: l.remaining,
        })),
        byMethod: totals.byMethod.map((m) => ({ label: sheetMethodLabel(m.method, ar), paid: m.paid })),
        start,
        end,
        branchName,
        isAr: ar,
      });
      signalLater({ kind: "export", action: "daily_sheet_xlsx", label: dailySheetFileName(start, end) });
      XLSX.writeFile(wb, dailySheetFileName(start, end), { compression: true });
    } catch (err) {
      console.error("Daily sheet export failed:", err);
      showToast(ar ? "مقدرناش نجهّز ملف الإكسل" : "Could not make the Excel file", "error");
    } finally {
      setExporting(false);
    }
  };

  const figures = [
    { label: ar ? "قيمة الشغل" : "Work done", value: totals.work, tone: "text-white" },
    { label: ar ? "على الشركة" : "Company owes", value: totals.company, tone: "text-white/80" },
    { label: ar ? "المطلوب من المريض" : "Patient owes", value: totals.total, tone: "text-white" },
    { label: ar ? "المدفوع" : "Paid", value: totals.paid, tone: "text-emerald-300" },
    { label: ar ? "المتبقي" : "Remaining", value: totals.remaining, tone: totals.remaining > 0.009 ? "text-amber-300" : "text-white/60" },
  ];

  return (
    <div className="flex flex-col gap-4 xl:gap-6 flex-1">
      <CloseDayPanel ar={ar} branchId={branchId} branchName={branchName} needsBranch={needsBranch} singleDay={singleDay} onShowDay={onShowDay} />
      <div className="rounded-2xl xl:rounded-3xl bg-ink-slab text-white p-5 xl:p-7 shadow-xl shadow-slate-900/20">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-widest text-white/50">{ar ? "اليومية" : "Daily sheet"}</p>
            <p className="mt-1 text-sm font-medium text-white/60">
              {ar ? "سطر لكل مريض في اليوم: الملف، طريقة الدفع، قيمة الشغل، اللي على الشركة، المطلوب من المريض، المدفوع والمتبقي." : "One line per patient per day: file, method, work done, what the company owes, what the patient owes, paid and remaining."}
            </p>
          </div>
          <button
            type="button"
            onClick={exportSheet}
            disabled={isLoading || exporting}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-xs font-bold text-ink-on-accent shadow-md hover:bg-accent-strong disabled:opacity-50 transition-colors"
          >
            {exporting ? <Loader2 size={16} className="animate-spin" /> : <FileSpreadsheet size={16} />}
            {ar ? "تصدير Excel" : "Export to Excel"}
          </button>
        </div>
        <dl className="mt-5 grid grid-cols-2 sm:grid-cols-5 gap-4">
          {figures.map((f) => (
            <div key={f.label} className="min-w-0">
              <dt className="text-[11px] font-bold uppercase tracking-wider text-white/50">{f.label}</dt>
              <dd className={`mt-1 font-figure text-2xl xl:text-3xl font-black ${f.tone}`}>{isLoading ? "—" : fmt(f.value)}</dd>
            </div>
          ))}
        </dl>
        {!isLoading && totals.byMethod.length > 0 && (
          <p className="mt-4 flex flex-wrap gap-x-5 gap-y-1 border-t border-white/10 pt-4 text-xs font-semibold text-white/60">
            {totals.byMethod.map((m) => (
              <span key={m.method}>
                {sheetMethodLabel(m.method, ar)} <span className="font-figure font-black text-white">{fmt(m.paid)}</span>
              </span>
            ))}
          </p>
        )}
      </div>

      <div className="bg-surface rounded-2xl xl:rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden flex flex-col flex-1 min-h-[320px] ring-1 ring-slate-100">
        {isLoading ? (
          <div className="flex-1 flex flex-col items-center justify-center text-slate-400 min-h-[240px]">
            <Loader2 size={28} className="animate-spin mb-3 text-accent-soft" />
            <p className="font-bold text-xs text-ink-muted uppercase tracking-widest">{ar ? "جاري التحميل..." : "Loading..."}</p>
          </div>
        ) : lines.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-16">
            <p className="font-bold text-ink-body">{ar ? "مفيش مرضى في الفترة دي." : "No patients in this period."}</p>
            <p className="text-sm text-ink-muted mt-1">{ar ? "غيّر التاريخ أو الفرع." : "Try another date or branch."}</p>
          </div>
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden lg:block overflow-x-auto flex-1">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-black uppercase tracking-wider text-slate-400">
                    <th className="text-center py-3 ps-5 pe-2 w-12">#</th>
                    <th className="text-start py-3 px-3 whitespace-nowrap">{ar ? "التاريخ" : "Date"}</th>
                    <th className="text-start py-3 px-3">{ar ? "الملف" : "File"}</th>
                    <th className="text-start py-3 px-3">{ar ? "المريض" : "Patient"}</th>
                    <th className="text-start py-3 px-3">{ar ? "طريقة الدفع" : "Method"}</th>
                    <th className="text-end py-3 px-3 whitespace-nowrap">{ar ? "قيمة الشغل" : "Work done"}</th>
                    <th className="text-end py-3 px-3 whitespace-nowrap">{ar ? "على الشركة" : "Company owes"}</th>
                    <th className="text-end py-3 px-3 whitespace-nowrap">{ar ? "المطلوب" : "Patient owes"}</th>
                    <th className="text-end py-3 px-3 whitespace-nowrap">{ar ? "المدفوع" : "Paid"}</th>
                    <th className="text-end py-3 pe-5 ps-3 whitespace-nowrap">{ar ? "المتبقي" : "Remaining"}</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={`${l.date}|${l.patientId || l.patientName}`} className="border-b border-slate-100 last:border-0 even:bg-surface-subtle">
                      <td className="py-3 ps-5 pe-2 text-center font-figure text-xs font-bold text-ink-muted">{l.n}</td>
                      <td className="py-3 px-3 font-figure text-xs font-bold text-ink-body whitespace-nowrap">{sheetDay(l.date)}</td>
                      <td className="py-3 px-3"><FileCell names={fileNames(l)} ar={ar} /></td>
                      <td className="py-3 px-3 font-semibold text-ink">
                        <PatientName line={l} />
                      </td>
                      <td className="py-3 px-3 text-ink-body whitespace-nowrap">{methodText(l)}</td>
                      <td className="py-3 px-3 text-end font-figure font-bold text-ink-body">{fmt(l.work)}</td>
                      <td className="py-3 px-3 text-end font-figure font-bold text-ink-body">{fmt(l.company)}</td>
                      <td className="py-3 px-3 text-end font-figure font-bold text-ink">{fmt(l.total)}</td>
                      <td className="py-3 px-3 text-end font-figure text-emerald-700 font-bold">{fmt(l.paid)}</td>
                      <td className={`py-3 pe-5 ps-3 text-end font-figure font-black ${l.remaining > 0.009 ? "text-amber-700" : "text-ink-muted"}`}>{fmt(l.remaining)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-200 bg-surface-subtle font-black">
                    <td className="py-3 ps-5 pe-2" />
                    <td colSpan={4} className="py-3 px-3 text-ink">{ar ? "الإجمالي" : "Total"}</td>
                    <td className="py-3 px-3 text-end font-figure text-ink-body">{fmt(totals.work)}</td>
                    <td className="py-3 px-3 text-end font-figure text-ink-body">{fmt(totals.company)}</td>
                    <td className="py-3 px-3 text-end font-figure text-ink">{fmt(totals.total)}</td>
                    <td className="py-3 px-3 text-end font-figure text-emerald-700">{fmt(totals.paid)}</td>
                    <td className="py-3 pe-5 ps-3 text-end font-figure text-amber-700">{fmt(totals.remaining)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Phones: one card per line */}
            <ul className="lg:hidden divide-y divide-slate-100">
              {lines.map((l) => (
                <li key={`${l.date}|${l.patientId || l.patientName}`} className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-bold text-ink">
                        <span className="font-figure text-xs text-ink-muted me-2">{l.n}</span>
                        <PatientName line={l} />
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                        <span className="font-figure font-bold">{sheetDay(l.date)}</span>
                        <FileCell names={fileNames(l)} ar={ar} />
                        <span>{methodText(l)}</span>
                      </p>
                    </div>
                    <p className={`shrink-0 font-figure text-base font-black ${l.remaining > 0.009 ? "text-amber-700" : "text-ink-muted"}`}>{fmt(l.remaining)}</p>
                  </div>
                  <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold text-ink-muted">
                    <span>{ar ? "الشغل" : "Work"} <span className="font-figure font-black text-ink">{fmt(l.work)}</span></span>
                    {l.company > 0.009 && <span>{ar ? "على الشركة" : "Company"} <span className="font-figure font-black text-ink">{fmt(l.company)}</span></span>}
                    <span>{ar ? "المطلوب" : "Patient"} <span className="font-figure font-black text-ink">{fmt(l.total)}</span></span>
                    <span>{ar ? "المدفوع" : "Paid"} <span className="font-figure font-black text-emerald-700">{fmt(l.paid)}</span></span>
                  </p>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}

function PatientName({ line }: { line: SheetLine }) {
  const name = <bdi>{line.patientName || "—"}</bdi>;
  if (!line.patientId) return name;
  return (
    <Link href={`/patients/${line.patientId}?tab=finance`} className="hover:underline underline-offset-2">
      {name}
    </Link>
  );
}

function FileCell({ names, ar }: { names: string[]; ar: boolean }) {
  if (names.length === 0) {
    return <span className="inline-flex rounded-full border border-line px-2 py-0.5 text-[11px] font-bold text-ink-body">{ar ? "ملف" : "File"}</span>;
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {names.map((name) => (
        <span key={name} className="inline-flex items-center gap-1.5 text-xs font-bold text-ink">
          <InsurerBadge name={name} size={16} />
          {name}
        </span>
      ))}
    </span>
  );
}

// --- Close the day ------------------------------------------------------------------------------

/** `changedAtMs`: when the switch was last saved (turned on), for dayToOffer. */
type CloseDaySettings = { enabled: boolean; closingTime: string; changedAtMs?: number };

function hhmm(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/**
 * The closing times the server accepts — every quarter hour of the day (96) — from midnight:
 * 12:00 AM, 12:15 AM … 12:00 PM (noon) … 11:45 PM.
 */
const CLOSING_TIMES: string[] = (() => {
  const list: string[] = [];
  for (let m = 0; m < 24 * 60; m += 15) list.push(hhmm(m));
  return list;
})();

/** "02:00" → "2:00 AM" / "2:00 ص"; midnight and noon say so. */
function closingTimeLabel(time: string, ar: boolean): string {
  const [h, m] = time.split(":").map(Number);
  const clock = `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")}`;
  if (time === "00:00") return ar ? "12:00 ص (نص الليل)" : "12:00 AM (midnight)";
  if (time === "12:00") return ar ? "12:00 م (الظهر)" : "12:00 PM (noon)";
  return ar ? `${clock} ${h >= 12 ? "م" : "ص"}` : `${clock} ${h >= 12 ? "PM" : "AM"}`;
}

/** yyyy-mm-dd, one calendar day later. */
function nextDay(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const at = new Date(Date.UTC(y, m - 1, d, 12));
  at.setUTCDate(at.getUTCDate() + 1);
  return at.toISOString().slice(0, 10);
}

/** "Tuesday 9 December" / "الثلاثاء ٩ ديسمبر". */
function dayLabel(ymd: string, ar: boolean): string {
  return new Intl.DateTimeFormat(ar ? "ar-EG" : "en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(
    new Date(`${ymd}T12:00:00Z`),
  );
}

/** "9:42 PM" in the clinic's own zone. */
function clockAt(ms: number, ar: boolean): string {
  return new Intl.DateTimeFormat(ar ? "ar-EG" : "en-US", { hour: "numeric", minute: "2-digit", timeZone: clinicTimeZone() }).format(new Date(ms));
}

const TRY_AGAIN = { en: "Something went wrong. Try again.", ar: "حصلت مشكلة. جرّب تاني." };
const COULD_NOT_OPEN = { en: "Could not open Close the day. Try again.", ar: "مقدرناش نفتح القفل. جرّب تاني." };

function CloseDayPanel({
  ar,
  branchId,
  branchName,
  needsBranch,
  singleDay,
  onShowDay,
}: {
  ar: boolean;
  branchId: string;
  branchName?: string;
  needsBranch: boolean;
  singleDay: string | null;
  onShowDay: (day: string) => void;
}) {
  const { role } = useClinic();
  const { showToast, confirm } = useUI();
  const owner = isOwnerRole(role);

  // The switch, live: anyone in the clinic may read it; only the route writes it.
  const [settings, setSettings] = useState<CloseDaySettings | null>(null);
  useEffect(() => {
    try {
      return onSnapshot(
        getClinicDoc("settings", "dayClose"),
        (snap) => {
          const data = snap.exists() ? snap.data() : {};
          setSettings({
            enabled: data.enabled === true,
            closingTime: typeof data.closingTime === "string" ? data.closingTime : "00:00",
            ...(typeof data.changedAtMs === "number" ? { changedAtMs: data.changedAtMs } : {}),
          });
        },
        () => setSettings({ enabled: false, closingTime: "00:00" }),
      );
    } catch {
      return undefined;
    }
  }, []);

  const enabled = settings?.enabled === true;
  const closingTime = settings?.closingTime ?? "00:00";
  const [saving, setSaving] = useState(false);
  /** The switch: turning it on is a clinic-wide change, so the Owner says yes once; off needs no ask. */
  const toggle = async () => {
    if (!enabled) {
      const yes = await confirm(
        ar
          ? "تشغّل قفل اليوم للعيادة كلها؟ الفلوس اللي بعد ميعاد القفل هتتحسب على اليوم اللي بعده."
          : "Turn on Close the day for the whole clinic? Payments after the closing time will count for the next day.",
        { title: ar ? "تشغيل قفل اليوم" : "Turn on Close the day", confirmLabel: ar ? "شغّله" : "Turn on" },
      );
      if (!yes) return;
    }
    await save(!enabled, closingTime);
  };
  const save = async (nextEnabled: boolean, nextTime: string) => {
    setSaving(true);
    try {
      const saved = await saveDayCloseSettings(nextEnabled, nextTime);
      // The live listener brings changedAtMs; until it does, the switch was just saved now.
      setSettings({ ...saved, changedAtMs: Date.now() });
      showToast(ar ? "اتحفظ" : "Saved", "success");
    } catch (e) {
      showToast(closeDayErrorWords(e, ar, TRY_AGAIN), "error");
    } finally {
      setSaving(false);
    }
  };

  // The day on screen, and the clinic's money day now ("today" for closing).
  const switchedOnAtMs = settings?.changedAtMs ?? null;
  const key = enabled && singleDay && !needsBranch ? `${singleDay}|${branchId}|${closingTime}|${switchedOnAtMs ?? ""}` : "";
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  /** `today` is the money day now; `offer` the day the Close button is for (dayToOffer). */
  const [state, setState] = useState<{ key: string; today: string; offer: string; status: DayCloseStatus } | null>(null);
  const [failedKey, setFailedKey] = useState("");
  useEffect(() => {
    if (!key || !singleDay) return;
    let alive = true;
    (async () => {
      try {
        const now = await dayCloseStatus(branchId);
        // The money day before today: still open, it is the one to close first.
        const prev = previousDay(now.date);
        const prevAsked = dayCloseStatus(branchId, prev);
        const shownAsked = singleDay === now.date ? Promise.resolve(now) : singleDay === prev ? prevAsked : dayCloseStatus(branchId, singleDay);
        const [before, shown] = await Promise.all([prevAsked, shownAsked]);
        const offer = dayToOffer({
          moneyToday: now.date,
          previousClosed: before.closure?.status === "closed",
          switchedOnAtMs,
          timeZone: clinicTimeZone(),
          closingTime: now.closingTime,
        });
        if (alive) setState({ key, today: now.date, offer, status: shown });
      } catch {
        if (alive) setFailedKey(key);
      }
    })();
    return () => {
      alive = false;
    };
  }, [key, branchId, singleDay, tick, switchedOnAtMs]);
  const current = state && state.key === key ? state : null;

  // The sheet opens on the day to close: the money day before today while it is still open (the
  // closing time passed before anyone counted, or nobody closed it), else the money day — a
  // late-night clinic at 1 AM is still on last night's sheet.
  const jumped = useRef(false);
  useEffect(() => {
    if (!current || jumped.current || !singleDay) return;
    jumped.current = true;
    if (singleDay === localYmd() && current.offer !== singleDay) onShowDay(current.offer);
  }, [current, singleDay, onShowDay]);

  const [dialog, setDialog] = useState<DayCloseStatus | null>(null);
  const [opening, setOpening] = useState(false);
  const openDialog = async () => {
    if (!singleDay) return;
    setOpening(true);
    try {
      // Fresh numbers for the count, not the ones read when the tab opened.
      const fresh = await dayCloseStatus(branchId, singleDay);
      if (fresh.closure?.status === "closed") {
        showToast(ar ? "اليوم ده اتقفل خلاص." : "This day is already closed.", "info");
        refresh();
      } else {
        setDialog(fresh);
      }
    } catch (e) {
      showToast(closeDayErrorWords(e, ar, COULD_NOT_OPEN), "error");
    } finally {
      setOpening(false);
    }
  };

  const reopen = async (date: string) => {
    const yes = await confirm(
      ar
        ? "تفتح اليوم ده تاني؟ الفريق هيقدر يعدّل فلوسه، وتقدر تقفله تاني بعدين."
        : "Reopen this day? The team can change its money again, and you can close it again later.",
      { title: ar ? "فتح اليوم تاني" : "Reopen the day", confirmLabel: ar ? "افتحه" : "Reopen" },
    );
    if (!yes) return;
    try {
      await reopenTheDay(branchId, date);
      showToast(ar ? "اليوم اتفتح تاني" : "Day reopened", "success");
      refresh();
    } catch (e) {
      showToast(closeDayErrorWords(e, ar, TRY_AGAIN), "error");
    }
  };

  if (!settings) return null;
  // Switch off: nothing at all, except the Owner's switch.
  if (!owner && !enabled) return null;

  const fmt = (v: number) => v.toLocaleString(ar ? "ar-EG" : "en-US", { maximumFractionDigits: 2 });
  const grey = "text-sm font-medium text-ink-muted";
  const quiet =
    "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-ink hover:bg-surface-subtle transition-colors";

  const dayBlock = () => {
    if (needsBranch) return <p className={grey}>{ar ? "اختار فرع عشان تقفل يومه. كل فرع بيقفل يومه لوحده." : "Choose a branch to close its day. Each branch closes its own day."}</p>;
    if (!singleDay) return <p className={grey}>{ar ? "اختار يوم واحد (يومي) عشان تقفله." : "Pick one day (Daily) to close it."}</p>;
    if (!current) {
      if (failedKey === key) {
        return (
          <p className={grey}>
            {ar ? "مقدرناش نعرف اليوم ده مقفول ولا لأ." : "Could not check whether this day is closed."}{" "}
            <button type="button" onClick={refresh} className="font-bold text-ink underline underline-offset-2">
              {ar ? "جرّب تاني" : "Try again"}
            </button>
          </p>
        );
      }
      return <Loader2 size={20} className="animate-spin text-ink-muted" />;
    }
    const { status, today, offer } = current;
    const closure = status.closure;
    const isToday = status.date === today;
    const label = closeDayLabel(status.date, ar);

    if (closure && closure.status === "closed") {
      const diff = closure.difference;
      return (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-base font-bold text-emerald-800">
              <CheckCircle2 size={20} className="shrink-0" />
              {ar
                ? `اليوم اتقفل الساعة ${clockAt(closure.closedAtMs, ar)} — ${closure.closedByName}`
                : `Day closed at ${clockAt(closure.closedAtMs, ar)} by ${closure.closedByName}`}
            </p>
            <p className={`mt-1 ${grey}`}>
              {ar ? "اتعدّ" : "Counted"} <span className="font-figure font-bold text-ink">{fmt(closure.countedCash)}</span>
              {" · "}
              {ar ? "المفروض" : "Should be"} <span className="font-figure font-bold text-ink">{fmt(closure.expectedCash)}</span>
              {diff !== 0 && (
                <>
                  {" · "}
                  <span className={diff < 0 ? "font-bold text-red-700" : "font-bold text-amber-800"}>
                    {diff < 0 ? (ar ? `ناقص ${fmt(-diff)} ج.م` : `Short ${fmt(-diff)} EGP`) : ar ? `زيادة ${fmt(diff)} ج.م` : `Over ${fmt(diff)} EGP`}
                  </span>
                  {closure.reason ? ` — ${closure.reason}` : ""}
                </>
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {isToday && (
              <button type="button" onClick={() => onShowDay(nextDay(status.date))} className={quiet}>
                {ar ? "يومية بكرة" : "Tomorrow's sheet"}
              </button>
            )}
            {owner && (
              <button type="button" onClick={() => void reopen(status.date)} className={quiet}>
                <LockOpen size={16} />
                {ar ? "افتح اليوم تاني" : "Reopen"}
              </button>
            )}
          </div>
        </div>
      );
    }

    if (status.date > today) {
      return <p className={grey}>{ar ? "اليوم ده لسه مجاش. بيتقفل في آخره." : "This day has not come yet. It is closed at its end."}</p>;
    }

    // Today, or an earlier day that was never closed: both can be counted and closed.
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-base font-bold text-ink">
            {isToday ? (ar ? "النهارده لسه مفتوح" : "Today is still open") : ar ? `يوم ${label} لسه مفتوح` : `${label} is still open`}
          </p>
          <p className={`mt-1 ${grey}`}>
            {isToday
              ? ar
                ? "في آخر اليوم، عدّ الدرج واقفل اليوم."
                : "At the end of the day, count the drawer and close the day."
              : ar
              ? "عدّ درج اليوم ده واقفله."
              : "Count the drawer for that day and close it."}
          </p>
          {isToday && offer !== today && (
            <p className={`mt-1 ${grey}`}>
              {ar ? `يوم ${closeDayLabel(offer, ar)} لسه ماتقفلش.` : `${closeDayLabel(offer, ar)} was not closed yet.`}{" "}
              <button type="button" onClick={() => onShowDay(offer)} className="font-bold text-ink underline underline-offset-2">
                {ar ? "افتح يوميته" : "Open its sheet"}
              </button>
            </p>
          )}
          {closure?.status === "reopened" && closure.reopenedByName && (
            <p className={`mt-1 text-xs ${grey}`}>
              {ar ? `اتفتح تاني — ${closure.reopenedByName}` : `Reopened by ${closure.reopenedByName}`}
            </p>
          )}
        </div>
        <Protect permission="finance.add">
          <button
            type="button"
            onClick={() => void openDialog()}
            disabled={opening}
            className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-accent px-6 py-3 text-base font-black text-ink-on-accent shadow-md hover:bg-accent-strong disabled:opacity-50 transition-colors"
          >
            {opening ? <Loader2 size={18} className="animate-spin" /> : <Lock size={18} />}
            {isToday ? (ar ? "اقفل اليوم" : "Close the day") : ar ? `اقفل يوم ${label}` : `Close ${label}`}
          </button>
        </Protect>
      </div>
    );
  };

  return (
    <>
      <section className="bg-surface rounded-2xl xl:rounded-3xl border border-slate-200/80 shadow-sm ring-1 ring-slate-100 divide-y divide-slate-100">
        {owner && (
          <div className="p-4 xl:p-5 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="font-bold text-ink">{ar ? "اقفل اليوم في آخر كل يوم" : "Close the day at the end of each day"}</p>
                <p className={`mt-1 ${grey}`}>{ar ? "متوقف: صفحات الفلوس شغالة زي الأول بالظبط." : "Off: the money pages work exactly as before."}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="text-sm font-bold text-ink-muted">{enabled ? (ar ? "شغال" : "On") : ar ? "متوقف" : "Off"}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  aria-label={ar ? "اقفل اليوم في آخر كل يوم" : "Close the day at the end of each day"}
                  disabled={saving}
                  onClick={() => void toggle()}
                  className={`relative inline-flex h-[30px] w-[50px] shrink-0 items-center rounded-full transition-colors focus:outline-none disabled:opacity-60 ${enabled ? "bg-accent" : "bg-surface-muted"}`}
                >
                  <span className={`absolute top-[3px] h-6 w-6 rounded-full bg-white shadow transition-all ${enabled ? "start-[23px]" : "start-[3px]"}`} />
                </button>
              </div>
            </div>
            {enabled && (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-3">
                  <label htmlFor="close-day-time" className="font-bold text-ink">
                    {ar ? "ميعاد القفل" : "Closing time"}
                  </label>
                  <select
                    id="close-day-time"
                    value={CLOSING_TIMES.includes(closingTime) ? closingTime : "00:00"}
                    disabled={saving}
                    onChange={(e) => void save(true, e.target.value)}
                    className="min-h-11 rounded-xl border border-slate-200 bg-surface-subtle px-3 py-2 text-sm max-lg:text-base font-bold text-ink outline-none focus:border-accent-soft disabled:opacity-60"
                  >
                    {CLOSING_TIMES.map((t) => (
                      <option key={t} value={t}>
                        {closingTimeLabel(t, ar)}
                      </option>
                    ))}
                  </select>
                  {saving && <Loader2 size={16} className="animate-spin text-ink-muted" />}
                </div>
                <p className={grey}>
                  {ar
                    ? "الفلوس اللي بعد الميعاد ده بتتحسب على اليوم اللي بعده. عيادة بتسهر؟ اختار 2:00 ص."
                    : "Payments after this time count for the next day. Late-night clinic? Pick 2:00 AM."}
                </p>
              </div>
            )}
          </div>
        )}
        {enabled && <div className="p-4 xl:p-5">{dayBlock()}</div>}
      </section>
      {dialog && (
        <CloseDayDialog
          ar={ar}
          date={dialog.date}
          dateLabel={dayLabel(dialog.date, ar)}
          branchId={branchId}
          branchName={branchName}
          summary={dialog.summary}
          onClose={() => setDialog(null)}
          onClosed={(closure, alertSent) => {
            setDialog(null);
            showToast(
              alertSent
                ? ar
                  ? "اليوم اتقفل · الملخص اتبعت للمالك"
                  : "Day closed · summary sent to the owner"
                : ar
                ? "اليوم اتقفل"
                : "Day closed",
              "success",
            );
            // The day before today is closed now: move on to today's sheet.
            if (current && closure.date === current.offer && current.offer !== current.today) onShowDay(current.today);
            refresh();
          }}
        />
      )}
    </>
  );
}
