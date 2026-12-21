/**
 * What the plan builder does when the dentist taps, picks and types — as pure functions over one
 * state object, so the owner-approved prototype's behaviour can be tested without a browser.
 *
 * The flow (prototype rounds 3-5):
 *  - tapping teeth on the chart FILTERS the sheet to lines on those teeth, and a NEW LINE waits on
 *    top with the treatment list open;
 *  - once its treatment is picked (and teeth, when it needs them) it drops to the END of the plan
 *    with a toast "… added as treatment 7 of 7";
 *  - closing the list without picking leaves the filter as a view and removes the empty line;
 *  - a whole-mouth treatment picked from a tooth clears the filter so the line stays in sight.
 *
 * Nothing here charges, starts or completes anything (part 8).
 */

import { isPricingMode } from "@/components/clinical-notes/utils";
import { resolveListPrice } from "@/lib/discountMath";
import { isDentistStaff } from "@/lib/staffRoles";
import {
  addedToast,
  autoVisits,
  blankLine,
  blankOption,
  dropBrokenJoins,
  isLiveLine,
  legacyCopy,
  legacyOption,
  lineDefaults,
  moveLine,
  moveLineTo,
  moveLinesToVisit,
  optionLetter,
  type Lang,
  type PlanLine,
  type PlanOption,
  type PlanStatusV2,
  type PlanV2,
} from "@/lib/plansV2";

export type Col = "tx" | "th" | "vi" | "wa" | "dr" | "pa";

export type ServiceLike = {
  id: string;
  name: string;
  nameAr?: string;
  price?: number;
  prices?: Record<string, number>;
  pricingMode?: unknown;
  visits?: unknown;
  waitDays?: unknown;
  durationMinutes?: unknown;
  category?: string;
};

export type BuilderCtx = {
  lang: Lang;
  services: readonly ServiceLike[];
  /** The price list a payer's work is priced on ("" = the plan's list). */
  listForPayer: (payerId: string) => string;
  /** The tooth as the clinic reads it ("16" or "UR6"). */
  toothLabel: (fdi: number) => string;
};

export type BuilderState = {
  plan: PlanV2;
  optionId: string;
  /** Teeth tapped on the chart: the sheet shows only their lines. */
  ft: number[];
  /** The new line waiting on top for its treatment. */
  draftId: string | null;
  dd: { lineId: string; col: Col } | null;
  sel: string | null;
  ticked: string[];
  /** Lines whose visits were set by hand: teeth changes no longer recount them. */
  manual: string[];
  toast: string | null;
  toastTone: "success" | "error";
  toastSeq: number;
  /** Unsaved changes. Worked out by `refreshDirty` against `base`, so an empty line opened and closed again is not a change. */
  dirty: boolean;
  /** `planKey` of the plan as last loaded or saved. */
  base: string;
};

/** What counts for "unsaved": the plan without its blank (never saved) lines. */
export function planKey(plan: PlanV2): string {
  return JSON.stringify({ ...plan, options: plan.options.map((o) => ({ ...o, lines: o.lines.filter(isLiveLine) })) });
}

export function refreshDirty(s: BuilderState): BuilderState {
  const dirty = planKey(s.plan) !== s.base;
  return dirty === s.dirty ? s : { ...s, dirty };
}

export function initState(plan: PlanV2): BuilderState {
  return {
    plan,
    optionId: (plan.options.find((o) => o.id === plan.chosenOptionId) || plan.options[0]).id,
    ft: [],
    draftId: null,
    dd: null,
    sel: null,
    ticked: [],
    manual: [],
    toast: null,
    toastTone: "success",
    toastSeq: 0,
    dirty: false,
    base: planKey(plan),
  };
}

export function currentOption(s: BuilderState): PlanOption {
  return s.plan.options.find((o) => o.id === s.optionId) || s.plan.options[0];
}

function withOption(s: BuilderState, fn: (o: PlanOption) => PlanOption, extra: Partial<BuilderState> = {}): BuilderState {
  const cur = currentOption(s);
  return {
    ...s,
    plan: { ...s.plan, options: s.plan.options.map((o) => (o.id === cur.id ? fn(o) : o)) },
    dirty: true,
    ...extra,
  };
}

function say(s: BuilderState, text: string, tone: "success" | "error" = "success"): BuilderState {
  return { ...s, toast: text, toastTone: tone, toastSeq: s.toastSeq + 1 };
}

const NEEDS_A_LINE = { en: "Add at least one treatment first.", ar: "ضيف علاج واحد على الأقل الأول." } as const;

const sortTeeth = (t: number[]) => {
  // Chart order: upper right to upper left, then lower right to lower left (18…11 21…28 48…41 31…38).
  const rank = (n: number) => {
    const q = Math.floor(n / 10);
    const i = n % 10;
    if (q === 1) return 10 - i;
    if (q === 2) return 10 + i;
    if (q === 4) return 30 - i;
    if (q === 3) return 30 + i;
    return 100 + n;
  };
  return t.slice().sort((a, b) => rank(a) - rank(b));
};

export function serviceOf(ctx: BuilderCtx, id: string): ServiceLike | null {
  return ctx.services.find((x) => String(x.id) === String(id)) || null;
}

/** A per-tooth treatment needs teeth before it can take its place in the plan. */
export function needsTeeth(line: PlanLine): boolean {
  return line.pricingMode === "per_tooth" && line.teeth.length === 0;
}

export function lineName(line: PlanLine, ctx: BuilderCtx): string {
  const svc = line.serviceId ? serviceOf(ctx, line.serviceId) : null;
  const name = (ctx.lang === "ar" && svc?.nameAr) || line.serviceName || svc?.name || "";
  const teeth = line.teeth.map(ctx.toothLabel).join(" ");
  return teeth ? `${name} ${teeth}` : name;
}

function baseVisits(line: PlanLine, ctx: BuilderCtx): number {
  const svc = line.serviceId ? serviceOf(ctx, line.serviceId) : null;
  return lineDefaults(svc).visits;
}

/** Change a line; teeth or "N per visit" recount its visits unless they were set by hand. */
export function updateLine(s: BuilderState, lineId: string, patch: Partial<PlanLine>, ctx: BuilderCtx): BuilderState {
  const manual = patch.visits !== undefined ? Array.from(new Set([...s.manual, lineId])) : s.manual;
  return withOption(
    s,
    (o) => ({
      ...o,
      lines: o.lines.map((l) => {
        if (l.id !== lineId) return l;
        const n = { ...l, ...patch };
        if ((patch.teeth || patch.perVisit) && patch.visits === undefined && !manual.includes(lineId)) {
          n.visits = autoVisits(baseVisits(n, ctx), n.pricingMode, n.teeth.length, n.perVisit);
        }
        return n;
      }),
    }),
    { manual },
  );
}

/** The visible sheet: the waiting new line on top, then the lines (filtered by the tapped teeth). */
export function visibleLines(s: BuilderState): { draft: PlanLine | null; lines: PlanLine[] } {
  const o = currentOption(s);
  const draft = s.draftId ? o.lines.find((l) => l.id === s.draftId) || null : null;
  const lines = o.lines.filter((l) => l.id !== s.draftId && (!s.ft.length || l.teeth.some((t) => s.ft.includes(t))));
  return { draft, lines };
}

/** The new line takes its place at the end of the plan, with the toast. */
function settle(s: BuilderState, lineId: string, ctx: BuilderCtx): BuilderState {
  const o = currentOption(s);
  const line = o.lines.find((l) => l.id === lineId);
  if (!line || !isLiveLine(line)) return { ...s, draftId: null };
  const live = o.lines.filter(isLiveLine);
  const pos = live.findIndex((l) => l.id === lineId) + 1;
  const fits = !s.ft.length || line.teeth.some((t) => s.ft.includes(t));
  return say({ ...s, draftId: null, dd: null, sel: lineId, ft: fits ? s.ft : [] }, addedToast(lineName(line, ctx), pos, live.length, ctx.lang));
}

function removeLine(s: BuilderState, lineId: string, extra: Partial<BuilderState> = {}): BuilderState {
  return withOption(s, (o) => ({ ...o, lines: o.lines.filter((l) => l.id !== lineId) }), extra);
}

/**
 * "+ Add a treatment": a new line (on the tapped teeth) waits on top. Its treatment list stays shut
 * until the dentist clicks it (owner, 2026-12-12: nothing opens by itself).
 */
export function addRow(s: BuilderState): BuilderState {
  const o = currentOption(s);
  const waiting = s.draftId ? o.lines.find((l) => l.id === s.draftId && !isLiveLine(l)) : null;
  if (waiting) return { ...s, dd: null, sel: waiting.id };
  const line = blankLine({ teeth: s.ft.slice(), payerId: "" });
  return withOption(s, (op) => ({ ...op, lines: [...op.lines, line] }), { draftId: line.id, sel: line.id, dd: null });
}

/** A tooth tapped on the chart (laptop): marks it, or retargets the empty line already waiting. */
export function tapTooth(s: BuilderState, tooth: number, ctx: BuilderCtx): BuilderState {
  const o = currentOption(s);
  // The teeth list is open on a line already in the plan: the tap edits that line.
  if (s.dd && s.dd.col === "th" && s.dd.lineId !== s.draftId) {
    const line = o.lines.find((l) => l.id === s.dd!.lineId);
    if (line) return toggleLineTooth(s, line.id, tooth, ctx);
  }
  const ft = s.ft.includes(tooth) ? s.ft.filter((t) => t !== tooth) : sortTeeth([...s.ft, tooth]);
  const draft = s.draftId ? o.lines.find((l) => l.id === s.draftId) || null : null;
  if (!ft.length) {
    if (draft && !isLiveLine(draft)) return removeLine(s, draft.id, { ft, draftId: null, dd: null, sel: null });
    return { ...s, ft, dd: null, sel: null };
  }
  if (draft) {
    const keepMouth = draft.pricingMode === "flat" && isLiveLine(draft) && draft.teeth.length === 0;
    return updateLine({ ...s, ft, sel: draft.id }, draft.id, { teeth: keepMouth ? draft.teeth : ft }, ctx);
  }
  // No line waiting: the tap only marks the tooth. "Add a treatment for …" makes the line, and its
  // list opens only when clicked (owner, 2026-12-12).
  return { ...s, ft, dd: null, sel: null };
}

/**
 * A tooth tapped on the chart of a PHONE or TABLET sheet (narrow): it only marks the tooth (and the
 * sheet shows only its lines, as on a laptop). No line waits and no list opens: the dentist presses
 * "Add a treatment for 15 14" when ready (owner, 2026-12-11). A laptop keeps `tapTooth`.
 */
export function markTooth(s: BuilderState, tooth: number, ctx: BuilderCtx): BuilderState {
  // The teeth list is open on a line already in the plan: the tap edits that line (as tapTooth).
  if (s.dd && s.dd.col === "th" && s.dd.lineId !== s.draftId) {
    const line = currentOption(s).lines.find((l) => l.id === s.dd!.lineId);
    if (line) return toggleLineTooth(s, line.id, tooth, ctx);
  }
  const ft = s.ft.includes(tooth) ? s.ft.filter((t) => t !== tooth) : sortTeeth([...s.ft, tooth]);
  // An empty line left waiting from a wider sheet goes, as "Show all" takes it.
  const o = currentOption(s);
  const waiting = s.draftId ? o.lines.find((l) => l.id === s.draftId && !isLiveLine(l)) || null : null;
  const base = { ...s, ft, dd: null, sel: null, draftId: waiting ? null : s.draftId };
  return waiting ? removeLine(base, waiting.id) : base;
}

/** Does this treatment need teeth before it can be added (per tooth)? */
export function serviceNeedsTeeth(svc: ServiceLike): boolean {
  return (isPricingMode(svc.pricingMode) ? svc.pricingMode : "per_tooth") === "per_tooth";
}

/**
 * The phone's Add screen: one treatment on these teeth, added in one step at the END of the plan
 * with the usual toast — the same price, visits and wait as picking it in the sheet (`pickService`),
 * and a whole-mouth treatment picked with teeth marked keeps no teeth, as on a laptop. The marked
 * teeth clear, so the next tap starts fresh. `id`: the new line's id (the screen flashes that card).
 * A per-tooth treatment with no teeth adds nothing (the screen asks "Which teeth?" before this).
 */
export function addTreatment(s: BuilderState, svc: ServiceLike, teeth: readonly number[], ctx: BuilderCtx, id?: string): BuilderState {
  const o = currentOption(s);
  // A waiting empty line (from a wider sheet) is replaced, never left behind.
  const waiting = s.draftId ? o.lines.find((l) => l.id === s.draftId && !isLiveLine(l)) || null : null;
  const start = waiting ? removeLine(s, waiting.id, { draftId: null }) : s;
  const line = blankLine({ teeth: sortTeeth(teeth.slice()), payerId: "", ...(id ? { id } : {}) });
  const withLine = withOption(start, (op) => ({ ...op, lines: [...op.lines, line] }), { draftId: line.id, sel: line.id, dd: null, ft: teeth.slice() });
  const picked = pickService(withLine, line.id, svc, ctx);
  // Still waiting for teeth (the screen asks for them first; never left half-made).
  if (picked.draftId === line.id) return removeLine({ ...picked, dd: null, draftId: null, sel: null }, line.id);
  // Nothing stays marked or highlighted on the chart: the next tap starts fresh.
  return { ...picked, ft: [], dd: null, sel: null };
}

/** Add or take away one tooth on a line ("mouth" = the whole mouth, clearing the teeth). */
export function toggleLineTooth(s: BuilderState, lineId: string, tooth: number | "mouth", ctx: BuilderCtx): BuilderState {
  const line = currentOption(s).lines.find((l) => l.id === lineId);
  if (!line) return s;
  const teeth = tooth === "mouth" ? [] : line.teeth.includes(tooth) ? line.teeth.filter((t) => t !== tooth) : sortTeeth([...line.teeth, tooth]);
  return updateLine({ ...s, sel: lineId }, lineId, { teeth }, ctx);
}

/** A treatment picked from the list: price, visits, wait and minutes come from the price list. */
export function pickService(s: BuilderState, lineId: string, svc: ServiceLike, ctx: BuilderCtx): BuilderState {
  const line = currentOption(s).lines.find((l) => l.id === lineId);
  if (!line) return s;
  const d = lineDefaults(svc);
  const pricingMode = isPricingMode(svc.pricingMode) ? svc.pricingMode : "per_tooth";
  const base: Partial<PlanLine> = {
    serviceId: String(svc.id),
    serviceName: svc.name,
    pricingMode,
    perVisit: 1,
    waitDays: d.waitDays,
    minutes: d.minutes,
    unitPrice: resolveListPrice(svc, ctx.listForPayer(line.payerId)),
    stepNames: [],
  };
  // A whole-mouth treatment picked from a tooth keeps no teeth.
  const teeth = pricingMode === "flat" && s.draftId === lineId && line.teeth.length && s.ft.length ? [] : line.teeth;
  const visits = autoVisits(d.visits, pricingMode, teeth.length, 1);
  let next = withOption(s, (o) => ({ ...o, lines: o.lines.map((l) => (l.id === lineId ? { ...l, ...base, teeth, visits } : l)) }), {
    manual: s.manual.filter((id) => id !== lineId),
    sel: lineId,
  });
  const after = currentOption(next).lines.find((l) => l.id === lineId) as PlanLine;
  if (needsTeeth(after)) return { ...next, dd: { lineId, col: "th" } };
  next = { ...next, dd: null };
  return s.draftId === lineId ? settle(next, lineId, ctx) : next;
}

/** The open list closed (tap outside, Done, Escape). */
export function closeDropdown(s: BuilderState, ctx: BuilderCtx): BuilderState {
  const o = currentOption(s);
  const draft = s.draftId ? o.lines.find((l) => l.id === s.draftId) || null : null;
  if (draft && !isLiveLine(draft)) return removeLine(s, draft.id, { dd: null, draftId: null, sel: null });
  const closed = { ...s, dd: null };
  return draft ? settle(closed, draft.id, ctx) : closed;
}

/** "Show all": the filter goes, and an empty waiting line with it. */
export function showAll(s: BuilderState): BuilderState {
  const o = currentOption(s);
  const draft = s.draftId ? o.lines.find((l) => l.id === s.draftId && !isLiveLine(l)) || null : null;
  const base = { ...s, ft: [], dd: null, sel: null, draftId: draft ? null : s.draftId };
  return draft ? removeLine(base, draft.id) : base;
}

export function moveUpDown(s: BuilderState, lineId: string, delta: -1 | 1): BuilderState {
  // Up/down step over the lines on screen, so a filtered sheet moves past what the dentist can see.
  const { lines } = visibleLines(s);
  const i = lines.findIndex((l) => l.id === lineId);
  const other = lines[i + delta];
  if (i < 0 || !other) return s;
  const o = currentOption(s);
  const adjacent = Math.abs(o.lines.findIndex((l) => l.id === lineId) - o.lines.findIndex((l) => l.id === other.id)) === 1;
  return withOption(s, (op) => dropBrokenJoins(op, adjacent ? moveLine(op, lineId, delta) : moveLineTo(op, lineId, other.id)));
}

export function dragTo(s: BuilderState, fromId: string, toId: string): BuilderState {
  if (fromId === toId) return s;
  return withOption(s, (o) => dropBrokenJoins(o, moveLineTo(o, fromId, toId)));
}

export function toggleTick(s: BuilderState, lineId: string): BuilderState {
  return { ...s, ticked: s.ticked.includes(lineId) ? s.ticked.filter((x) => x !== lineId) : [...s.ticked, lineId] };
}

export function deleteTicked(s: BuilderState): BuilderState {
  const gone = new Set(s.ticked);
  return withOption(s, (o) => dropBrokenJoins(o, { ...o, lines: o.lines.filter((l) => !gone.has(l.id)) }), {
    ticked: [],
    sel: s.sel && gone.has(s.sel) ? null : s.sel,
    draftId: s.draftId && gone.has(s.draftId) ? null : s.draftId,
  });
}

export function moveTickedToVisit(s: BuilderState, visitIndex: number): BuilderState {
  const ids = s.ticked.slice();
  if (!ids.length) return s;
  return withOption(s, (o) => moveLinesToVisit(o, ids, visitIndex, s.plan.dentistId), { ticked: [] });
}

export function setOptionView(s: BuilderState, optionId: string): BuilderState {
  const cleared = showAll({ ...s, draftId: s.draftId });
  return { ...cleared, optionId, ticked: [], dd: null, sel: null, draftId: null };
}

export function newOption(s: BuilderState, lang: Lang): BuilderState {
  const opt = blankOption(s.plan.options.length, lang === "ar" ? "اختيار جديد" : "New option");
  opt.letter = optionLetter(s.plan.options.length);
  return { ...showAll(s), plan: { ...s.plan, options: [...s.plan.options, opt] }, optionId: opt.id, ticked: [], dirty: true };
}

/**
 * "Choose this option": the patient agreed. A Draft plan becomes Active. Nothing is charged.
 * An option with no treatments cannot be chosen (the plan would turn Active with nothing in it).
 * `blocked` (part 8): why it may not be chosen now — the chosen option already has charged jobs.
 */
export function chooseOption(s: BuilderState, optionId: string, lang: Lang = "en", blocked?: { en: string; ar: string } | null): BuilderState {
  const o = s.plan.options.find((x) => x.id === optionId);
  if (!o || !o.lines.some(isLiveLine)) return say(s, NEEDS_A_LINE[lang], "error");
  if (blocked) return say(s, blocked[lang], "error");
  return {
    ...s,
    plan: { ...s.plan, chosenOptionId: optionId, planStatus: s.plan.planStatus === "draft" ? "active" : s.plan.planStatus },
    dirty: true,
  };
}

export function renameOption(s: BuilderState, name: string): BuilderState {
  return withOption(s, (o) => ({ ...o, name }));
}

export function setPlan(s: BuilderState, patch: Partial<PlanV2>): BuilderState {
  return { ...s, plan: { ...s.plan, ...patch }, dirty: true };
}

/** Draft / Active / Finished. Active is refused while the option to be used has no treatments. */
export function setStatus(s: BuilderState, status: PlanStatusV2, lang: Lang): BuilderState {
  if (status === "active" && !legacyOption(s.plan).lines.some(isLiveLine)) return say(s, NEEDS_A_LINE[lang], "error");
  return setPlan(s, { planStatus: status });
}

/** The signed-in person as the plan's dentist — only when they ARE a dentist; else nobody yet. */
export function myDentistFrom(
  staff: ReadonlyArray<{ id: string; uid?: unknown; name?: unknown; displayName?: unknown; role?: unknown; isDentist?: unknown }>,
  uid: string | undefined,
): { id: string; name: string } {
  const mine = uid ? staff.find((x) => x.uid === uid && isDentistStaff(x as { role?: string; isDentist?: boolean })) : undefined;
  return mine ? { id: mine.id, name: String(mine.name || mine.displayName || "").trim() } : { id: "", name: "" };
}

/**
 * A number typed in a price or discount box: Arabic-Indic (٠-٩) and Persian (۰-۹) digits, the
 * Arabic decimal mark (٫) or a comma as the point, spaces ignored. null = nothing usable.
 */
export function parseNumberInput(text: string): number | null {
  let out = "";
  let point = false;
  for (const ch of String(text || "")) {
    const c = ch.charCodeAt(0);
    if (ch >= "0" && ch <= "9") out += ch;
    else if (c >= 0x660 && c <= 0x669) out += String(c - 0x660);
    else if (c >= 0x6f0 && c <= 0x6f9) out += String(c - 0x6f0);
    else if (ch === "." || ch === "," || ch === "٫") {
      if (point) break;
      point = true;
      out += ".";
    }
  }
  if (!/[0-9]/.test(out)) return null;
  const n = Number(out.endsWith(".") ? out.slice(0, -1) : out);
  return Number.isFinite(n) ? n : null;
}

/** The PDF's own translation shape (the tab's `PlanTranslation`). */
export type PrintTranslation = {
  title: string;
  description: string;
  visits: Array<{ label: string; steps: Array<{ serviceName: string; teeth: string; note: string }> }>;
};
export type PrintCopy = ReturnType<typeof legacyCopy> & { translations: { en: PrintTranslation; ar: PrintTranslation } };

/**
 * Print / PDF / WhatsApp send the option ON SCREEN. When that is the option the saved copy was
 * written from, null: the stored plan prints exactly as it is (with its AI translation cache).
 * Otherwise the old shape of the viewed option, built now, with its own translations taken from
 * the price list (English name / Arabic name) — so a cached translation of the saved option, which
 * is matched row by row, can never be laid over a different option.
 */
export function printCopy(plan: PlanV2, viewedOptionId: string, services: readonly ServiceLike[], prevStatus?: unknown): PrintCopy | null {
  if (viewedOptionId === legacyOption(plan).id) return null;
  const copy = legacyCopy(plan, prevStatus, viewedOptionId);
  const byId = new Map(services.map((x) => [String(x.id), x]));
  const tr = (lang: Lang): PrintTranslation => ({
    title: plan.title,
    description: "",
    visits: copy.visits.map((v) => ({
      label: "",
      steps: v.steps.map((st) => {
        const svc = byId.get(st.serviceId);
        const name = lang === "ar" ? svc?.nameAr || svc?.name || st.serviceName : svc?.name || st.serviceName;
        return { serviceName: name, teeth: st.teeth, note: st.note };
      }),
    })),
  });
  return { ...copy, translations: { en: tr("en"), ar: tr("ar") } };
}
