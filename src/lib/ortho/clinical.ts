/**
 * Ortho clinical model — the pure half of the diagnosis sheet and the visit records.
 *
 *   OrthoFile   one per patient: the examination findings, the ceph numbers, the problem list and
 *               plan, the appliance, the stage the case is at, and the case photographs.
 *   OrthoVisit  one per adjustment visit: what was done, the wires, the aligner trays, a note and
 *               what to do next time.
 *
 * Nothing here talks to Firestore or the browser. The route cleans what the browser sends with
 * `cleanOrthoFileInput` / `cleanOrthoVisitInput` (never an `undefined` value — Firestore rejects
 * the whole write for one), and reads stored docs back with `orthoFileFromDoc` / `orthoVisitFromDoc`.
 */

import { normalizeClinicalFindings, type OrthoClinicalFindings } from "@/lib/orthoAi";

export const ORTHO_STAGES = ["records", "fitting", "active", "retention", "finished"] as const;
export type OrthoStage = (typeof ORTHO_STAGES)[number];

export const ORTHO_APPLIANCES = ["fixed", "aligners", "removable", "functional", "retainer"] as const;
export type OrthoAppliance = (typeof ORTHO_APPLIANCES)[number];

export const ORTHO_DONE = [
  "records",
  "separators",
  "bonding",
  "wire_change",
  "wire_adjust",
  "bracket_repair",
  "elastics",
  "power_chain",
  "ipr",
  "trays_given",
  "debond",
  "retainer_fit",
  "retainer_check",
  "other",
] as const;
export type OrthoDone = (typeof ORTHO_DONE)[number];

/** Common archwire sizes, offered as suggestions; the wire fields still take free text. */
export const ORTHO_WIRES: readonly string[] = [
  "0.012 NiTi",
  "0.014 NiTi",
  "0.016 NiTi",
  "0.018 NiTi",
  "0.016x0.022 NiTi",
  "0.017x0.025 NiTi",
  "0.019x0.025 NiTi",
  "0.016 SS",
  "0.018 SS",
  "0.016x0.022 SS",
  "0.017x0.025 SS",
  "0.019x0.025 SS",
];

export type OrthoPhoto = { url: string; path: string; addedAt: string; addedBy: string };
export const ORTHO_FILE_MAX_PHOTOS = 24;
export const ORTHO_VISIT_MAX_PHOTOS = 6;

export type OrthoCeph = { sna: number | null; snb: number | null; anb: number | null; impa: number | null; other: string };

export type OrthoFile = {
  patientId: string;
  patientName: string;
  findings: OrthoClinicalFindings;
  ceph: OrthoCeph;
  problemList: string;
  plan: string;
  extraction: "extraction" | "non_extraction" | "";
  extractionTeeth: string;
  appliance: OrthoAppliance | "";
  expectedMonths: number | null;
  stage: OrthoStage;
  currentTray: number | null;
  doctorId: string;
  doctorName: string;
  photos: OrthoPhoto[];
  updatedAt?: string;
  updatedByName?: string;
};

export type OrthoVisit = {
  id: string;
  patientId: string;
  caseId: string;
  appointmentId: string;
  /** YYYY-MM-DD */
  date: string;
  doctorId: string;
  doctorName: string;
  emergency: boolean;
  done: string[];
  wireUpper: string;
  wireLower: string;
  traysFrom: number | null;
  traysTo: number | null;
  note: string;
  nextStep: string;
  photos: OrthoPhoto[];
  removed: boolean;
  createdByName: string;
  updatedByName: string;
  createdAt?: string;
  updatedAt?: string;
};

export type OrthoFileInput = Omit<OrthoFile, "patientId" | "patientName" | "doctorId" | "doctorName" | "photos" | "updatedAt" | "updatedByName">;
export type OrthoVisitInput = Pick<OrthoVisit, "date" | "emergency" | "done" | "wireUpper" | "wireLower" | "traysFrom" | "traysTo" | "note" | "nextStep">;

// ----------------------------------------------------------------------------------------------
// Small cleaners
// ----------------------------------------------------------------------------------------------

const LONG = 4000;
const SHORT = 200;

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | "" =>
  typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : "";

/** A finite number from a number or a numeric string, else null. Blank is null, not 0. */
function finite(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** A whole number in [min, max], else null. */
function wholeIn(v: unknown, min: number, max: number): number | null {
  const n = finite(v);
  if (n === null) return null;
  const r = Math.round(n);
  return r >= min && r <= max ? r : null;
}

/** A ceph angle in degrees, one decimal; anything outside a sane range is null. */
function angle(v: unknown): number | null {
  const n = finite(v);
  if (n === null || n < -90 || n > 180) return null;
  return Math.round(n * 10) / 10;
}

/** A real calendar date in YYYY-MM-DD form. */
export function isValidYmd(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** Only known work ids, each once, in the order given. */
function cleanDone(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    if (typeof x === "string" && (ORTHO_DONE as readonly string[]).includes(x) && !out.includes(x)) out.push(x);
  }
  return out;
}

function cleanPhotos(v: unknown, max: number): OrthoPhoto[] {
  if (!Array.isArray(v)) return [];
  const out: OrthoPhoto[] = [];
  for (const x of v) {
    const r = asRecord(x);
    const url = str(r.url, 2000);
    const path = str(r.path, 500);
    if (!url || !path) continue;
    out.push({ url, path, addedAt: str(r.addedAt, 40), addedBy: str(r.addedBy, SHORT) });
    if (out.length >= max) break;
  }
  return out;
}

/** The examination findings: only the findings' own keys, each with an allowed value. */
export function cleanFindings(raw: unknown): OrthoClinicalFindings {
  return normalizeClinicalFindings(asRecord(raw));
}

function cleanCeph(raw: unknown): OrthoCeph {
  const r = asRecord(raw);
  return { sna: angle(r.sna), snb: angle(r.snb), anb: angle(r.anb), impa: angle(r.impa), other: str(r.other, SHORT) };
}

// ----------------------------------------------------------------------------------------------
// From the browser
// ----------------------------------------------------------------------------------------------

/** Input from the browser → the diagnosis-sheet fields the server may store. Never `undefined`. */
export function cleanOrthoFileInput(raw: unknown): OrthoFileInput {
  const r = asRecord(raw);
  return {
    findings: cleanFindings(r.findings),
    ceph: cleanCeph(r.ceph),
    problemList: str(r.problemList, LONG),
    plan: str(r.plan, LONG),
    extraction: oneOf(r.extraction, ["extraction", "non_extraction"] as const),
    extractionTeeth: str(r.extractionTeeth, SHORT),
    appliance: oneOf(r.appliance, ORTHO_APPLIANCES),
    expectedMonths: wholeIn(r.expectedMonths, 1, 120),
    stage: oneOf(r.stage, ORTHO_STAGES) || "records",
    currentTray: wholeIn(r.currentTray, 0, 999),
  };
}

/** Input from the browser → a visit the server may store, or a refusal in "English. / عربي." form. */
export function cleanOrthoVisitInput(raw: unknown): { ok: true; visit: OrthoVisitInput } | { ok: false; error: string } {
  const r = asRecord(raw);
  if (!isValidYmd(r.date)) return { ok: false, error: "Pick a valid visit date. / اختار تاريخ زيارة صحيح." };
  const visit: OrthoVisitInput = {
    date: r.date,
    emergency: r.emergency === true,
    done: cleanDone(r.done),
    wireUpper: str(r.wireUpper, SHORT),
    wireLower: str(r.wireLower, SHORT),
    traysFrom: wholeIn(r.traysFrom, 0, 999),
    traysTo: wholeIn(r.traysTo, 0, 999),
    note: str(r.note, LONG),
    nextStep: str(r.nextStep, SHORT),
  };
  if (visit.traysFrom !== null && visit.traysTo !== null && visit.traysFrom > visit.traysTo) {
    return { ok: false, error: "The first tray number is bigger than the last. / رقم أول طقم أكبر من آخر طقم." };
  }
  const empty =
    visit.done.length === 0 && !visit.wireUpper && !visit.wireLower && visit.traysFrom === null && visit.traysTo === null && !visit.note;
  if (empty) return { ok: false, error: "Write what was done in this visit. / اكتب اللي اتعمل في الزيارة." };
  return { ok: true, visit };
}

// ----------------------------------------------------------------------------------------------
// From the database
// ----------------------------------------------------------------------------------------------

/** A stored diagnosis sheet; a missing doc reads as an empty sheet at stage "records". */
export function orthoFileFromDoc(patientId: string, data: Record<string, unknown> | undefined): OrthoFile {
  const d = asRecord(data);
  const file: OrthoFile = {
    patientId,
    patientName: str(d.patientName, SHORT),
    ...cleanOrthoFileInput(d),
    doctorId: str(d.doctorId, SHORT),
    doctorName: str(d.doctorName, SHORT),
    photos: cleanPhotos(d.photos, ORTHO_FILE_MAX_PHOTOS),
  };
  const updatedAt = str(d.updatedAt, 40);
  if (updatedAt) file.updatedAt = updatedAt;
  const updatedByName = str(d.updatedByName, SHORT);
  if (updatedByName) file.updatedByName = updatedByName;
  return file;
}

/** A stored visit record. Lenient: a stored visit is shown even if it would not pass the input check. */
export function orthoVisitFromDoc(id: string, data: Record<string, unknown>): OrthoVisit {
  const d = asRecord(data);
  const visit: OrthoVisit = {
    id,
    patientId: str(d.patientId, SHORT),
    caseId: str(d.caseId, SHORT),
    appointmentId: str(d.appointmentId, SHORT),
    date: isValidYmd(d.date) ? d.date : "",
    doctorId: str(d.doctorId, SHORT),
    doctorName: str(d.doctorName, SHORT),
    emergency: d.emergency === true,
    done: cleanDone(d.done),
    wireUpper: str(d.wireUpper, SHORT),
    wireLower: str(d.wireLower, SHORT),
    traysFrom: wholeIn(d.traysFrom, 0, 999),
    traysTo: wholeIn(d.traysTo, 0, 999),
    note: str(d.note, LONG),
    nextStep: str(d.nextStep, SHORT),
    photos: cleanPhotos(d.photos, ORTHO_VISIT_MAX_PHOTOS),
    removed: d.removed === true,
    createdByName: str(d.createdByName, SHORT),
    updatedByName: str(d.updatedByName, SHORT),
  };
  const createdAt = str(d.createdAt, 40);
  if (createdAt) visit.createdAt = createdAt;
  const updatedAt = str(d.updatedAt, 40);
  if (updatedAt) visit.updatedAt = updatedAt;
  return visit;
}

/** Newest visit date first, then the newest written; removed visits are left out. A new array. */
export function sortOrthoVisits(v: OrthoVisit[]): OrthoVisit[] {
  return v
    .filter((x) => !x.removed)
    .sort((a, b) => (a.date === b.date ? (b.createdAt ?? "").localeCompare(a.createdAt ?? "") : b.date.localeCompare(a.date)));
}

// ----------------------------------------------------------------------------------------------
// Labels
// ----------------------------------------------------------------------------------------------

const STAGE_LABELS: Record<OrthoStage, { en: string; ar: string }> = {
  records: { en: "Records", ar: "تسجيل الحالة" },
  fitting: { en: "Fitting", ar: "تركيب" },
  active: { en: "In treatment", ar: "تحت العلاج" },
  retention: { en: "Retention", ar: "مرحلة التثبيت" },
  finished: { en: "Finished", ar: "خلصت" },
};

const DONE_LABELS: Record<OrthoDone, { en: string; ar: string }> = {
  records: { en: "Records taken", ar: "تسجيل الحالة" },
  separators: { en: "Separators", ar: "فواصل" },
  bonding: { en: "Bonding", ar: "تركيب البراكت" },
  wire_change: { en: "Wire change", ar: "تغيير السلك" },
  wire_adjust: { en: "Wire adjustment", ar: "ظبط السلك" },
  bracket_repair: { en: "Bracket repair", ar: "تصليح براكت" },
  elastics: { en: "Elastics", ar: "أستيك" },
  power_chain: { en: "Power chain", ar: "باور تشين" },
  ipr: { en: "IPR (stripping)", ar: "برد بين الأسنان" },
  trays_given: { en: "Aligner trays given", ar: "تسليم أطقم شفافة" },
  debond: { en: "Debond", ar: "فك التقويم" },
  retainer_fit: { en: "Retainer fitted", ar: "تركيب المثبت" },
  retainer_check: { en: "Retainer check", ar: "متابعة المثبت" },
  other: { en: "Other", ar: "حاجة تانية" },
};

const APPLIANCE_LABELS: Record<OrthoAppliance, { en: string; ar: string }> = {
  fixed: { en: "Fixed braces", ar: "تقويم ثابت" },
  aligners: { en: "Clear aligners", ar: "تقويم شفاف" },
  removable: { en: "Removable appliance", ar: "جهاز متحرك" },
  functional: { en: "Functional appliance", ar: "جهاز وظيفي" },
  retainer: { en: "Retainer only", ar: "مثبت بس" },
};

export function orthoStageLabel(s: OrthoStage, ar: boolean): string {
  const l = STAGE_LABELS[s];
  return l ? (ar ? l.ar : l.en) : String(s);
}

export function orthoDoneLabel(id: string, ar: boolean): string {
  const l = (DONE_LABELS as Record<string, { en: string; ar: string }>)[id];
  return l ? (ar ? l.ar : l.en) : id;
}

export function orthoApplianceLabel(id: string, ar: boolean): string {
  const l = (APPLIANCE_LABELS as Record<string, { en: string; ar: string }>)[id];
  return l ? (ar ? l.ar : l.en) : id;
}
