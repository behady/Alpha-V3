/**
 * The patient file's Prescriptions tab: what a saved prescription shows, and what a new one writes —
 * the website's own record (`clinics/{id}/prescriptions`), field for field, so the website's
 * Prescriptions tab lists it, reprints it and sends it like one written there.
 */
import type { DrugListEntry } from "@/lib/drugList";
import { searchDrugEntries } from "@/lib/drugList";

import type { Row } from "./access";
import { dayTitle } from "./file";
import type { Lang } from "./format";

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const seconds = (v: unknown): number => {
  const s = v && typeof v === "object" ? (v as { seconds?: unknown }).seconds : null;
  return typeof s === "number" ? s : 0;
};

/** `sheet`: the record as the printed sheet needs it — every line, both languages. */
export type RxSheetDoc = { date: string; doctor: string; diagnosis: string; items: Array<{ name: string; dose: string; doseAr: string; note: string; noteAr: string }> };
export type RxCard = { id: string; day: string; doctor: string; diagnosis: string; drugs: Array<{ name: string; dose: string; note: string }>; empty: string; sheet: RxSheetDoc };

/** Newest first. A prescription kept as a photo has no typed medicines: it says where to open it. */
export function rxListView(docs: Row[], today: string, lang: Lang): RxCard[] {
  const ar = lang === "ar";
  return docs
    .slice()
    .sort((a, b) => seconds(b.createdAt) - seconds(a.createdAt) || (str(a.date) < str(b.date) ? 1 : -1))
    .map((d) => {
      const items = (Array.isArray(d.drugs) ? (d.drugs as Row[]) : [])
        .map((x) => ({ name: str(x?.name), dose: str(x?.dose), doseAr: str(x?.doseAr), note: str(x?.note), noteAr: str(x?.noteAr) }))
        .filter((x) => x.name);
      const drugs = items.map((x) => ({ name: x.name, dose: (ar && x.doseAr) || x.dose || x.doseAr, note: (ar && x.noteAr) || x.note || x.noteAr }));
      return {
        id: String(d.id),
        day: dayTitle(str(d.date), today, lang),
        doctor: str(d.doctor),
        diagnosis: str(d.diagnosis),
        drugs,
        empty: drugs.length ? "" : ar ? "مفيش أدوية مكتوبة · افتحها من الموقع" : "No medicines typed · open it on the website",
        sheet: { date: str(d.date), doctor: str(d.doctor), diagnosis: str(d.diagnosis), items },
      };
    });
}

// ── A new prescription ───────────────────────────────────────────────────────

export type RxItem = { id: string; name: string; dose: string; doseAr: string; note: string; noteAr: string };
export type RxDraft = { diagnosis: string; items: RxItem[] };
export type DrugChoice = { key: string; name: string; dose: string; doseAr: string; sub: string };

export const RX_MAX_DRUGS = 12;

export function newRx(): RxDraft {
  return { diagnosis: "", items: [] };
}

/** What the picker offers: the clinic's own drugs first, then the built-in list — eight at a time. */
export function drugChoices(all: DrugListEntry[], query: string, picked: RxItem[], lang: Lang): DrugChoice[] {
  const have = new Set(picked.map((i) => i.name.toLowerCase()));
  return searchDrugEntries(all, query)
    .filter((e) => !have.has(e.name.trim().toLowerCase()))
    .slice(0, 8)
    .map((e) => ({ key: e.key, name: e.name, dose: e.dose, doseAr: e.doseAr, sub: (lang === "ar" ? e.descAr : e.descEn) || "" }));
}

/** `stamp`: any number that is new each time (the clock), so two rows never share an id. */
export function addDrug(draft: RxDraft, choice: DrugChoice, stamp: number): RxDraft {
  const name = choice.name.trim().slice(0, 120);
  if (!name || draft.items.length >= RX_MAX_DRUGS) return draft;
  return { ...draft, items: [...draft.items, { id: `${stamp}-${draft.items.length}`, name, dose: choice.dose.trim(), doseAr: choice.doseAr.trim(), note: "", noteAr: "" }] };
}

const ARABIC = /[\u0600-\u06FF]/;
/**
 * A line the dentist typed goes on the sheet's Arabic line when it is Arabic and on the English
 * one otherwise: the website prints each on its own line, in its own direction.
 */
function typedLine(text: string, max: number): { en: string; ar: string } {
  const v = text.slice(0, max);
  return ARABIC.test(v) ? { en: "", ar: v } : { en: v, ar: "" };
}

/** A medicine written by hand: its name, how to take it, and anything else to tell the patient. */
export function addOwnDrug(draft: RxDraft, own: { name: string; dose: string; note: string }, stamp: number): RxDraft {
  const name = own.name.trim().slice(0, 120);
  if (!name || draft.items.length >= RX_MAX_DRUGS) return draft;
  const dose = typedLine(own.dose.trim(), 200);
  const note = typedLine(own.note.trim(), 200);
  return { ...draft, items: [...draft.items, { id: `${stamp}-${draft.items.length}`, name, dose: dose.en, doseAr: dose.ar, note: note.en, noteAr: note.ar }] };
}

/** What a medicine's box shows: the line in the app's language when there is one, else the other. */
export function doseText(item: RxItem, lang: Lang): string {
  return (lang === "ar" && item.doseAr) || item.dose || item.doseAr;
}
export function noteText(item: RxItem, lang: Lang): string {
  return (lang === "ar" && item.noteAr) || item.note || item.noteAr;
}

export function setDose(draft: RxDraft, id: string, dose: string): RxDraft {
  // A dose typed here replaces both lines: the other language would otherwise print the old words.
  const line = typedLine(dose, 200);
  return { ...draft, items: draft.items.map((i) => (i.id === id ? { ...i, dose: line.en, doseAr: line.ar } : i)) };
}

/** The extra line under the dose ("after food", "stop if a rash shows"). */
export function setNote(draft: RxDraft, id: string, note: string): RxDraft {
  const line = typedLine(note, 200);
  return { ...draft, items: draft.items.map((i) => (i.id === id ? { ...i, note: line.en, noteAr: line.ar } : i)) };
}

export function dropDrug(draft: RxDraft, id: string): RxDraft {
  return { ...draft, items: draft.items.filter((i) => i.id !== id) };
}

export function canSaveRx(draft: RxDraft): boolean {
  return draft.items.length > 0;
}

/** Everything the record holds except `createdAt` (the server's clock, added by the save). */
export function rxFields(draft: RxDraft, ctx: { patientId: string; patientName: string; doctor: string; uid: string; today: string }): Record<string, unknown> {
  return {
    patientId: ctx.patientId,
    patientName: ctx.patientName,
    date: ctx.today,
    // `doctor` is the name printed on the prescription; on the phone it is the dentist holding it.
    doctor: ctx.doctor,
    diagnosis: draft.diagnosis.trim().slice(0, 300),
    drugs: draft.items.map((i) => ({ id: i.id, name: i.name, dose: i.dose.trim(), doseAr: i.doseAr.trim(), note: i.note.trim(), noteAr: i.noteAr.trim() })),
    mode: "typed",
    createdByUid: ctx.uid,
    createdByName: ctx.doctor,
  };
}
