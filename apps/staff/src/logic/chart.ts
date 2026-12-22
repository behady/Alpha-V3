/**
 * The Teeth tab of the patient file — design/prototype/Profile.dc.html: the whole mouth, and the
 * clinical notes under it. What a tooth shows is worked out from the notes each time (never
 * stored), plus two things only the website's diagnosis chart knows: a missing tooth and decay.
 */
import { matchesTokenizedSubstring } from "@/lib/flexibleSearch";
import { toothLabel, type ToothNumbering } from "@/lib/toothNumbering";

import { artOf, dayTitle, money, noteTap, palmerCode, shownTooth, toothAsked, type FileNote, type FilterChip, type NoteTap, type Stage3 } from "./file";
import { dayShort, time12, type Lang } from "./format";
import { flipOf, kindOf, shapeOf, toothLayers, type Layer, type ToothRec } from "./toothArt";

type Row = Record<string, unknown>;
export type Mark = { rec: ToothRec; name: string };
export type Marks = Record<string, Mark>;

const STAGE_WORD: Record<Stage3, { en: string; ar: string }> = { planned: { en: "planned", ar: "مخطط" }, ongoing: { en: "ongoing", ar: "جارٍ" }, done: { en: "done", ar: "تم" } };

function statusesOf(raw: unknown): string[] {
  if (typeof raw === "string") return raw ? [raw] : [];
  if (!raw || typeof raw !== "object") return [];
  const r = raw as Row;
  if (Array.isArray(r.statuses)) return r.statuses.filter((s): s is string => typeof s === "string" && !!s);
  return typeof r.status === "string" && r.status ? [r.status] : [];
}

/**
 * One drawing per tooth. Work in progress wins (it is what the dentist is in the middle of), else
 * the latest finished work, else what is planned. A finished extraction leaves a gap. With no
 * treatment to draw, the diagnosis chart's "missing" and "decay" show.
 * `today`/`lang` word the line read out for the tooth.
 */
export function marksOf(notes: FileNote[], teethData: unknown, today: string, lang: Lang): Marks {
  const out: Marks = {};
  const rank: Record<Stage3, number> = { ongoing: 3, done: 2, planned: 1 };
  const best = new Map<string, FileNote>();
  for (const n of notes) {
    if (!kindOf(n.name)) continue;
    for (const tooth of n.teeth) {
      const cur = best.get(tooth);
      if (!cur || rank[n.stage] > rank[cur.stage] || (rank[n.stage] === rank[cur.stage] && n.ymd > cur.ymd)) best.set(tooth, n);
    }
  }
  for (const [tooth, n] of best) {
    const kind = kindOf(n.name)!;
    const rec: ToothRec = kind === "ext" && n.stage === "done" ? { t: "gone" } : { t: kind, k: n.stage };
    out[tooth] = { rec, name: `${n.name} · ${n.stage === "done" ? dayTitle(n.ymd, today, lang) : STAGE_WORD[n.stage][lang]}` };
  }
  if (teethData && typeof teethData === "object") {
    for (const [tooth, raw] of Object.entries(teethData as Row)) {
      if (!palmerCode(tooth)) continue;
      const statuses = statusesOf(raw);
      const missing = statuses.includes("surg_missing") || statuses.includes("dev_hypodontia");
      // An implant or a crown stands where the tooth was: the treatment is the truer picture.
      if (missing && (!out[tooth] || out[tooth].rec.k === "planned")) out[tooth] = { rec: { t: "gone" }, name: lang === "ar" ? "مفقود" : "Missing" };
      else if (!out[tooth] && statuses.some((s) => s.startsWith("caries_"))) out[tooth] = { rec: { t: "decay" }, name: lang === "ar" ? "تسوس" : "Decay found" };
    }
  }
  return out;
}

export type Cell = { fdi: string; num: string; layers: Layer[]; flip: string; aria: string; picked: boolean };
const PLACES = [1, 2, 3, 4, 5, 6, 7, 8];

/** Four rows of eight, as the dentist faces the patient: the right side of the mouth on the left. */
export function chartView(marks: Marks, sel: string | readonly string[] | null, numbering: ToothNumbering, lang: Lang, child = false): { UR: Cell[]; UL: Cell[]; LR: Cell[]; LL: Cell[] } {
  const on = (fdi: string) => (typeof sel === "string" ? sel === fdi : !!sel && sel.includes(fdi));
  const cell = (quadrant: number, place: number): Cell => {
    const fdi = `${quadrant}${place}`;
    const code = palmerCode(fdi)!;
    const mark = marks[fdi];
    const label = toothLabel(fdi, numbering);
    return { fdi, num: numbering === "palmer" ? code.slice(2) : fdi, layers: toothLayers(mark ? mark.rec : null, on(fdi), shapeOf(code)), flip: flipOf(code), aria: mark ? `${label}, ${mark.name}` : label, picked: on(fdi) };
  };
  // A child's mouth: five milk teeth a side, quadrants 5 to 8.
  const places = child ? PLACES.slice(0, 5) : PLACES;
  const out = places.slice().reverse();
  const q = child ? [5, 6, 8, 7] : [1, 2, 4, 3];
  return { UR: out.map((p) => cell(q[0], p)), UL: places.map((p) => cell(q[1], p)), LR: out.map((p) => cell(q[2], p)), LL: places.map((p) => cell(q[3], p)) };
}

const QUADRANT: Record<string, { en: string; ar: string }> = { UR: { en: "upper right", ar: "علوي يمين" }, UL: { en: "upper left", ar: "علوي يسار" }, LR: { en: "lower right", ar: "سفلي يمين" }, LL: { en: "lower left", ar: "سفلي يسار" } };
const TOOTH_NAME: Record<string, { en: string; ar: string }> = {
  1: { en: "central incisor", ar: "قاطع مركزي" },
  2: { en: "lateral incisor", ar: "قاطع جانبي" },
  3: { en: "canine", ar: "ناب" },
  4: { en: "first premolar", ar: "ضاحك أول" },
  5: { en: "second premolar", ar: "ضاحك ثانٍ" },
  6: { en: "first molar", ar: "ضرس أول" },
  7: { en: "second molar", ar: "ضرس ثانٍ" },
  8: { en: "wisdom tooth", ar: "ضرس العقل" },
};

export function selView(sel: string | null, marks: Marks, numbering: ToothNumbering, lang: Lang): { code: string; name: string; layers: Layer[]; flip: string } | null {
  const code = sel ? palmerCode(sel) : null;
  if (!sel || !code) return null;
  const q = QUADRANT[code.slice(0, 2)];
  const tn = TOOTH_NAME[code.slice(2)];
  const name = tn ? (lang === "ar" ? `${tn.ar} · ${q.ar}` : `${q.en} ${tn.en}`) : q[lang];
  return { code: toothLabel(sel, numbering), name, layers: toothLayers(marks[sel] ? marks[sel].rec : null, false, shapeOf(code)), flip: flipOf(code) };
}

// ── The notes under the chart ──────────────────────────────────────────────

export type ClinChip = "all" | "ongoing" | "planned" | "done";
export type ClinRow = {
  id: string;
  tooth: string;
  art: { layers: Layer[]; flip: string } | null;
  name: string;
  pill: { label: string; bg: string; ink: string };
  ins: { name: string; mono: string; bg: string } | null;
  price: string;
  /** What was written on the treatment; "" when nothing was. */
  text: string;
  tap: NoteTap;
};
export type ClinGroup = { key: string; title: string; sub: string; warn: boolean; dot: string; ring: "none" | "dashed"; rows: ClinRow[] };
export type InsChip = { name: string; label: string; mono: string; bg: string; on: boolean };
export type ClinicalView = { chips: Array<FilterChip<ClinChip>>; insChips: InsChip[]; groups: ClinGroup[]; empty: string };

const PILL: Record<Stage3, { en: string; ar: string; bg: string; ink: string }> = {
  planned: { en: "Planned", ar: "مخطط", bg: "#F1F5F9", ink: "#334155" },
  ongoing: { en: "Ongoing", ar: "جارٍ", bg: "#DBEAFE", ink: "#1D4ED8" },
  done: { en: "Completed", ar: "تم", bg: "#DCFCE7", ink: "#166534" },
};
const INSURER_INK: Record<string, string> = { GASCO: "#0E7490", AXA: "#1D4ED8", NextCare: "#7C3AED" };
const insOf = (payer: string) => (payer ? { name: payer, mono: [...payer].slice(0, 2).join("").toUpperCase(), bg: INSURER_INK[payer] || "#475569" } : null);
const OVER = new Set(["Completed", "Checking Out", "Cancelled", "No Show", "Rescheduled"]);

export type ClinicalInput = { notes: FileNote[]; appts: Row[]; marks: Marks; sel: string | null; q: string; chip: ClinChip; insurer: string | null; numbering: ToothNumbering; lang: Lang; showMoney: boolean; today: string; canWrite?: boolean };

export function clinicalView(input: ClinicalInput): ClinicalView {
  const { notes, appts, marks, sel, chip, insurer, numbering, lang, showMoney, today } = input;
  const ar = lang === "ar";
  const q = input.q.trim();
  const asked = q ? toothAsked(q) : null;
  const upcoming = new Map(appts.filter((a) => String(a.date || "") >= today && !OVER.has(String(a.status || ""))).map((a) => [String(a.id), a]));

  const scope = notes.filter((n) => {
    if (sel && !n.teeth.includes(sel)) return false;
    if (!q) return true;
    if (asked) return n.teeth.includes(asked);
    return matchesTokenizedSubstring(`${shownTooth(n, numbering, lang)} ${n.teeth.join(" ")} ${n.name} ${n.payer}`, q);
  });
  const count = { ongoing: 0, planned: 0, done: 0 };
  const byInsurer = new Map<string, number>();
  for (const n of scope) {
    count[n.stage] += 1;
    if (n.payer) byInsurer.set(n.payer, (byInsurer.get(n.payer) || 0) + 1);
  }
  const shown = scope.filter((n) => (chip === "all" || n.stage === chip) && (!insurer || n.payer === insurer));

  type G = ClinGroup & { order: string };
  const groups = new Map<string, G>();
  for (const n of shown) {
    const booked = n.stage === "planned" ? upcoming.get(n.apptId) : undefined;
    const key = n.stage !== "planned" ? `d${n.ymd}` : booked ? `a${String(booked.id)}` : "agreed";
    let g = groups.get(key);
    if (!g) {
      if (n.stage !== "planned") {
        // Days newest first: a later day sorts lower.
        g = { key, order: `3${String(99999999 - Number(n.ymd.replace(/-/g, "") || 0)).padStart(8, "0")}`, title: dayTitle(n.ymd, today, lang), sub: "", warn: false, dot: n.ymd === today ? "#FACC15" : "#111318", ring: "none", rows: [] };
      } else if (booked) {
        const when = [dayShort(String(booked.date), lang), time12(booked.time, lang)].filter(Boolean).join(" ");
        g = { key, order: `1${String(booked.date)}`, title: ar ? "زيارة محجوزة" : "Booked visit", sub: `${ar ? "محجوز" : "Booked"} · ${when}`, warn: false, dot: "#FFFFFF", ring: "dashed", rows: [] };
      } else {
        g = { key, order: "2", title: ar ? "متفق عليه · بدون زيارة" : "Agreed · no visit yet", sub: ar ? "لم يُحجز بعد" : "not booked yet", warn: true, dot: "#FFFFFF", ring: "dashed", rows: [] };
      }
      groups.set(key, g);
    }
    const pill = PILL[n.stage];
    g.rows.push({ id: n.id, tooth: shownTooth(n, numbering, lang), art: artOf(n), name: n.name, pill: { label: pill[lang], bg: pill.bg, ink: pill.ink }, ins: insOf(n.payer), price: money(n.cost, showMoney, lang), text: n.text, tap: noteTap(n, input.canWrite !== false) });
  }
  const list = [...groups.values()].sort((a, b) => (a.order < b.order ? -1 : 1));
  for (const g of list) if (g.key[0] === "d") g.sub = ar ? `${g.rows.length} ملاحظة` : `${g.rows.length} ${g.rows.length === 1 ? "note" : "notes"}`;

  const selLabel = sel ? toothLabel(sel, numbering) : "";
  const chipWord: Record<ClinChip, { en: string; ar: string }> = { all: { en: "All", ar: "الكل" }, ongoing: { en: "Ongoing", ar: "جارٍ" }, planned: { en: "Planned", ar: "مخطط" }, done: { en: "Done", ar: "تم" } };
  const lower = chip === "all" ? "" : chipWord[chip][lang].toLowerCase();
  let empty = "";
  if (!list.length) {
    if (sel) empty = marks[sel]?.rec.t === "gone" && !scope.length ? (ar ? `${selLabel} مفقود. لا شيء آخر مسجل.` : `${selLabel} is missing. Nothing else recorded.`) : chip === "all" ? (ar ? `لا شيء مسجل على ${selLabel} بعد.` : `Nothing recorded on ${selLabel} yet.`) : ar ? `لا شيء ${lower} على ${selLabel}.` : `Nothing ${lower} on ${selLabel}.`;
    else empty = q ? (ar ? `لا توجد نتائج لـ «${q}».` : `Nothing found for "${q}".`) : chip === "all" ? (ar ? "لا توجد ملاحظات سريرية بعد." : "No clinical notes yet.") : ar ? `لا شيء ${lower}.` : `Nothing ${lower}.`;
  }
  const defs: Array<[ClinChip, number, Stage3 | null]> = [["all", count.ongoing + count.planned + count.done, null], ["ongoing", count.ongoing, "ongoing"], ["planned", count.planned, "planned"], ["done", count.done, "done"]];
  return {
    chips: defs.filter((c) => c[0] === "all" || c[1] > 0 || chip === c[0]).map((c) => ({ id: c[0], label: `${chipWord[c[0]][lang]} ${c[1]}`, on: chip === c[0], stage: c[2] })),
    insChips: [...byInsurer.entries()].map(([name, n]) => ({ name, label: `${name} ${n}`, mono: insOf(name)!.mono, bg: insOf(name)!.bg, on: insurer === name })),
    groups: list.map(({ order: _order, ...g }) => g),
    empty,
  };
}
