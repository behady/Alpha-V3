"use client";

/**
 * Finance → Daily sheet → Close the day.
 *
 * Three steps, one idea each: count the drawer (type the total, or tap the notes and watch it add
 * up), compare it with what should be there (a reason is needed when they differ), then a summary
 * and the one Close button. The server works the should-be out again at the moment of closing and
 * refuses a second close, so this screen only has to ask clearly.
 */

import { useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Loader2, Lock, Minus, Plus, X } from "lucide-react";
import { MoneyApiError, closeTheDay, dayCloseStatus, isClinicInactiveError, type DayCashSummary, type DayClosureView } from "@/lib/moneyApi";

const NOTES = [200, 100, 50, 20, 10, 5] as const;
type NoteKey = `${(typeof NOTES)[number]}`;

const REASONS = [
  { en: "Gave change", ar: "اديت فكّة" },
  { en: "Paid a small expense", ar: "دفعت مصروف صغير" },
  { en: "Counting mistake", ar: "غلطة في العدّ" },
];

/** Money to two decimals, as the server keeps it. */
const money = (v: number) => Number((Number(v) || 0).toFixed(2));

/** Every refusal code the day-close route sends, in words a person can act on. */
const ERROR_WORDS: Record<string, [string, string]> = {
  "already-closed": ["This day is already closed — someone closed it a moment ago.", "اليوم ده اتقفل خلاص — حد قفله من شوية."],
  "numbers-changed": ["Money was added or removed while you were counting — please count again.", "فيه فلوس اتضافت أو اتشالت وانت بتعدّ — عدّ تاني من فضلك."],
  "bad-count": ["That count can't be used. Check the number and try again.", "العدّ ده مينفعش. راجع الرقم وجرّب تاني."],
  "reason-needed": ["The count is different from what should be in the drawer. Write a reason.", "العدّ مختلف عن اللي المفروض في الدرج. اكتب السبب."],
  "not-enabled": ["Close the day is switched off for this clinic. Ask the Owner.", "قفل اليوم متوقف للعيادة دي. اسأل المالك."],
  "future-date": ["You can't close a day that hasn't come yet.", "مينفعش تقفل يوم لسه مجاش."],
  "owner-only": ["Only the clinic owner can do this.", "المالك بس اللي يقدر يعمل كده."],
  "bad-closing-time": ["That closing time can't be used. Pick one from the list.", "ميعاد القفل ده مينفعش. اختار من القايمة."],
  "not-closed": ["This day is not closed.", "اليوم ده مش مقفول."],
};

/**
 * A refusal from the day-close route in plain words: a known code gets its own line; anything
 * else (bad-date, bad-action, a server error, a dropped connection) gets `fallback`, never a raw
 * code. A lapsed clinic and a signed-out person keep the app's own sentence for that.
 */
export function closeDayErrorWords(error: unknown, ar: boolean, fallback: { en: string; ar: string }): string {
  if (error instanceof MoneyApiError) {
    const known = ERROR_WORDS[error.message];
    if (known) return ar ? known[1] : known[0];
    if (error.status === 401 || isClinicInactiveError(error)) return error.message;
  }
  return ar ? fallback.ar : fallback.en;
}

const NOT_CLOSED = { en: "Something went wrong. The day was not closed — try again.", ar: "حصلت مشكلة. اليوم ماتقفلش — جرّب تاني." };

export default function CloseDayDialog({
  ar,
  date,
  dateLabel,
  branchId,
  branchName,
  summary: initialSummary,
  onClose,
  onClosed,
}: {
  ar: boolean;
  /** The day being closed, yyyy-mm-dd. */
  date: string;
  /** The same day as a person reads it. */
  dateLabel: string;
  /** The branch on screen ("" with no branches). */
  branchId: string;
  branchName?: string;
  /** The day's cash as read just before the dialog opened. */
  summary: DayCashSummary;
  onClose: () => void;
  /** `alertSent`: the Owner's summary actually went out. */
  onClosed: (closure: DayClosureView, alertSent: boolean) => void;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  /** The should-be on screen: the one read when the dialog opened, read again if money moved. */
  const [summary, setSummary] = useState<DayCashSummary>(initialSummary);
  const [typed, setTyped] = useState("");
  const [notes, setNotes] = useState<Record<NoteKey, number>>({ "200": 0, "100": 0, "50": 0, "20": 0, "10": 0, "5": 0 });
  /** True while the amount box shows the notes' total; typing in the box takes over. */
  const [fromNotes, setFromNotes] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const fmt = (v: number) => v.toLocaleString(ar ? "ar-EG" : "en-US", { maximumFractionDigits: 2 });
  const egp = (v: number) => `${fmt(v)} ${ar ? "ج.م" : "EGP"}`;

  const notesTotal = useMemo(() => NOTES.reduce((sum, n) => sum + n * notes[`${n}`], 0), [notes]);
  const amountText = fromNotes ? String(notesTotal) : typed;
  const counted = amountText.trim() === "" ? null : Number(amountText);
  const countOk = counted !== null && Number.isFinite(counted) && counted >= 0;
  const expected = money(summary.expectedCash);
  const difference = countOk ? money((counted as number) - expected) : 0;
  const matches = difference === 0;

  const bump = (note: NoteKey, by: number) => {
    setNotes((prev) => ({ ...prev, [note]: Math.max(0, prev[note] + by) }));
    setFromNotes(true);
  };
  const typeAmount = (v: string) => {
    setTyped(v.replace(/[^\d.]/g, ""));
    setFromNotes(false);
  };

  const close = async () => {
    if (!countOk) return;
    setBusy(true);
    setError("");
    try {
      const usedNotes = fromNotes && notesTotal > 0;
      const { closure, alertSent } = await closeTheDay({
        branchId,
        date,
        countedCash: money(counted as number),
        // The should-be this screen showed: the server refuses the close if it has moved since.
        expectedCash: expected,
        ...(!matches && reason.trim() ? { reason: reason.trim() } : {}),
        ...(usedNotes ? { notes } : {}),
      });
      onClosed(closure, alertSent === true);
    } catch (e) {
      setError(closeDayErrorWords(e, ar, NOT_CLOSED));
      // Money came in or went out while the drawer was counted: show the new should-be and count again.
      if (e instanceof MoneyApiError && e.message === "numbers-changed") {
        try {
          setSummary((await dayCloseStatus(branchId, date)).summary);
        } catch {
          // The message above still says to count again; the old figure stays until the next try.
        }
        setStep(1);
      }
    } finally {
      setBusy(false);
    }
  };

  const badge = matches
    ? { text: ar ? "مظبوط" : "Matches", tone: "bg-emerald-50 text-emerald-800 border-emerald-200" }
    : difference < 0
    ? { text: ar ? `ناقص ${egp(-difference)}` : `Short ${egp(-difference)}`, tone: "bg-red-50 text-red-700 border-red-200" }
    : { text: ar ? `زيادة ${egp(difference)}` : `Over ${egp(difference)}`, tone: "bg-amber-50 text-amber-800 border-amber-200" };

  const primary =
    "inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-accent px-5 py-3 text-sm font-black text-ink-on-accent shadow-md hover:bg-accent-strong disabled:opacity-50 transition-colors";
  const secondary =
    "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-bold text-ink hover:bg-surface-subtle disabled:opacity-50 transition-colors";
  const Back = ar ? ArrowRight : ArrowLeft;
  const Next = ar ? ArrowLeft : ArrowRight;

  return (
    <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[110] flex items-end sm:items-center justify-center sm:p-4 animate-in fade-in">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="close-day-title"
        className="bg-white w-full sm:max-w-md max-h-[94dvh] overflow-y-auto rounded-t-[1.5rem] sm:rounded-[1.5rem] shadow-2xl border border-slate-100"
      >
        <div className="px-5 py-4 border-b border-slate-100 flex justify-between items-start gap-3 bg-slate-50/50">
          <div className="min-w-0">
            <h2 id="close-day-title" className="text-lg font-black text-ink tracking-tight">{ar ? "قفل اليوم" : "Close the day"}</h2>
            <p className="text-xs font-semibold text-ink-muted mt-0.5">
              {dateLabel}
              {branchName ? ` · ${branchName}` : ""}
              {" · "}
              {ar ? `خطوة ${step} من 3` : `Step ${step} of 3`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label={ar ? "إغلاق" : "Close"}
            className="grid size-10 shrink-0 place-items-center bg-slate-100 hover:bg-red-50 rounded-full text-slate-400 hover:text-red-500"
          >
            <X size={18} />
          </button>
        </div>

        {error && (
          <p role="alert" className="mx-5 mt-5 rounded-xl border border-red-100 bg-red-50 p-3 text-sm font-semibold text-red-700">
            {error}
          </p>
        )}

        {step === 1 && (
          <div className="p-5 space-y-5">
            <div className="space-y-2">
              <label htmlFor="close-day-count" className="block text-sm font-bold text-ink">
                {ar ? "الفلوس اللي في الدرج دلوقتي" : "Cash in the drawer now"}
              </label>
              <div className="relative">
                <input
                  id="close-day-count"
                  inputMode="decimal"
                  autoComplete="off"
                  value={amountText}
                  onChange={(e) => typeAmount(e.target.value)}
                  placeholder="0"
                  className="w-full rounded-xl border border-slate-200 bg-surface-subtle px-4 py-3 pe-16 font-figure text-3xl font-black text-ink outline-none focus:border-accent-soft"
                />
                <span className="pointer-events-none absolute inset-y-0 end-4 flex items-center text-sm font-bold text-ink-muted">{ar ? "ج.م" : "EGP"}</span>
              </div>
              <p className="text-xs font-medium text-ink-muted">{ar ? "اكتب الإجمالي، أو عدّ الورق تحت." : "Type the total, or count the notes below."}</p>
            </div>

            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              {NOTES.map((n) => {
                const key = `${n}` as NoteKey;
                const count = notes[key];
                return (
                  <li key={n} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className="min-w-0 font-figure text-base font-black text-ink">
                      {fmt(n)}
                      <span className="ms-2 text-xs font-semibold text-ink-muted">
                        {count > 0 ? `× ${fmt(count)} = ${fmt(n * count)}` : ""}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => bump(key, -1)}
                        disabled={count === 0}
                        aria-label={ar ? `ورقة ${n} أقل` : `One ${n} note less`}
                        className="grid size-11 place-items-center rounded-xl border border-slate-200 bg-white text-ink hover:bg-surface-subtle disabled:opacity-30"
                      >
                        <Minus size={18} />
                      </button>
                      <span className="w-8 text-center font-figure text-lg font-black text-ink" aria-live="polite">{fmt(count)}</span>
                      <button
                        type="button"
                        onClick={() => bump(key, 1)}
                        aria-label={ar ? `ورقة ${n} زيادة` : `One more ${n} note`}
                        className="grid size-11 place-items-center rounded-xl border border-slate-200 bg-white text-ink hover:bg-surface-subtle"
                      >
                        <Plus size={18} />
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>

            <div className="flex gap-3">
              <button type="button" onClick={() => setStep(2)} disabled={!countOk} className={primary}>
                {ar ? "التالي" : "Next"}
                <Next size={18} />
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="p-5 space-y-5">
            <dl className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-slate-200 p-4">
                <dt className="text-xs font-bold text-ink-muted">{ar ? "المفروض يكون" : "Should be"}</dt>
                <dd className="mt-1 font-figure text-2xl font-black text-ink">{fmt(expected)}</dd>
              </div>
              <div className="rounded-xl border border-slate-200 p-4">
                <dt className="text-xs font-bold text-ink-muted">{ar ? "اتعدّ" : "Counted"}</dt>
                <dd className="mt-1 font-figure text-2xl font-black text-ink">{fmt(counted ?? 0)}</dd>
              </div>
            </dl>
            <p className="text-xs font-medium text-ink-muted">
              {ar
                ? "المفروض = كاش المرضى في اليوم ده ناقص مصروفات الكاش. الكارت وإنستاباي والتأمين مش في الدرج."
                : "Should be = this day's cash taken minus cash expenses. Card, InstaPay and insurance are not in the drawer."}
            </p>
            <p className={`inline-flex rounded-full border px-4 py-1.5 text-sm font-black ${badge.tone}`}>{badge.text}</p>

            {!matches && (
              <div className="space-y-2">
                <label htmlFor="close-day-reason" className="block text-sm font-bold text-ink">
                  {ar ? "ليه مختلف؟" : "Why is it different?"}
                </label>
                <div className="flex flex-wrap gap-2">
                  {REASONS.map((r) => {
                    const text = ar ? r.ar : r.en;
                    const on = reason === text;
                    return (
                      <button
                        key={r.en}
                        type="button"
                        onClick={() => setReason(text)}
                        aria-pressed={on}
                        className={`min-h-10 rounded-full border px-4 py-2 text-xs font-bold transition-colors ${on ? "border-transparent bg-ink text-white" : "border-slate-200 bg-white text-ink hover:bg-surface-subtle"}`}
                      >
                        {text}
                      </button>
                    );
                  })}
                </div>
                <textarea
                  id="close-day-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={2}
                  maxLength={300}
                  placeholder={ar ? "أو اكتب السبب" : "Or type the reason"}
                  className="w-full rounded-xl border border-slate-200 bg-surface-subtle px-3 py-2 text-sm max-lg:text-base font-semibold text-ink outline-none focus:border-accent-soft"
                />
              </div>
            )}

            <div className="flex gap-3">
              <button type="button" onClick={() => setStep(1)} className={secondary}>
                <Back size={18} />
                {ar ? "رجوع" : "Back"}
              </button>
              <button type="button" onClick={() => setStep(3)} disabled={!matches && !reason.trim()} className={primary}>
                {ar ? "التالي" : "Next"}
                <Next size={18} />
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="p-5 space-y-5">
            <dl className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">
              <Row label={ar ? "اتعدّ في الدرج" : "Counted in the drawer"} value={egp(counted ?? 0)} strong />
              <Row label={ar ? "المفروض يكون" : "Should be"} value={egp(expected)} />
              <Row
                label={ar ? "الفرق" : "Difference"}
                value={matches ? (ar ? "مفيش — مظبوط" : "None — matches") : badge.text}
                tone={matches ? "text-emerald-700" : difference < 0 ? "text-red-700" : "text-amber-800"}
              />
              {!matches && <Row label={ar ? "السبب" : "Reason"} value={reason.trim()} />}
              <Row label={ar ? "كاش دخل" : "Cash taken"} value={egp(summary.cashIn)} />
              <Row label={ar ? "مصروفات كاش" : "Cash paid out"} value={egp(summary.cashOut)} />
              <Row label={ar ? "كارت" : "Card"} value={egp(summary.cardIn)} />
              <Row label={ar ? "إنستاباي" : "InstaPay"} value={egp(summary.instapayIn)} />
            </dl>
            <p className="text-xs font-medium text-ink-muted">
              {ar
                ? "بعد القفل، أي فلوس جديدة لليوم ده هتتسجّل على يومية أول يوم مفتوح بعده. الملخص هيتبعت للمالك."
                : "After closing, any new money for this day goes on the next open day's sheet. The summary is sent to the owner."}
            </p>
            <div className="flex gap-3">
              <button type="button" onClick={() => setStep(2)} disabled={busy} className={secondary}>
                <Back size={18} />
                {ar ? "رجوع" : "Back"}
              </button>
              <button type="button" onClick={() => void close()} disabled={busy} className={primary}>
                {busy ? <Loader2 size={18} className="animate-spin" /> : <Lock size={18} />}
                {ar ? "اقفل اليوم" : "Close the day"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Row({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: string }) {
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-2.5">
      <dt className="font-semibold text-ink-muted">{label}</dt>
      <dd className={`text-end font-figure ${strong ? "text-base font-black text-ink" : "font-bold"} ${tone ?? (strong ? "" : "text-ink")}`}>{value}</dd>
    </div>
  );
}
