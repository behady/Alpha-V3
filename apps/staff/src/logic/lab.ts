/**
 * Lab work on the phone — design/prototype/Procedure.dc.html (the Lab work and Bridge cards) and
 * Profile.dc.html (the lab chips).
 *
 * The dentist fills the clinical part only: what the lab makes, the teeth, the shade, a note. The
 * desk adds the lab, the price and the due date and sends it. So every request built here is one the
 * website's `POST /api/lab/cases` accepts from a dentist: a new order (always "waiting for the
 * desk"), an edit before it leaves, and a change asked once it is at the lab. Lab prices never show.
 */
import {
  BRIDGE_KINDS,
  LAB_WORK_TYPES,
  dueStateFor,
  labCasesByNote,
  pendingChangeRequests,
  statusFor,
  workTypeFor,
  workTypeLabel,
  type LabBridgeKind,
  type LabCase,
} from "@/lib/labCases";
import { teethLabel, toothLabel, type ToothNumbering } from "@/lib/toothNumbering";

import { dayShort, type Lang } from "./format";

type Row = Record<string, unknown>;

export type LabCtx = { numbering: ToothNumbering; lang: Lang; today: string };
/** The five places a case can be, as the phone speaks of them. */
export type LabStage = "requested" | "at" | "back" | "fitted" | "cancelled";
export type LabState = { on: boolean; work: string | null; shade: string; notes: string; bridge: boolean; kind: LabBridgeKind; pontics: string[] };
export type Chip = { label: string; bg: string; ink: string };

/** The prototype's ten shade keys; the last ("Other") sends no shade — the dentist writes it in the note. */
export const SHADES = ["A1", "A2", "A3", "A3.5", "B1", "B2", "C2", "D3", "BL1", ""] as const;
/** The work the phone offers first — the prototype's chips, by the website's own work types. */
const WORKS = ["zirconia", "emax", "pfm", "pmma", "implant_crown", "night_guard", "full_denture", "partial_denture"];

const LAB_RX = /impression|scan|zirconia|e-?max|crown|veneer|onlay|inlay|bridge|denture|night guard|طبعة|تاج|زيركون|جسر|كوبري|طقم|فينير|واقي ليلي/i;
const FIT_RX = /fit|cement|insert|deliver|تركيب|تثبيت|تسليم/i;

/** A treatment that sends work to a lab (an impression, a crown), and is not the fitting of one. */
export function isLabService(name: string): boolean {
  return LAB_RX.test(name) && !FIT_RX.test(name);
}

export function newLab(on = false): LabState {
  return { on, work: null, shade: "A2", notes: "", bridge: false, kind: "normal", pontics: [] };
}

export function labFromCase(c: LabCase): LabState {
  return { on: true, work: c.workType || null, shade: c.bodyShade || "", notes: c.notes || "", bridge: c.bridge === true, kind: c.bridgeKind || "normal", pontics: (c.pontics || []).map(String) };
}

export function stageOf(c: Pick<LabCase, "status">): LabStage {
  const s = statusFor(c.status).id;
  if (s === "requested" || s === "draft") return "requested";
  if (s === "at_lab" || s === "returned_to_lab") return "at";
  if (s === "back" || s === "tryin_back") return "back";
  return s === "fitted" ? "fitted" : "cancelled";
}

export const isLate = (c: LabCase, today: string) => dueStateFor(c, today) === "overdue";

const STATE: Record<LabStage, [string, string]> = {
  requested: ["Waiting for the desk", "مستنية الاستقبال"],
  at: ["At the lab", "في المعمل"],
  back: ["Back from the lab ✓", "رجعت من المعمل ✓"],
  fitted: ["Fitted", "تم التركيب"],
  cancelled: ["Cancelled", "ملغاة"],
};
const BANNER: Record<LabStage, [string, string]> = {
  requested: ["#F1F5F9", "#334155"],
  at: ["#FEF3C7", "#92400E"],
  back: ["#DCFCE7", "#166534"],
  fitted: ["#F1F5F9", "#475569"],
  cancelled: ["#FEE2E2", "#991B1B"],
};

function stateWord(c: LabCase, ctx: LabCtx): string {
  const stage = stageOf(c);
  if (stage === "at" && isLate(c, ctx.today)) return ctx.lang === "ar" ? "متأخرة في المعمل" : "Late at the lab";
  return STATE[stage][ctx.lang === "ar" ? 1 : 0];
}

/** The coloured box on top of an opened case: its code, where it is, and what can be done now. */
export function caseBanner(c: LabCase, ctx: LabCtx): { code: string; state: string; text: string; bg: string; ink: string; change: string } {
  const stage = stageOf(c);
  const ar = ctx.lang === "ar";
  const late = stage === "at" && isLate(c, ctx.today);
  const lab = c.labName || (ar ? "المعمل" : "The lab");
  const due = c.dueDate ? (ar ? ` · الميعاد ${dayShort(c.dueDate, "ar")}` : ` · due ${dayShort(c.dueDate, "en")}`) : "";
  const text: Record<LabStage, string> = ar
    ? {
        requested: "لسه ما اتبعتش — تقدر تغيّر أي حاجة.",
        at: `${lab} عنده الشغل${due}. أي تغيير دلوقتي بيروح للاستقبال كطلب، وهم يكلموا المعمل.`,
        back: "الشغل في العيادة. ركّبه بإجراء تركيب.",
        fitted: "اتركّب في الفم. مفيش حاجة تانية.",
        cancelled: "الطلب ده اتلغى.",
      }
    : {
        requested: "Not sent yet — you can still change anything.",
        at: `${lab} has it${due}. Changes now go to the desk as a request; they call the lab.`,
        back: "It is at the clinic. Fit it with a fit procedure.",
        fitted: "Fitted in the mouth. Nothing more to do.",
        cancelled: "This order was cancelled.",
      };
  const [bg, ink] = late ? ["#FEE2E2", "#B91C1C"] : BANNER[stage];
  return { code: c.code, state: stateWord(c, ctx), text: text[stage], bg, ink, change: pendingChangeRequests(c)[0]?.text || "" };
}

const CHIP: Record<Exclude<LabStage, "cancelled">, [string, string, string, string]> = {
  requested: ["Lab · waiting for desk", "المعمل · مستنية الاستقبال", "#F1F5F9", "#475569"],
  at: ["Lab · at the lab", "المعمل · في المعمل", "#FEF3C7", "#92400E"],
  back: ["Lab · back ✓", "المعمل · رجعت ✓", "#DCFCE7", "#166534"],
  fitted: ["Lab · fitted", "المعمل · اتركّبت", "#F1F5F9", "#64748B"],
};

function chipOf(c: LabCase, ctx: LabCtx): Chip | null {
  const stage = stageOf(c);
  if (stage === "cancelled") return null;
  const ar = ctx.lang === "ar";
  if (stage === "at" && isLate(c, ctx.today)) return { label: `${ar ? "المعمل · متأخرة" : "Lab · late"} · ${c.code}`, bg: "#FEE2E2", ink: "#B91C1C" };
  const [en, arLabel, bg, ink] = CHIP[stage];
  return { label: `${ar ? arLabel : en} · ${c.code}`, bg, ink };
}

/** The lab chip of each treatment that has a case, by the treatment note's id. */
export function chipsByNote(cases: LabCase[], ctx: LabCtx): Map<string, Chip> {
  const out = new Map<string, Chip>();
  for (const [noteId, c] of labCasesByNote(cases)) {
    const chip = chipOf(c, ctx);
    if (chip) out.set(noteId, chip);
  }
  return out;
}

export const workOf = (c: LabCase, lang: Lang) => c.workDescription || workTypeLabel(c.workType, lang);
export const teethOf = (c: LabCase, ctx: LabCtx) => (c.teeth.length ? teethLabel(c.teeth, ctx.numbering) : "");

/** This patient's cases that are not cancelled, the newest first — the chips on the lab order screen. */
export function fileCases(cases: LabCase[], ctx: LabCtx): Array<Chip & { id: string; bd: string }> {
  return cases
    .filter((c) => stageOf(c) !== "cancelled")
    .sort((a, b) => (b.codeNumber || 0) - (a.codeNumber || 0))
    .map((c) => {
      const stage = stageOf(c);
      const late = stage === "at" && isLate(c, ctx.today);
      const word = late ? (ctx.lang === "ar" ? "متأخرة" : "late") : stateWord(c, ctx).replace(" ✓", "").toLowerCase();
      const [bg, ink] = late ? ["#FEE2E2", "#B91C1C"] : BANNER[stage];
      return { id: c.id, label: [c.code, workOf(c, ctx.lang), teethOf(c, ctx), word].filter(Boolean).join(" · "), bg, ink, bd: bg };
    });
}

/** What Today says beside a booked patient who has work at the lab: back wins over still out. */
export function todayLabTag(cases: LabCase[], ctx: LabCtx): string | null {
  const back = cases.find((c) => stageOf(c) === "back");
  if (back) return ctx.lang === "ar" ? `${workOf(back, "ar")} رجع من المعمل` : `${workOf(back, "en")} back from lab`;
  if (cases.some((c) => stageOf(c) === "at")) return ctx.lang === "ar" ? "لسه في المعمل" : "Still at the lab";
  return null;
}

export type MyCase = { id: string; patientId: string; name: string; stage: LabStage; late: boolean; title: string; sub: string; status: string; ink: string; iconBg: string };

const MINE: Record<LabStage, [string, string, string, string]> = {
  requested: ["Waiting for the desk", "مستنية الاستقبال", "#475569", "#F1F5F9"],
  at: ["At the lab", "في المعمل", "#B45309", "#FEF3C7"],
  back: ["Back ✓", "رجعت ✓", "#166534", "#DCFCE7"],
  fitted: ["Fitted", "اتركّبت", "#64748B", "#F1F5F9"],
  cancelled: ["Cancelled", "ملغاة", "#64748B", "#F1F5F9"],
};

/** Me → my lab cases: this dentist's open work — what is back first, then the late, at the lab, waiting. */
export function myCases(cases: LabCase[], staffId: string, ctx: LabCtx): MyCase[] {
  const ar = ctx.lang === "ar";
  const rank = (c: LabCase) => (stageOf(c) === "back" ? 0 : isLate(c, ctx.today) ? 1 : stageOf(c) === "at" ? 2 : 3);
  return cases
    .filter((c) => c.doctorId === staffId && stageOf(c) !== "fitted" && stageOf(c) !== "cancelled")
    .sort((a, b) => rank(a) - rank(b) || (a.codeNumber || 0) - (b.codeNumber || 0))
    .map((c) => {
      const stage = stageOf(c);
      const late = stage === "at" && isLate(c, ctx.today);
      const [en, arWord, ink, iconBg] = MINE[stage];
      const due = c.dueDate ? dayShort(c.dueDate, ctx.lang) : "";
      const status = pendingChangeRequests(c).length
        ? ar ? "تغيير مطلوب" : "Change asked"
        : stage === "at" && due
          ? late ? (ar ? `متأخرة · كان ميعادها ${due}` : `Late · was due ${due}`) : ar ? `الميعاد ${due}` : `Due ${due}`
          : ar ? arWord : en;
      const name = c.patientName || c.code;
      return { id: c.id, patientId: c.patientId || "", name, stage, late, title: [name, teethOf(c, ctx)].filter(Boolean).join(" · "), sub: `${workOf(c, ctx.lang)} · ${c.code}`, status, ink: late ? "#B91C1C" : ink, iconBg: late ? "#FEE2E2" : iconBg };
    });
}

/** The line beside "My lab cases": what is late, else what is back. */
export function myCasesHint(rows: MyCase[], lang: Lang): { text: string; ink: string } {
  const late = rows.filter((r) => r.late).length;
  const back = rows.filter((r) => r.stage === "back").length;
  if (late) return { text: lang === "ar" ? `${late} متأخرة في المعمل` : `${late} late at the lab`, ink: "#B91C1C" };
  if (back) return { text: lang === "ar" ? `${back} رجعت، جاهزة للتركيب` : `${back} back, ready to fit`, ink: "#166534" };
  return { text: "", ink: "#166534" };
}

// --- the Lab work card ---------------------------------------------------------------------------

export type LabCardView = {
  sub: string;
  toggle: string;
  works: Array<{ id: string; label: string; on: boolean }>;
  shades: Array<{ id: string; label: string; on: boolean }>;
  showShade: boolean;
  unitsText: string;
  info: string;
};

/** `mode`: on a procedure note (a switch), a lab order of its own, or an opened case. */
export function labCardView(lab: LabState, teeth: string[], mode: "note" | "order" | "case", ctx: LabCtx): LabCardView {
  const ar = ctx.lang === "ar";
  const ids = lab.work && !WORKS.includes(lab.work) ? [lab.work, ...WORKS] : WORKS;
  const units = teeth.length || 1;
  const picked = teeth.length ? teethLabel(teeth, ctx.numbering) : ar ? "اختار الأسنان" : "pick the teeth";
  const sub =
    mode === "case"
      ? ar ? "طلبك زي ما الاستقبال شايفه" : "Your order as the desk sees it"
      : mode === "order"
        ? ar ? "اختار السن فوق، وبعدين المعمل يعمل إيه" : "Pick the tooth above, then what the lab makes"
        : lab.on
          ? ar ? "بيروح للاستقبال لما تحفظ" : "Goes to the desk when you save"
          : ar ? "ده هيروح المعمل؟" : "Does this go to the lab?";
  return {
    sub,
    toggle: lab.on ? (ar ? "ابعت للمعمل · شغّال" : "Send to the lab · on") : ar ? "ابعت للمعمل" : "Send to the lab",
    works: ids.map((id) => ({ id, label: workTypeLabel(id, ctx.lang), on: lab.work === id })),
    shades: SHADES.map((id) => ({ id, label: id === "" ? (ar ? "غيره" : "Other") : id === "BL1" ? "BL" : id, on: lab.shade === id })),
    showShade: workTypeFor(lab.work).bodyShade,
    unitsText: `${ar ? (units === 1 ? "وحدة واحدة" : `${units} وحدات`) : `${units} ${units === 1 ? "unit" : "units"}`} · ${picked}`,
    info: ar ? "إنت بتملأ الجزء الإكلينيكي. الاستقبال بيختار المعمل والسعر وميعاد الاستلام، وبيطبع الطلب." : "You fill the clinical part. The desk picks the lab, the price and the due date, then prints the order.",
  };
}

/** May this order go? A crown needs its tooth; a guard or a denture does not. */
export function orderReady(lab: LabState, teeth: string[], ctx: LabCtx): { ok: boolean; hint: string } {
  const ar = ctx.lang === "ar";
  if (!lab.work) return { ok: false, hint: ar ? "اختار المعمل يعمل إيه" : "Pick what the lab should make" };
  if (workTypeFor(lab.work).units && !teeth.length) return { ok: false, hint: ar ? "اختار السن" : "Pick the tooth" };
  if (lab.bridge) {
    const b = bridgeView(teeth, lab, ctx);
    if (!b.ok) return { ok: false, hint: b.msg };
  }
  return { ok: true, hint: "" };
}

// --- the bridge ----------------------------------------------------------------------------------

const UPPER = ["18", "17", "16", "15", "14", "13", "12", "11", "21", "22", "23", "24", "25", "26", "27", "28"];
const LOWER = ["48", "47", "46", "45", "44", "43", "42", "41", "31", "32", "33", "34", "35", "36", "37", "38"];
const archOfTooth = (fdi: string) => (UPPER.includes(fdi) ? UPPER : LOWER.includes(fdi) ? LOWER : null);

/** Tap the first tooth, then the last: the teeth between fill in. A third tap, or another jaw, starts again. */
export function tapBridgeTooth(teeth: string[], fdi: string): string[] {
  const arch = archOfTooth(fdi);
  if (!arch) return teeth;
  if (teeth.length !== 1 || archOfTooth(teeth[0]) !== arch || teeth[0] === fdi) return [fdi];
  const a = arch.indexOf(teeth[0]);
  const b = arch.indexOf(fdi);
  return arch.slice(Math.min(a, b), Math.max(a, b) + 1);
}

export function flipPontic(lab: LabState, fdi: string): LabState {
  return { ...lab, pontics: lab.pontics.includes(fdi) ? lab.pontics.filter((t) => t !== fdi) : lab.pontics.concat([fdi]) };
}

/** A cantilever with no false tooth yet gets its last tooth as one (the prototype's start). */
export function setKind(lab: LabState, kind: LabBridgeKind, teeth: string[]): LabState {
  const pontics = lab.pontics.filter((t) => teeth.includes(t));
  if (kind === "cantilever" && teeth.length > 1 && !pontics.length) return { ...lab, kind, pontics: [teeth[teeth.length - 1]] };
  return { ...lab, kind, pontics };
}

export type BridgeView = {
  sub: string;
  kinds: Array<{ id: LabBridgeKind; label: string; on: boolean }>;
  teeth: Array<{ fdi: string; code: string; role: string; pontic: boolean }>;
  msg: string;
  ok: boolean;
};

export function bridgeView(teeth: string[], lab: LabState, ctx: LabCtx): BridgeView {
  const ar = ctx.lang === "ar";
  const code = (t: string) => toothLabel(t, ctx.numbering);
  const isP = (t: string) => lab.pontics.includes(t);
  const holders = teeth.filter((t) => !isP(t));
  const falses = teeth.filter(isP);
  const first = teeth[0];
  const last = teeth[teeth.length - 1];
  const hold = lab.kind === "implant" ? (ar ? "زرعة" : "Implant") : lab.kind === "maryland" ? (ar ? "جناح" : "Wing") : ar ? "ماسك" : "Holds";
  let problem = "";
  if (teeth.length < 2) {
    problem = teeth.length
      ? ar ? "دلوقتي دوس على آخر سن في الكوبري على الرسمة." : "Now tap the last tooth of the bridge on the chart."
      : ar ? "دوس على أول سن، وبعدين آخر سن على الرسمة. الأسنان اللي بينهم بتتملى." : "Tap the first tooth, then the last tooth on the chart. The teeth between fill in.";
  } else if (!falses.length) problem = ar ? "الكوبري محتاج سن صناعي واحد على الأقل. دوس على السن الناقص عشان تبدّله." : "A bridge needs at least one false tooth. Tap the missing tooth to switch it.";
  else if (!holders.length) problem = ar ? "الكوبري محتاج سن واحد على الأقل يمسكه." : "A bridge needs at least one tooth holding it.";
  else if (lab.kind === "cantilever") {
    if (isP(first) === isP(last)) problem = ar ? "الكانتيليفر بيمسك من ناحية واحدة بس. لازم طرف منه يكون سن صناعي." : "A cantilever holds on one side only. One end should be a false tooth.";
  } else if (isP(first) || isP(last)) problem = ar ? "الطرفين لازم يمسكوا الكوبري. اختار كانتيليفر لو متعلّق من ناحية واحدة." : "Both ends need to hold the bridge. Pick Cantilever if it hangs off one side.";

  const how = lab.kind === "implant" ? (ar ? "على زرعات" : "on implants") : lab.kind === "maryland" ? (ar ? "بأجنحة" : "with wings") : ar ? "بتيجان" : "crowned";
  const good = ar
    ? `تمام: ${holders.map(code).join("، ")} ${how} · ${falses.length === 1 ? "سن صناعي" : "أسنان صناعية"} ${falses.map(code).join("، ")}.`
    : `Looks right: ${holders.map(code).join(", ")} ${how} · false ${falses.length === 1 ? "tooth" : "teeth"} ${falses.map(code).join(", ")}.`;
  return {
    sub:
      teeth.length >= 2
        ? ar
          ? `${teeth.length} وحدات · ${code(first)}–${code(last)} · ${holders.length} ماسك · ${falses.length} صناعي`
          : `${teeth.length} units · ${code(first)}–${code(last)} · ${holders.length} holding · ${falses.length} ${falses.length === 1 ? "false tooth" : "false teeth"}`
        : ar ? "اختار الكوبري على الرسمة" : "Pick the span on the chart",
    kinds: BRIDGE_KINDS.map((k) => ({ id: k.id, label: ar ? k.ar : k.en, on: lab.kind === k.id })),
    teeth: teeth.map((t) => ({ fdi: t, code: code(t), role: isP(t) ? (ar ? "سن صناعي" : "False tooth") : hold, pontic: isP(t) })),
    msg: problem || good,
    ok: !problem,
  };
}

// --- the requests --------------------------------------------------------------------------------

const nums = (teeth: string[]) => teeth.map(Number).filter((n) => Number.isFinite(n));

function clinical(lab: LabState, teeth: string[]): Row {
  const type = workTypeFor(lab.work);
  const out: Row = { teeth: nums(teeth) };
  if (type.units && teeth.length) out.units = teeth.length;
  out.bridge = lab.bridge;
  if (lab.bridge) {
    out.pontics = nums(lab.pontics.filter((t) => teeth.includes(t)));
    out.bridgeKind = lab.kind;
  }
  if (type.bodyShade && lab.shade) out.bodyShade = lab.shade;
  if (lab.notes.trim()) out.notes = lab.notes.trim();
  return out;
}

export type OrderArgs = { clinicId: string; patient: { id: string; name: string; phone?: string }; me: { staffId: string; name: string }; teeth: string[]; lab: LabState; noteId: string };

/** A new order: it reaches the desk as "waiting for the desk", whatever else is asked. */
export function orderBody(a: OrderArgs): Row {
  const first = a.patient.name.trim().split(/\s+/)[0] || "";
  return {
    clinicId: a.clinicId,
    action: "create",
    case: {
      status: "requested",
      workType: a.lab.work ?? "",
      patientId: a.patient.id,
      patientName: a.patient.name,
      ...(first ? { patientFirstName: first } : {}),
      ...(a.patient.phone ? { patientPhone: a.patient.phone } : {}),
      doctorId: a.me.staffId,
      doctorName: a.me.name,
      ...clinical(a.lab, a.teeth),
      ...(a.noteId ? { clinicalNoteId: a.noteId } : {}),
    },
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** An edit before the order leaves: only what changed, and the text fields that were emptied. Null when nothing did. */
export function updateBody(clinicId: string, c: LabCase, lab: LabState, teeth: string[]): Row | null {
  const before: Row = { workType: c.workType, ...clinical(labFromCase(c), c.teeth.map(String)) };
  const after: Row = { workType: lab.work ?? "", ...clinical(lab, teeth) };
  const patch: Row = {};
  const cleared: string[] = [];
  for (const k of ["workType", "bodyShade", "notes", "teeth", "units", "bridge", "pontics", "bridgeKind"]) {
    if (same(before[k], after[k])) continue;
    if (after[k] === undefined) {
      if (k === "bodyShade" || k === "notes" || k === "bridgeKind") cleared.push(k);
      else if (k === "units") patch.units = 0;
      continue;
    }
    patch[k] = after[k];
  }
  // The route reads `pontics` only beside `bridge`.
  if ("pontics" in patch && !("bridge" in patch)) patch.bridge = lab.bridge;
  if (!Object.keys(patch).length && !cleared.length) return null;
  return { clinicId, action: "update", caseId: c.id, patch, ...(cleared.length ? { cleared } : {}) };
}

export function changeBody(clinicId: string, caseId: string, text: string): Row {
  return { clinicId, action: "ask_change", caseId, text: text.trim() };
}

const REFUSED: Record<string, [string, string]> = {
  AT_LAB_ASK_CHANGE: ["This case is already at the lab. Ask the desk for the change instead.", "الحالة دي في المعمل خلاص. اطلب التغيير من الاستقبال."],
  DESK_ONLY: ["Only the desk can do this.", "ده بيعمله الاستقبال بس."],
  PHOTO_LOCKED: ["The order already left for the lab, so the shade photo cannot change.", "الطلب راح المعمل خلاص، وصورة اللون مش هتتغير."],
  NOT_FOUND: ["This lab case is not there any more.", "حالة المعمل دي مش موجودة."],
  BAD_MOVE: ["This case moved on. Close and open it again.", "الحالة اتغيّرت. اقفل وافتحها تاني."],
  NO_LAB: ["The desk has to pick the lab first.", "الاستقبال لازم يختار المعمل الأول."],
};

/** A refusal code from the lab route, in plain words. "" for an unknown one (the caller says its own). */
export function labErrorText(code: string, lang: Lang): string {
  const hit = REFUSED[code];
  return hit ? hit[lang === "ar" ? 1 : 0] : "";
}

export { LAB_WORK_TYPES };
