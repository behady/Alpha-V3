/**
 * What the Plan tab's job buttons do (dentist web part 8) — Start, Charge, Complete, Bill, Cancel —
 * worked out as plain steps from where each job stands (lib/planProgress), so the rules can be
 * tested without a browser. The screen then runs the steps through lib/moneyApi; every charge goes
 * through the clinical procedures route, which charges a job ONCE (owner, 2026-12-09).
 *
 *   Charge    Planned jobs only: the first visit's note, status Planned, charged.
 *   Start     Planned → first visit Ongoing (charged); Charged → its note Ongoing; a visit done with
 *             more to go → the next visit (Continue, no charge).
 *   Complete  the current visit's note → Completed.
 *   Bill      the job's charge, oldest first when several are ticked.
 *   Cancel    not charged → cancelled on the plan; charged, unpaid, nothing done → the existing
 *             delete (note + charge), then cancelled; paid or done → refused.
 */

import { nextAction, type LineProgress } from "@/lib/planProgress";
import { shownOption, type Lang, type PlanLine, type PlanV2 } from "@/lib/plansV2";

export type JobKind = "charge" | "start" | "complete" | "bill" | "cancel";

export type Words = { en: string; ar: string };
export const say = (w: Words, lang: Lang) => (lang === "ar" ? w.ar : w.en);

export const PLAN_JOB_WORDS = {
  saveFirst: { en: "Save the plan first.", ar: "احفظ الخطة الأول." },
  chooseFirst: { en: "Patient agreed? Choose this option first.", ar: "المريض وافق؟ اختار الاختيار ده الأول." },
  hasPayment: { en: "This treatment has a payment. Refund it from the Money tab first.", ar: "العلاج ده عليه دفعة. رجّعها من تبويب الفلوس الأول." },
  doneNoCancel: { en: "Done treatments can't be cancelled.", ar: "العلاج اللي خلص مينفعش يتلغي." },
  locked: { en: "Already charged · change it in Clinical notes", ar: "اتحسب خلاص · غيّره من الملاحظات الإكلينيكية" },
  notChargedYet: { en: "Not charged yet · press Start or Charge first", ar: "لسه متحسبش · دوس ابدأ أو احسب الأول" },
} satisfies Record<string, Words>;

export type JobStep =
  | { op: "create"; lineId: string; status: "Planned" | "Ongoing" }
  | { op: "status"; lineId: string; noteId: string; status: "Ongoing" | "Completed" }
  | { op: "continue"; lineId: string; fromNoteId: string; visit: number }
  | { op: "cancelPlanned"; lineId: string }
  | { op: "deleteJob"; lineId: string; noteIds: string[] }
  | { op: "refuse"; lineId: string; words: Words };

/** Why the job buttons are off for this plan (null = they are on). */
export function actionGate(args: { saved: boolean; plan: PlanV2; optionId: string }): Words | null {
  if (!args.saved) return PLAN_JOB_WORDS.saveFirst;
  if (args.plan.planStatus !== "active" || shownOption(args.plan).id !== args.optionId) return PLAN_JOB_WORDS.chooseFirst;
  return null;
}

/** Whether a job's button applies to it now (the quick buttons count these). */
export function canDo(kind: JobKind, p: LineProgress | undefined, line: PlanLine): boolean {
  if (!p) return false;
  switch (kind) {
    case "charge":
      return p.state === "planned";
    case "start": {
      const a = nextAction(p, line).kind;
      return a === "create" || a === "start" || a === "continue";
    }
    case "complete":
      return nextAction(p, line).kind === "complete";
    case "bill":
      return p.chargeRowIds.length > 0 && p.balance > 0;
    case "cancel":
      return p.state === "planned" || p.state === "charged" || p.state === "started";
  }
}

/** A charged, started or done line: its treatment, teeth and money are locked (the charge stands). */
export function isLocked(p: LineProgress | undefined): boolean {
  return !!p && (p.state === "charged" || p.state === "started" || p.state === "done");
}

/** The steps a button runs on these lines (in the plan's order); lines it does not apply to are left out. */
export function stepsFor(kind: Exclude<JobKind, "bill">, lines: readonly PlanLine[], progress: ReadonlyMap<string, LineProgress>): JobStep[] {
  const out: JobStep[] = [];
  for (const line of lines) {
    const p = progress.get(line.id);
    if (!p) continue;
    if (kind === "charge") {
      if (p.state === "planned") out.push({ op: "create", lineId: line.id, status: "Planned" });
      continue;
    }
    if (kind === "start") {
      const a = nextAction(p, line);
      if (a.kind === "create") out.push({ op: "create", lineId: line.id, status: "Ongoing" });
      else if (a.kind === "start") out.push({ op: "status", lineId: line.id, noteId: a.noteId, status: "Ongoing" });
      else if (a.kind === "continue") out.push({ op: "continue", lineId: line.id, fromNoteId: a.fromNoteId, visit: a.visit });
      continue;
    }
    if (kind === "complete") {
      const a = nextAction(p, line);
      if (a.kind === "complete") out.push({ op: "status", lineId: line.id, noteId: a.noteId, status: "Completed" });
      continue;
    }
    // cancel
    if (p.state === "cancelled") continue;
    if (p.state === "planned") {
      out.push({ op: "cancelPlanned", lineId: line.id });
      continue;
    }
    const anyDone = p.state === "done" || [...p.notesByVisit.values()].some((n) => n.status === "Completed");
    if (anyDone) out.push({ op: "refuse", lineId: line.id, words: PLAN_JOB_WORDS.doneNoCancel });
    else if (p.paid > 0) out.push({ op: "refuse", lineId: line.id, words: PLAN_JOB_WORDS.hasPayment });
    else {
      // Later visits first, the charged first visit last: a failure part-way never leaves a later
      // visit pointing at a first visit that is gone.
      const visits = [...p.notesByVisit.keys()].sort((a, b) => b - a);
      const ids = visits.map((v) => p.notesByVisit.get(v)!.id);
      const rest = p.noteIds.filter((id) => !ids.includes(id));
      out.push({ op: "deleteJob", lineId: line.id, noteIds: [...rest, ...ids] });
    }
  }
  return out;
}

export type BillRow = { chargeId: string; lineId: string; name: string; charged: number; paid: number; balance: number; date: string; order: number };

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/** One amount spread over the ticked jobs' charges: oldest charge first, never more than each owes. */
export function allocateOldestFirst(rows: readonly BillRow[], amount: number): Array<{ chargeId: string; amount: number }> {
  const sorted = rows.filter((r) => r.balance > 0).slice().sort((a, b) => (a.date === b.date ? a.order - b.order : a.date < b.date ? -1 : 1));
  let left = r2(amount);
  const out: Array<{ chargeId: string; amount: number }> = [];
  for (const r of sorted) {
    if (left <= 0) break;
    const take = r2(Math.min(left, r.balance));
    if (take > 0) out.push({ chargeId: r.chargeId, amount: take });
    left = r2(left - take);
  }
  return out;
}

/** The plan with these lines cancelled (the only plan write a job button makes). */
export function cancelLines(plan: PlanV2, lineIds: readonly string[]): PlanV2 {
  return {
    ...plan,
    options: plan.options.map((o) => ({
      ...o,
      lines: o.lines.map((l) => (lineIds.includes(l.id) ? { ...l, cancelled: true as const } : l)),
    })),
  };
}

const fmt = (n: number) => (Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });

/** The toast after a button. `names` are the treatments it applied to. */
export function actionToast(kind: JobKind, names: readonly string[], amount: number, lang: Lang): string {
  const ar = lang === "ar";
  const what = names.length === 1 ? names[0] : ar ? `${names.length} علاجات` : `${names.length} treatments`;
  switch (kind) {
    case "charge":
      return ar ? `${what} اتحسب · ${fmt(amount)} اتضافوا على الحساب` : `${what} charged · ${fmt(amount)} added to the balance`;
    case "start":
      return amount > 0
        ? ar ? `${what} بدأ · ${fmt(amount)} اتضافوا على الحساب` : `${what} started · ${fmt(amount)} added to the balance`
        : ar ? `${what} بدأ` : `${what} started`;
    case "complete":
      return ar ? `${what} خلص` : `${what} completed`;
    case "cancel":
      return ar ? `${what} اتلغى` : `${what} cancelled`;
    default:
      return ar ? `اتسجل ${fmt(amount)}` : `Recorded ${fmt(amount)}`;
  }
}
