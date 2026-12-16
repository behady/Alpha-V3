/**
 * "Up next" and the treatment history on a booking's card — design/prototype/Main.dc.html. Worked
 * out from the patient's clinical notes each time; nothing here is stored.
 */
import type { ToothNumbering } from "@/lib/toothNumbering";

import { artOf, dayTitle, money, shownTooth, type FileNote } from "./file";
import type { Lang } from "./format";
import type { Layer } from "./toothArt";

/** `tap`: "edit" opens the note to change it, "do" opens it to be finished today; "" = not from the phone. */
export type TreatRow = { id: string; tooth: string; art: { layers: Layer[]; flip: string } | null; name: string; meta: string; price: string; tap: "edit" | "do" | "" };
export type TreatView = {
  next: { tooth: string; name: string; price: string };
  nextLabel: string;
  summary: string;
  groups: Array<{ title: string; rows: TreatRow[] }>;
  leftLabel: string;
  leftTotal: string;
};
/** `canWrite`: this login may write treatments (the website's `clinical.edit`); left out = yes. */
export type TreatOptions = { isToday: boolean; showMoney: boolean; numbering: ToothNumbering; today: string; lang: Lang; canWrite?: boolean };

const WORD = { done: { en: "done", ar: "تم" }, ongoing: { en: "ongoing", ar: "جارٍ" }, planned: { en: "planned", ar: "مخطط" } } as const;
const newestFirst = (a: FileNote, b: FileNote) => (a.ymd === b.ymd ? 0 : a.ymd < b.ymd ? 1 : -1);

/**
 * What this visit is for: a treatment agreed FOR this booking, else the one already in progress
 * (the second visit of a root canal). A treatment merely agreed, with no visit of its own, is not
 * guessed onto today: it waits under "Still left".
 */
export function treatView(notes: FileNote[], apptId: string, o: TreatOptions): TreatView {
  const ar = o.lang === "ar";
  const open = notes.filter((n) => n.stage !== "done");
  const tied = apptId ? open.filter((n) => n.apptId === apptId).sort((a, b) => (a.stage === b.stage ? 0 : a.stage === "ongoing" ? -1 : 1))[0] : undefined;
  const next = tied ?? open.filter((n) => n.stage === "ongoing").sort(newestFirst)[0];
  const done = notes.filter((n) => n.stage !== "planned" && n !== next).sort(newestFirst);
  const left = notes.filter((n) => n.stage === "planned" && n !== next);
  // An insurer's approval is changed on its own screen, not as a loose note. A plan's visit that
  // already has its note opens like any other (its money was settled when it was started).
  const free = (n: FileNote) => o.canWrite !== false && !n.claimId;
  const row = (n: FileNote, meta: string): TreatRow => {
    const tap = !free(n) ? "" : n.stage === "planned" ? "do" : "edit";
    return { id: n.id, tooth: shownTooth(n, o.numbering, o.lang), art: artOf(n), name: n.name, meta: tap === "do" ? `${meta} · ${ar ? "اضغط للتنفيذ" : "tap to do it"}` : meta, price: money(n.cost, o.showMoney, o.lang), tap };
  };
  const groups: TreatView["groups"] = [
    {
      title: ar ? "تم سابقًا" : "Done before",
      rows: done.length ? done.map((n) => row(n, `${dayTitle(n.ymd, o.today, o.lang)} · ${WORD[n.stage][o.lang]}`)) : [{ id: "none", tooth: "—", art: null, name: ar ? "لا شيء بعد — أول زيارة" : "Nothing yet — first visit", meta: "", price: "", tap: "" }],
    },
  ];
  if (left.length) groups.push({ title: ar ? "المتبقي بعد هذه الزيارة" : "Still left after this visit", rows: left.map((n) => row(n, WORD.planned[o.lang])) });
  const leftSum = left.reduce((sum, n) => sum + (n.cost || 0), 0);
  return {
    next: next ? { tooth: shownTooth(next, o.numbering, o.lang), name: next.name, price: money(next.cost, o.showMoney, o.lang) } : { tooth: "—", name: ar ? "لا شيء مخطط" : "Nothing planned", price: "" },
    nextLabel: o.isToday ? (ar ? "التالي · هذه الزيارة" : "Up next · this visit") : ar ? "مخطط لهذه الزيارة" : "Planned for this visit",
    summary: ar ? `سجل العلاج · ${done.length} تم · ${left.length} متبقٍ` : `Treatment history · ${done.length} done · ${left.length} left`,
    groups,
    leftLabel: left.length ? (ar ? `المتبقي: ${left.length} علاج` : `Left: ${left.length} ${left.length === 1 ? "treatment" : "treatments"}`) : ar ? "لا شيء متبقٍ بعد هذه الزيارة" : "Nothing left after this visit",
    leftTotal: left.length && o.showMoney && leftSum > 0 ? money(leftSum, true, o.lang) : "",
  };
}
