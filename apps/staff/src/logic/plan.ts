/**
 * The Plan tab of the patient file — design/prototype/Profile.dc.html, on the website's real plans.
 *
 * A patient has plans; a plan has options (A, B, C) the patient chooses between; the chosen option's
 * treatments are the agreed work. Everything here is worked out with the website's own plan
 * functions (`@/lib/plansV2`, `planProgress`, `planBooking`, and the Plan tab's own job rules), so
 * the phone lists, prices and writes a plan exactly as the website does:
 *
 *  - agreed work is NOT charged; a treatment is charged once, when it is started (or booked);
 *  - "Patient agreed" writes the same record as the website's "Choose this option";
 *  - a plan made before the plan builder (no `planVersion`) is never opened or rewritten here.
 *
 * Pure: no React, no Firebase.
 */
import { optionHasCharged, optionSwitchBlocked, PLAN_JOB_WORDS, stepsFor, withTodaysBooking, type JobStep } from "@/components/patients/plan-v2/jobActions";
import { bookedWords, liveBookings, planItemKey } from "@/lib/planBooking";
import { lineStates, nextAction, type ClinicalNoteLite, type LineProgress, planDoneCount } from "@/lib/planProgress";
import {
  autoVisits,
  blankLine,
  blankOption,
  buildSchedule,
  hasUndefined,
  LINE_NOTE_MAX,
  isActiveLine,
  isLiveLine,
  isPlanV2,
  isToothNumber,
  legacyCopy,
  lineChargeFigures,
  lineDefaults,
  newLineId,
  optionLetter,
  optionTotals,
  planWritePayload,
  spanWords,
  toPlanV2,
  visitsWords,
  type PlanLine,
  type PlanOption,
  type PlanV2,
} from "@/lib/plansV2";
import { toothLabel, type ToothNumbering } from "@/lib/toothNumbering";

import { artOf, money, noteFromDoc, palmerCode, shownTooth } from "./file";
import type { Lang } from "./format";
import type { Svc } from "./procedure";
import type { Row } from "./today";
import { flipOf, kindOf, shapeOf, toothLayers, type Layer, type ToothRec } from "./toothArt";

export type PlanDoc = { id: string; data: Row };
export type PlanInput = {
  plans: PlanDoc[];
  notes: Array<{ id: string; data: Row }>;
  /** The patient's bookings (each with its `id`): a booked visit of a job shows its day. */
  appts: Row[];
  showMoney: boolean;
  numbering: ToothNumbering;
  lang: Lang;
  today: string;
};

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const msOf = (v: unknown): number => {
  if (v && typeof v === "object") {
    const o = v as { seconds?: unknown; toMillis?: unknown };
    if (typeof o.toMillis === "function") return Number((o.toMillis as () => number).call(v)) || 0;
    if (typeof o.seconds === "number") return o.seconds * 1000;
  }
  return typeof v === "number" ? v : 0;
};
const say = (w: { en: string; ar: string }, lang: Lang) => (lang === "ar" ? w.ar : w.en);

type Opened = { id: string; data: Row; plan: PlanV2; made: number };
/** The plans the phone works on, newest first. */
function opened(input: PlanInput): Opened[] {
  return input.plans
    .filter((d) => isPlanV2(d.data))
    .map((d) => ({ id: d.id, data: d.data, plan: toPlanV2(d.data), made: msOf(d.data.createdAt) }))
    .sort((a, b) => b.made - a.made);
}
const lite = (input: PlanInput): ClinicalNoteLite[] => input.notes.map((n) => ({ ...(n.data as object), id: n.id, createdMs: msOf(n.data.createdAt) }) as ClinicalNoteLite);
const chosenOf = (plan: PlanV2): PlanOption | null => (plan.chosenOptionId ? plan.options.find((o) => o.id === plan.chosenOptionId) || null : null);
const teethOf = (line: Pick<PlanLine, "teeth">) => line.teeth.map(String);

const DEFAULT_NAMES = ["new option", "اختيار جديد"];
/** The option's own name; unnamed, its first two treatments; empty, "New option". */
export function optionTitle(option: PlanOption, lang: Lang): string {
  const name = option.name.trim();
  if (name && !DEFAULT_NAMES.includes(name.toLowerCase())) return name;
  const names: string[] = [];
  for (const l of option.lines) if (isActiveLine(l) && l.serviceName.trim() && !names.includes(l.serviceName.trim())) names.push(l.serviceName.trim());
  return names.length ? names.slice(0, 2).join(" + ") : lang === "ar" ? "اختيار جديد" : "New option";
}

/** "2 visits · about 1 week" — the prototype's words, from the website's visit schedule. */
function spanMeta(option: PlanOption, dentistId: string, lang: Lang): string {
  const s = buildSchedule(option, dentistId);
  if (!s.length) return lang === "ar" ? "لسه مفيش زيارات" : "No visits yet";
  const weeks = s[s.length - 1].week - s[0].week;
  const span = weeks <= 0 ? (lang === "ar" ? "يوم واحد" : "one day") : `${lang === "ar" ? "حوالي" : "about"} ${spanWords(weeks, lang)}`;
  return `${visitsWords(s.length, lang)} · ${span}`;
}
function stepsWords(n: number, lang: Lang): string {
  if (lang === "ar") return n === 1 ? "خطوة واحدة" : n === 2 ? "خطوتين" : n <= 10 ? `${n} خطوات` : `${n} خطوة`;
  return n === 1 ? "1 step" : `${n} steps`;
}

export type CardTooth = { code: string; label: string; layers: Layer[]; flip: string };
/** Up to four of the option's teeth, drawn as they will look when the work is finished. */
function finishedTeeth(option: PlanOption, numbering: ToothNumbering): CardTooth[] {
  const seen: string[] = [];
  for (const l of option.lines) if (isActiveLine(l)) for (const t of teethOf(l)) if (palmerCode(t) && !seen.includes(t)) seen.push(t);
  return seen.slice(0, 4).map((t) => {
    const code = palmerCode(t) as string;
    const last = option.lines.filter((l) => isActiveLine(l) && teethOf(l).includes(t)).map((l) => kindOf(l.serviceName)).filter(Boolean).pop();
    const rec: ToothRec | null = last ? (last === "ext" ? { t: "gone" } : { t: last, k: "done" }) : null;
    return { code: t, label: toothLabel(t, numbering), layers: toothLayers(rec, false, shapeOf(code)), flip: flipOf(code) };
  });
}

// ── The tab ──────────────────────────────────────────────────────────────────

export type JobTap = { kind: "note"; noteId: string } | { kind: "start"; planId: string; lineId: string };
export type AgreedRow = { key: string; tooth: string; art: { layers: Layer[]; flip: string } | null; name: string; sub: string; price: string; tap: JobTap };
export type OptionPill = "draft" | "chosen" | "declined" | "finished";
export type OptionCard = { planId: string; optionId: string; letter: string; title: string; pill: OptionPill; pillText: string; teeth: CardTooth[]; total: string; meta: string };
/** The agreed plan's progress ring: treatments finished out of all, `share` 0–1 for the drawn arc. */
export type PlanRing = { done: number; all: number; share: number; pct: string; text: string; sub: string };
export type PlanTabView = { count: number; rows: AgreedRow[]; from: string; ring: PlanRing | null; total: string; cards: OptionCard[]; cardsHint: string; canShow: boolean };

const PILL_TEXT: Record<OptionPill, { en: string; ar: string }> = {
  draft: { en: "Draft", ar: "مسودة" },
  chosen: { en: "Chosen", ar: "تم الاختيار" },
  declined: { en: "Not chosen", ar: "لم يُختر" },
  finished: { en: "Finished", ar: "انتهت" },
};

function pillOf(plan: PlanV2, option: PlanOption): OptionPill {
  if (plan.planStatus !== "draft" && plan.chosenOptionId === option.id) return plan.planStatus === "finished" ? "finished" : "chosen";
  if (plan.planStatus !== "draft" && plan.chosenOptionId) return "declined";
  return "draft";
}

function card(o: Opened, option: PlanOption, input: PlanInput): OptionCard {
  const pill = pillOf(o.plan, option);
  const steps = option.lines.filter(isActiveLine).length;
  return {
    planId: o.id,
    optionId: option.id,
    letter: option.letter,
    title: optionTitle(option, input.lang),
    pill,
    pillText: say(PILL_TEXT[pill], input.lang),
    teeth: finishedTeeth(option, input.numbering),
    total: money(optionTotals(option, o.plan.planDiscount).total, input.showMoney, input.lang),
    meta: `${spanMeta(option, o.plan.dentistId, input.lang)} · ${stepsWords(steps, input.lang)}`,
  };
}

export function planTabView(input: PlanInput): PlanTabView {
  const { lang } = input;
  const ar = lang === "ar";
  const plans = opened(input);
  const notes = lite(input);
  const booked = liveBookings(input.appts as Array<{ id: string }>, { today: input.today });
  const rows: AgreedRow[] = [];
  const held = new Set<string>();
  let sum = 0;
  const agreedPlans: Array<{ o: Opened; option: PlanOption }> = [];
  let ringDone = 0;
  let ringAll = 0;
  let ringLetter = "";
  let ringPlans = 0;

  for (const o of plans) {
    const states = lineStates(o.id, o.plan, notes);
    for (const p of states.values()) for (const id of p.noteIds) held.add(id);
    const option = chosenOf(o.plan);
    if (o.plan.planStatus !== "active" || !option) continue;
    const counted = planDoneCount(o.id, o.plan, notes);
    ringDone += counted.done;
    ringAll += counted.total;
    ringLetter = option.letter;
    ringPlans += 1;
    let any = false;
    for (const line of option.lines) {
      if (!isActiveLine(line)) continue;
      const p = states.get(line.id);
      if (!p) continue;
      const next = nextAction(p, line);
      if (next.kind === "none") continue;
      any = true;
      const visits = Math.max(1, line.visits);
      const visit = next.kind === "create" ? 1 : next.visit;
      const day = booked.get(planItemKey({ lineId: line.id, visit }));
      const started = next.kind === "complete";
      const act = day
        ? bookedWords(day.date === input.today ? "" : day.date, lang) + (day.date === input.today ? (ar ? " · اليوم" : " · today") : "")
        : started
          ? ar ? "بدأ · اضغط للإنهاء" : "started · tap to finish"
          : visits > 1
            ? ar ? "اضغط للبدء" : "tap to start"
            : ar ? "اضغط عند التنفيذ" : "tap when you do it";
      const sub = visits > 1 ? `${ar ? `زيارة ${visit} من ${visits}` : `Visit ${visit} of ${visits}`} · ${act}` : act;
      // Charged once, at the first visit: a later visit adds nothing to what is still to pay for.
      const first = p.notesByVisit.get(1);
      const amount = next.kind === "create" ? lineChargeFigures(option, o.plan.planDiscount, line.id).charge : next.kind === "start" && first ? Number(first.cost) || 0 : null;
      if (amount) sum += amount;
      const teeth = teethOf(line);
      rows.push({
        key: `${o.id}:${line.id}`,
        tooth: shownTooth({ teeth }, input.numbering, lang),
        art: artOf({ teeth, name: line.serviceName, stage: started ? "ongoing" : "planned" }),
        name: line.serviceName.trim() || (ar ? "علاج" : "Treatment"),
        sub,
        price: amount === null ? "" : money(amount, input.showMoney, lang),
        tap: next.kind === "create" || next.kind === "continue" ? { kind: "start", planId: o.id, lineId: line.id } : { kind: "note", noteId: next.noteId },
      });
    }
    if (any) agreedPlans.push({ o, option });
  }

  // Treatments agreed outside a plan: still open, not an insurer's approval (that has its own paper).
  for (const n of input.notes) {
    if (held.has(n.id)) continue;
    const note = noteFromDoc(n.id, n.data);
    if (note.stage === "done" || note.claimId) continue;
    if (note.cost) sum += note.cost;
    rows.push({
      key: `note:${n.id}`,
      tooth: shownTooth(note, input.numbering, lang),
      art: artOf(note),
      name: note.name,
      sub: note.stage === "ongoing" ? (ar ? "بدأ · اضغط للإنهاء" : "started · tap to finish") : ar ? "اضغط عند التنفيذ" : "tap when you do it",
      price: money(note.cost, input.showMoney, lang),
      tap: { kind: "note", noteId: n.id },
    });
  }

  const cards: OptionCard[] = [];
  for (const o of plans) for (const option of o.plan.options) if (option.lines.some(isActiveLine)) cards.push(card(o, option, input));
  cards.sort((a, b) => Number(a.pill === "declined") - Number(b.pill === "declined"));
  const anyChosen = cards.some((c) => c.pill === "chosen");
  const one = agreedPlans.length === 1 ? agreedPlans[0] : null;
  return {
    count: rows.length,
    rows,
    from: one ? `${ar ? "اختيار" : "Option"} ${one.option.letter} · ${optionTitle(one.option, lang)}` : "",
    ring: ringAll
      ? {
          done: ringDone,
          all: ringAll,
          share: ringDone / ringAll,
          pct: `${Math.round((ringDone / ringAll) * 100)}%`,
          text: ar ? `${ringDone} من ${ringAll} خلص` : `${ringDone} of ${ringAll} done`,
          sub:
            ringDone === ringAll
              ? ar ? "الخطة خلصت" : "Plan finished"
              : (ringPlans === 1 ? `${ar ? "اختيار" : "Option"} ${ringLetter} · ` : "") + (ar ? `${ringAll - ringDone} لسه` : `${ringAll - ringDone} still to do`),
        }
      : null,
    total: input.showMoney && rows.length ? money(sum, true, lang) : "",
    cards,
    cardsHint: anyChosen ? (ar ? "المريض اختار" : "Patient has chosen") : cards.length > 1 ? (ar ? `${cards.length} للمقارنة` : `${cards.length} to compare`) : "",
    canShow: cards.some((c) => c.pill === "draft"),
  };
}

// ── One option, opened ───────────────────────────────────────────────────────

/** `note`: what the dentist wrote on the treatment — shown once, with its first visit. */
export type SheetStep = { key: string; tooth: string; name: string; price: string; note: string };
export type OptionSheetView = {
  planId: string;
  optionId: string;
  letter: string;
  title: string;
  pill: OptionPill;
  /** The patient chose it: its treatments are in "still to do". */
  locked: boolean;
  canEdit: boolean;
  visits: Array<{ label: string; when: string; steps: SheetStep[] }>;
  total: string;
  startLabel: string;
};

const find = (input: PlanInput, planId: string, optionId: string) => {
  const o = opened(input).find((x) => x.id === planId);
  const option = o ? o.plan.options.find((x) => x.id === optionId) : undefined;
  return o && option ? { o, option } : null;
};

function visitsOf(o: Opened, option: PlanOption, input: PlanInput): OptionSheetView["visits"] {
  const { lang } = input;
  const ar = lang === "ar";
  return buildSchedule(option, o.plan.dentistId).map((v, vi) => ({
    label: ar ? `زيارة ${vi + 1}` : `Visit ${vi + 1}`,
    when: vi === 0 ? (ar ? "الأولى" : "first") : ar ? `بعد ${spanWords(Math.max(1, v.gapWeeks), lang)} من زيارة ${vi}` : `${spanWords(Math.max(1, v.gapWeeks), lang)} after Visit ${vi}`,
    steps: v.lines.flatMap((s) => {
      const line = option.lines.find((l) => l.id === s.lineId);
      if (!line) return [];
      const teeth = s.teeth.map(String);
      return [
        {
          key: `${s.lineId}:${s.step}`,
          tooth: shownTooth({ teeth }, input.numbering, lang),
          name: line.serviceName.trim() + (s.stepName ? ` · ${s.stepName}` : ""),
          // Charged once, with the first visit.
          price: money(s.step === 0 ? lineChargeFigures(option, o.plan.planDiscount, line.id).charge : 0, input.showMoney, lang),
          note: s.step === 0 ? (line.note ?? "").trim() : "",
        },
      ];
    }),
  }));
}

export function optionSheet(input: PlanInput, planId: string, optionId: string): OptionSheetView | null {
  const hit = find(input, planId, optionId);
  if (!hit) return null;
  const { o, option } = hit;
  const ar = input.lang === "ar";
  const pill = pillOf(o.plan, option);
  const locked = pill === "chosen" || pill === "finished";
  const switching = !!o.plan.chosenOptionId && o.plan.chosenOptionId !== option.id && o.plan.planStatus !== "draft";
  return {
    planId,
    optionId,
    letter: option.letter,
    title: optionTitle(option, input.lang),
    pill,
    locked,
    canEdit: !locked && o.plan.planStatus !== "finished",
    visits: visitsOf(o, option, input),
    total: money(optionTotals(option, o.plan.planDiscount).total, input.showMoney, input.lang),
    startLabel: switching ? (ar ? "المريض غيّر رأيه · حوّل لهذه الخطة" : "Patient changed mind · switch to this plan") : ar ? "المريض وافق · ابدأ هذه الخطة" : "Patient agreed · start this plan",
  };
}

export type ShowCard = { planId: string; optionId: string; letter: string; title: string; teeth: CardTooth[]; total: string; meta: string; lines: Array<{ visit: string; text: string }> };
/** What the patient is shown: every option still open, side by side. */
export function showCards(input: PlanInput): ShowCard[] {
  const out: ShowCard[] = [];
  for (const o of opened(input)) {
    for (const option of o.plan.options) {
      if (!option.lines.some(isActiveLine) || pillOf(o.plan, option) !== "draft") continue;
      const c = card(o, option, input);
      const lines = visitsOf(o, option, input).flatMap((v) => v.steps.map((s) => ({ visit: v.label, text: s.name + (/\d|[UL][RL]/.test(s.tooth) ? ` · ${s.tooth}` : "") })));
      out.push({ planId: o.id, optionId: option.id, letter: c.letter, title: c.title, teeth: c.teeth, total: c.total, meta: spanMeta(option, o.plan.dentistId, input.lang), lines });
    }
  }
  return out;
}

// ── What gets written ────────────────────────────────────────────────────────

export type PlanWrite = { fields: Record<string, unknown> | null; why: string };
const refuse = (why: string): PlanWrite => ({ fields: null, why });
const payload = (o: Opened, plan: PlanV2, lang: Lang): PlanWrite => {
  const fields = planWritePayload(plan, o.data.status);
  return hasUndefined(fields) ? refuse(lang === "ar" ? "في خانة فاضية غلط — لم يُحفظ" : "Something in the plan is blank — not saved") : { fields, why: "" };
};
const gone = (lang: Lang) => refuse(lang === "ar" ? "الخطة اتغيرت. افتحها تاني." : "The plan changed meanwhile. Open it again.");

/** "Patient agreed" / "I choose this": the website's "Choose this option", field for field. */
export function chooseFields(input: PlanInput, planId: string, optionId: string): PlanWrite {
  const hit = find(input, planId, optionId);
  if (!hit) return gone(input.lang);
  const { o, option } = hit;
  if (!option.lines.some(isLiveLine)) return refuse(input.lang === "ar" ? "ضيف علاج واحد على الأقل الأول." : "Add at least one treatment first.");
  const blocked = optionSwitchBlocked(o.plan, optionId, lineStates(o.id, o.plan, lite(input)));
  if (blocked) return refuse(say(blocked, input.lang));
  return payload(o, { ...o.plan, chosenOptionId: optionId, planStatus: o.plan.planStatus === "draft" ? "active" : o.plan.planStatus }, input.lang);
}

export function renameFields(input: PlanInput, planId: string, optionId: string, name: string): PlanWrite {
  const hit = find(input, planId, optionId);
  if (!hit) return gone(input.lang);
  return payload(hit.o, { ...hit.o.plan, options: hit.o.plan.options.map((x) => (x.id === optionId ? { ...x, name: name.trim() } : x)) }, input.lang);
}

/** One more treatment at the end of an option. A Finished plan takes none (as on the website). */
export function addLineFields(input: PlanInput, planId: string, optionId: string, line: PlanLine): PlanWrite {
  const hit = find(input, planId, optionId);
  if (!hit) return gone(input.lang);
  if (hit.o.plan.planStatus === "finished") return refuse(say(PLAN_JOB_WORDS.finished, input.lang));
  return payload(hit.o, { ...hit.o.plan, options: hit.o.plan.options.map((x) => (x.id === optionId ? { ...x, lines: [...x.lines, line] } : x)) }, input.lang);
}

/** A new option on a plan the patient has not agreed yet (the next letter), holding this treatment. */
export function newOptionFields(input: PlanInput, planId: string, line: PlanLine): PlanWrite {
  const o = opened(input).find((x) => x.id === planId);
  if (!o) return gone(input.lang);
  if (o.plan.planStatus === "finished") return refuse(say(PLAN_JOB_WORDS.finished, input.lang));
  const option = { ...blankOption(o.plan.options.length, ""), lines: [line] };
  return payload(o, { ...o.plan, options: [...o.plan.options, option] }, input.lang);
}

/**
 * A patient's first plan from the phone: a Draft with one option, under this dentist. The caller
 * adds the patient, the clinic stamps and the times.
 */
export function newPlanFields(args: { dentistId: string; dentistName: string; line: PlanLine; lang: Lang }): Record<string, unknown> {
  return planWritePayload({
    planVersion: 2,
    title: args.lang === "ar" ? "خطة علاج" : "Treatment plan",
    planStatus: "draft",
    options: [{ ...blankOption(0, ""), lines: [args.line] }],
    chosenOptionId: "",
    dentistId: args.dentistId,
    dentistName: args.dentistName,
    planDiscount: { value: 0, mode: "pct" },
  });
}

/** Where "+ New option" puts its first treatment: the newest plan still being compared, else a new Draft plan. */
export function optionTarget(input: PlanInput): { planId: string } | null {
  const draft = opened(input).find((o) => o.plan.planStatus === "draft");
  return draft ? { planId: draft.id } : null;
}

/** The option a write just made (the last one), so the next treatment joins it. */
export const lastOptionId = (fields: Record<string, unknown>): string => {
  const options = toPlanV2(fields).options;
  return options.length ? options[options.length - 1].id : "";
};

/** Chart order: upper right to upper left, then lower right to lower left (as the website sorts). */
function sortTeeth(t: number[]): number[] {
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
}

/** The most visits a treatment may take (the website's own limit). */
const MOST_VISITS = 20;

/**
 * The visits a treatment takes, as the plan can hold them. `wanted` is the dentist's own number
 * (null = not said: the price list's). A one-visit treatment on several teeth is split evenly
 * ("2 a visit"), so four fillings are 1, 2 or 4 visits — never 3.
 */
export function visitsFor(service: Svc, teethCount: number, wanted: number | null): { visits: number; perVisit: number } {
  const base = Math.max(1, lineDefaults(service).visits);
  const n = service.mode === "flat" ? 0 : teethCount;
  const want = wanted !== null && Number.isFinite(wanted) && wanted >= 1 ? Math.min(MOST_VISITS, Math.round(wanted)) : null;
  if (service.mode === "per_tooth" && base === 1 && n > 1) {
    const perVisit = want ? Math.ceil(n / Math.min(want, n)) : 1;
    return { visits: Math.ceil(n / perVisit), perVisit };
  }
  return { visits: want ?? base, perVisit: 1 };
}

/** The visits a treatment takes before the dentist says anything. */
export function defaultVisits(service: Svc, teethCount: number): number {
  return visitsFor(service, teethCount, null).visits;
}

/** One press of − or +: the next number of visits the plan can hold that way; the same number when there is none. */
export function stepVisits(service: Svc, teethCount: number, wanted: number | null, dir: 1 | -1): number {
  const now = visitsFor(service, teethCount, wanted).visits;
  for (let w = now + dir; w >= 1 && w <= MOST_VISITS; w += dir) {
    const next = visitsFor(service, teethCount, w).visits;
    if (next !== now) return next;
  }
  return now;
}

/**
 * A plan line from the treatment form: price-list wait and minutes, as the website fills them.
 * `visits`: the dentist's own number (left out or 0 = the price list's). `note`: what he wrote on it.
 */
export function lineFromForm(args: { service: Svc; teeth: string[]; price: number; discount: number; dmode: "egp" | "pct"; payerId: string; visits?: number | null; note?: string }): PlanLine {
  const { service } = args;
  const d = lineDefaults(service);
  const teeth = service.mode === "flat" ? [] : sortTeeth(args.teeth.map(Number).filter((n) => Number.isInteger(n) && n >= 11 && n <= 85));
  const value = Math.max(0, Number(args.discount) || 0);
  const span = visitsFor(service, teeth.length, args.visits ?? null);
  const note = (args.note ?? "").trim().slice(0, LINE_NOTE_MAX);
  return blankLine({
    serviceId: service.id,
    serviceName: service.name,
    teeth,
    pricingMode: service.mode,
    perVisit: span.perVisit,
    visits: span.visits,
    waitDays: d.waitDays,
    minutes: d.minutes,
    payerId: args.payerId === "private" ? "" : args.payerId,
    unitPrice: Math.max(0, Number(args.price) || 0),
    discount: { value: args.dmode === "pct" ? Math.min(100, value) : value, mode: args.dmode === "pct" ? "pct" : "amount" },
    ...(note ? { note } : {}),
  });
}

// ── Part 9: copy, remove, the AI's suggestions, the sheet for the patient ────

const fresh = (line: PlanLine): PlanLine => {
  const { cancelled: _was, ...rest } = line;
  return { ...rest, id: newLineId(), teeth: line.teeth.slice(), stepNames: line.stepNames.slice(), discount: { ...line.discount } };
};

/** "Copy as new option": the same treatments under the next letter, unnamed, for the dentist to change. */
export function copyOptionFields(input: PlanInput, planId: string, optionId: string): PlanWrite {
  const hit = find(input, planId, optionId);
  if (!hit) return gone(input.lang);
  const { o, option } = hit;
  if (o.plan.planStatus === "finished") return refuse(say(PLAN_JOB_WORDS.finished, input.lang));
  const copy = { ...blankOption(o.plan.options.length, ""), lines: option.lines.filter(isActiveLine).map(fresh) };
  return payload(o, { ...o.plan, options: [...o.plan.options, copy] }, input.lang);
}

/** "Remove this option". Never the one the patient agreed, never the plan's last, never charged work. */
export function removeOptionFields(input: PlanInput, planId: string, optionId: string): PlanWrite {
  const hit = find(input, planId, optionId);
  if (!hit) return gone(input.lang);
  const { o } = hit;
  const ar = input.lang === "ar";
  if (o.plan.planStatus === "finished") return refuse(say(PLAN_JOB_WORDS.finished, input.lang));
  if (o.plan.chosenOptionId === optionId) return refuse(ar ? "المريض وافق على الاختيار ده. مش هيتشال." : "The patient agreed this option. It stays.");
  if (o.plan.options.length < 2) return refuse(ar ? "ده الاختيار الوحيد في الخطة. عدّله بدل ما تشيله." : "This is the plan's only option. Change it instead.");
  if (optionHasCharged(o.plan, optionId, lineStates(o.id, o.plan, lite(input)))) return refuse(say(PLAN_JOB_WORDS.optionCharged, input.lang));
  const options = o.plan.options.filter((x) => x.id !== optionId).map((x, i) => ({ ...x, letter: optionLetter(i) }));
  return payload(o, { ...o.plan, options }, input.lang);
}

export type AiOptionIn = { title?: unknown; visits?: unknown };
/**
 * The AI's option (the website's `/api/ai/treatment-plan`: visits of steps, priced by the server on
 * the clinic's list) as plan treatments. A treatment the AI spread over several visits is ONE
 * treatment of that many visits; steps of one visit stay in one visit. A step that is not on the
 * clinic's price list is left out and counted, never guessed.
 */
export function aiLines(option: AiOptionIn, services: Svc[]): { lines: PlanLine[]; skipped: number } {
  const byId = new Map(services.map((s) => [s.id, s]));
  const visits = Array.isArray(option.visits) ? option.visits : [];
  type Made = { service: Svc; teeth: number[]; price: number; seen: number[]; joinStep: number };
  const made: Made[] = [];
  const at = new Map<string, Made>();
  let skipped = 0;
  visits.forEach((v, vi) => {
    const steps = v && typeof v === "object" && Array.isArray((v as { steps?: unknown }).steps) ? ((v as { steps: unknown[] }).steps as Row[]) : [];
    for (const st of steps) {
      const service = byId.get(str(st && st.serviceId));
      if (!service) {
        skipped += 1;
        continue;
      }
      const found = service.mode === "flat" ? [] : (str(st.teeth).match(/\d{2}/g) || []).map(Number).filter((n, i, all) => isToothNumber(n) && all.indexOf(n) === i);
      const teeth = sortTeeth(found);
      const key = `${service.id}|${teeth.join(",")}`;
      const had = at.get(key);
      if (had) {
        if (!had.seen.includes(vi)) had.seen.push(vi);
        continue;
      }
      const above = made[made.length - 1];
      const one: Made = { service, teeth, price: Math.max(0, Number(st.unitPrice) || 0), seen: [vi], joinStep: above ? above.seen.indexOf(vi) : -1 };
      at.set(key, one);
      made.push(one);
    }
  });
  const lines = made.map((m) => {
    const line = lineFromForm({ service: m.service, teeth: m.teeth.map(String), price: m.price, discount: 0, dmode: "egp", payerId: "private" });
    const n = m.seen.length;
    return { ...line, visits: n, perVisit: Math.max(1, Math.ceil(m.teeth.length / n)), joinPrev: m.joinStep >= 0, joinStep: m.joinStep };
  });
  return { lines, skipped };
}

type NewOption = { name: string; lines: PlanLine[] };
const nothingPriced = (lang: Lang) => (lang === "ar" ? "الذكاء الاصطناعي ما لقاش حاجة يسعّرها من قايمة العيادة." : "The AI found nothing it could price from the clinic's list.");

/** Several new options at once on a plan (the next letters); an option with no treatment is not added. */
export function addOptionsFields(input: PlanInput, planId: string, options: NewOption[]): PlanWrite {
  const o = opened(input).find((x) => x.id === planId);
  if (!o) return gone(input.lang);
  if (o.plan.planStatus === "finished") return refuse(say(PLAN_JOB_WORDS.finished, input.lang));
  const real = options.filter((x) => x.lines.some(isLiveLine));
  if (!real.length) return refuse(nothingPriced(input.lang));
  const start = o.plan.options.length;
  return payload(o, { ...o.plan, options: [...o.plan.options, ...real.map((x, i) => ({ ...blankOption(start + i, x.name.trim().slice(0, 120)), lines: x.lines }))] }, input.lang);
}

/** A patient's first plan holding several options (the AI's): a Draft under this dentist. Empty: nothing to save. */
export function newPlanWith(args: { dentistId: string; dentistName: string; options: NewOption[]; lang: Lang }): Record<string, unknown> | null {
  const real = args.options.filter((x) => x.lines.some(isLiveLine));
  if (!real.length) return null;
  return planWritePayload({
    planVersion: 2,
    title: args.lang === "ar" ? "خطة علاج" : "Treatment plan",
    planStatus: "draft",
    options: real.map((x, i) => ({ ...blankOption(i, x.name.trim().slice(0, 120)), lines: x.lines })),
    chosenOptionId: "",
    dentistId: args.dentistId,
    dentistName: args.dentistName,
    planDiscount: { value: 0, mode: "pct" },
  });
}
export const nothingPricedText = nothingPriced;

/** After an option went to the patient: a Draft plan reads "shown", as the website marks it. Else nothing. */
export function sentFields(input: PlanInput, planId: string): Record<string, unknown> | null {
  const o = opened(input).find((x) => x.id === planId);
  return o && o.plan.planStatus === "draft" && str(o.data.status) !== "presented" ? { status: "presented" } : null;
}

export type SheetRow = { name: string; teeth: string; qty: number; unit: number; note: string };
export type SheetData = { letter: string; title: string; visits: Array<{ rows: SheetRow[] }>; total: number };
/**
 * What the patient's sheet lists for one option: each treatment once, in the visit where it starts
 * (the website's own `legacyCopy`, which its PDF prints from), named from the price list in the
 * sheet's language, teeth in the clinic's numbering. A login that may not see money gets no prices.
 */
export function sheetOf(input: PlanInput, planId: string, optionId: string, services: Svc[]): SheetData | null {
  const hit = find(input, planId, optionId);
  if (!hit) return null;
  const { o, option } = hit;
  const copy = legacyCopy(o.plan, o.data.status, optionId);
  const byId = new Map(services.map((s) => [s.id, s]));
  const ar = input.lang === "ar";
  const rowOf = (st: { serviceId: string; serviceName: string; teeth: string; quantity: number; unitPrice: number; note: string }): SheetRow => {
    const s = byId.get(st.serviceId);
    const teeth = st.teeth.split(",").map((x) => Number(x.trim())).filter((n) => isToothNumber(n));
    return {
      name: (ar ? s?.nameAr || s?.name : s?.name) || st.serviceName,
      teeth: teeth.map((n) => toothLabel(n, input.numbering)).join(ar ? "، " : ", "),
      qty: Math.max(1, Number(st.quantity) || 1),
      unit: input.showMoney ? Number(st.unitPrice) || 0 : 0,
      note: st.note,
    };
  };
  return {
    letter: option.letter,
    title: optionTitle(option, input.lang),
    visits: copy.visits.map((v) => ({ rows: v.steps.map(rowOf) })).filter((v) => v.rows.length > 0),
    total: input.showMoney ? copy.total : 0,
  };
}

// ── Doing a job ──────────────────────────────────────────────────────────────

export type PlanJobRef = { planId: string; optionId: string; lineId: string; visit: number };
export type StartJob = {
  /** Why it cannot be started; empty when it can. */
  why: string;
  title: string;
  price: string;
  /** This Start charges the patient (the first visit); a later visit is free. */
  charges: boolean;
  step: JobStep | null;
  ref: PlanJobRef | null;
  /** What was written on the plan's treatment: it opens as the new procedure's note. */
  note: string;
};

/** What "Start" does for one agreed treatment, by the website's own rules. */
export function startJob(input: PlanInput, planId: string, lineId: string): StartJob {
  const { lang } = input;
  const o = opened(input).find((x) => x.id === planId);
  const option = o ? chosenOf(o.plan) : null;
  const line = option ? option.lines.find((l) => l.id === lineId) : undefined;
  const none: StartJob = { why: say(PLAN_JOB_WORDS.changed, lang), title: "", price: "", charges: false, step: null, ref: null, note: "" };
  if (!o || !option || !line) return none;
  const teeth = teethOf(line);
  const label = teeth.length ? teeth.map((t) => toothLabel(t, input.numbering)).join(", ") : "";
  const title = (label ? `${label} · ` : "") + line.serviceName.trim();
  if (o.plan.planStatus === "finished") return { ...none, title, why: say(PLAN_JOB_WORDS.finished, lang) };
  const progress: Map<string, LineProgress> = lineStates(o.id, o.plan, lite(input));
  const [step] = withTodaysBooking(stepsFor("start", [line], progress, o.plan.dentistId), liveBookings(input.appts as Array<{ id: string }>, { today: input.today }), input.today);
  if (!step) return { ...none, title };
  if (step.op === "refuse") return { ...none, title, why: say(step.words, lang) };
  const charges = step.op === "create";
  const visit = step.op === "continue" ? step.visit : 1;
  return {
    why: "",
    title,
    price: charges ? money(lineChargeFigures(option, o.plan.planDiscount, line.id).charge, input.showMoney, lang) : "",
    charges,
    step,
    ref: { planId: o.id, optionId: option.id, lineId: line.id, visit },
    note: (line.note ?? "").trim(),
  };
}

/**
 * The request "Start" sends — the website's own (`chargePlanJob`, `continuePlanJob`,
 * `setPlanJobStatus`), field for field. `null` when there is nothing to send.
 */
export function jobRequest(job: StartJob, ctx: { clinicId: string; patientId: string; today: string }): Record<string, unknown> | null {
  const { step, ref } = job;
  if (!step || !ref) return null;
  if (step.op === "create") {
    return {
      action: "create",
      clinicId: ctx.clinicId,
      patientId: ctx.patientId,
      // Replaced on the server by the stored plan line; sent so the request reads as any create.
      procedures: ["plan"],
      selectedTeeth: [],
      doctorId: null,
      status: step.status,
      date: ctx.today,
      ...(step.appointmentId ? { appointmentId: step.appointmentId } : {}),
      ...(job.note ? { note: job.note } : {}),
      plan: { ...ref, visit: 1 },
    };
  }
  if (step.op === "continue") {
    return {
      action: "continue",
      clinicId: ctx.clinicId,
      noteId: step.fromNoteId,
      ...(step.appointmentId ? { targetAppointmentId: step.appointmentId } : {}),
      plan: ref,
      requestKey: `pv_${ref.planId}_${ref.lineId}_${ref.visit}`.slice(0, 100),
    };
  }
  if (step.op === "status") return { action: "status", clinicId: ctx.clinicId, noteId: step.noteId, status: step.status, fromPlan: true };
  return null;
}
