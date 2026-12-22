/**
 * The patient file — design/prototype/Profile.dc.html: the header, and the History tab (one card
 * per day, newest first, with its own search). Everything is read from what the website already
 * stores: clinical notes, bookings and their signed note lines, the gallery.
 */
import { matchesTokenizedSubstring } from "@/lib/flexibleSearch";
import { linesOf, SYSTEM_ROLE } from "@/lib/noteLines";
import { parseNotePhotos } from "@/lib/notePhotos";
import { toothLabel, type ToothNumbering } from "@/lib/toothNumbering";

import { dayMonth, dayShort, localYmd, time12, type Lang } from "./format";
import { msOf } from "./plain";
import { flipOf, kindOf, shapeOf, toothLayers, type Layer, type ToothRec } from "./toothArt";

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export type Stage3 = "planned" | "ongoing" | "done";

/** A clinical note, reduced to what the file shows. Teeth stay as stored: international numbers. */
export type FileNote = {
  id: string;
  ymd: string;
  teeth: string[];
  tooth: string;
  name: string;
  text: string;
  doctor: string;
  stage: Stage3;
  cost: number | null;
  /** The insurer or company charged; empty for a private treatment. */
  payer: string;
  apptId: string;
  planId: string;
  /** Set on a treatment an insurer approved: its price and teeth belong to the approval. */
  claimId: string;
  photos: string[];
};

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const FDI = /^[1-8][1-8]$/;

/** FDI → quadrant + place ("16" → "UR6", "75" → "LLE"), for the drawings. */
export function palmerCode(fdi: string): string | null {
  if (!FDI.test(fdi)) return null;
  const q = Number(fdi[0]);
  const p = Number(fdi[1]);
  const quadrant = ["UR", "UL", "LL", "LR"][(q - 1) % 4];
  if (q >= 5) return p <= 5 ? quadrant + "ABCDE"[p - 1] : null;
  return quadrant + p;
}

export function noteFromDoc(id: string, data: Row): FileNote {
  const tooth = str(data.tooth);
  const teeth = Array.from(new Set(tooth.split(/[\s,;/-]+/).filter((t) => palmerCode(t))));
  const procedures = Array.isArray(data.procedures) ? data.procedures.filter((p): p is string => typeof p === "string" && !!p.trim()) : [];
  const date = str(data.date);
  const made = msOf(data.createdAt);
  const cost = typeof data.cost === "number" ? data.cost : str(data.cost) && Number.isFinite(Number(data.cost)) ? Number(data.cost) : null;
  const payer = str(data.payerName);
  return {
    id,
    ymd: YMD.test(date) ? date : made ? localYmd(new Date(made)) : "",
    teeth,
    tooth,
    name: str(data.serviceName) || procedures.join(" + ") || str(data.procedure) || str(data.title) || "Treatment",
    text: str(data.note),
    doctor: str(data.doctor),
    stage: data.status === "Planned" ? "planned" : data.status === "Ongoing" ? "ongoing" : "done",
    cost,
    payer: payer && payer !== "Private" ? payer : "",
    apptId: str(data.appointmentId),
    planId: str(data.planId),
    claimId: str(data.claimId),
    photos: parseNotePhotos(data.photos).map((p) => p.url),
  };
}

/**
 * How a treatment opens from the phone: a planned one to be done ("do"), any other to be read and
 * changed ("edit"). "" = it does not open: this login may not write treatments, or it is an
 * insurer's approval, which is changed on its own screen.
 */
export type NoteTap = "edit" | "do" | "";
export function noteTap(note: Pick<FileNote, "stage" | "claimId">, canWrite: boolean): NoteTap {
  if (!canWrite || note.claimId) return "";
  return note.stage === "planned" ? "do" : "edit";
}

/** The yellow badge: the tooth in the clinic's numbering; "+1" for more teeth; "Full" for the whole mouth. */
export function shownTooth(note: Pick<FileNote, "teeth">, numbering: ToothNumbering, lang: Lang): string {
  if (!note.teeth.length) return lang === "ar" ? "عام" : "Full";
  const first = toothLabel(note.teeth[0], numbering);
  return note.teeth.length > 1 ? `${first} +${note.teeth.length - 1}` : first;
}

/** A search that is nothing but a tooth — "UR6", "ur 6", "16" — as its international number. */
export function toothAsked(query: string): string | null {
  const q = query.toUpperCase().replace(/\s+/g, "");
  if (FDI.test(q)) return palmerCode(q) ? q : null;
  const m = q.match(/^([UL][RL])([1-8A-E])$/);
  if (!m) return null;
  const quadrant = ["UR", "UL", "LL", "LR"].indexOf(m[1]);
  const letter = "ABCDE".indexOf(m[2]);
  return letter >= 0 ? `${quadrant + 5}${letter + 1}` : `${quadrant + 1}${m[2]}`;
}

/** The small drawing beside a treatment: its first tooth, showing what the treatment is. */
export function artOf(note: Pick<FileNote, "teeth" | "name" | "stage">): { layers: Layer[]; flip: string } | null {
  const code = note.teeth.length ? palmerCode(note.teeth[0]) : null;
  if (!code) return null;
  const kind = kindOf(note.name);
  const rec: ToothRec | null = !kind ? null : kind === "ext" && note.stage === "done" ? { t: "gone" } : { t: kind, k: note.stage };
  return { layers: toothLayers(rec, false, shapeOf(code)), flip: flipOf(code) };
}

function shiftYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return localYmd(new Date(y, m - 1, d + days, 12));
}

/** "Today", "Yesterday", "25 Nov"; another year says so. */
export function dayTitle(ymd: string, today: string, lang: Lang): string {
  if (!YMD.test(ymd)) return lang === "ar" ? "بدون تاريخ" : "No date";
  if (ymd === today) return lang === "ar" ? "اليوم" : "Today";
  if (ymd === shiftYmd(today, -1)) return lang === "ar" ? "أمس" : "Yesterday";
  const base = dayMonth(ymd, lang);
  return ymd.slice(0, 4) === today.slice(0, 4) ? base : `${base} ${ymd.slice(0, 4)}`;
}

export function grouped(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ",");
}

/** A price as the prototype writes it. `show`: this dentist may see patient money. */
export function money(value: number | null, show: boolean, lang: Lang): string {
  if (!show || value === null) return "";
  if (!value) return lang === "ar" ? "ضمن الزيارة" : "Included";
  return `${grouped(value)} ${lang === "ar" ? "ج.م" : "EGP"}`;
}

function ageOf(data: Row, today: string): string {
  const dob = str(data.dateOfBirth);
  if (YMD.test(dob)) {
    const years = Number(today.slice(0, 4)) - Number(dob.slice(0, 4)) - (today.slice(5) < dob.slice(5) ? 1 : 0);
    return years >= 0 && years < 130 ? String(years) : "";
  }
  const age = typeof data.age === "number" ? String(data.age) : str(data.age);
  return /^\d{1,3}$/.test(age) ? age : "";
}

const SEX: Record<string, { en: string; ar: string }> = { male: { en: "Male", ar: "ذكر" }, female: { en: "Female", ar: "أنثى" }, m: { en: "Male", ar: "ذكر" }, f: { en: "Female", ar: "أنثى" } };

/** Prototype: "34 · Female · File 1027" — whatever of the three the file has. */
export function factsOf(data: Row | null | undefined, today: string, lang: Lang): string {
  if (!data) return "";
  const sex = SEX[str(data.gender).toLowerCase()];
  const file = str(data.fileId);
  return [ageOf(data, today), sex ? sex[lang] : "", file ? `${lang === "ar" ? "ملف" : "File"} ${file}` : ""].filter(Boolean).join(" · ");
}

export function isBirthday(data: Row | null | undefined, today: string): boolean {
  const dob = data ? str(data.dateOfBirth) : "";
  return YMD.test(dob) && dob.slice(5) === today.slice(5);
}

const OVER = new Set(["Completed", "Checking Out", "Cancelled", "No Show", "Rescheduled"]);
function minutesOf(time: unknown): number {
  const m = String(time || "").match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!m) return 24 * 60;
  let h = Number(m[1]);
  if (m[3]) h = (h % 12) + (m[3].toUpperCase() === "PM" ? 12 : 0);
  return h * 60 + Number(m[2]);
}

/** The patient's next booking, with any dentist: today's if it is still to come, else the nearest later day. */
export function nextVisit(appts: Row[], today: string, lang: Lang): { id: string; label: string; what: string } | null {
  const open = appts
    .filter((a) => YMD.test(str(a.date)) && str(a.date) >= today && !OVER.has(str(a.status)))
    .sort((a, b) => (str(a.date) === str(b.date) ? minutesOf(a.time) - minutesOf(b.time) : str(a.date) < str(b.date) ? -1 : 1));
  const next = open[0];
  if (!next) return null;
  const date = str(next.date);
  const day = date === today ? (lang === "ar" ? "اليوم" : "Today") : date === shiftYmd(today, 1) ? (lang === "ar" ? "غدًا" : "Tomorrow") : dayShort(date, lang);
  const time = time12(next.time, lang);
  return { id: String(next.id), label: time ? `${day} ${time}` : day, what: str(next.treatment) };
}

export type Chip = { label: string; bg: string; ink: string };

export function chipsOf(info: { birthday: boolean; next: string; isNew: boolean; insurers?: string[] }, lang: Lang): Chip[] {
  const out: Chip[] = [];
  if (info.birthday) out.push({ label: lang === "ar" ? "عيد ميلاده اليوم" : "Birthday today", bg: "#FEF3C7", ink: "#7A5C00" });
  for (const name of new Set((info.insurers ?? []).filter(Boolean))) out.push({ label: name, bg: "#EEF2FF", ink: "#3730A3" });
  if (info.next) out.push({ label: `${lang === "ar" ? "القادم" : "Next"} · ${info.next}`, bg: "#FEF3C7", ink: "#7A5C00" });
  if (info.isNew) out.push({ label: lang === "ar" ? "مريض جديد" : "New patient", bg: "#F1F5F9", ink: "#334155" });
  return out;
}

export type FileTab = "history" | "teeth" | "photos" | "plan" | "rx" | "ortho" | "money";

/**
 * Prototype order, then the two tabs added after the first phone test (Prescriptions, Ortho). Plan
 * carries how much is still to do; Money only for a dentist the owner allowed; Ortho for someone
 * the owner lets into the ortho pages.
 */
export function tabsOf(counts: { photos: number; plan?: number; rx?: number }, canMoney: boolean, lang: Lang, canOrtho = false): Array<{ id: FileTab; label: string }> {
  const ar = lang === "ar";
  const tabs: Array<{ id: FileTab; label: string }> = [
    { id: "history", label: ar ? "السجل" : "History" },
    { id: "teeth", label: ar ? "الأسنان" : "Teeth" },
    { id: "photos", label: (ar ? "الصور" : "Photos") + (counts.photos ? ` ${counts.photos}` : "") },
    { id: "plan", label: (ar ? "الخطة" : "Plan") + (counts.plan ? ` ${counts.plan}` : "") },
  ];
  tabs.push({ id: "rx", label: (ar ? "روشتات" : "Rx") + (counts.rx ? ` ${counts.rx}` : "") });
  if (canOrtho) tabs.push({ id: "ortho", label: ar ? "التقويم" : "Ortho" });
  if (canMoney) tabs.push({ id: "money", label: ar ? "الحساب" : "Money" });
  return tabs;
}

export type FileMedia = { id: string; url: string; kind: "xray" | "photo"; label: string; ymd: string };

const XRAY = new Set(["X-Ray", "Panoramic", "CT Scan", "Periodontal"]);
const CATEGORY_AR: Record<string, string> = { "X-Ray": "أشعة أسنان", "Clinical Photo": "صورة سريرية", Panoramic: "بانوراما", "CT Scan": "أشعة مقطعية", Periodontal: "حول سنية" };

/** The gallery's pictures and the photographs attached to treatments, newest first. */
export function mediaFromDocs(docs: Row[], notes: FileNote[], lang: Lang): FileMedia[] {
  const out: Array<FileMedia & { at: number }> = [];
  for (const d of docs) {
    const url = str(d.url);
    if (!url) continue;
    const category = str(d.category) || "X-Ray";
    const at = msOf(d.createdAt) ?? 0;
    out.push({ id: String(d.id), url, kind: XRAY.has(category) ? "xray" : "photo", label: str(d.notes) || (lang === "ar" ? CATEGORY_AR[category] ?? category : category), ymd: at ? localYmd(new Date(at)) : "", at });
  }
  for (const n of notes) n.photos.forEach((url, i) => out.push({ id: `${n.id}:${i}`, url, kind: "photo", label: n.name, ymd: n.ymd, at: 0 }));
  return out
    .sort((a, b) => (a.ymd === b.ymd ? b.at - a.at : a.ymd < b.ymd ? 1 : -1))
    .map(({ at: _at, ...m }) => m);
}

// ── History ────────────────────────────────────────────────────────────────

export type HistChip = "all" | "ongoing" | "planned" | "done" | "notes" | "pics";
export type FilterChip<T extends string> = { id: T; label: string; on: boolean; stage: Stage3 | null };
export type HistRow = { id: string; tooth: string; art: { layers: Layer[]; flip: string } | null; name: string; meta: string; stage: Stage3; price: string; tap: NoteTap };
export type Visit = {
  key: string;
  date: string;
  count: string;
  dot: string;
  ring: "none" | "dashed";
  rows: HistRow[];
  notes: Array<{ id: string; text: string; sign: string }>;
  media: FileMedia[];
  mediaTitle: string;
};
export type HistoryView = { anyVisits: boolean; chips: Array<FilterChip<HistChip>>; title: string; visits: Visit[]; noHits: string; toothHint: string };

const STAGE_WORD: Record<Stage3, { en: string; ar: string }> = { planned: { en: "planned", ar: "مخطط" }, ongoing: { en: "ongoing", ar: "جارٍ" }, done: { en: "done", ar: "تم" } };
const PLANNED_KEY = "9999-planned";

function plural(n: number, one: string, many: string, ar: string, lang: Lang): string {
  return lang === "ar" ? `${n} ${ar}` : `${n} ${n === 1 ? one : many}`;
}

/** `canWrite`: this login may write treatments (the website's `clinical.edit`); left out = yes. */
export type HistoryInput = { notes: FileNote[]; appts: Row[]; media: FileMedia[]; today: string; q: string; chip: HistChip; numbering: ToothNumbering; lang: Lang; showMoney: boolean; canWrite?: boolean };

export function historyView(input: HistoryInput): HistoryView {
  const { notes, appts, media, today, chip, numbering, lang, showMoney } = input;
  const ar = lang === "ar";
  const q = input.q.trim();
  const asked = q ? toothAsked(q) : null;
  const hit = (text: string, teeth: string[]) => (!q ? true : asked ? teeth.includes(asked) : matchesTokenizedSubstring(text, q));

  type Day = { key: string; rows: HistRow[]; notes: Visit["notes"]; media: FileMedia[] };
  const days = new Map<string, Day>();
  const day = (key: string) => {
    let d = days.get(key);
    if (!d) days.set(key, (d = { key, rows: [], notes: [], media: [] }));
    return d;
  };
  const count = { ongoing: 0, planned: 0, done: 0, notes: 0, pics: 0 };

  for (const n of notes) {
    const tooth = shownTooth(n, numbering, lang);
    const meta = STAGE_WORD[n.stage][lang];
    if (hit(`${tooth} ${n.teeth.join(" ")} ${n.name} ${meta}`, n.teeth)) {
      count[n.stage] += 1;
      if (chip === "all" || chip === n.stage) day(n.stage === "planned" ? PLANNED_KEY : n.ymd).rows.push({ id: n.id, tooth, art: artOf(n), name: n.name, meta, stage: n.stage, price: money(n.cost, showMoney, lang), tap: noteTap(n, input.canWrite !== false) });
    }
    if (n.text && n.stage !== "planned") {
      const sign = `— ${[n.doctor, dayTitle(n.ymd, today, lang)].filter(Boolean).join(" · ")}`;
      if (hit(`${n.text} ${sign}`, [])) {
        count.notes += 1;
        if (chip === "all" || chip === "notes") day(n.ymd).notes.push({ id: `n:${n.id}`, text: n.text, sign });
      }
    }
  }
  for (const a of appts) {
    const date = str(a.date);
    if (!YMD.test(date)) continue;
    for (const line of linesOf(a)) {
      if (line.kind === "system" || line.role === SYSTEM_ROLE || !line.text.trim()) continue;
      const who = line.name.trim() ? (line.role === "Receptionist" ? `${line.name.trim()} ${ar ? "(الاستقبال)" : "(desk)"}` : line.name.trim()) : "";
      const sign = `— ${[who, dayTitle(line.at ? localYmd(new Date(line.at)) : date, today, lang)].filter(Boolean).join(" · ")}`;
      if (!hit(`${line.text} ${sign}`, [])) continue;
      count.notes += 1;
      if (chip === "all" || chip === "notes") day(date).notes.push({ id: `l:${String(a.id)}:${line.id}`, text: line.text, sign });
    }
  }
  for (const m of media) {
    const kind = m.kind === "xray" ? (ar ? "أشعة" : "X-ray") : ar ? "صورة" : "Photo";
    if (!hit(`${kind} ${m.label}`, [])) continue;
    count.pics += 1;
    if (chip === "all" || chip === "pics") day(m.ymd).media.push(m);
  }

  const visits: Visit[] = [...days.values()]
    .filter((d) => d.rows.length + d.notes.length + d.media.length > 0)
    .sort((a, b) => (a.key < b.key ? 1 : -1))
    .map((d) => {
      const planned = d.key === PLANNED_KEY;
      const bits: string[] = [];
      if (d.rows.length) bits.push(plural(d.rows.length, "treatment", "treatments", "علاج", lang));
      if (d.notes.length) bits.push(plural(d.notes.length, "note", "notes", "ملاحظة", lang));
      if (d.media.length) bits.push(plural(d.media.length, "picture", "pictures", "صورة", lang));
      return {
        key: d.key,
        date: planned ? (ar ? "مخطط · لم يتم بعد" : "Planned · not done yet") : dayTitle(d.key, today, lang),
        count: bits.join(" · "),
        dot: planned ? "#FFFFFF" : d.key === today ? "#FACC15" : "#111318",
        ring: planned ? "dashed" : "none",
        rows: d.rows,
        notes: d.notes,
        media: d.media,
        mediaTitle: d.media.length > 1 ? (ar ? `${d.media.length} صور من هذه الزيارة · اضغط للفتح` : `${d.media.length} pictures from this visit · tap to open`) : ar ? "صورة من هذه الزيارة · اضغط للفتح" : "Picture from this visit · tap to open",
      };
    });

  const filtering = !!q || chip !== "all";
  const found = visits.reduce((sum, v) => sum + v.rows.length + v.notes.length + v.media.length, 0);
  const defs: Array<[HistChip, string, string, number, Stage3 | null]> = [
    ["all", "All", "الكل", count.ongoing + count.done + count.planned + count.notes + count.pics, null],
    ["ongoing", "Ongoing", "جارٍ", count.ongoing, "ongoing"],
    ["planned", "Planned", "مخطط", count.planned, "planned"],
    ["done", "Done", "تم", count.done, "done"],
    ["notes", "Notes", "ملاحظات", count.notes, null],
    ["pics", "Pictures", "صور", count.pics, null],
  ];
  const anyVisits = notes.length > 0 || media.length > 0 || appts.some((a) => linesOf(a).some((l) => l.kind !== "system" && l.role !== SYSTEM_ROLE));
  return {
    anyVisits,
    chips: defs.filter((c) => c[0] === "all" || c[3] > 0 || chip === c[0]).map((c) => ({ id: c[0], label: `${ar ? c[2] : c[1]} ${c[3]}`, on: chip === c[0], stage: c[4] })),
    title: filtering
      ? ar
        ? `${found} نتيجة · ${visits.length} زيارة`
        : `${found} ${found === 1 ? "result" : "results"} · ${visits.length} ${visits.length === 1 ? "visit" : "visits"}`
      : ar
        ? "الزيارات"
        : "Visits",
    visits,
    noHits: !anyVisits || visits.length ? "" : q ? (ar ? `لا توجد نتائج لـ «${q}»${chip !== "all" ? " في هذا الفلتر" : ""}.` : `Nothing found for "${q}"${chip !== "all" ? " in this filter" : ""}.`) : ar ? "لا شيء هنا بعد." : "Nothing here yet.",
    toothHint: asked ? (ar ? `كل ما يخص السن ${toothLabel(asked, numbering)}` : `Showing everything about tooth ${toothLabel(asked, numbering)}`) : "",
  };
}
