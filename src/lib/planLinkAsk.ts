/**
 * A treatment saved by hand (the clinical editor, the visit's money tab, the booking popup) that is
 * also waiting in the patient's Active plan: ask once whether to mark it there (dentist web part 8).
 *
 *   "It's in Plan "{title}" — mark it done there?"
 *
 * Yes links the saved note to the plan line (`linkPlan` on the procedures route): the plan's job then
 * reads as charged/started/done from that note. It NEVER charges — the note already carries its
 * own charge, and the route refuses to link a line that is already charged. No, no match, no Active
 * v2 plan, or anything failing on the way: nothing happens, the save stands exactly as before.
 *
 * Asked only when the saved treatment can stand in for the job's charge: the same service, every
 * tooth of the plan line, and a real charge of its own (matchPlannedLine; the server checks it all
 * again on yes, in the same transaction as the line's charge check).
 *
 * `askLinkCore` is the whole decision with its reads and writes passed in (tested in
 * tests/planActionsUi.test.mts); `askLinkToPlan` wires it to Firestore, its OWN small dialog (never
 * the app's single shared confirm slot, see planLinkAskDialog) and lib/moneyApi.
 */

import { inLanguage, tellPerson } from "@/lib/confirmBridge";
import { isPlanV2, toPlanV2, type PlanV2 } from "@/lib/plansV2";
import { matchPlannedLine, type ClinicalNoteLite, type PlanMatch } from "@/lib/planProgress";

export type LinkAskDeps = {
  /** The saved note as stored (its service, teeth, and any plan fields). */
  loadNote: (noteId: string) => Promise<(ClinicalNoteLite & { patientId?: unknown }) | null>;
  /** The patient's plan documents (any version; old ones are skipped). */
  loadPlans: (patientId: string) => Promise<Array<{ id: string; data: unknown }>>;
  /** The patient's clinical notes, to tell a still-planned line from one already in hand. */
  loadNotes: (patientId: string) => Promise<ClinicalNoteLite[]>;
  ask: (match: PlanMatch) => Promise<boolean>;
  link: (noteId: string, match: PlanMatch) => Promise<unknown>;
  /** Told when the yes could not be carried out (the save itself already stood). */
  failed?: (error: unknown) => void;
};

export type LinkAskResult = "linked" | "declined" | "none";

/** Notes already asked about on this screen: one question per saved treatment, however often it is saved again. */
const asked = new Set<string>();

export async function askLinkCore(patientId: string, noteId: string, deps: LinkAskDeps): Promise<LinkAskResult> {
  if (!patientId || !noteId || asked.has(noteId)) return "none";
  let match: PlanMatch | null = null;
  try {
    const note = await deps.loadNote(noteId);
    if (!note || note.planId) return "none";
    const docs = await deps.loadPlans(patientId);
    const plans: Array<{ id: string; plan: PlanV2 }> = docs
      .filter((d) => isPlanV2(d.data))
      .map((d) => ({ id: d.id, plan: toPlanV2(d.data) }))
      .filter((p) => p.plan.planStatus === "active");
    if (!plans.length) return "none";
    const notes = (await deps.loadNotes(patientId)).filter((n) => n.id !== noteId);
    match = matchPlannedLine(plans, note, notes);
  } catch {
    // A plan that cannot be read is no reason to bother anyone: the save stands as it is.
    return "none";
  }
  if (!match) return "none";
  asked.add(noteId);
  if (!(await deps.ask(match))) return "declined";
  try {
    await deps.link(noteId, match);
    return "linked";
  } catch (e) {
    deps.failed?.(e);
    return "none";
  }
}

/** Test hook: forget which notes were asked about. */
export function resetLinkAsk(): void {
  asked.clear();
}

export const LINK_ASK_WORDS = {
  question: (title: string) => ({
    en: `It's in Plan "${title}" — mark it done there?`,
    ar: `ده موجود في خطة "${title}" — نعلّمه هناك؟`,
  }),
  yes: { en: "Mark it in the plan", ar: "علّمه في الخطة" },
  no: { en: "Not now", ar: "مش دلوقتي" },
  title: { en: "Treatment plan", ar: "خطة العلاج" },
  done: { en: "Marked in the plan", ar: "اتعلّم في الخطة" },
};

/**
 * After a hand save: ask, and link on yes. Fire and forget — never throws, never blocks the save,
 * never charges. Pass the note the save returned (skip it when the save was a repeat).
 */
export async function askLinkToPlan(patientId: string, noteId: string): Promise<void> {
  try {
    await askAndLink(patientId, noteId);
  } catch (e) {
    console.error("plan link ask", e);
  }
}

async function askAndLink(patientId: string, noteId: string): Promise<void> {
  // Loaded on demand: the booking service and the editors stay free of the plan code until a save.
  const [{ getDocs, getDoc, query, where }, { getClinicCollection, getClinicDoc }, { linkProcedureToPlan, MoneyApiError }, { askInOwnDialog }] = await Promise.all([
    import("firebase/firestore"),
    import("@/lib/db-utils"),
    import("@/lib/moneyApi"),
    import("@/lib/planLinkAskDialog"),
  ]);
  const ar = inLanguage({ en: "en", ar: "ar" }) === "ar";
  const pick = (w: { en: string; ar: string }) => (ar ? w.ar : w.en);
  const byPatient = (name: string) => getDocs(query(getClinicCollection(name), where("patientId", "==", patientId)));
  const result = await askLinkCore(patientId, noteId, {
    loadNote: async (id) => {
      const snap = await getDoc(getClinicDoc("clinical_notes", id));
      return snap.exists() ? ({ id: snap.id, ...(snap.data() as Record<string, unknown>) } as ClinicalNoteLite) : null;
    },
    loadPlans: async () => (await byPatient("treatment_plans")).docs.map((d) => ({ id: d.id, data: d.data() })),
    loadNotes: async () => (await byPatient("clinical_notes")).docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as ClinicalNoteLite),
    ask: (m) =>
      askInOwnDialog({
        question: pick(LINK_ASK_WORDS.question(m.title || "—")),
        yes: pick(LINK_ASK_WORDS.yes),
        no: pick(LINK_ASK_WORDS.no),
        title: pick(LINK_ASK_WORDS.title),
        rtl: ar,
      }),
    link: (id, m) => linkProcedureToPlan(id, { planId: m.planId, optionId: m.optionId, lineId: m.lineId }),
    failed: (e) =>
      tellPerson(
        e instanceof MoneyApiError
          ? { en: e.message, ar: e.message }
          : { en: "Could not mark it in the plan · the treatment is saved", ar: "مقدرناش نعلّمه في الخطة · العلاج اتحفظ" },
        "error",
      ),
  });
  if (result === "linked") tellPerson(LINK_ASK_WORDS.done, "success");
}
