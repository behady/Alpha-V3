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
 *   Bill      the job's charge, oldest first when several are ticked (a company's charge: no Bill).
 *   Cancel    one server action (cancel-plan-job): not charged → cancelled on the plan; charged,
 *             unpaid, nothing done → its notes and charge deleted, then cancelled; paid or done →
 *             refused. Checked here first so the person reads why at once; the server decides.
 *
 * Charge / Start need a price-list treatment and a dentist (the line's or the plan's). On a Draft
 * plan, or an option not chosen yet, they first make it the chosen option of an Active plan.
 */

import { nextAction, type LineProgress } from "@/lib/planProgress";
import type { Lang, PlanLine, PlanV2 } from "@/lib/plansV2";
import { planItemKey, type Booking } from "@/lib/planBooking";

export type JobKind = "charge" | "start" | "complete" | "bill" | "cancel";

export type Words = { en: string; ar: string };
export const say = (w: Words, lang: Lang) => (lang === "ar" ? w.ar : w.en);

export const PLAN_JOB_WORDS = {
  saveFirst: { en: "Save the plan first.", ar: "احفظ الخطة الأول." },
  finished: { en: "This plan is Finished. Set it Active to work on it.", ar: "الخطة دي منتهية. خليها نشطة الأول." },
  optionCharged: { en: "This option has charged treatments. Cancel them first.", ar: "الاختيار ده عليه علاجات اتحسبت. الغيها الأول." },
  noDentist: { en: "Pick a dentist first.", ar: "اختار الدكتور الأول." },
  pickFromList: { en: "Pick a treatment from the price list first.", ar: "اختار العلاج من قائمة الأسعار الأول." },
  insurerPays: { en: "Insurer pays", ar: "على الشركة" },
  statusBack: { en: "That visit is already further on.", ar: "الزيارة دي اتقدمت خلاص." },
  allVisits: { en: "All visits of this treatment are already there.", ar: "كل زيارات العلاج ده موجودة." },
  changed: { en: "The plan changed meanwhile. Refresh and try again.", ar: "الخطة اتغيرت. حدّث الصفحة وجرّب تاني." },
  hasPayment: { en: "This treatment has a payment. Refund it from the Money tab first.", ar: "العلاج ده عليه دفعة. رجّعها من تبويب الفلوس الأول." },
  doneNoCancel: { en: "Done treatments can't be cancelled.", ar: "العلاج اللي خلص مينفعش يتلغي." },
  locked: { en: "Already charged · change it in Clinical notes", ar: "اتحسب خلاص · غيّره من الملاحظات الإكلينيكية" },
  notChargedYet: { en: "Not charged yet · press Start or Charge first", ar: "لسه متحسبش · دوس ابدأ أو احسب الأول" },
} satisfies Record<string, Words>;

export type JobStep =
  /** `appointmentId` (part 9): set only when Start lands on today's booking of that visit. */
  | { op: "create"; lineId: string; status: "Planned" | "Ongoing"; appointmentId?: string }
  | { op: "status"; lineId: string; noteId: string; status: "Ongoing" | "Completed" }
  | { op: "continue"; lineId: string; fromNoteId: string; visit: number; appointmentId?: string }
  | { op: "cancelJob"; lineId: string; charged: boolean }
  | { op: "refuse"; lineId: string; words: Words };

/**
 * Why the job buttons are off for this plan (null = they are on). A Draft plan or an option not
 * chosen yet is no reason: Charge / Start choose it first (`needsChoosing`).
 */
export function actionGate(args: { saved: boolean; plan: PlanV2; optionId: string }): Words | null {
  if (!args.saved) return PLAN_JOB_WORDS.saveFirst;
  if (args.plan.planStatus === "finished") return PLAN_JOB_WORDS.finished;
  return null;
}

/**
 * Why the sheet's job buttons are OFF (null = on). An unsaved plan is no reason any more: the buttons
 * always show, and a press saves the plan first, then runs the job (owner, 2026-12-11 — he tested on
 * a new plan, saw no buttons and thought they were gone). A Finished plan stays off, with its reason.
 */
export function buttonGate(plan: PlanV2): Words | null {
  return plan.planStatus === "finished" ? PLAN_JOB_WORDS.finished : null;
}

/** A job pressed on an unsaved plan: it runs once the save has landed. */
export type PendingJob = { seq: number; kind: JobKind; lineIds: string[] };

/**
 * Save, then hand back the job to run — or null when the save did not happen (refused, failed), in
 * which case nothing runs. `save` answers whether the plan was written.
 */
export async function saveThenQueue(job: PendingJob, save: () => Promise<boolean>): Promise<PendingJob | null> {
  return (await save()) ? job : null;
}

/**
 * What to do with the waiting job on this render: run it (once: `lastSeq` is the last one run), keep
 * waiting while the save is still answering, or drop it (the plan is unsaved again, or it already ran).
 */
export function pendingStep(
  job: PendingJob | null,
  at: { saved: boolean; saving: boolean; lastSeq: number },
): "none" | "wait" | "run" | "drop" {
  if (!job) return "none";
  if (job.seq <= at.lastSeq) return "drop";
  if (at.saving) return "wait";
  return at.saved ? "run" : "drop";
}

/** How long after the last change a plan saves itself. */
export const AUTO_SAVE_MS = 1000;

/**
 * Plans save themselves (owner, 2026-12-11): shortly after the last change, once the plan holds a
 * treatment (no empty plans are stored). Never while a save or a job is running, and never again for
 * the very plan that just failed to save — no retry loop; the person presses "Save again".
 */
export function autoSaveReady(at: {
  dirty: boolean;
  hasLines: boolean;
  saving: boolean;
  busy: boolean;
  failedKey: string | null;
  key: string;
}): boolean {
  if (!at.dirty || !at.hasLines || at.saving || at.busy) return false;
  return at.failedKey !== at.key;
}

/** Charge / Start on this option first make it the chosen option of an Active plan (one plan write). */
export function needsChoosing(plan: PlanV2, optionId: string): boolean {
  return plan.planStatus === "draft" || plan.chosenOptionId !== optionId;
}

/** Does this option have a job that was charged (charged, started or done)? */
export function optionHasCharged(plan: PlanV2, optionId: string, progress: ReadonlyMap<string, LineProgress>): boolean {
  const o = plan.options.find((x) => x.id === optionId);
  return !!o && o.lines.some((l) => isLocked(progress.get(l.id)));
}

/**
 * Choosing another option while the chosen one has charged jobs is refused (owner, after review):
 * those jobs would be charged work outside the plan the patient now follows.
 */
export function optionSwitchBlocked(plan: PlanV2, toOptionId: string, progress: ReadonlyMap<string, LineProgress>): Words | null {
  const from = plan.chosenOptionId;
  if (!from || from === toOptionId) return null;
  return optionHasCharged(plan, from, progress) ? PLAN_JOB_WORDS.optionCharged : null;
}

/** The server's refusals the person reads in their own language (the rest arrive in English). */
export function refusalWords(reason: string | undefined): Words | null {
  switch (reason) {
    case "planNoDentist":
      return PLAN_JOB_WORDS.noDentist;
    case "planJobPaid":
      return PLAN_JOB_WORDS.hasPayment;
    case "planJobDone":
      return PLAN_JOB_WORDS.doneNoCancel;
    case "planStatusBack":
      return PLAN_JOB_WORDS.statusBack;
    case "planAllVisits":
      return PLAN_JOB_WORDS.allVisits;
    case "planNotChosen":
    case "planNotActive":
    case "planJobChanged":
    case "planLineGone":
    case "planServiceChanged":
      return PLAN_JOB_WORDS.changed;
    default:
      return null;
  }
}

/** Whether a job's button applies to it now (the quick buttons count these). */
export function canDo(kind: JobKind, p: LineProgress | undefined, line: PlanLine): boolean {
  if (!p) return false;
  switch (kind) {
    case "charge":
      // Hidden on a line with no price-list treatment (it shows why instead).
      return p.state === "planned" && !!line.serviceId;
    case "start": {
      const a = nextAction(p, line).kind;
      return (a === "create" && !!line.serviceId) || a === "start" || a === "continue";
    }
    case "complete":
      return nextAction(p, line).kind === "complete";
    case "bill":
      // The patient's own charges only: a company's charge says "Insurer pays".
      return p.patientChargeRowIds.length > 0 && p.balance > 0;
    case "cancel":
      return p.state === "planned" || p.state === "charged" || p.state === "started";
  }
}

/** A charged, started or done line: its treatment, teeth and money are locked (the charge stands). */
export function isLocked(p: LineProgress | undefined): boolean {
  return !!p && (p.state === "charged" || p.state === "started" || p.state === "done");
}

/**
 * The steps a button runs on these lines (in the plan's order); lines it does not apply to are left
 * out. `planDentistId`: the plan's dentist, used when a line names none.
 */
export function stepsFor(
  kind: Exclude<JobKind, "bill">,
  lines: readonly PlanLine[],
  progress: ReadonlyMap<string, LineProgress>,
  planDentistId = "",
): JobStep[] {
  const out: JobStep[] = [];
  // A new charge needs a price-list treatment and a dentist; refused here with the reason.
  const create = (line: PlanLine, status: "Planned" | "Ongoing"): JobStep =>
    !line.serviceId
      ? { op: "refuse", lineId: line.id, words: PLAN_JOB_WORDS.pickFromList }
      : !(line.dentistId || planDentistId)
        ? { op: "refuse", lineId: line.id, words: PLAN_JOB_WORDS.noDentist }
        : { op: "create", lineId: line.id, status };
  for (const line of lines) {
    const p = progress.get(line.id);
    if (!p) continue;
    if (kind === "charge") {
      if (p.state === "planned") out.push(create(line, "Planned"));
      continue;
    }
    if (kind === "start") {
      const a = nextAction(p, line);
      if (a.kind === "create") out.push(create(line, "Ongoing"));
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
      out.push({ op: "cancelJob", lineId: line.id, charged: false });
      continue;
    }
    const anyDone = p.state === "done" || [...p.notesByVisit.values()].some((n) => n.status === "Completed");
    if (anyDone) out.push({ op: "refuse", lineId: line.id, words: PLAN_JOB_WORDS.doneNoCancel });
    else if (p.anyPayment) out.push({ op: "refuse", lineId: line.id, words: PLAN_JOB_WORDS.hasPayment });
    else out.push({ op: "cancelJob", lineId: line.id, charged: true });
  }
  return out;
}

/**
 * Start on the day a job's visit is booked (part 9): the new note goes on that appointment. Only a
 * Start that makes a note (create Ongoing = visit 1, continue = visit N) takes it, and only when the
 * booking is TODAY; anything else is returned exactly as it was (no key added). A job charged
 * earlier keeps its note where it is — moving it would re-date its charge — and is never charged twice.
 */
export function withTodaysBooking(steps: readonly JobStep[], booked: ReadonlyMap<string, Booking>, today: string): JobStep[] {
  return steps.map((s) => {
    const visit = s.op === "create" && s.status === "Ongoing" ? 1 : s.op === "continue" ? s.visit : 0;
    if (!visit) return s;
    const b = booked.get(planItemKey({ lineId: s.lineId, visit }));
    return b && b.appointmentId && b.date === today ? { ...s, appointmentId: b.appointmentId } : s;
  });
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
