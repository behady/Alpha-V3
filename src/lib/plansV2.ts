/**
 * Treatment plans, version 2 — the owner's plan builder (dentist web part 7).
 *
 * A patient can have as many plans as the dentist wants, any size, several Active at once. Inside a
 * plan sit OPTIONS (A, B, C…) the patient chooses between; each option is an ORDERED list of
 * treatment lines: service, teeth, visits, wait after, minutes per visit, dentist, payer, price and
 * an optional discount. The visit schedule is worked out from that order (`buildSchedule`), the
 * same rule as the owner-approved prototype: one visit per week slot, a wait holds back only the
 * same tooth, and later treatments fill the gap.
 *
 * Same collection as before (`clinics/{id}/treatment_plans`). A v2 document carries
 * `planVersion: 2`; a document without it is an OLD plan and is opened, saved, printed, sent and
 * deleted by the old code exactly as before — nothing here reads or rewrites one.
 *
 * Every v2 save also writes a LEGACY COPY (`legacyCopy`): the flat `steps[]`, the `visits[]`, the
 * `total` and the `status` the old shape had. That is what keeps the Reports tab, the marketing
 * audience, the PDF and WhatsApp send, the AI translation, the connector and the restore working on
 * a v2 plan without one line changed in any of them.
 *
 * NO MONEY in this part: nothing is charged, started, completed or billed. Discounts are shown,
 * and their limits are enforced when charging arrives (part 8).
 *
 * Pure: no React, no Firestore. Never returns `undefined` inside anything meant to be written.
 */

import { isPricingMode, pricingUnitsFor, type PricingMode } from "@/lib/pricingMode";
import { toPalmer } from "@/lib/toothNumbering";
import { parseVisits, parseWaitDays, serviceVisitDefaults } from "@/lib/serviceVisits";

export const PLAN_VERSION = 2;

export type PlanStatusV2 = "draft" | "active" | "finished";
export const PLAN_STATUSES_V2: readonly PlanStatusV2[] = ["draft", "active", "finished"];

export type Discount = { value: number; mode: "pct" | "amount" };
export const NO_DISCOUNT: Discount = { value: 0, mode: "pct" };

export type PlanLine = {
  id: string;
  serviceId: string;
  serviceName: string;
  /** FDI numbers. Empty = the whole mouth (or a treatment that is not about one tooth). */
  teeth: number[];
  pricingMode: PricingMode;
  /** "N per visit" for a one-visit tooth treatment on several teeth. 1 = one tooth a visit. */
  perVisit: number;
  /** At least 1. */
  visits: number;
  /** Optional names of the visits ("Cleaning", "Shaping"…); may be shorter than `visits`. */
  stepNames: string[];
  /** Days to wait after the treatment before the next one on the same tooth. */
  waitDays: number;
  /** Minutes per visit. */
  minutes: number;
  /** "" = the plan's dentist. */
  dentistId: string;
  /** "" or "private" = the patient pays. Only direct insurers (no approval paper) are offered. */
  payerId: string;
  unitPrice: number;
  discount: Discount;
  /** "Same visit as above": done in the same visit as the line before it. */
  joinPrev: boolean;
  /**
   * Which visit of the line above to join, counted from 0. -1 = its last visit (the usual "same
   * visit as above"). Set by "Move to visit" so a job can join the middle of a three-visit root canal.
   */
  joinStep: number;
  /**
   * Cancelled from the Plan tab (part 8). Written only when true, so a line that was never cancelled
   * reads and saves exactly as before. A cancelled line stays in the plan (shown greyed) but is left
   * out of the money, the visits, the chart and the legacy copy.
   */
  cancelled?: true;
  /**
   * What the dentist wrote on this treatment (the phone's plan). Written only when there is one, so
   * a plan with no notes reads and saves exactly as before. It prints beside the visit names, and
   * opens as the procedure's own note when the treatment is started.
   */
  note?: string;
};

/** The longest note a treatment keeps. */
export const LINE_NOTE_MAX = 500;
const lineNote = (v: unknown): string => (typeof v === "string" ? v.trim().slice(0, LINE_NOTE_MAX) : "");

export type PlanOption = {
  id: string;
  /** "A", "B", "C"… */
  letter: string;
  name: string;
  lines: PlanLine[];
};

export type PlanV2 = {
  planVersion: 2;
  title: string;
  planStatus: PlanStatusV2;
  options: PlanOption[];
  /** "" = the patient has not chosen yet. */
  chosenOptionId: string;
  dentistId: string;
  dentistName: string;
  /** Whole-plan discount, applied to whichever option is shown. */
  planDiscount: Discount;
};

/* ---------------------------------------------------------------- ids and small parsers */

let seq = 0;
export function newLineId(prefix = "ln"): string {
  seq = (seq + 1) % 1_000_000;
  return `${prefix}_${Date.now().toString(36)}${seq.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

const str = (v: unknown): string => (typeof v === "string" ? v : v == null ? "" : String(v));
const round2 = (n: number): number => Math.round((Number(n) || 0) * 100) / 100;

function nonNeg(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** A real FDI tooth number (adult or baby), else false. */
export function isToothNumber(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && toPalmer(n) !== null;
}

/** Teeth from anything stored: numbers or numeric strings, real teeth only, once each, in order. */
export function parseTeeth(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  for (const t of raw) {
    const n = typeof t === "string" && /^\d{2}$/.test(t.trim()) ? Number(t.trim()) : t;
    if (isToothNumber(n) && !out.includes(n)) out.push(n);
  }
  return out;
}

function parseDiscount(raw: unknown): Discount {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { value: nonNeg(r.value), mode: r.mode === "amount" ? "amount" : "pct" };
}

/* ---------------------------------------------------------------- parse */

export function isPlanV2(doc: unknown): boolean {
  return !!doc && typeof doc === "object" && (doc as { planVersion?: unknown }).planVersion === PLAN_VERSION;
}

export function blankLine(over: Partial<PlanLine> = {}): PlanLine {
  return {
    id: newLineId(),
    serviceId: "",
    serviceName: "",
    teeth: [],
    pricingMode: "per_tooth",
    perVisit: 1,
    visits: 1,
    stepNames: [],
    waitDays: 0,
    minutes: 30,
    dentistId: "",
    payerId: "",
    unitPrice: 0,
    discount: { ...NO_DISCOUNT },
    joinPrev: false,
    joinStep: -1,
    ...over,
  };
}

export function toPlanLine(raw: unknown, i = 0): PlanLine {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const joinStep = Number(r.joinStep);
  return {
    id: str(r.id) || `line_${i}`,
    serviceId: str(r.serviceId),
    serviceName: str(r.serviceName),
    teeth: parseTeeth(r.teeth),
    pricingMode: isPricingMode(r.pricingMode) ? r.pricingMode : "per_tooth",
    perVisit: Math.max(1, Math.round(nonNeg(r.perVisit, 1)) || 1),
    visits: parseVisits(r.visits) ?? 1,
    stepNames: Array.isArray(r.stepNames) ? r.stepNames.map(str).slice(0, 20) : [],
    waitDays: parseWaitDays(r.waitDays) ?? 0,
    minutes: parseMinutes(r.minutes) ?? 30,
    dentistId: str(r.dentistId),
    payerId: str(r.payerId),
    unitPrice: round2(nonNeg(r.unitPrice)),
    discount: parseDiscount(r.discount),
    joinPrev: r.joinPrev === true,
    joinStep: Number.isInteger(joinStep) && joinStep >= 0 ? joinStep : -1,
    ...(r.cancelled === true ? { cancelled: true as const } : {}),
    ...(lineNote(r.note) ? { note: lineNote(r.note) } : {}),
  };
}

/** Minutes as stored: a whole number 0-600 (0 is a real answer); blank or broken = undefined. */
export function parseMinutes(raw: unknown): number | undefined {
  const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.min(600, Math.round(n)) : undefined;
}

/**
 * After lines are deleted or moved: a "same visit as above" link whose line above is no longer
 * the same line is dropped — it must not quietly re-attach to whatever line is above it now.
 */
export function dropBrokenJoins(before: PlanOption, after: PlanOption): PlanOption {
  const aboveIn = (o: PlanOption) => {
    const m = new Map<string, string>();
    let prev = "";
    for (const l of o.lines) {
      if (!isLiveLine(l)) continue;
      m.set(l.id, prev);
      prev = l.id;
    }
    return m;
  };
  const was = aboveIn(before);
  const now = aboveIn(after);
  let changed = false;
  const lines = after.lines.map((l) => {
    if (!l.joinPrev || !now.has(l.id) || now.get(l.id) === was.get(l.id)) return l;
    changed = true;
    return { ...l, joinPrev: false, joinStep: -1 };
  });
  return changed ? { ...after, lines } : after;
}

export function optionLetter(i: number): string {
  return String.fromCharCode(65 + Math.max(0, Math.min(25, i)));
}

export function blankOption(i: number, name = ""): PlanOption {
  return { id: newLineId("opt"), letter: optionLetter(i), name, lines: [] };
}

/** A v2 plan from a stored document, tolerant of anything missing or malformed. */
export function toPlanV2(doc: unknown): PlanV2 {
  const d = (doc && typeof doc === "object" ? doc : {}) as Record<string, unknown>;
  const rawOptions = Array.isArray(d.options) ? d.options : [];
  const options: PlanOption[] = rawOptions.map((o, i) => {
    const r = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
    return {
      id: str(r.id) || `opt_${i}`,
      letter: str(r.letter) || optionLetter(i),
      name: str(r.name),
      lines: (Array.isArray(r.lines) ? r.lines : []).map((l, j) => toPlanLine(l, j)),
    };
  });
  if (options.length === 0) options.push({ id: "opt_0", letter: "A", name: "", lines: [] });
  const chosen = str(d.chosenOptionId);
  const status = str(d.planStatus);
  return {
    planVersion: 2,
    title: str(d.title),
    planStatus: (PLAN_STATUSES_V2 as readonly string[]).includes(status) ? (status as PlanStatusV2) : "draft",
    options,
    chosenOptionId: options.some((o) => o.id === chosen) ? chosen : "",
    dentistId: str(d.dentistId),
    dentistName: str(d.dentistName || d.doctorName),
    planDiscount: parseDiscount(d.planDiscount),
  };
}

/**
 * The tab's snapshot split in two: v2 documents for the builder, the ids of everything else for the
 * old list, which keeps showing old plans exactly as before.
 */
export function splitPlanDocs<T extends { id: string; data: unknown }>(docs: readonly T[]): { v2: T[]; oldIds: Set<string> } {
  const v2: T[] = [];
  const oldIds = new Set<string>();
  for (const d of docs) {
    if (isPlanV2(d.data)) v2.push(d);
    else oldIds.add(d.id);
  }
  return { v2, oldIds };
}

/** The option the patient chose, else the first one. */
export function shownOption(plan: PlanV2): PlanOption {
  return plan.options.find((o) => o.id === plan.chosenOptionId) || plan.options[0];
}

/**
 * The planned work a chart outside the builder shows (the diagnosis page): the chosen option of
 * every ACTIVE new plan. Drafts are still being discussed, finished plans are history, and old
 * plans (no planVersion) are left exactly as they were — off the chart.
 */
export function plannedLinesForChart(docs: ReadonlyArray<{ id: string; data: Record<string, unknown> }>): PlanLine[] {
  return splitPlanDocs(docs.slice())
    .v2.map((d) => toPlanV2(d.data))
    .filter((p) => p.planStatus === "active")
    .flatMap((p) => shownOption(p).lines.filter(isActiveLine));
}

/* ---------------------------------------------------------------- line defaults */

/** What a new line takes from the price list: visits, wait and minutes (blank = 1, 0, 30). */
export function lineDefaults(service: { visits?: unknown; waitDays?: unknown; durationMinutes?: unknown } | null | undefined) {
  return serviceVisitDefaults(service);
}

/**
 * Visits for a line, the prototype's rule: a one-visit tooth treatment on several teeth takes one
 * visit per `perVisit` teeth (three fillings, two a visit = 2 visits); everything else takes the
 * price list's number.
 */
export function autoVisits(baseVisits: number, pricingMode: PricingMode, teethCount: number, perVisit: number): number {
  const base = Math.max(1, Math.round(baseVisits) || 1);
  if (pricingMode === "per_tooth" && base === 1 && teethCount > 1) return Math.ceil(teethCount / Math.max(1, perVisit));
  return base;
}

/** Whether the "N per visit" choice applies to this line. */
export function hasPerVisit(line: Pick<PlanLine, "pricingMode" | "teeth" | "visits" | "perVisit">, baseVisits: number): boolean {
  return line.pricingMode === "per_tooth" && Math.max(1, baseVisits) === 1 && line.teeth.length > 1;
}

/* ---------------------------------------------------------------- money (shown only) */

export function lineQuantity(line: Pick<PlanLine, "pricingMode" | "teeth">): number {
  return pricingUnitsFor(line.pricingMode, line.teeth.map(String));
}

export function lineGross(line: PlanLine): number {
  return round2(line.unitPrice * lineQuantity(line));
}

function discountAmount(d: Discount, base: number): number {
  if (!(d.value > 0) || !(base > 0)) return 0;
  return d.mode === "pct" ? round2((base * Math.min(d.value, 100)) / 100) : round2(Math.min(d.value, base));
}

export function lineDiscountAmount(line: PlanLine): number {
  return discountAmount(line.discount, lineGross(line));
}

export function lineNet(line: PlanLine): number {
  return round2(Math.max(0, lineGross(line) - lineDiscountAmount(line)));
}

/** A line that is a real treatment (a service picked or a name typed). Blank drafts are not. */
export function isLiveLine(line: PlanLine): boolean {
  return !!(line.serviceId || line.serviceName.trim());
}

/** A real treatment that was not cancelled: the lines money, visits and the chart count (part 8). */
export function isActiveLine(line: PlanLine): boolean {
  return isLiveLine(line) && line.cancelled !== true;
}

export function optionTotals(option: PlanOption, planDiscount: Discount = NO_DISCOUNT) {
  const live = option.lines.filter(isActiveLine);
  const gross = round2(live.reduce((a, l) => a + lineGross(l), 0));
  const sub = round2(live.reduce((a, l) => a + lineNet(l), 0));
  const lineOff = round2(gross - sub);
  const planOff = discountAmount(planDiscount, sub);
  const total = round2(sub - planOff);
  /** A line's share after the whole-plan discount, spread by its size. */
  const charge = (line: PlanLine): number => {
    const net = lineNet(line);
    return round2(net - (sub > 0 ? (planOff * net) / sub : 0));
  };
  return { gross, lineOff, sub, planOff, total, charge, lines: live.length };
}

/**
 * A line's share of the whole-plan discount (part 8): `round2(planOff * lineNet / optionNet)` over
 * the option's active lines. Deterministic per line, so charging lines one by one or together gives
 * the same figures. 0 for a line that is not active in the option.
 */
export function planDiscountShare(option: PlanOption, planDiscount: Discount, lineId: string): number {
  const line = option.lines.find((l) => l.id === lineId);
  if (!line || !isActiveLine(line)) return 0;
  const t = optionTotals(option, planDiscount);
  return t.sub > 0 ? round2((t.planOff * lineNet(line)) / t.sub) : 0;
}

/**
 * What a plan line is charged at (part 8): its own net price minus its share of the plan discount.
 * `discount` is the whole discount off the list price (the line's own + its plan share), which is
 * what the charge carries as one fixed discount. `planOff` is the whole-plan discount today.
 */
export function lineChargeFigures(option: PlanOption, planDiscount: Discount, lineId: string) {
  const line = option.lines.find((l) => l.id === lineId);
  const gross = line ? lineGross(line) : 0;
  const net = line ? lineNet(line) : 0;
  const share = Math.min(net, planDiscountShare(option, planDiscount, lineId));
  return { gross, net, share, charge: round2(net - share), discount: round2(gross - (net - share)), planOff: optionTotals(option, planDiscount).planOff };
}

/* ---------------------------------------------------------------- the visit schedule */

export type ScheduledLine = {
  lineId: string;
  /** 0-based visit of that line ("Visit 2 of 3" is step 1). */
  step: number;
  /** Omitted when the line has no name for this visit. */
  stepName?: string;
  /** The teeth done at this visit ("N per visit" splits them), else all the line's teeth. */
  teeth: number[];
};

export type ScheduledVisit = {
  /** 0-based position in the plan's visit list. */
  index: number;
  /** Week slot from the start (one visit per week slot). */
  week: number;
  lines: ScheduledLine[];
  minutes: number;
  /** Days between this visit and the next one (0 for the last, and for back-to-back weeks). */
  waitAfterDays: number;
  /** Weeks since the visit before (0 for the first). */
  gapWeeks: number;
  /** The line whose wait made the gap before this visit, when there was one. */
  heldByLineId?: string;
  dentistIds: string[];
};

const WEEK = 7;

/**
 * The visits a list of lines turns into, in order. Port of the owner-approved prototype:
 *
 *  - one visit per week slot; a line's visits take the next free slots;
 *  - a wait holds back only the SAME tooth (or the whole mouth for mouth treatments) — other teeth
 *    fill the gap, in the order the dentist put them;
 *  - "same visit as above" puts the line into the visit before it (its last visit, or the one
 *    "Move to visit" picked), unless a wait on its own tooth forbids it;
 *  - a line with no visits counts as one; "same visit" on the first line is ignored.
 */
export function buildSchedule(option: PlanOption, planDentistId = ""): ScheduledVisit[] {
  const live = option.lines.filter(isActiveLine);
  const occ = new Map<number, ScheduledLine[]>();
  const ready = new Map<string, number>();
  const readyBy = new Map<string, string>();
  const heldBy = new Map<number, string>();
  const weeksOf = new Map<string, number[]>();
  const dentistOf = new Map<string, string>();
  let floor = 0;
  let prevWeeks: number[] | null = null;

  for (const line of live) {
    const keys = line.teeth.length ? line.teeth.map(String) : ["MOUTH"];
    let rd = 0;
    let by = "";
    for (const k of keys) {
      const r = ready.get(k) || 0;
      if (r > rd) {
        rd = r;
        by = readyBy.get(k) || "";
      }
    }
    const n = Math.max(1, Math.round(line.visits) || 1);
    const target =
      line.joinPrev && prevWeeks && prevWeeks.length
        ? prevWeeks[line.joinStep >= 0 && line.joinStep < prevWeeks.length ? line.joinStep : prevWeeks.length - 1]
        : null;
    const joined = target !== null && target >= rd;
    let w: number;
    if (joined) w = target as number;
    else {
      w = Math.max(rd, floor);
      while (occ.has(w)) w++;
    }
    const ws = [w];
    for (let i = 1; i < n; i++) {
      let x = ws[i - 1] + 1;
      while (occ.has(x)) x++;
      ws.push(x);
    }
    if (!joined) {
      if (rd > floor) {
        if (by) heldBy.set(w, by);
      } else floor = w;
    }
    const per = Math.max(1, line.perVisit);
    const split = line.pricingMode === "per_tooth" && line.teeth.length > per && n === Math.ceil(line.teeth.length / per);
    ws.forEach((week, i) => {
      const entry: ScheduledLine = {
        lineId: line.id,
        step: i,
        teeth: split ? line.teeth.slice(i * per, (i + 1) * per) : line.teeth.slice(),
      };
      const name = (line.stepNames[i] || "").trim();
      if (name) entry.stepName = name;
      const list = occ.get(week) || [];
      list.push(entry);
      occ.set(week, list);
    });
    const last = ws[ws.length - 1];
    const waitWeeks = Math.ceil(Math.max(0, line.waitDays) / WEEK);
    for (const k of keys) {
      const v = last + 1 + waitWeeks;
      if (v > (ready.get(k) || 0)) {
        ready.set(k, v);
        readyBy.set(k, line.id);
      }
    }
    weeksOf.set(line.id, ws);
    dentistOf.set(line.id, line.dentistId || planDentistId);
    prevWeeks = ws;
  }

  const minutesOf = new Map(live.map((l) => [l.id, Math.max(0, Math.round(l.minutes) || 0)]));
  const used = [...occ.keys()].sort((a, b) => a - b);
  return used.map((week, index) => {
    const lines = occ.get(week) || [];
    const next = used[index + 1];
    const prev = used[index - 1];
    const visit: ScheduledVisit = {
      index,
      week,
      lines,
      minutes: lines.reduce((a, l) => a + (minutesOf.get(l.lineId) || 0), 0),
      waitAfterDays: next === undefined ? 0 : (next - week - 1) * WEEK,
      gapWeeks: prev === undefined ? 0 : week - prev,
      dentistIds: [...new Set(lines.map((l) => dentistOf.get(l.lineId) || "").filter(Boolean))],
    };
    const held = heldBy.get(week);
    if (held) visit.heldByLineId = held;
    return visit;
  });
}

/** The plan visits each line falls on (0-based positions in the schedule). */
export function lineVisitIndexes(schedule: ScheduledVisit[]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const v of schedule) {
    for (const l of v.lines) {
      const list = out.get(l.lineId) || [];
      list[l.step] = v.index;
      out.set(l.lineId, list);
    }
  }
  return out;
}

/**
 * "Move to visit": the ticked lines go into plan visit `visitIndex` (0-based). They are placed right
 * after the last line that has a visit there and joined to that exact visit, keeping their own
 * order. Returns the option unchanged when the visit does not exist.
 */
export function moveLinesToVisit(option: PlanOption, lineIds: readonly string[], visitIndex: number, planDentistId = ""): PlanOption {
  const schedule = buildSchedule(option, planDentistId);
  const visit = schedule[visitIndex];
  if (!visit) return option;
  const moving = option.lines.filter((l) => lineIds.includes(l.id));
  if (!moving.length) return option;
  const rest = option.lines.filter((l) => !lineIds.includes(l.id));
  // The anchor: the last remaining line, in order, that has a visit on that week.
  const onVisit = new Set(visit.lines.map((l) => l.lineId));
  let anchorIdx = -1;
  for (let i = 0; i < rest.length; i++) if (onVisit.has(rest[i].id)) anchorIdx = i;
  if (anchorIdx < 0) {
    // Only the moving lines are on that visit: nothing to join, the order stays as it is.
    return option;
  }
  const anchor = rest[anchorIdx];
  const step = visit.lines.find((l) => l.lineId === anchor.id)?.step ?? -1;
  const anchorVisits = Math.max(1, anchor.visits);
  const moved = moving.map((l, i) => ({
    ...l,
    joinPrev: true,
    // The first joins the anchor's visit; the next ones join the first visit of the one before.
    joinStep: i === 0 ? (step >= 0 && step < anchorVisits - 1 ? step : -1) : 0,
  }));
  return { ...option, lines: [...rest.slice(0, anchorIdx + 1), ...moved, ...rest.slice(anchorIdx + 1)] };
}

/** Move one line up or down by one place. */
export function moveLine(option: PlanOption, lineId: string, delta: -1 | 1): PlanOption {
  const i = option.lines.findIndex((l) => l.id === lineId);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= option.lines.length) return option;
  const lines = option.lines.slice();
  const [x] = lines.splice(i, 1);
  lines.splice(j, 0, x);
  return { ...option, lines };
}

/** Drag and drop: the line takes the place of `toId`. */
export function moveLineTo(option: PlanOption, fromId: string, toId: string): PlanOption {
  const i = option.lines.findIndex((l) => l.id === fromId);
  const j = option.lines.findIndex((l) => l.id === toId);
  if (i < 0 || j < 0 || i === j) return option;
  const lines = option.lines.slice();
  const [x] = lines.splice(i, 1);
  lines.splice(j, 0, x);
  return { ...option, lines };
}

/* ---------------------------------------------------------------- words */

export type Lang = "en" | "ar";

function arCount(n: number, one: string, two: string, few: string, many: string): string {
  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return `${n} ${few}`;
  return `${n} ${many}`;
}

/** A span of week slots in words: "1 week", "3 weeks", "4 months", "4½ months". */
export function spanWords(weeks: number, lang: Lang): string {
  const w = Math.max(1, Math.round(weeks));
  if (w < 5) return lang === "ar" ? arCount(w, "أسبوع", "أسبوعين", "أسابيع", "أسبوع") : w === 1 ? "1 week" : `${w} weeks`;
  const m = Math.round((w / 4.345) * 2) / 2;
  const whole = Math.floor(m);
  const half = m % 1 !== 0;
  if (lang === "ar") {
    const base = arCount(whole, "شهر", "شهرين", "شهور", "شهر");
    return half ? `${base} ونص` : base;
  }
  return `${whole}${half ? "½" : ""} ${m <= 1 ? "month" : "months"}`;
}

export function visitsWords(n: number, lang: Lang): string {
  if (lang === "ar") return arCount(n, "زيارة واحدة", "زيارتين", "زيارات", "زيارة");
  return n === 1 ? "1 visit" : `${n} visits`;
}

/** "about 9 visits · 4 months" / "حوالي 9 زيارات · 4 شهور". */
export function planSummary(option: PlanOption, lang: Lang): string {
  const s = buildSchedule(option);
  if (!s.length) return lang === "ar" ? "لسه مفيش زيارات" : "No visits yet";
  const span = s[s.length - 1].week - s[0].week + 1;
  return lang === "ar"
    ? `حوالي ${visitsWords(s.length, lang)} · ${spanWords(span, lang)}`
    : `about ${visitsWords(s.length, lang)} · ${spanWords(span, lang)}`;
}

/** The yellow chip over a filtered sheet: "Only UR6 · 2 lines" / "UR6 بس · سطرين". */
export function filterChipText(teethLabels: readonly string[], lineCount: number, lang: Lang): string {
  const teeth = teethLabels.join(" ");
  if (lang === "ar") return `${teeth} بس · ${arCount(lineCount, "سطر واحد", "سطرين", "سطور", "سطر")}`;
  return `Only ${teeth} · ${lineCount === 1 ? "1 line" : `${lineCount} lines`}`;
}

/** The toast when a new line drops into place: "… added as treatment 7 of 7". */
export function addedToast(name: string, pos: number, total: number, lang: Lang): string {
  return lang === "ar" ? `${name} اتضاف · علاج ${pos} من ${total}` : `${name} added as treatment ${pos} of ${total}`;
}

/** Lines that touch any of these teeth (a whole-mouth line touches none). */
export function linesOnTeeth(option: PlanOption, teeth: readonly number[]): PlanLine[] {
  if (!teeth.length) return option.lines.slice();
  return option.lines.filter((l) => l.teeth.some((t) => teeth.includes(t)));
}

/** The plan card's second line: "0 of 5 done" (nothing is completed in this part). */
export function doneWords(plan: PlanV2, lang: Lang): string {
  const n = shownOption(plan).lines.filter(isLiveLine).length;
  if (!n) return lang === "ar" ? "فاضية" : "empty";
  return lang === "ar" ? `0 من ${n} خلصوا` : `0 of ${n} done`;
}

/* ---------------------------------------------------------------- the legacy copy */

export type LegacyStep = {
  id: string;
  serviceId: string;
  serviceName: string;
  teeth: string;
  quantity: number;
  unitPrice: number;
  estimatedMinutes: number;
  note: string;
};
export type LegacyVisit = { id: string; label: string; date: string; time: string; steps: LegacyStep[] };
export type LegacyStatus = "draft" | "presented" | "accepted";

/**
 * The option the old shape is written from: the one the patient chose; if that one is empty (or
 * nothing was chosen), the first option that has treatments; else the first.
 */
export function legacyOption(plan: PlanV2): PlanOption {
  const chosen = plan.options.find((o) => o.id === plan.chosenOptionId);
  if (chosen && chosen.lines.some(isActiveLine)) return chosen;
  return plan.options.find((o) => o.lines.some(isActiveLine)) || chosen || plan.options[0];
}

/**
 * The old shape, written beside the v2 fields on every save, from `legacyOption` (or, for print /
 * PDF / WhatsApp, the option on screen: `optionId`). Each treatment is listed ONCE, in the plan
 * visit where it starts, at its full price — net of its own discount and its share of the
 * whole-plan discount. Visits where treatments only continue are left out, so the old PDF has no
 * empty visits and no 0-price rows. Teeth stay International (FDI), as old documents always were.
 *
 * No English is written for the old PDF to print as-is: visit labels are blank (the PDF names the
 * visit in its own language) and a row's note is only the dentist's own step names.
 *
 * Totals are exact: `total` is the builder's total, and the rows add up to it — the rounding
 * remainder (a cent or two from spreading the whole-plan discount) goes to the last row.
 *
 * Status: Active and Finished read as "accepted" (the patient agreed); a Draft reads "draft", or
 * stays "presented" when it was already sent to the patient.
 */
export function legacyCopy(
  plan: PlanV2,
  prevStatus?: unknown,
  optionId?: string,
): { steps: LegacyStep[]; visits: LegacyVisit[]; total: number; status: LegacyStatus } {
  const option = (optionId && plan.options.find((o) => o.id === optionId)) || legacyOption(plan);
  const totals = optionTotals(option, plan.planDiscount);
  const schedule = buildSchedule(option, plan.dentistId);
  const byId = new Map(option.lines.map((l) => [l.id, l]));

  const stepFor = (line: PlanLine): LegacyStep => {
    const qty = lineQuantity(line);
    return {
      id: line.id,
      serviceId: line.serviceId,
      serviceName: line.serviceName,
      teeth: line.teeth.join(", "),
      quantity: qty,
      unitPrice: round2(totals.charge(line) / qty),
      estimatedMinutes: Math.max(0, Math.round(line.minutes * Math.max(1, line.visits))),
      note: [...line.stepNames.map((n) => n.trim()), lineNote(line.note)].filter(Boolean).join(" · "),
    };
  };

  // One row per live line, shared by the flat list and the visits (so a fix shows in both).
  const rowOf = new Map<string, LegacyStep>();
  for (const l of option.lines) if (isActiveLine(l)) rowOf.set(l.id, stepFor(l));

  const visits: LegacyVisit[] = [];
  for (const v of schedule) {
    const rows = v.lines
      .filter((sl) => sl.step === 0 && byId.has(sl.lineId))
      .map((sl) => rowOf.get(sl.lineId))
      .filter((r): r is LegacyStep => !!r);
    if (!rows.length) continue;
    visits.push({ id: `visit_${visits.length + 1}`, label: "", date: "", time: "", steps: rows });
  }

  // The flat copy: each treatment once, in the plan's order, as reports count them.
  const steps = option.lines.filter(isActiveLine).map((l) => rowOf.get(l.id) as LegacyStep);

  // Exact totals: hand the rounding remainder to the last row.
  const total = totals.total;
  const sum = (rows: LegacyStep[]) => round2(rows.reduce((a, r) => a + r.unitPrice * r.quantity, 0));
  const rem = round2(total - sum(steps));
  if (rem !== 0 && steps.length) {
    const ordered = visits.length ? visits.flatMap((v) => v.steps) : steps;
    const last = ordered[ordered.length - 1];
    if (last.quantity === 1) {
      last.unitPrice = round2(last.unitPrice + rem);
    } else {
      // A row of several teeth cannot take a cent evenly: it becomes one row for its whole amount.
      last.unitPrice = round2(last.unitPrice * last.quantity + rem);
      last.quantity = 1;
    }
  }

  const status: LegacyStatus =
    plan.planStatus === "active" || plan.planStatus === "finished" ? "accepted" : prevStatus === "presented" ? "presented" : "draft";
  return { steps, visits, total: sum(steps), status };
}

/* ---------------------------------------------------------------- the write */

function lineForWrite(l: PlanLine): Record<string, unknown> {
  return {
    id: l.id,
    serviceId: l.serviceId,
    serviceName: l.serviceName.trim(),
    teeth: l.teeth.slice(),
    pricingMode: l.pricingMode,
    perVisit: Math.max(1, Math.round(l.perVisit) || 1),
    visits: Math.max(1, Math.round(l.visits) || 1),
    stepNames: l.stepNames.map((s) => s.trim()),
    waitDays: Math.max(0, Math.round(l.waitDays) || 0),
    minutes: Math.max(0, Math.round(l.minutes) || 0),
    dentistId: l.dentistId,
    payerId: l.payerId,
    unitPrice: round2(l.unitPrice),
    discount: { value: round2(l.discount.value), mode: l.discount.mode },
    joinPrev: l.joinPrev,
    joinStep: l.joinStep >= 0 ? Math.round(l.joinStep) : -1,
    // Only a cancelled line carries the key: a plan saved before part 8 writes exactly as before.
    ...(l.cancelled === true ? { cancelled: true } : {}),
    ...(lineNote(l.note) ? { note: lineNote(l.note) } : {}),
  };
}

/**
 * Every field a v2 save writes (the caller adds patient, clinic stamps and timestamps). Blank draft
 * lines are left out. Nothing in it is `undefined`.
 */
export function planWritePayload(plan: PlanV2, prevStatus?: unknown): Record<string, unknown> {
  const clean: PlanV2 = {
    ...plan,
    options: plan.options.map((o) => ({ ...o, lines: o.lines.filter(isLiveLine) })),
  };
  const legacy = legacyCopy(clean, prevStatus);
  return {
    planVersion: PLAN_VERSION,
    title: clean.title.trim(),
    description: "",
    planStatus: clean.planStatus,
    options: clean.options.map((o) => ({ id: o.id, letter: o.letter, name: o.name.trim(), lines: o.lines.map(lineForWrite) })),
    chosenOptionId: clean.chosenOptionId,
    dentistId: clean.dentistId,
    dentistName: clean.dentistName,
    planDiscount: { value: round2(clean.planDiscount.value), mode: clean.planDiscount.mode },
    steps: legacy.steps,
    visits: legacy.visits,
    total: legacy.total,
    status: legacy.status,
    // The text may have changed, so a cached AI translation of the old text is wrong.
    translations: {},
  };
}

/** True when anything inside is `undefined` — Firestore refuses the whole write. */
export function hasUndefined(value: unknown): boolean {
  if (value === undefined) return true;
  if (Array.isArray(value)) return value.some(hasUndefined);
  if (value && typeof value === "object") return Object.values(value as Record<string, unknown>).some(hasUndefined);
  return false;
}
