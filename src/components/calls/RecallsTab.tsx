"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CalendarPlus, Clock, Loader2, Phone, PhoneMissed, ThumbsDown } from "lucide-react";
import CallBookingHost, { type BookingTarget } from "@/components/calls/CallBookingHost";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import { auth } from "@/lib/firebase";
import { getGlobalClinicId } from "@/lib/db-utils";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";
import { arabicDayMonth, cairoInstant, quickDate } from "@/lib/callReminders";
import { currencyUnit } from "@/lib/currencyUnit";
import { useActiveBranch } from "@/lib/useActiveBranch";
// Types only: the list module reaches firebase-admin through paymentRecovery.
import type { RecallCard, RecallGroup, RecallOutcome } from "@/lib/recalls/recallList";

/**
 * The Recalls tab of the Notes page: the patients the desk should phone back, in four groups
 * (check-up due, unfinished plan, missed and not rebooked, owes money), and the answer to each call.
 *
 * The list is the server's (`GET /api/recalls`); it is read when this tab is opened, on a branch
 * switch, and after a booking. No answer / Call later / Not interested (and their Undo) change the
 * cards on screen without a re-read. The Owes money chip exists only when the server sent that
 * group: a person without money access never receives it.
 */

type ListResponse = {
  groups: Partial<Record<RecallGroup, RecallCard[]>>;
  counts: Partial<Record<RecallGroup, number>>;
  months: number;
  truncated: boolean;
  includesMoney: boolean;
};

const GROUPS: { id: RecallGroup; en: string; ar: string; emptyEn: string; emptyAr: string }[] = [
  { id: "checkup", en: "Check-up due", ar: "ميعاد كشف", emptyEn: "No one is due for a check-up.", emptyAr: "مفيش حد عليه ميعاد كشف." },
  { id: "plan", en: "Unfinished plan", ar: "خطة مكملتش", emptyEn: "No unfinished plans.", emptyAr: "مفيش خطط مكملتش." },
  { id: "missed", en: "Missed, not rebooked", ar: "فوّت ومحجزش", emptyEn: "No missed visits to follow up.", emptyAr: "مفيش حد فوّت ومحجزش." },
  { id: "owes", en: "Owes money", ar: "عليه فلوس", emptyEn: "No one owes money.", emptyAr: "مفيش حد عليه فلوس." },
];

const INPUT = "w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm font-semibold text-ink outline-none focus:border-ink";
const PILL =
  "inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-surface px-3 text-sm font-bold text-ink transition-colors hover:border-ink-muted hover:bg-surface-subtle disabled:opacity-50 md:px-4";
const ICON =
  "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink-muted transition-colors hover:border-ink-muted hover:text-ink";
const YELLOW = "bg-accent text-ink-on-accent";
const UNDO_MS = 8000;

class RecallError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(`recalls ${status} ${code}`);
  }
}

/** Our own words for a failed call, keyed on the HTTP status and code — never the server's English. */
function errorText(e: unknown, isAr: boolean, loading = false): string {
  const status = e instanceof RecallError ? e.status : 0;
  const code = e instanceof RecallError ? e.code : "";
  if (code === "branch_forbidden") return isAr ? "اختار فرع من فروعك." : "Choose one of your branches.";
  if (code === "branch_required") return isAr ? "الفرع ده مش موجود، اختار فرع تاني." : "That branch was not found. Choose another one.";
  if (status === 401) return isAr ? "سجّل دخول تاني." : "Please sign in again.";
  if (status === 403) return isAr ? "مش مسموحلك بده." : "You don't have permission for this.";
  if (status === 404) return isAr ? "المريض ده مش موجود." : "This patient was not found.";
  if (status === 400) return isAr ? "في حاجة مش مظبوطة، جرّب تاني." : "Something was not right. Try again.";
  // Both places that show this put a "Try again" button right beside it.
  if (loading) return isAr ? "القايمة ما اتحمّلتش." : "The list did not load.";
  return isAr ? "ما اتحفظش. جرّب تاني." : "Not saved. Try again.";
}

async function authHeaders(): Promise<Record<string, string>> {
  const idToken = await auth.currentUser?.getIdToken();
  return idToken ? { Authorization: `Bearer ${idToken}` } : {};
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || data?.ok === false) throw new RecallError(res.status, typeof data?.code === "string" ? data.code : "");
  return data;
}

async function fetchRecalls(branchId: string): Promise<ListResponse> {
  // The clinic on screen, always — never the account's default clinic.
  const q = new URLSearchParams({ clinicId: getGlobalClinicId(), branchId });
  const res = await fetch(`/api/recalls?${q.toString()}`, { headers: await authHeaders() });
  return (await readJson(res)) as unknown as ListResponse;
}

async function postOutcome(body: Record<string, unknown>): Promise<void> {
  const res = await fetch("/api/recalls/outcome", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await authHeaders()) },
    body: JSON.stringify({ clinicId: getGlobalClinicId(), ...body }),
  });
  await readJson(res);
}

/** The list with one card taken out of its group, the chip count kept in step. */
function withoutCard(d: ListResponse, card: RecallCard): ListResponse {
  const list = d.groups[card.group] ?? [];
  const next = list.filter((c) => c.patientId !== card.patientId);
  if (next.length === list.length) return d;
  return { ...d, groups: { ...d.groups, [card.group]: next }, counts: { ...d.counts, [card.group]: next.length } };
}

/** The list with a card put back at `index` (or at the end), unless it is already there. */
function withCard(d: ListResponse, card: RecallCard, index: number): ListResponse {
  const list = d.groups[card.group] ?? [];
  if (list.some((c) => c.patientId === card.patientId)) return d;
  // Undo deleted the stored answer, so the card comes back with no answer tag.
  const fresh: RecallCard = { ...card };
  delete fresh.answer;
  const next = [...list];
  next.splice(index >= 0 && index <= next.length ? index : next.length, 0, fresh);
  return { ...d, groups: { ...d.groups, [card.group]: next }, counts: { ...d.counts, [card.group]: next.length } };
}

/** Days, worded the Egyptian way: يوم / يومين / ٣ أيام / ١١ يوم. */
function daysWord(n: number, isAr: boolean): string {
  if (!isAr) return `${n} day${n === 1 ? "" : "s"}`;
  if (n === 1) return "يوم";
  if (n === 2) return "يومين";
  if (n >= 3 && n <= 10) return `${n} أيام`;
  return `${n} يوم`;
}

/** A "YYYY-MM-DD" day as people say it, with the year when it is not this year. */
function dayText(ymd: string, todayYmd: string, isAr: boolean): string {
  const ms = Date.parse(`${ymd}T12:00:00Z`);
  if (!Number.isFinite(ms)) return ymd;
  const year = ymd.slice(0, 4);
  const withYear = year !== todayYmd.slice(0, 4);
  if (isAr) return `${arabicDayMonth(ms, "UTC")}${withYear ? ` ${year}` : ""}`;
  return new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" });
}

export default function RecallsTab() {
  const { language } = useLanguage();
  const { showToast } = useUI();
  const isAr = language === "ar";
  const { activeBranchId, scopeBranchId, ready } = useActiveBranch();
  const today = ymdInTimeZone(clinicTimeZone(), new Date());

  const [data, setData] = useState<ListResponse | null>(null);
  const [loading, setLoading] = useState(false);
  /** The last failed read (kept as the error, worded at render so a language switch needs no re-read). */
  const [loadErr, setLoadErr] = useState<unknown>(null);
  const [group, setGroup] = useState<RecallGroup>("checkup");
  const [booking, setBooking] = useState<{ card: RecallCard; target: BookingTarget } | null>(null);
  /** The Not interested card that Undo can bring back: where it sat, and the branch it was on. */
  const [undo, setUndo] = useState<{ card: RecallCard; index: number; branch: string } | null>(null);
  const undoTimer = useRef<number | null>(null);
  const lastRemoved = useRef<{ key: string; index: number; branch: string } | null>(null);
  const seq = useRef(0);
  /** A list read is in flight (the state, readable after an await). */
  const loadingRef = useRef(false);
  /** The branch on screen right now, so a reply (or a late re-read) for another branch is dropped. */
  const branchNow = useRef(activeBranchId);
  branchNow.current = activeBranchId;

  /**
   * Read the list for the branch on screen. A full load (first open, branch switch, Try again)
   * clears the list first, so another branch's patients and money are never shown under this one;
   * a quiet load (after a booking, or an Undo that raced a read) keeps the cards while it reads. Either way the answers are
   * locked until the read is back, and only the newest read for the current branch is kept.
   */
  const load = useCallback(
    async (quiet = false) => {
      const branch = activeBranchId;
      if (branch !== branchNow.current) return;
      const mine = ++seq.current;
      setLoading(true);
      loadingRef.current = true;
      if (!quiet) {
        setData(null);
        setLoadErr(null);
      }
      const current = () => mine === seq.current && branch === branchNow.current;
      try {
        const next = await fetchRecalls(branch);
        if (!current()) return;
        setData(next);
        setLoadErr(null);
      } catch (e) {
        if (!current()) return;
        console.error("Recalls list failed:", e);
        setLoadErr(e);
      } finally {
        if (current()) {
          setLoading(false);
          loadingRef.current = false;
        }
      }
    },
    [activeBranchId],
  );

  // Read once the branch on screen is known, and again whenever it changes.
  useEffect(() => {
    if (!ready) return;
    void load();
  }, [ready, load]);

  useEffect(
    () => () => {
      if (undoTimer.current) window.clearTimeout(undoTimer.current);
    },
    [],
  );

  const groups = GROUPS.filter((g) => g.id !== "owes" || data?.includesMoney === true);
  // The Owes chip can vanish (another branch, money access taken away); fall back to the first group.
  const current: RecallGroup = groups.some((g) => g.id === group) ? group : "checkup";
  const cards = data?.groups[current] ?? [];

  /**
   * Send an answer. No answer / Call later / Not interested all hide the card (the list's own
   * rules), so on success the card simply leaves the list on screen, with its chip count, and
   * nothing is read again. A booking changes which groups the patient is in, so it re-reads.
   */
  const answer = async (card: RecallCard, body: Record<string, unknown>, okText: string | null): Promise<boolean> => {
    // Where the card sat, so an Undo can put it back in the same place without a re-read.
    const index = data?.groups[card.group]?.findIndex((c) => c.patientId === card.patientId) ?? -1;
    const branch = activeBranchId;
    try {
      await postOutcome({ patientId: card.patientId, group: card.group, ...(scopeBranchId ? { branchId: scopeBranchId } : {}), ...body });
      if (body.outcome === "booked") {
        void load(true);
      } else {
        // An answer hides the patient in this group for every branch view, so removing it is right
        // whichever list is on screen now.
        setData((d) => (d ? withoutCard(d, card) : d));
        lastRemoved.current = { key: `${card.group}_${card.patientId}`, index, branch };
      }
      if (okText) showToast(okText, "success");
      return true;
    } catch (e) {
      console.error("Recall answer failed:", e);
      showToast(errorText(e, isAr), "error");
      return false;
    }
  };

  const showUndo = (card: RecallCard) => {
    if (undoTimer.current) window.clearTimeout(undoTimer.current);
    const removed = lastRemoved.current;
    const fromAnswer = removed && removed.key === `${card.group}_${card.patientId}` ? removed : null;
    setUndo({ card, index: fromAnswer?.index ?? -1, branch: fromAnswer?.branch ?? activeBranchId });
    undoTimer.current = window.setTimeout(() => setUndo(null), UNDO_MS);
  };

  const runUndo = async () => {
    const u = undo;
    if (!u) return;
    const { card } = u;
    if (undoTimer.current) window.clearTimeout(undoTimer.current);
    setUndo(null);
    // Any read that was in flight, or starts while the undo is sent, may not include the patient.
    const seqBefore = seq.current;
    const quietBefore = !loadingRef.current;
    try {
      await postOutcome({ patientId: card.patientId, group: card.group, undo: true, ...(scopeBranchId ? { branchId: scopeBranchId } : {}) });
      showToast(isAr ? "رجع للقايمة" : "Back on the list", "success");
      if (u.branch === branchNow.current && quietBefore && seq.current === seqBefore && !loadingRef.current) {
        // Same list still on screen, nothing read meanwhile: put the card back where it was.
        setData((d) => (d ? withCard(d, card, u.index) : d));
      } else {
        // Another branch is on screen, or a read started before the undo landed: read again so
        // the list cannot come back without this patient.
        void load(true);
      }
    } catch (e) {
      console.error("Recall undo failed:", e);
      showToast(errorText(e, isAr), "error");
    }
  };

  const loadError = loadErr ? errorText(loadErr, isAr, true) : "";
  // The cards on screen first: an answered card leaves the list (and its chip) at once.
  const countOf = (id: RecallGroup) => data?.groups[id]?.length ?? data?.counts[id] ?? 0;
  const groupMeta = GROUPS.find((g) => g.id === current)!;

  return (
    <div className="space-y-3">
      {/* Drawn once the list is in, so the Owes chip never pops in after the others. */}
      {data && (
        <div className="flex flex-wrap gap-2" role="group" aria-label={isAr ? "المجموعات" : "Groups"}>
        {groups.map((g) => {
          const on = g.id === current;
          return (
            <button
              key={g.id}
              type="button"
              aria-pressed={on}
              onClick={() => setGroup(g.id)}
              className={`inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-full border px-4 text-sm font-bold transition-colors ${on ? "border-transparent bg-ink text-white" : "border-line bg-surface text-ink hover:border-ink-muted"}`}
            >
              {isAr ? g.ar : g.en}
              <span className={`font-figure text-[13px] ${on ? "opacity-90" : "text-ink-muted"}`}>{countOf(g.id)}</span>
            </button>
          );
        })}
        </div>
      )}

      {data && current === "checkup" && (
        <p className="text-xs font-semibold text-ink-muted">
          {isAr
            ? `اللي آخر زيارة ليهم عدّى عليها أكتر من ${data.months} ${data.months >= 3 && data.months <= 10 ? "شهور" : "شهر"}.`
            : `Patients whose last visit was more than ${data.months} month${data.months === 1 ? "" : "s"} ago.`}
        </p>
      )}

      {/* A re-read that failed while a list is on screen: say so, the cards may be out of date. */}
      {data && loadError && (
        <p className="flex flex-wrap items-center gap-2 text-xs font-semibold text-danger" role="alert">
          {loadError}
          <button type="button" onClick={() => void load()} className="font-bold underline">
            {isAr ? "جرّب تاني" : "Try again"}
          </button>
        </p>
      )}

      <section className="rounded-2xl border border-line bg-surface px-4">
        {!data && loading ? (
          <p className="flex items-center justify-center gap-2 py-10 text-sm font-semibold text-ink-muted">
            <Loader2 size={16} className="animate-spin" /> {isAr ? "بيحمّل…" : "Loading…"}
          </p>
        ) : !data && loadError ? (
          <div className="flex flex-col items-center gap-3 py-10">
            <p className="text-center text-sm font-semibold text-ink-muted">{loadError}</p>
            <button type="button" onClick={() => void load()} className={PILL}>
              {isAr ? "جرّب تاني" : "Try again"}
            </button>
          </div>
        ) : cards.length === 0 ? (
          <p className="py-10 text-center text-sm font-semibold text-ink-muted">{isAr ? groupMeta.emptyAr : groupMeta.emptyEn}</p>
        ) : (
          <ul className="divide-y divide-line">
            {cards.map((c) => (
              <RecallRow
                key={`${c.group}_${c.patientId}`}
                card={c}
                todayYmd={today}
                showMoney={data?.includesMoney === true}
                onBook={(card) =>
                  setBooking({ card, target: { patientId: card.patientId, patientName: card.name, patientPhone: card.phone || undefined, branchId: scopeBranchId || undefined } })
                }
                locked={loading}
                onAnswer={answer}
                onNotInterested={showUndo}
              />
            ))}
          </ul>
        )}
      </section>

      {data?.truncated && (
        <p className="text-center text-[11px] font-semibold text-ink-faint">
          {isAr ? "العيادة فيها سجلات كتير، فالقايمة ممكن تكون ناقصة شوية." : "The clinic has many records, so this list may be missing a few patients."}
        </p>
      )}

      <CallBookingHost
        reminder={null}
        target={booking?.target ?? null}
        onClose={() => setBooking(null)}
        onBooked={async () => {
          const card = booking?.card;
          if (!card) return;
          try {
            await postOutcome({ patientId: card.patientId, group: card.group, outcome: "booked", ...(scopeBranchId ? { branchId: scopeBranchId } : {}) });
          } finally {
            // The visit is booked either way: re-read so the card does not keep offering Book now.
            void load(true);
          }
        }}
      />

      {undo && (
        <div className="fixed inset-x-0 bottom-24 z-[150] flex justify-center px-4 md:bottom-6" role="status">
          <div className="flex items-center gap-3 rounded-2xl bg-ink-slab px-4 py-3 text-white shadow-lg">
            <span className="text-sm font-bold">
              {isAr ? `${undo.card.name}: اتسجل إنه مش مهتم` : `${undo.card.name}: marked not interested`}
            </span>
            <button type="button" onClick={() => void runUndo()} className={`h-9 rounded-full px-4 text-sm font-bold ${YELLOW}`}>
              {isAr ? "تراجع" : "Undo"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function RecallRow({
  card,
  todayYmd,
  showMoney,
  locked,
  onBook,
  onAnswer,
  onNotInterested,
}: {
  card: RecallCard;
  todayYmd: string;
  showMoney: boolean;
  /** True while the list is being read: no answer may be sent against a list that is changing. */
  locked: boolean;
  onBook: (c: RecallCard) => void;
  onAnswer: (c: RecallCard, body: Record<string, unknown>, okText: string | null) => Promise<boolean>;
  onNotInterested: (c: RecallCard) => void;
}) {
  const { language } = useLanguage();
  const isAr = language === "ar";
  const [mode, setMode] = useState<"idle" | "later" | "no">("idle");
  const [busy, setBusy] = useState(false);
  const [later, setLater] = useState<"hour" | "tomorrow" | "day">("hour");
  const [day, setDay] = useState(quickDate(todayYmd, "tomorrow"));
  const [reason, setReason] = useState("");

  const money = (n: number) => `${Math.round(n).toLocaleString("en-US")} ${currencyUnit("EGP", isAr)}`;
  const d = card.detail;
  const detail = (() => {
    switch (card.group) {
      case "checkup": {
        const last = d.lastVisitDate ? dayText(d.lastVisitDate, todayYmd, isAr) : "";
        const over = d.daysOverdue ?? 0;
        const late = over > 0 ? (isAr ? `متأخر ${daysWord(over, true)}` : `${daysWord(over, false)} overdue`) : isAr ? "ميعاده النهارده" : "due today";
        return isAr ? `آخر زيارة ${last} · ${late}` : `Last visit ${last} · ${late}`;
      }
      case "plan": {
        const title = d.planTitle || (isAr ? "خطة علاج" : "Treatment plan");
        return showMoney && d.planTotal ? `${title} · ${money(d.planTotal)}` : title;
      }
      case "missed": {
        const when = d.missedDate ? dayText(d.missedDate, todayYmd, isAr) : "";
        if (d.missedStatus === "Cancelled") return isAr ? `لغى ميعاده يوم ${when}` : `Cancelled the visit on ${when}`;
        return isAr ? `ماجاش ميعاده يوم ${when}` : `Did not come on ${when}`;
      }
      case "owes":
        return isAr ? `عليه ${money(d.balance ?? 0)}` : `Owes ${money(d.balance ?? 0)}`;
    }
  })();

  const tries = card.answer?.tries ?? 0;
  const booked = card.answer?.outcome === "booked";

  // Nothing can be sent while this card's own answer or a list read is in flight.
  const off = busy || locked;

  const send = async (outcome: RecallOutcome, extra: Record<string, unknown>, okText: string | null, onOk?: () => void) => {
    if (off) return;
    setBusy(true);
    const ok = await onAnswer(card, { outcome, ...extra }, okText);
    setBusy(false);
    if (ok) {
      setMode("idle");
      setReason("");
      onOk?.();
    }
  };

  const laterUntil = (): number => {
    if (later === "hour") return Date.now() + 60 * 60 * 1000;
    const ymd = later === "tomorrow" ? quickDate(todayYmd, "tomorrow") : day;
    return cairoInstant(ymd, "10:00", clinicTimeZone()).getTime();
  };

  const callIcon = card.phone ? (
    <a href={`tel:${card.phone}`} aria-label={isAr ? `كلّم ${card.name}` : `Call ${card.name}`} className={ICON}>
      <Phone size={16} />
    </a>
  ) : null;

  return (
    <li className="py-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:gap-5">
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Link href={`/patients/${encodeURIComponent(card.patientId)}`} className="text-[15px] font-bold text-ink hover:underline">
                {card.name || (isAr ? "مريض" : "Patient")}
              </Link>
              {tries > 0 && (
                <span className="rounded-full border border-line px-2 py-0.5 text-[11px] font-bold text-ink-muted">
                  {isAr ? "مردش" : "No answer"}{" "}
                  <span dir="ltr" className="font-figure">
                    ×{tries}
                  </span>
                </span>
              )}
              {booked && (
                <span className="rounded-full border border-line px-2 py-0.5 text-[11px] font-bold text-ink-muted">{isAr ? "اتحجز" : "Booked"}</span>
              )}
            </div>
            <p className="mt-0.5 text-sm font-semibold text-ink-body">{detail}</p>
            <p className="mt-1 font-figure text-xs font-bold text-ink-muted" dir="ltr">
              {card.phone || (isAr ? "مفيش رقم" : "No phone number")}
            </p>
          </div>
          {mode === "idle" && <div className="shrink-0 md:hidden">{callIcon}</div>}
        </div>

        {mode === "idle" && (
          <div className="grid w-full grid-cols-2 gap-2 md:flex md:w-auto md:shrink-0 md:justify-end">
            <button
              type="button"
              disabled={off}
              onClick={() => onBook(card)}
              className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-bold transition-[filter] hover:brightness-95 disabled:opacity-50 md:px-5 ${YELLOW}`}
            >
              <CalendarPlus size={15} /> {isAr ? "احجز" : "Book now"}
            </button>
            <button
              type="button"
              disabled={off}
              onClick={() =>
                void send("no_answer", {}, isAr ? "اتسجل إنه مردش. هيرجع يظهر بعد ساعتين." : "Saved as no answer. They come back in 2 hours.")
              }
              className={PILL}
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : <PhoneMissed size={14} className="max-md:hidden" />} {isAr ? "مردش" : "No answer"}
            </button>
            <button type="button" disabled={off} onClick={() => setMode("later")} className={PILL}>
              <Clock size={14} className="max-md:hidden" /> {isAr ? "كلّمه بعدين" : "Call later"}
            </button>
            <button type="button" disabled={off} onClick={() => setMode("no")} className={PILL}>
              <ThumbsDown size={14} className="max-md:hidden" /> {isAr ? "مش مهتم" : "Not interested"}
            </button>
            <div className="hidden md:flex">{callIcon}</div>
          </div>
        )}
      </div>

      {mode !== "idle" && (
        <div className="mx-auto mt-3 max-w-xl space-y-2 rounded-2xl border border-line bg-surface-subtle p-3 md:me-0 md:ms-0">
          {mode === "later" ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "hour", en: "In 1 hour", ar: "بعد ساعة" },
                  { id: "tomorrow", en: "Tomorrow 10:00", ar: "بكرة الساعة 10 الصبح" },
                  { id: "day", en: "Pick a day", ar: "اختار يوم" },
                ] as const
              ).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setLater(c.id)}
                  className={`h-9 rounded-full border px-3 text-xs font-bold ${later === c.id ? `border-transparent ${YELLOW}` : "border-line bg-surface text-ink"}`}
                >
                  {isAr ? c.ar : c.en}
                </button>
              ))}
              {later === "day" && (
                <input
                  type="date"
                  value={day}
                  min={quickDate(todayYmd, "tomorrow")}
                  onChange={(e) => setDay(e.target.value)}
                  aria-label={isAr ? "اليوم" : "Day"}
                  className="h-9 rounded-lg border border-line bg-surface px-2 text-xs font-bold text-ink"
                />
              )}
            </div>
          ) : (
            <input
              value={reason}
              maxLength={200}
              onChange={(e) => setReason(e.target.value)}
              placeholder={isAr ? "ليه؟ (اختياري)" : "Why? (optional)"}
              className={INPUT}
            />
          )}
          <div className="flex justify-center gap-2 md:justify-start">
            <button
              type="button"
              disabled={off || (mode === "later" && later === "day" && (!day || day < quickDate(todayYmd, "tomorrow")))}
              onClick={() =>
                mode === "later"
                  ? void send("call_later", { laterUntilMs: laterUntil() }, isAr ? "تمام، هيرجع يظهر في الميعاد اللي اخترته." : "Done. They come back at the time you chose.")
                  : void send("not_interested", reason.trim() ? { reason: reason.trim() } : {}, null, () => onNotInterested(card))
              }
              className={`inline-flex h-10 items-center gap-1.5 rounded-full px-5 text-sm font-bold disabled:opacity-50 ${YELLOW}`}
            >
              {busy && <Loader2 size={14} className="animate-spin" />}
              {isAr ? "احفظ" : "Save"}
            </button>
            <button type="button" onClick={() => setMode("idle")} className="h-10 rounded-full px-3 text-sm font-bold text-ink-muted hover:text-ink">
              {isAr ? "إلغاء" : "Cancel"}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
