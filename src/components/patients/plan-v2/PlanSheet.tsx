"use client";

/**
 * The plan sheet: one row per treatment, in order, Excel-like — every column a dropdown with search
 * (treatment → price, visits and minutes fill themselves in). Under each row its visits, as
 * sub-lines ("Visit 1 of 3 · Cleaning", which plan visit it falls on, "+ Same visit" to join the
 * one above). Up/down arrows and drag to reorder; tick boxes for "Move to visit" and "Delete".
 *
 * Part 8: each job has its row buttons, in the prototype's order Cancel · Start · treatment, and a
 * Bill button that turns "Paid"; ticked jobs get the quick buttons Charge / Start / Complete / Bill /
 * Cancel. A started job is blue, a done one green, a cancelled one greyed. A charged job's treatment,
 * teeth and money are locked here (its charge stands; it is changed in Clinical notes).
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Ban, Check, ChevronDown, ChevronUp, GripVertical, Plus, Trash2, X } from "lucide-react";
import LinePicker, { type PickOption } from "./LinePicker";
import css from "./PlanSheet.module.css";
import {
  addRow,
  closeDropdown,
  deleteTicked,
  dragTo,
  moveTickedToVisit,
  moveUpDown,
  parseNumberInput,
  pickService,
  serviceOf,
  showAll,
  toggleLineTooth,
  toggleTick,
  updateLine,
  visibleLines,
  type BuilderCtx,
  type BuilderState,
  type Col,
  type ServiceLike,
} from "./builderState";
import {
  autoVisits,
  filterChipText,
  hasPerVisit,
  isLiveLine,
  lineDefaults,
  lineGross,
  lineNet,
  lineVisitIndexes,
  optionTotals,
  type PlanLine,
  type PlanOption,
  type ScheduledVisit,
} from "@/lib/plansV2";
import { resolveListPrice } from "@/lib/discountMath";
import { nextAction, stateWords, type LineProgress } from "@/lib/planProgress";
import { PLAN_JOB_WORDS, canDo, isLocked, say, type JobKind, type Words } from "./jobActions";
import { bookedWords, planItemKey, type Booking } from "@/lib/planBooking";
import { treatmentOptions, waitWord as waitWordIn } from "./pickOptions";

const UPPER = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28];
const LOWER = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];
const WAITS = [0, 7, 14, 30, 60, 90, 180];

export type Person = { id: string; name: string };

/** The job buttons (part 8). Absent on a screen that only builds plans. */
export type SheetJobs = {
  progress: ReadonlyMap<string, LineProgress>;
  /** Why the buttons are off (a Finished plan); null = on. An unsaved plan saves first when pressed. */
  gate: Words | null;
  can: { edit: boolean; delete: boolean; bill: boolean };
  busy: boolean;
  run: (kind: JobKind, lineIds: string[]) => void;
  /** Charged notes whose line left the plan: shown, never charged again. */
  orphans: Array<{ lineId: string; label: string }>;
  /** The plan's dentist: a line naming none is charged to them; neither = "Pick a dentist first." */
  planDentistId: string;
  orphanWords: string;
  /** line+visit → the live appointment holding it (part 9, lib/planBooking). Read only. */
  booked?: ReadonlyMap<string, Booking>;
};
export type PayerChoice = { id: string; name: string; priceListId: string; allowed: boolean };

const fmt = (n: number) => (Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });

/**
 * A number box (price, discount, minutes). While it is being typed in, the raw text is kept, so a
 * point ("12.") or Arabic digits ("١٢٫٥") are not wiped mid-number; it is read when the box is left
 * (or Enter). Blank or nonsense = 0. Never below 0.
 */
function NumberCell({
  value,
  onCommit,
  ariaLabel,
  className,
  blankZero = false,
  numeric = false,
  disabled = false,
}: {
  value: number;
  onCommit: (n: number) => void;
  ariaLabel: string;
  className: string;
  /** Show an empty box (placeholder 0) for 0. */
  blankZero?: boolean;
  /** Whole numbers only (minutes). */
  numeric?: boolean;
  /** A charged job's money is locked (part 8). */
  disabled?: boolean;
}) {
  const [text, setText] = useState<string | null>(null);
  const idle = blankZero && !value ? "" : String(value);
  return (
    <input
      inputMode={numeric ? "numeric" : "decimal"}
      aria-label={ariaLabel}
      disabled={disabled}
      placeholder="0"
      value={text ?? idle}
      onFocus={() => setText(idle)}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        if (text !== null) {
          const n = parseNumberInput(text);
          onCommit(Math.max(0, n === null ? 0 : n));
        }
        setText(null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      className={className}
    />
  );
}

export default function PlanSheet({
  state,
  act,
  ctx,
  option,
  schedule,
  services,
  dentists,
  payers,
  planDentistName,
  currencyLabel,
  onPlanDiscount,
  jobs,
  onFit,
  onNarrowAdd,
  flashId = null,
}: {
  state: BuilderState;
  act: (fn: (s: BuilderState) => BuilderState) => void;
  ctx: BuilderCtx;
  option: PlanOption;
  schedule: ScheduledVisit[];
  services: ServiceLike[];
  dentists: Person[];
  payers: PayerChoice[];
  planDentistName: string;
  currencyLabel: string;
  onPlanDiscount: (value: number, mode: "pct" | "amount") => void;
  jobs?: SheetJobs;
  /** Told when the sheet changes arrangement (a phone/tablet sheet adds differently). */
  onFit?: (fit: "wide" | "mid" | "narrow") => void;
  /** On a narrow sheet "Add a treatment" opens the full-screen Add screen instead of a waiting row. */
  onNarrowAdd?: () => void;
  /** The card just added on a narrow sheet: flashed briefly and scrolled into view. */
  flashId?: string | null;
}) {
  const ar = ctx.lang === "ar";
  const lang = ctx.lang;
  const prog = (id: string) => jobs?.progress.get(id);
  const gateTip = jobs?.gate ? say(jobs.gate, lang) : undefined;
  const lockTip = say(PLAN_JOB_WORDS.locked, lang);
  // Who may press what: the procedures route's own permissions (create/status = edit; a charged
  // job's cancel = delete) and the ledger's for Bill. Hidden when not allowed.
  const allowed = (kind: JobKind, p: LineProgress | undefined) =>
    !!jobs &&
    (kind === "bill" ? jobs.can.bill : kind === "cancel" && p && p.state !== "planned" ? jobs.can.edit && jobs.can.delete : jobs.can.edit);
  const [drag, setDrag] = useState<{ id: string; over: string | null } | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  // "Move to visit…" opens towards the side with room (a phone's edge is close).
  const [moveEnd, setMoveEnd] = useState(false);
  // The sheet's own width picks its arrangement (PlanSheet.module.css): one line, two lines, cards.
  const boxRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<"wide" | "mid" | "narrow">("wide");
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      setFit(w >= 1500 ? "wide" : w >= 1090 ? "mid" : "narrow");
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // The builder learns the arrangement (a tooth tap only marks it on a narrow sheet).
  useEffect(() => {
    onFit?.(fit);
    // Only when the arrangement changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fit]);
  const narrow = fit === "narrow";
  // Narrow: cards are closed; a tap opens one (one at a time).
  const [openCard, setOpenCard] = useState<string | null>(null);
  // The card just added: brought into view (it flashes through its row colour).
  useEffect(() => {
    if (!flashId) return;
    const el = boxRef.current?.querySelector(`[data-line="${CSS.escape(flashId)}"]`);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [flashId]);
  const add = () => (narrow && onNarrowAdd ? onNarrowAdd() : act(addRow));
  const addWords = state.ft.length
    ? ar ? `ضيف علاج لـ ${state.ft.map(ctx.toothLabel).join(" ")}` : `Add a treatment for ${state.ft.map(ctx.toothLabel).join(" ")}`
    : ar ? "ضيف علاج" : "Add a treatment";
  const { draft, lines } = visibleLines(state);
  const rows = draft ? [draft, ...lines] : lines;
  const live = option.lines.filter(isLiveLine);
  const totals = optionTotals(option, state.plan.planDiscount);
  const visitOf = lineVisitIndexes(schedule);
  const label = ctx.toothLabel;
  const teethText = (t: number[]) => t.map(label).join(" ");
  const isOpen = (id: string, col: Col) => !!state.dd && state.dd.lineId === id && state.dd.col === col;
  const toggle = (id: string, col: Col) => act((s) => (isOpen(id, col) ? closeDropdown(s, ctx) : { ...s, dd: { lineId: id, col }, sel: id }));
  const close = () => act((s) => closeDropdown(s, ctx));
  const upd = (id: string, patch: Partial<PlanLine>) => act((s) => updateLine(s, id, patch, ctx));
  const payerName = (id: string) => payers.find((p) => p.id === (id || "private"))?.name || (ar ? "خاص" : "Private");
  const dentistName = (id: string) => (id ? dentists.find((d) => d.id === id)?.name || planDentistName : planDentistName);
  const waitWord = (d: number) => waitWordIn(d, ar);
  const ticked = state.ticked.filter((id) => option.lines.some((l) => l.id === id));
  const tickedLines = option.lines.filter((l) => ticked.includes(l.id));
  const quick = (kind: JobKind) => tickedLines.filter((l) => canDo(kind, prog(l.id), l) && allowed(kind, prog(l.id))).map((l) => l.id);
  const QUICK: Array<{ kind: JobKind; en: string; ar: string }> = [
    { kind: "charge", en: "Charge", ar: "احسب" },
    { kind: "start", en: "Start", ar: "ابدأ" },
    { kind: "complete", en: "Complete", ar: "خلّص" },
    { kind: "bill", en: "Bill", ar: "ادفع" },
    { kind: "cancel", en: "Cancel", ar: "إلغاء" },
  ];
  const chip = state.ft.length ? filterChipText(state.ft.map(label), lines.filter(isLiveLine).length, ctx.lang) : "";
  // The column names: the header row on a wide sheet, the field labels on a narrow one.
  const H = {
    tx: ar ? "العلاج" : "Treatment",
    teeth: ar ? "الأسنان" : "Teeth",
    visits: ar ? "الزيارات" : "Visits",
    wait: ar ? "استنى بعدها" : "Wait after",
    min: ar ? "دقايق" : "Min",
    dr: ar ? "الدكتور" : "Dentist",
    pay: ar ? "مين يدفع" : "Who pays",
    price: ar ? "السعر" : "Price",
    disc: ar ? "خصم" : "Discount",
    total: ar ? "الإجمالي" : "Total",
  };
  const lbl = `${css.lbl} text-[11px] font-bold uppercase tracking-wider text-ink-muted`;
  const lbl2 = `${css.lbl2} text-[11px] font-bold uppercase tracking-wider text-ink-muted`;

  return (
    <div ref={boxRef} className={`rounded-2xl border border-line bg-surface ${css[fit]}`} data-tour="plan-v2-sheet">
      {/* Toolbar: ticks, the filter chip, "+ Add a treatment". */}
      <div className="flex min-h-[56px] flex-wrap items-center gap-2.5 border-b border-line px-4 py-2.5">
        <span className="text-[15px] font-black text-ink">{ar ? "العلاجات" : "Treatments"}</span>
        {ticked.length > 0 ? (
          <span className="flex flex-wrap items-center gap-2">
            <span className="flex h-7 items-center rounded-full bg-ink-slab px-2.5 text-[12px] font-bold text-white">
              {ar ? `${ticked.length} متعلّم` : `${ticked.length} ticked`}
            </span>
            {jobs &&
              QUICK.map((q) => {
                const ids = quick(q.kind);
                if (!ids.length) return null;
                return (
                  <button
                    key={q.kind}
                    type="button"
                    disabled={jobs.busy || !!jobs.gate}
                    title={gateTip}
                    onClick={() => jobs.run(q.kind, ids)}
                    className={`h-9 rounded-xl border px-3 text-[13px] font-bold disabled:opacity-40 ${
                      q.kind === "cancel" ? "border-danger/30 bg-danger-tint text-danger hover:border-danger/50" : "border-ink-slab bg-ink-slab text-white hover:bg-ink-strong"
                    }`}
                  >
                    {ar ? q.ar : q.en} · {ids.length}
                  </button>
                );
              })}
            <span className="relative">
              <button
                type="button"
                onClick={(e) => {
                  // Open towards the side with room for the 176px list.
                  const r = e.currentTarget.getBoundingClientRect();
                  const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
                  setMoveEnd(rtl ? r.right - 176 < 8 : r.left + 176 > window.innerWidth - 8);
                  setMoveOpen((v) => !v);
                }}
                disabled={!schedule.length}
                className="h-9 rounded-xl border border-line-strong bg-surface px-3 text-[13px] font-bold text-ink hover:bg-surface-subtle disabled:opacity-40"
              >
                {ar ? "انقل لزيارة…" : "Move to visit…"}
              </button>
              {moveOpen && (
                <span
                  className={`absolute ${moveEnd ? "end-0" : "start-0"} top-full z-[60] mt-1 flex max-h-64 w-44 max-w-[calc(100vw-16px)] flex-col overflow-y-auto rounded-xl border border-line bg-surface py-1 shadow-xl`}
                >
                  {schedule.map((v) => (
                    <button
                      key={v.index}
                      type="button"
                      onClick={() => {
                        setMoveOpen(false);
                        act((s) => moveTickedToVisit(s, v.index));
                      }}
                      className="px-3 py-2 text-start text-[13px] font-semibold text-ink hover:bg-surface-subtle"
                    >
                      {ar ? `زيارة ${v.index + 1}` : `Visit ${v.index + 1}`}
                    </button>
                  ))}
                </span>
              )}
            </span>
            <button
              type="button"
              onClick={() => act((s) => deleteTicked({ ...s, ticked: s.ticked.filter((id) => !isLocked(prog(id))) }))}
              className="flex h-9 items-center gap-1.5 rounded-xl border border-danger/30 bg-danger-tint px-3 text-[13px] font-bold text-danger hover:border-danger/50"
            >
              <Trash2 size={14} aria-hidden /> {ar ? "شيل من الخطة" : "Remove from plan"}
            </button>
            <button type="button" onClick={() => act((s) => ({ ...s, ticked: [] }))} className="h-9 px-2 text-[13px] font-semibold text-ink-body underline">
              {ar ? "إلغاء التعليم" : "Clear"}
            </button>
          </span>
        ) : (
          <span className="text-[12.5px] font-medium text-ink-muted">
            {ar ? "علّم سطور عشان تنقلها لزيارة أو تشيلها مرة واحدة" : "Tick lines to move them to a visit or remove several at once"}
          </span>
        )}
        {chip && (
          <span className="flex h-8 items-center gap-1.5 rounded-full bg-accent ps-3 pe-1 text-[13px] font-bold text-ink-on-accent">
            {chip}
            <button
              type="button"
              onClick={() => act(showAll)}
              className="h-6 rounded-full bg-ink-slab px-2.5 text-[12px] font-bold text-white"
            >
              {ar ? "اعرض الكل" : "Show all"}
            </button>
          </span>
        )}
        <span className="flex-1" />
        {/* On a phone the builder also puts one right under the chart, and one under the last card. */}
        <button
          type="button"
          onClick={add}
          data-tour="plan-v2-add"
          className="flex h-10 items-center gap-2 rounded-xl bg-ink-slab px-4 text-[14px] font-bold text-white transition-colors hover:bg-ink-strong"
        >
          <Plus size={16} aria-hidden />
          {addWords}
        </button>
      </div>

      {/* No sideways scroll at any width: the rows rearrange themselves instead (see the CSS module). */}
      <div>
        <div>
          <div className={`${css.head} border-b border-line bg-surface-subtle text-[11px] font-bold uppercase tracking-wider text-ink-muted`}>
            {/* A 32px place to tap around a 16px box. */}
            <label className={`${css.tick} relative -m-2 flex h-8 w-8 cursor-pointer items-center justify-center`}>
              <input
                type="checkbox"
                aria-label={ar ? "علّم الكل" : "Tick all"}
                checked={live.length > 0 && live.every((l) => state.ticked.includes(l.id))}
                onChange={(e) => act((s) => ({ ...s, ticked: e.target.checked ? lines.filter(isLiveLine).map((l) => l.id) : [] }))}
                className="h-4 w-4 cursor-pointer rounded border-line-strong"
              />
            </label>
            <span className={css.tickAll}>{ar ? "علّم الكل" : "Tick all"}</span>
            <span className={css.num}>#</span>
            <span className={css.tx}>{H.tx}</span>
            <span className={css.teeth}>{H.teeth}</span>
            <span className={css.visits}>{H.visits}</span>
            <span className={css.wait}>{H.wait}</span>
            <span className={css.min}>{H.min}</span>
            <span className={css.dr}>{H.dr}</span>
            <span className={css.pay}>{H.pay}</span>
            <span className={`${css.price} text-end`}>{H.price}</span>
            <span className={css.disc}>{H.disc}</span>
            <span className={css.total}>{H.total}</span>
            <span className={`${css.bill} text-center`}>{jobs?.can.bill ? (ar ? "الدفع" : "Bill") : ""}</span>
          </div>

          {rows.length === 0 && (
            <p className="px-4 py-8 text-center text-[13.5px] font-medium text-ink-muted">
              {state.ft.length
                ? ar ? `مفيش حاجة في الخطة على ${teethText(state.ft)} لسه.` : `Nothing planned on ${teethText(state.ft)} yet.`
                : ar ? "الاختيار ده فاضي. دوس على سنة في الرسمة، أو «ضيف علاج» فوق." : "This option is empty. Tap a tooth on the chart, or press Add a treatment above."}
            </p>
          )}

          {rows.map((line, idx) => {
            const isDraft = line.id === state.draftId;
            const svc = line.serviceId ? serviceOf(ctx, line.serviceId) : null;
            const base = lineDefaults(svc).visits;
            const pos = live.findIndex((l) => l.id === line.id);
            const firstVisible = isDraft ? false : idx === (draft ? 1 : 0);
            const lastVisible = isDraft ? true : idx === rows.length - 1;
            const per = hasPerVisit(line, base);
            const gross = lineGross(line);
            const net = lineNet(line);
            const weeks = visitOf.get(line.id) || [];
            const sel = state.sel === line.id;
            const p = isDraft ? undefined : prog(line.id);
            const locked = isLocked(p);
            const cancelled = line.cancelled === true;
            const next = p ? nextAction(p, line) : { kind: "none" as const };
            const off = !!jobs && (jobs.busy || !!jobs.gate);
            const tone =
              p?.state === "started" ? "bg-info-tint" : p?.state === "done" ? "bg-ok-tint" : cancelled ? "bg-surface-subtle opacity-60" : "";
            // Narrow: closed to one tight block until tapped (a waiting new row is always open).
            const shut = narrow && !isDraft && openCard !== line.id;
            const flash = flashId === line.id;

            const txOpts: PickOption[] = treatmentOptions(services, ctx, line.payerId, currencyLabel, line.serviceId);
            const thOpts: PickOption[] = [
              { key: "mouth", label: ar ? "الفم كله" : "Full mouth", sub: ar ? "مش على سنة معينة" : "Not one tooth", on: line.teeth.length === 0 },
              ...[...UPPER, ...LOWER].map((t) => ({ key: String(t), label: label(t), sub: `FDI ${t}`, on: line.teeth.includes(t), find: String(t) })),
            ];
            const viOpts: PickOption[] = [1, 2, 3, 4, 5, 6, 8, 10].map((n) => ({
              key: String(n),
              label: ar ? (n === 1 ? "زيارة" : `${n} زيارات`) : n === 1 ? "1 visit" : `${n} visits`,
              sub: n === autoVisits(base, line.pricingMode, line.teeth.length, line.perVisit) ? (ar ? "من قايمة الأسعار" : "From the price list") : "",
              on: line.visits === n,
            }));
            const waOpts: PickOption[] = Array.from(new Set([...WAITS, line.waitDays])).sort((a, b) => a - b).map((d) => ({
              key: String(d),
              label: waitWord(d),
              sub: d === lineDefaults(svc).waitDays ? (ar ? "من قايمة الأسعار" : "From the price list") : d === 0 ? (ar ? "اللي بعده يتعمل على طول" : "The next one can follow straight away") : ar ? "قبل العلاج اللي بعده على نفس السنة" : "Before the next treatment on the same tooth",
              on: line.waitDays === d,
            }));
            const drOpts: PickOption[] = [
              { key: "", label: planDentistName || (ar ? "دكتور الخطة" : "Plan's dentist"), sub: ar ? "دكتور الخطة" : "The plan's dentist", on: !line.dentistId },
              ...dentists.map((d) => ({ key: d.id, label: d.name, on: line.dentistId === d.id })),
            ];
            const paOpts: PickOption[] = payers.map((p) => ({
              key: p.id,
              label: p.name,
              sub: p.allowed
                ? p.priceListId ? (ar ? "بأسعار قايمته" : "On its own price list") : ar ? "المريض بيدفع" : "The patient pays"
                : ar ? "محتاجة موافقة · مش مسموحة في الخطط" : "Needs approval · not allowed in plans",
              disabled: !p.allowed,
              on: (line.payerId || "private") === p.id,
            }));

            return (
              <div
                key={line.id}
                data-line={line.id}
                onDragOver={(e) => {
                  if (!drag || isDraft) return;
                  e.preventDefault();
                  if (drag.over !== line.id) setDrag({ ...drag, over: line.id });
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (drag && drag.over && drag.id !== drag.over) act((s) => dragTo(s, drag.id, drag.over as string));
                  setDrag(null);
                }}
                className={`${css.row} ${shut ? css.shut : ""} border-b border-line transition-colors ${narrow ? "duration-700" : ""} ${isDraft || flash ? "bg-accent-tint" : tone || (sel ? "bg-surface-subtle" : "bg-surface")} ${
                  drag?.id === line.id ? "opacity-45" : ""
                } ${drag && drag.over === line.id && drag.id !== line.id ? "shadow-[inset_0_3px_0_var(--color-ink-slab)]" : ""}`}
                onClick={(e) => {
                  if (!sel) act((s) => ({ ...s, sel: line.id }));
                  // A tap on a closed card (not on one of its buttons) opens it, and closes the other.
                  if (shut && !(e.target as HTMLElement).closest("button, input, label, a, [role='listbox']")) {
                    setOpenCard(line.id);
                    if (state.dd) close();
                  }
                }}
              >
                <div className={css.grid}>
                  {isLiveLine(line) ? (
                    <label className={`${css.tick} relative -m-2 flex h-8 w-8 cursor-pointer items-center justify-center`}>
                      <input
                        type="checkbox"
                        aria-label={ar ? "علّم السطر" : "Tick this line"}
                        checked={state.ticked.includes(line.id)}
                        onChange={() => act((s) => toggleTick(s, line.id))}
                        className="h-4 w-4 cursor-pointer rounded border-line-strong"
                      />
                    </label>
                  ) : (
                    <span className={css.tick} />
                  )}
                  <span className={`${css.order} ${css.foot} flex items-center`}>
                    <span
                      draggable={!isDraft}
                      onDragStart={() => setDrag({ id: line.id, over: line.id })}
                      onDragEnd={() => setDrag(null)}
                      className={`${css.grip} flex h-8 w-4 items-center justify-center text-ink-faint ${isDraft ? "opacity-30" : "cursor-grab"}`}
                      aria-label={ar ? "اسحب عشان تغيّر الترتيب" : "Drag to reorder"}
                    >
                      <GripVertical size={14} aria-hidden />
                    </span>
                    <button
                      type="button"
                      aria-label={ar ? "لفوق" : "Move up"}
                      disabled={isDraft || firstVisible}
                      onClick={() => act((s) => moveUpDown(s, line.id, -1))}
                      className="flex h-8 w-8 items-center justify-center rounded-md text-ink-body hover:bg-surface-muted disabled:opacity-30"
                    >
                      <ArrowUp size={13} aria-hidden />
                    </button>
                    <button
                      type="button"
                      aria-label={ar ? "لتحت" : "Move down"}
                      disabled={isDraft || lastVisible}
                      onClick={() => act((s) => moveUpDown(s, line.id, 1))}
                      className="flex h-8 w-8 items-center justify-center rounded-md text-ink-body hover:bg-surface-muted disabled:opacity-30"
                    >
                      <ArrowDown size={13} aria-hidden />
                    </button>
                  </span>
                  <span className={`${css.num} text-[12px] font-bold tabular-nums text-ink-muted`}>{pos >= 0 ? pos + 1 : "·"}</span>
                  {/* A closed card on a phone: treatment, then teeth · dentist · total. Tap to open. */}
                  <span className={`${css.sum} min-w-0`}>
                    <span className="flex items-center gap-1">
                      <span className={`min-w-0 flex-1 truncate text-[14px] font-bold ${cancelled ? "text-ink-faint line-through" : "text-ink"}`}>
                        {line.serviceName ? (ar && svc?.nameAr) || line.serviceName : ar ? "اختار علاج…" : "Choose a treatment…"}
                      </span>
                      <ChevronDown size={15} className="shrink-0 text-ink-muted" aria-hidden />
                    </span>
                    <span className="block truncate text-[12.5px] font-medium text-ink-muted">
                      {[
                        line.teeth.length ? teethText(line.teeth) : ar ? "الفم كله" : "Full mouth",
                        dentistName(line.dentistId) ? (ar ? `د. ${dentistName(line.dentistId)}` : `Dr ${dentistName(line.dentistId)}`) : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      {" · "}
                      <b className="font-black tabular-nums text-ink">
                        {fmt(net)} {currencyLabel}
                      </b>
                    </span>
                  </span>

                  {/* Cancel · Start (prototype order), then the treatment. */}
                  <div className={`${css.cancel} ${css.foot}`}>
                    {p && jobs && canDo("cancel", p, line) && allowed("cancel", p) ? (
                      <button
                        type="button"
                        aria-label={ar ? "إلغاء العلاج ده" : "Cancel this treatment"}
                        title={gateTip || (ar ? "إلغاء العلاج ده" : "Cancel this treatment")}
                        disabled={off}
                        onClick={() => jobs.run("cancel", [line.id])}
                        className={`${css.cancelBtn} flex h-7 w-7 items-center justify-center gap-1.5 rounded-lg text-ink-faint hover:bg-danger-tint hover:text-danger disabled:opacity-40`}
                      >
                        <Ban size={14} aria-hidden />
                        <span className={css.cancelWord}>{ar ? "إلغاء" : "Cancel"}</span>
                      </button>
                    ) : null}
                  </div>
                  <div className={`${css.act} ${css.foot}`}>
                    {p && jobs && !cancelled && (next.kind === "complete" || canDo("start", p, line)) && allowed(next.kind === "complete" ? "complete" : "start", p) ? (
                      <button
                        type="button"
                        disabled={off}
                        title={
                          gateTip ||
                          (next.kind === "complete"
                            ? ar ? "علّم الزيارة دي خلصت" : "Mark this visit done"
                            : next.kind === "continue"
                              ? ar ? `ابدأ زيارة ${next.visit}` : `Start visit ${next.visit}`
                              : ar ? "ابدأ: يتحسب ويتضاف للملاحظات الإكلينيكية" : "Start: charge it and add it to Clinical notes")
                        }
                        onClick={() => jobs.run(next.kind === "complete" ? "complete" : "start", [line.id])}
                        className={`h-8 rounded-lg px-2 text-[12px] font-bold disabled:opacity-40 ${
                          next.kind === "complete" ? "bg-ok text-white hover:opacity-90" : "border border-ink-slab bg-surface text-ink hover:bg-surface-subtle"
                        }`}
                      >
                        {next.kind === "complete" ? (ar ? "خلّص" : "Complete") : next.kind === "continue" ? (ar ? `ابدأ ${next.visit}` : `Start ${next.visit}`) : ar ? "ابدأ" : "Start"}
                      </button>
                    ) : p?.state === "done" ? (
                      <span className="flex items-center gap-1 text-[12px] font-bold text-ok">
                        <Check size={13} aria-hidden /> {ar ? "خلص" : "Done"}
                      </span>
                    ) : null}
                  </div>

                  <div className={css.tx}>
                    <LinePicker
                      value={line.serviceName ? (ar && svc?.nameAr) || line.serviceName : ""}
                      empty={ar ? "اختار علاج…" : "Choose a treatment…"}
                      open={isOpen(line.id, "tx")}
                      onToggle={() => toggle(line.id, "tx")}
                      options={txOpts}
                      onPick={(key) => {
                        const s2 = services.find((s) => String(s.id) === key);
                        if (s2) act((s) => pickService(s, line.id, s2, ctx));
                      }}
                      searchPlaceholder={ar ? "دوّر على علاج" : "Search treatments"}
                      ariaLabel={ar ? "العلاج" : "Treatment"}
                      noMatch={ar ? "مفيش علاج بالاسم ده" : "No treatment by that name"}
                      wide
                      locked={locked || cancelled}
                    />
                  </div>
                  {/* Teeth … Total: one cell each; on a narrow sheet they are a labelled grid of their own. */}
                  <div className={css.fields}>
                    <div className={`${css.cell} ${css.teeth}`} title={locked ? lockTip : undefined}>
                      <span className={lbl}>{H.teeth}</span>
                      <LinePicker
                        locked={locked || cancelled}
                        value={line.teeth.length ? teethText(line.teeth) : line.serviceId ? (ar ? "الفم كله" : "Full mouth") : ""}
                        empty={ar ? "اختار أسنان" : "Pick teeth"}
                        open={isOpen(line.id, "th")}
                        onToggle={() => toggle(line.id, "th")}
                        options={thOpts}
                        keepOpen
                        onPick={(key) => act((s) => toggleLineTooth(s, line.id, key === "mouth" ? "mouth" : Number(key), ctx))}
                        searchPlaceholder={ar ? "مثلاً UR6 أو 16" : "Search: UR6 or 16"}
                        ariaLabel={ar ? "الأسنان" : "Teeth"}
                        noMatch={ar ? "مفيش سنة كده" : "No such tooth"}
                        footer={
                          <button type="button" onClick={close} className="h-8 w-full rounded-lg bg-ink-slab text-[12.5px] font-bold text-white">
                            {ar ? "تمام" : "Done"}
                          </button>
                        }
                      />
                      {per && (
                        <span className="mt-1 flex items-center gap-1" title={ar ? "كام سنة في الزيارة" : "Teeth per visit"}>
                          {[1, 2, 3, 4].map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={() => upd(line.id, { perVisit: n })}
                              className={`h-6 w-6 rounded-md border text-[11px] font-bold ${
                                line.perVisit === n ? "border-ink-slab bg-ink-slab text-white" : "border-line bg-surface text-ink"
                              }`}
                            >
                              {n}
                            </button>
                          ))}
                          <span className="text-[10.5px] font-medium text-ink-muted">{ar ? "/زيارة" : "/visit"}</span>
                        </span>
                      )}
                    </div>
                    <div className={`${css.cell} ${css.dr}`}>
                      <span className={lbl}>{H.dr}</span>
                      <LinePicker
                        locked={locked || cancelled}
                        value={dentistName(line.dentistId)}
                        open={isOpen(line.id, "dr")}
                        onToggle={() => toggle(line.id, "dr")}
                        options={drOpts}
                        onPick={(key) => act((s) => closeDropdown(updateLine(s, line.id, { dentistId: key }, ctx), ctx))}
                        searchPlaceholder={ar ? "دوّر على دكتور" : "Search dentists"}
                        ariaLabel={ar ? "الدكتور" : "Dentist"}
                        noMatch={ar ? "مفيش دكتور بالاسم ده" : "No dentist by that name"}
                      />
                    </div>
                    {/* Line 2 on a laptop: visits, wait, minutes, who pays. */}
                    <div className={css.extra}>
                      <div className={`${css.cell} ${css.visits}`}>
                        <span className={lbl2}>{H.visits}</span>
                        <LinePicker
                          value={ar ? (line.visits === 1 ? "زيارة" : `${line.visits} زيارات`) : line.visits === 1 ? "1 visit" : `${line.visits} visits`}
                          open={isOpen(line.id, "vi")}
                          onToggle={() => toggle(line.id, "vi")}
                          options={viOpts}
                          onPick={(key) => act((s) => closeDropdown(updateLine(s, line.id, { visits: Number(key) }, ctx), ctx))}
                          searchPlaceholder={ar ? "دوّر" : "Search"}
                          ariaLabel={ar ? "الزيارات" : "Visits"}
                          noMatch="—"
                        />
                      </div>
                      <div className={`${css.cell} ${css.wait}`}>
                        <span className={lbl2}>{H.wait}</span>
                        <LinePicker
                          value={line.waitDays ? waitWord(line.waitDays) : "—"}
                          open={isOpen(line.id, "wa")}
                          onToggle={() => toggle(line.id, "wa")}
                          options={waOpts}
                          onPick={(key) => act((s) => closeDropdown(updateLine(s, line.id, { waitDays: Number(key) }, ctx), ctx))}
                          searchPlaceholder={ar ? "دوّر" : "Search"}
                          ariaLabel={ar ? "استنى بعدها" : "Wait after"}
                          noMatch="—"
                        />
                      </div>
                      <div className={`${css.cell} ${css.min}`}>
                        <span className={lbl2}>{H.min}</span>
                        <NumberCell
                          numeric
                          ariaLabel={ar ? "دقايق الزيارة" : "Minutes per visit"}
                          value={line.minutes}
                          onCommit={(n) => upd(line.id, { minutes: Math.min(600, Math.round(n)) })}
                          className="h-9 w-full rounded-lg border border-line bg-surface px-2 text-[13px] font-semibold tabular-nums text-ink outline-none focus:border-ink-slab"
                        />
                      </div>
                      <div className={`${css.cell} ${css.pay}`}>
                        <span className={lbl2}>{H.pay}</span>
                        <LinePicker
                          locked={locked || cancelled}
                          value={payerName(line.payerId)}
                          open={isOpen(line.id, "pa")}
                          onToggle={() => toggle(line.id, "pa")}
                          options={paOpts}
                          onPick={(key) =>
                            act((s) => {
                              const payerId = key === "private" ? "" : key;
                              const priceNow = svc ? resolveListPrice(svc, ctx.listForPayer(payerId)) : line.unitPrice;
                              return closeDropdown(updateLine(s, line.id, { payerId, unitPrice: priceNow }, ctx), ctx);
                            })
                          }
                          searchPlaceholder={ar ? "دوّر" : "Search"}
                          ariaLabel={ar ? "مين يدفع" : "Who pays"}
                          noMatch="—"
                          align="end"
                        />
                      </div>
                    </div>
                    <div className={`${css.cell} ${css.price}`}>
                      <span className={lbl}>{H.price}</span>
                      <NumberCell
                        disabled={locked || cancelled}
                        ariaLabel={ar ? "السعر" : "Price"}
                        value={line.unitPrice}
                        onCommit={(n) => upd(line.id, { unitPrice: n })}
                        className="h-9 w-full rounded-lg border border-line bg-surface px-2 text-end text-[13px] font-semibold tabular-nums text-ink outline-none focus:border-ink-slab"
                      />
                    </div>
                    <div className={`${css.cell} ${css.disc}`}>
                      <span className={lbl}>{H.disc}</span>
                      <span className="flex items-center gap-1">
                        <NumberCell
                          disabled={locked || cancelled}
                          blankZero
                          ariaLabel={ar ? "خصم" : "Discount"}
                          value={line.discount.value}
                          onCommit={(n) => upd(line.id, { discount: { value: n, mode: line.discount.mode } })}
                          className="h-9 w-full min-w-0 rounded-lg border border-line bg-surface px-2 text-end text-[13px] font-semibold tabular-nums text-ink outline-none focus:border-ink-slab"
                        />
                        <span className="flex shrink-0 overflow-hidden rounded-lg border border-line">
                          {(["pct", "amount"] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              disabled={locked || cancelled}
                              onClick={() => upd(line.id, { discount: { value: line.discount.value, mode: m } })}
                              className={`h-9 px-1.5 text-[11px] font-bold ${line.discount.mode === m ? "bg-ink-slab text-white" : "bg-surface text-ink-body"}`}
                            >
                              {m === "pct" ? "%" : currencyLabel}
                            </button>
                          ))}
                        </span>
                      </span>
                    </div>
                    <div className={`${css.cell} ${css.total} tabular-nums`} title={locked ? lockTip : undefined}>
                      <span className={lbl}>{H.total}</span>
                      <span className={`block text-[13.5px] font-black ${cancelled ? "text-ink-faint line-through" : "text-ink"}`}>{fmt(net)}</span>
                      {net !== gross && <span className="block text-[11px] font-medium text-ink-faint line-through">{fmt(gross)}</span>}
                    </div>
                  </div>
                  {/* Bill → "Paid" once the job's charge is settled. Only after it is charged. */}
                  <span className={`${css.bill} ${css.foot} flex justify-center`}>
                    {p && jobs && allowed("bill", p) && !cancelled && (
                      p.insurerPays ? (
                        <span className="flex min-h-7 items-center rounded-full bg-surface-muted px-2.5 py-0.5 text-center text-[12px] font-bold leading-tight text-ink-body">{say(PLAN_JOB_WORDS.insurerPays, lang)}</span>
                      ) : p.patientChargeRowIds.length > 0 && p.balance <= 0 ? (
                        <span className="flex h-7 items-center gap-1 rounded-full bg-ok-tint px-2.5 text-[12px] font-bold text-ok">
                          <Check size={12} aria-hidden /> {ar ? "اتدفع" : "Paid"}
                        </span>
                      ) : p.patientChargeRowIds.length > 0 ? (
                        <button
                          type="button"
                          disabled={off}
                          title={gateTip || (ar ? "خد الدفعة للعلاج ده" : "Take the payment for this treatment")}
                          onClick={() => jobs.run("bill", [line.id])}
                          className="flex h-8 flex-col items-center justify-center rounded-lg border border-ink-slab bg-surface px-2.5 text-[12px] font-bold leading-none text-ink hover:bg-surface-subtle disabled:opacity-40"
                        >
                          {ar ? "ادفع" : "Bill"}
                          {p.paid > 0 && <span className="mt-0.5 text-[10px] font-semibold text-ink-muted">{fmt(p.balance)} {ar ? "باقي" : "left"}</span>}
                        </button>
                      ) : p.state === "planned" && isLiveLine(line) ? (
                        <button type="button" disabled title={say(PLAN_JOB_WORDS.notChargedYet, lang)} className="h-8 rounded-lg border border-line px-2.5 text-[12px] font-bold text-ink-muted opacity-40">
                          {ar ? "ادفع" : "Bill"}
                        </button>
                      ) : null
                    )}
                  </span>
                  {/* An open card on a phone folds back to its block. */}
                  <button
                    type="button"
                    aria-label={ar ? "اقفل الكارت" : "Close this card"}
                    onClick={() => {
                      setOpenCard(null);
                      if (state.dd) close();
                    }}
                    className={`${css.fold} h-10 w-10 items-center justify-center rounded-lg text-ink-body hover:bg-surface-muted`}
                  >
                    <ChevronUp size={16} aria-hidden />
                  </button>
                  <button
                    type="button"
                    aria-label={ar ? "شيل السطر" : "Remove this line"}
                    disabled={locked}
                    title={locked ? lockTip : undefined}
                    onClick={() => act((s) => ({ ...deleteTicked({ ...s, ticked: [line.id] }), ticked: s.ticked.filter((x) => x !== line.id) }))}
                    className={`${css.del} ${css.foot} flex h-8 w-8 items-center justify-center rounded-lg text-ink-faint hover:bg-danger-tint hover:text-danger disabled:opacity-30 disabled:hover:bg-transparent`}
                  >
                    <X size={15} aria-hidden />
                  </button>
                </div>

                {/* The visits of this treatment. */}
                {isLiveLine(line) && (
                  <div className={css.strip}>
                    {p && jobs && (
                      <p
                        className={`pb-1 text-[12px] font-bold ${
                          p.state === "started" ? "text-info" : p.state === "done" ? "text-ok" : cancelled ? "text-danger" : "text-ink-muted"
                        }`}
                      >
                        {stateWords(p, line, lang)}
                        {locked && <span className="ms-2 font-medium text-ink-faint">· {lockTip}</span>}
                        {/* Why it cannot be charged yet: a typed name, or nobody to do it. */}
                        {p.state === "planned" && !line.serviceId ? (
                          <span className="ms-2 font-medium text-ink-faint">· {say(PLAN_JOB_WORDS.pickFromList, lang)}</span>
                        ) : p.state === "planned" && !(line.dentistId || jobs.planDentistId) ? (
                          <span className="ms-2 font-medium text-ink-faint">· {say(PLAN_JOB_WORDS.noDentist, lang)}</span>
                        ) : null}
                      </p>
                    )}
                    {Array.from({ length: Math.max(1, line.visits) }, (_, i) => (
                      <div key={i} className="flex flex-wrap items-center gap-2 border-s-2 border-line ps-3 py-1 text-[12.5px]">
                        <span className="w-[92px] shrink-0 font-semibold text-ink-body">
                          {line.visits > 1 ? (ar ? `زيارة ${i + 1} من ${line.visits}` : `Visit ${i + 1} of ${line.visits}`) : ar ? "الزيارة" : "Visit"}
                        </span>
                        <input
                          value={line.stepNames[i] || ""}
                          onChange={(e) => {
                            const names = Array.from({ length: Math.max(line.visits, line.stepNames.length) }, (_, k) => line.stepNames[k] || "");
                            names[i] = e.target.value;
                            upd(line.id, { stepNames: names });
                          }}
                          placeholder={ar ? "اسم الخطوة (اختياري)" : "Step name (optional)"}
                          className="h-7 w-[200px] rounded-md border border-transparent bg-transparent px-1.5 text-[12.5px] font-medium text-ink outline-none placeholder:text-ink-faint hover:border-line focus:border-line-strong focus:bg-surface"
                        />
                        {p?.notesByVisit.get(i + 1) && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11.5px] font-bold ${
                              p.notesByVisit.get(i + 1)?.status === "Completed" ? "bg-ok-tint text-ok" : p.notesByVisit.get(i + 1)?.status === "Ongoing" ? "bg-info-tint text-info" : "bg-surface-muted text-ink-body"
                            }`}
                          >
                            {p.notesByVisit.get(i + 1)?.status === "Completed"
                              ? ar ? "خلصت" : "Done"
                              : p.notesByVisit.get(i + 1)?.status === "Ongoing"
                                ? ar ? "شغالة" : "In progress"
                                : ar ? "اتحسبت" : "Charged"}
                          </span>
                        )}
                        {(() => {
                          // "Booked · Mon 14 Dec" until that visit is under way (part 9).
                          const bk = jobs?.booked?.get(planItemKey({ lineId: line.id, visit: i + 1 }));
                          const st = p?.notesByVisit.get(i + 1)?.status;
                          if (!bk || cancelled || st === "Ongoing" || st === "Completed") return null;
                          return (
                            <span className="rounded-full border border-line-strong bg-surface px-2 py-0.5 text-[11.5px] font-bold text-ink">
                              {bookedWords(bk.date, lang)}
                            </span>
                          );
                        })()}
                        {weeks[i] !== undefined && (
                          <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[11.5px] font-bold text-ink-body">
                            {ar ? `زيارة الخطة ${weeks[i] + 1}` : `Plan visit ${weeks[i] + 1}`}
                          </span>
                        )}
                        <span className="text-[11.5px] font-medium text-ink-muted">~{line.minutes} {ar ? "دقيقة" : "min"}</span>
                        {i === 0 && pos > 0 && (
                          <button
                            type="button"
                            onClick={() => upd(line.id, { joinPrev: !line.joinPrev, joinStep: -1 })}
                            aria-pressed={line.joinPrev}
                            className={`h-7 rounded-full border px-2.5 text-[11.5px] font-bold transition-colors ${
                              line.joinPrev ? "border-accent bg-accent-tint text-accent-ink" : "border-line bg-surface text-ink-body hover:border-line-strong"
                            }`}
                          >
                            {line.joinPrev ? (ar ? "✓ نفس الزيارة اللي فوق" : "✓ Same visit as above") : ar ? "+ نفس الزيارة اللي فوق" : "+ Same visit as above"}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {/* Phone: the next one is added from under the last card, no scrolling back up. */}
          {narrow && rows.length > 0 && (
            <div className="border-b border-line p-3">
              <button
                type="button"
                onClick={add}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-ink-slab bg-surface px-4 text-[14px] font-bold text-ink transition-colors hover:bg-surface-subtle"
              >
                <Plus size={16} aria-hidden />
                {addWords}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Charged work whose line left the plan: it keeps its charge and is never charged again. */}
      {jobs && jobs.orphans.length > 0 && (
        <div className="space-y-1 border-b border-line px-4 py-2.5">
          {jobs.orphans.map((o) => (
            <p key={o.lineId} className="text-[12.5px] font-semibold text-ink-body">
              {o.label || (ar ? "علاج" : "Treatment")} <span className="font-medium text-ink-muted">· {jobs.orphanWords}</span>
            </p>
          ))}
        </div>
      )}

      {/* Totals. A job is charged when Start or Charge is pressed (with the discount limits, W7). */}
      <div className="flex flex-wrap items-center justify-end gap-x-6 gap-y-2 px-4 py-3">
        <span className="text-[12.5px] font-medium text-ink-muted">
          {ar ? "قبل خصم الخطة" : "Before plan discount"} <b className="ms-1 font-black tabular-nums text-ink">{fmt(totals.sub)}</b>
        </span>
        <span className="flex flex-wrap items-center justify-end gap-1.5 text-[12.5px] font-medium text-ink-muted">
          {ar ? "خصم على الخطة كلها" : "Discount on the whole plan"}
          <NumberCell
            blankZero
            ariaLabel={ar ? "خصم على الخطة كلها" : "Discount on the whole plan"}
            value={state.plan.planDiscount.value}
            onCommit={(n) => onPlanDiscount(n, state.plan.planDiscount.mode)}
            className="h-8 w-20 rounded-lg border border-line bg-surface px-2 text-end text-[13px] font-semibold tabular-nums text-ink outline-none focus:border-ink-slab"
          />
          <span className="flex shrink-0 overflow-hidden rounded-lg border border-line">
            {(["pct", "amount"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onPlanDiscount(state.plan.planDiscount.value, m)}
                className={`h-8 px-2 text-[11px] font-bold ${state.plan.planDiscount.mode === m ? "bg-ink-slab text-white" : "bg-surface text-ink-body"}`}
              >
                {m === "pct" ? "%" : currencyLabel}
              </button>
            ))}
          </span>
          {totals.planOff > 0 && <b className="font-black tabular-nums text-ink">− {fmt(totals.planOff)}</b>}
        </span>
        <span className="rounded-xl bg-ink-slab px-4 py-2 text-white">
          <span className="text-[10.5px] font-bold uppercase tracking-widest text-white/60">{ar ? "إجمالي الخطة" : "Plan total"}</span>
          <span className="ms-3 text-[16px] font-black tabular-nums">
            {fmt(totals.total)} {currencyLabel}
          </span>
        </span>
      </div>
    </div>
  );
}
