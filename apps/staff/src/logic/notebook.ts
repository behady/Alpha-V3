/**
 * The patient's notebook — design/prototype/Profile.dc.html: one page of plain notes for everyone
 * who treats the patient. The rules (what is shown, who may hide) are the website's own.
 */
import { mayHideEntry, visibleNewestFirst, type NotebookEntry } from "@/lib/patientNotebook";

import { dayTitle } from "./file";
import { localYmd, type Lang } from "./format";

export type NotebookView = {
  count: string;
  /** The newest note, or an invitation to write the first. */
  last: string;
  lastSign: string;
  aria: string;
  who: string;
  placeholder: string;
  save: string;
  empty: boolean;
  list: Array<{ id: string; text: string; sign: string; canHide: boolean }>;
};

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

export function notebookView(entries: readonly NotebookEntry[], viewer: { uid: string | null; role: string | null }, patient: { name: string; gender: string }, me: string, today: string, lang: Lang): NotebookView {
  const ar = lang === "ar";
  const shown = visibleNewestFirst(entries);
  const sign = (e: NotebookEntry) => {
    const who = e.name ? (e.role === "Receptionist" ? `${e.name} ${ar ? "(الاستقبال)" : "(desk)"}` : e.name) : ar ? "غير معروف" : "Unknown";
    return `— ${who}${e.atMs === null ? "" : `, ${dayTitle(localYmd(new Date(e.atMs)), today, lang)}`}`;
  };
  const first = firstName(patient.name);
  const g = patient.gender.trim().toLowerCase();
  const them = g === "male" || g === "m" ? "him" : g === "female" || g === "f" ? "her" : "them";
  const n = shown.length;
  return {
    count: n ? (ar ? `${n} ملاحظة` : `${n} ${n === 1 ? "note" : "notes"}`) : ar ? "فارغ" : "empty",
    last: n ? shown[0].text : ar ? `اكتب أي شيء يجب أن يعرفه الجميع عن ${first}.` : `Write anything everyone should know about ${first}.`,
    lastSign: n ? sign(shown[0]) : "",
    aria: ar ? `افتح الدفتر، ${n} ملاحظة` : `Open the notebook, ${n} notes`,
    who: ar ? `${patient.name} · لكل من يعالج المريض` : `${patient.name} · for everyone who treats ${them}`,
    placeholder: ar ? `اكتب ملاحظة عن ${first}…` : `Write a note about ${first}…`,
    save: ar ? `احفظ الملاحظة · بتوقيع ${me}` : `Save note · signed ${me}`,
    empty: n === 0,
    list: shown.map((e) => ({ id: e.id, text: e.text, sign: sign(e), canHide: mayHideEntry(e, viewer) })),
  };
}
