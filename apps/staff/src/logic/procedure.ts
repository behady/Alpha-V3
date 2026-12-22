/**
 * The procedure note — design/prototype/Procedure.dc.html: picking teeth, a treatment, who pays and
 * the discount, and the request the website's `/api/clinical/procedures` route receives.
 *
 * The price here is a PREVIEW. The website works the real one out again from its own price list
 * (see src/lib/procedurePricing.ts; tests/staffApp/procedure.test.mts holds the two equal).
 */
import { allowedDiscount, applyDiscount, effectiveDiscountPercent, resolveListPrice } from "@/lib/discountMath";
import { PRIVATE_PAYER_ID, coversService, findPayer, type Payer } from "@/lib/payers";
import { holdsPermission } from "@/lib/permissions";
import { discountReasonLabel, resolveActiveListId, type DiscountSettings, type PriceList } from "@/lib/priceLists";
import { toothLabel, type ToothNumbering } from "@/lib/toothNumbering";

import { chartView, marksOf, type Cell } from "./chart";
import { dayTitle, grouped, money, noteFromDoc, shownTooth, type FileNote, type Stage3 } from "./file";
import type { Lang } from "./format";
import type { Row } from "./today";

export type BillMode = "per_tooth" | "flat" | "per_arch";
/** `visits`, `waitDays`, `durationMinutes`: the price list's own fields, as stored (a plan line reads them). */
export type Svc = { id: string; name: string; nameAr: string; price: number; prices: Record<string, number> | null; mode: BillMode; visits?: unknown; waitDays?: unknown; durationMinutes?: unknown };
export type Catalog = {
  services: Svc[];
  lists: PriceList[];
  payers: Payer[];
  discounts: DiscountSettings;
  /** This dentist's own discount limit (Team page); null = the clinic's rule. */
  staffLimit: number | null;
  /** Treatment names this dentist records most, most first. */
  mostUsed: string[];
};

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const isMode = (v: unknown): v is BillMode => v === "per_tooth" || v === "flat" || v === "per_arch";
const round2 = (n: number) => Number((Number(n) || 0).toFixed(2));

/** A row of the clinic's price list; null for one with no name. */
export function serviceFromDoc(id: string, data: Row): Svc | null {
  const name = str(data.name);
  if (!name) return null;
  const prices: Record<string, number> = {};
  if (data.prices && typeof data.prices === "object") {
    for (const [k, v] of Object.entries(data.prices as Record<string, unknown>)) if (typeof v === "number" && Number.isFinite(v)) prices[k] = v;
  }
  const svc: Svc = { id, name, nameAr: str(data.nameAr), price: Number(data.price) || 0, prices: Object.keys(prices).length ? prices : null, mode: isMode(data.pricingMode) ? data.pricingMode : "per_tooth" };
  if (data.visits !== undefined) svc.visits = data.visits;
  if (data.waitDays !== undefined) svc.waitDays = data.waitDays;
  if (data.durationMinutes !== undefined) svc.durationMinutes = data.durationMinutes;
  return svc;
}

// ── The form ───────────────────────────────────────────────────────────────

/** What an edited note keeps as it was saved, whatever the screen shows. */
type Kept = {
  procedures: string[];
  doctorId: string | null;
  date: string;
  pricingMode: BillMode | null;
  unitCost: number | null;
  discountMode: "percent" | "fixed" | "none";
  discountValue: number | null;
  discountReason: string | null;
};

export type ProcState = {
  child: boolean;
  /** FDI numbers. A jaw or the full mouth is its teeth, as on the website. */
  teeth: string[];
  service: string | null;
  price: string;
  discount: string;
  dmode: "egp" | "pct";
  reason: string;
  payerId: string;
  status: Stage3;
  details: string;
  query: string;
  /** Set when this form is an existing note: an edit, or a one-tap "agreed work" card. */
  noteId: string | null;
  fromJob: boolean;
  kept: Kept | null;
};

const UPPER = ["18", "17", "16", "15", "14", "13", "12", "11", "21", "22", "23", "24", "25", "26", "27", "28"];
const LOWER = ["48", "47", "46", "45", "44", "43", "42", "41", "31", "32", "33", "34", "35", "36", "37", "38"];
const UPPER_MILK = ["55", "54", "53", "52", "51", "61", "62", "63", "64", "65"];
const LOWER_MILK = ["85", "84", "83", "82", "81", "71", "72", "73", "74", "75"];
export type Arch = "upper" | "lower" | "full";
const archTeeth = (arch: Arch, child: boolean): string[] => {
  const up = child ? UPPER_MILK : UPPER;
  const low = child ? LOWER_MILK : LOWER;
  return arch === "upper" ? up : arch === "lower" ? low : up.concat(low);
};
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** "upper" / "lower" / "full" when the pick is exactly that; null for teeth picked one by one. */
export function archOf(teeth: string[], child: boolean): Arch | null {
  return (["upper", "lower", "full"] as const).find((a) => sameSet(teeth, archTeeth(a, child))) ?? null;
}

export function newState(payers: readonly Payer[], startStatus: Stage3 | null): ProcState {
  const first = payers.find((p) => p.isDefault && p.active) ?? payers.find((p) => p.active);
  return { child: false, teeth: [], service: null, price: "", discount: "", dmode: "egp", reason: "", payerId: first ? first.id : PRIVATE_PAYER_ID, status: startStatus ?? "done", details: "", query: "", noteId: null, fromJob: false, kept: null };
}

export function tapTooth(state: ProcState, fdi: string): ProcState {
  // A tooth tapped after a jaw tick starts a new pick (the prototype drops the whole-jaw word).
  const cur = archOf(state.teeth, state.child) ? [] : state.teeth;
  return { ...state, teeth: cur.includes(fdi) ? cur.filter((t) => t !== fdi) : cur.concat([fdi]) };
}

export function tapArch(state: ProcState, arch: Arch): ProcState {
  return { ...state, teeth: archOf(state.teeth, state.child) === arch ? [] : archTeeth(arch, state.child) };
}

export function setChild(state: ProcState, child: boolean): ProcState {
  return state.child === child ? state : { ...state, child, teeth: [] };
}

const svcNamed = (catalog: Catalog, name: string | null): Svc | null => (name ? (catalog.services.find((s) => s.name === name) ?? catalog.services.find((s) => !!s.nameAr && s.nameAr === name) ?? null) : null);
/** The list a payer's prices are read from: its own, else the clinic's default. */
const listFor = (catalog: Catalog, payerId: string): string => resolveActiveListId(catalog.lists, findPayer(catalog.payers, payerId)?.priceListId ?? null, null);

export function pickService(state: ProcState, svc: Svc, catalog: Catalog): ProcState {
  return { ...state, service: svc.name, price: String(resolveListPrice(svc, listFor(catalog, state.payerId))), query: "" };
}

/** The request key the website uses to answer a repeated save once (letters and digits, 8 to 100). */
export function newRequestKey(now: number, random: number): string {
  return `k${now.toString(36)}${Math.floor(random * 1e12).toString(36)}`.padEnd(10, "0");
}

/** "Change": back to the search. A one-tap card let go of becomes a new note again. */
export function clearService(state: ProcState): ProcState {
  const base = { ...state, service: null, price: "", discount: "", reason: "" };
  return state.fromJob ? { ...base, noteId: null, fromJob: false, kept: null } : base;
}

/** "Who pays · tap to change": the next active payer; the price follows that payer's list. */
export function nextPayer(state: ProcState, catalog: Catalog): ProcState {
  const order = catalog.payers.filter((p) => p.active);
  if (!order.length) return state;
  const next = order[(order.findIndex((p) => p.id === state.payerId) + 1) % order.length];
  const svc = svcNamed(catalog, state.service);
  return { ...state, payerId: next.id, price: svc ? String(resolveListPrice(svc, listFor(catalog, next.id))) : state.price };
}

/** An existing note as the form. `asJob`: one of the agreed-work cards, to be finished today. */
export function stateFromNote(id: string, data: Row, asJob: boolean): ProcState {
  const note = noteFromDoc(id, data);
  const procedures = Array.isArray(data.procedures) ? data.procedures.filter((p): p is string => typeof p === "string" && !!p.trim()).map((p) => p.trim()) : [];
  const names = procedures.length ? procedures : [str(data.procedure) || str(data.serviceName) || note.name];
  const units = Math.max(1, Number(data.unitsCount) || 1);
  const unitCost = typeof data.unitCost === "number" && Number.isFinite(data.unitCost) ? data.unitCost : null;
  const listPrice = typeof data.listPrice === "number" ? data.listPrice : (note.cost ?? 0) + (Number(data.discountAmount) || 0);
  const discountMode = data.discountMode === "percent" || data.discountMode === "fixed" ? data.discountMode : "none";
  const discountValue = discountMode !== "none" && Number(data.discountValue) > 0 ? Number(data.discountValue) : null;
  return {
    child: note.teeth.some((t) => Number(t[0]) >= 5),
    teeth: note.teeth,
    service: names.join(" + "),
    price: String(unitCost ?? round2(listPrice / units)),
    discount: discountValue === null ? "" : String(discountValue),
    dmode: discountMode === "percent" ? "pct" : "egp",
    reason: discountValue === null ? "" : str(data.discountReason),
    payerId: str(data.payerId) || PRIVATE_PAYER_ID,
    status: asJob ? "done" : note.stage,
    details: note.text,
    query: "",
    noteId: id,
    fromJob: asJob,
    kept: { procedures: names, doctorId: str(data.doctorId) || null, date: note.ymd, pricingMode: isMode(data.pricingMode) ? data.pricingMode : null, unitCost, discountMode: discountValue === null ? "none" : discountMode, discountValue, discountReason: discountValue === null ? null : str(data.discountReason) || null },
  };
}

/**
 * The patient's open treatments offered as one-tap cards: no insurance approvals, and no plan
 * visits (those are opened from the Plan tab, which knows which visit comes next).
 */
export function jobNotesOf(raw: Array<{ id: string; data: Row }>): FileNote[] {
  return raw
    .filter((r) => (r.data.status === "Planned" || r.data.status === "Ongoing") && !str(r.data.planId) && !str(r.data.claimId))
    .map((r) => noteFromDoc(r.id, r.data));
}

// ── The price ──────────────────────────────────────────────────────────────

const isUpper = (fdi: string) => ["1", "2", "5", "6"].includes(fdi[0]);

export type Pricing = { mode: BillMode; units: number; unit: number; base: number; off: number; final: number; percent: number };

export function pricing(state: ProcState, catalog: Catalog): Pricing {
  const svc = svcNamed(catalog, state.kept ? state.kept.procedures[0] : state.service) ?? svcNamed(catalog, state.service);
  const mode = state.kept?.pricingMode ?? svc?.mode ?? "per_tooth";
  const units = mode === "flat" ? 1 : mode === "per_arch" ? (state.teeth.length ? new Set(state.teeth.map(isUpper)).size : 1) : Math.max(state.teeth.length, 1);
  const typed = state.price.trim() === "" ? NaN : Number(state.price);
  const unit = round2(Number.isFinite(typed) ? Math.max(0, typed) : svc ? resolveListPrice(svc, listFor(catalog, state.payerId)) : 0);
  const base = round2(unit * units);
  const value = Number(state.discount) || 0;
  const applied = applyDiscount(base, value > 0 ? (state.dmode === "pct" ? "percent" : "fixed") : "none", value);
  return { mode, units, unit, base, off: applied.discountAmount, final: applied.net, percent: effectiveDiscountPercent(base, applied.discountAmount) };
}

// ── The screen ─────────────────────────────────────────────────────────────

export type ProcCtx = {
  /**
   * A step of a plan option, not a procedure: no reason is asked for a discount, and there is no
   * "ask the owner" — a discount over the dentist's limit is simply not added.
   */
  option?: boolean;
  catalog: Catalog;
  /** Every note of this patient (the chart), and the open ones offered as one-tap cards. */
  notes: FileNote[];
  jobs: FileNote[];
  teethData?: unknown;
  apptId: string;
  clinicId: string;
  patient: { id: string; name: string };
  /** The visit's time ("10:30 AM"), or "" when the note is not written from a booking. */
  time: string;
  me: { staffId: string; name: string };
  /** The desk adds a treatment for the visit's dentist: the charge is theirs, the desk person signs. */
  dentistId?: string;
  role: string;
  permissions: string[];
  showMoney: boolean;
  numbering: ToothNumbering;
  lang: Lang;
  today: string;
  requestKey: string;
  mode: "new" | "edit";
  startStatus: Stage3 | null;
  /** Why the last save did not land ("no internet", or the website's own words); "" when none. */
  error: string;
  saved: boolean;
  busy: boolean;
};

export type ProcView = {
  title: string;
  who: string;
  jobsTitle: string;
  jobsHint: string;
  /** The picture buttons on offer. An x-ray is filed in the gallery, which needs "Edit patients". */
  shotKinds: Array<"photo" | "xray">;
  /** `booked`: the treatment agreed for THIS visit — drawn as the prototype's one-tap yellow card. */
  jobs: Array<{ id: string; text: string; tag: string; price: string; on: boolean; booked: boolean }>;
  chart: { UR: Cell[]; UL: Cell[]; LR: Cell[]; LL: Cell[] };
  chartTitle: string;
  mouthChips: Array<{ label: string; stage: Stage3 }>;
  info: { tooth: string; text: string; dot: string } | null;
  ticks: Array<{ id: Arch; label: string; on: boolean }>;
  pickedText: string;
  results: Array<{ id: string; name: string; label: string; price: string }>;
  resultsTitle: string;
  serviceLabel: string;
  payerLabel: string;
  showMoney: boolean;
  priceLabel: string;
  discLine: string;
  over: boolean;
  reasons: Array<{ id: string; label: string; on: boolean }>;
  payNote: string;
  payTotal: string;
  statuses: Array<{ id: Stage3; label: string; dot: string; on: boolean }>;
  canSave: boolean;
  saveLabel: string;
  footHint: string;
  errorLine: string;
};

const DOT: Record<Stage3, string> = { done: "#0F172A", ongoing: "#2563EB", planned: "#94A3B8" };
const WORD: Record<Stage3, { en: string; ar: string }> = { done: { en: "done", ar: "تم" }, ongoing: { en: "ongoing", ar: "جارٍ" }, planned: { en: "planned", ar: "مخطط" } };
const ARCH_WORD: Record<Arch, { en: string; ar: string }> = { upper: { en: "Upper", ar: "علوي" }, lower: { en: "Lower", ar: "سفلي" }, full: { en: "Full mouth", ar: "الفم كله" } };
const RANK: Record<Stage3, number> = { ongoing: 0, done: 1, planned: 2 };
const newest = (a: FileNote, b: FileNote) => (a.ymd === b.ymd ? 0 : a.ymd < b.ymd ? 1 : -1);

function limitOf(ctx: ProcCtx): number | null {
  return allowedDiscount(ctx.role, ctx.permissions, ctx.catalog.discounts, ctx.catalog.staffLimit).maxPercent;
}

export function procView(state: ProcState, ctx: ProcCtx): ProcView {
  const { catalog, lang } = ctx;
  const ar = lang === "ar";
  const payer = findPayer(catalog.payers, state.payerId);
  const listId = listFor(catalog, state.payerId);
  const p = pricing(state, catalog);
  const editing = ctx.mode === "edit";
  const arch = archOf(state.teeth, state.child);

  // What already stands on a single picked tooth.
  const one = !arch && state.teeth.length === 1 ? state.teeth[0] : null;
  const marks = marksOf(ctx.notes, ctx.teethData, ctx.today, lang);
  let info: ProcView["info"] = null;
  if (one) {
    const on = ctx.notes.filter((n) => n.teeth.includes(one) && n.id !== state.noteId).sort((a, b) => RANK[a.stage] - RANK[b.stage] || newest(a, b))[0];
    const mark = marks[one];
    info = on
      ? { tooth: toothLabel(one, ctx.numbering), text: `${on.name} · ${WORD[on.stage][lang]}`, dot: DOT[on.stage] }
      : { tooth: toothLabel(one, ctx.numbering), text: mark ? mark.name : ar ? "لا شيء على هذا السن بعد" : "Nothing on this tooth yet", dot: mark && mark.rec.t === "decay" ? "#F59E0B" : "#CBD5E1" };
  }

  // The treatment menu: what this payer covers, searched by either name.
  const q = state.query.trim().toLowerCase();
  const offered = catalog.services.filter((s) => coversService(payer, s.id));
  const used = catalog.mostUsed.map((name) => offered.find((s) => s.name === name)).filter((s): s is Svc => !!s);
  const pool = q ? offered.filter((s) => s.name.toLowerCase().includes(q) || s.nameAr.toLowerCase().includes(q)) : used.length ? used : offered;
  const results = pool.slice(0, 6).map((s) => ({ id: s.id, name: s.name, label: ar && s.nameAr ? s.nameAr : s.name, price: money(resolveListPrice(s, listId), ctx.showMoney, lang) }));
  const picked = svcNamed(catalog, state.service);

  const dmax = ctx.showMoney ? limitOf(ctx) : null;
  const hasOff = ctx.showMoney && p.off > 0;
  const over = dmax !== null && hasOff && p.percent > dmax + 0.0001;
  const egp = ar ? "ج.م" : "EGP";
  const offWord = state.dmode === "pct" ? `${Number(state.discount) || 0}%` : `${grouped(p.off)} ${egp}`;
  const unitWord = p.mode === "per_arch" ? (ar ? "فك" : p.units === 1 ? "jaw" : "jaws") : ar ? "سن" : p.units === 1 ? "tooth" : "teeth";
  const billLine = p.mode === "flat" || p.units === 1 ? "" : `${grouped(p.unit)} × ${p.units} ${unitWord} = ${grouped(p.base)} ${egp}`;
  const payerName = payer && !(ar && !payer.nameAr && payer.id === PRIVATE_PAYER_ID) ? (ar && payer.nameAr ? payer.nameAr : payer.name) : ar ? "خاص" : "Private";
  const lead = billLine || (state.payerId === PRIVATE_PAYER_ID ? (ar ? "يدفع المريض" : "Patient pays") : ar ? `على حساب ${payerName}` : `Billed to ${payerName}`);
  const payNote = over && !ctx.option
    ? ar
      ? `يُحفظ بالسعر الكامل حتى يوافق المالك · المطلوب خصم ${offWord}`
      : `Saved at full price until the owner approves · asking for ${offWord} off`
    : lead + (hasOff ? (ar ? ` · خصم ${offWord}` : ` · ${offWord} off`) : "");

  const jobs =
    !editing && ctx.startStatus !== "planned"
      ? ctx.jobs
          .slice()
          .sort((a, b) => Number(b.apptId === ctx.apptId && !!ctx.apptId) - Number(a.apptId === ctx.apptId && !!ctx.apptId) || RANK[a.stage] - RANK[b.stage] || newest(a, b))
          .map((n) => ({
            id: n.id,
            text: `${shownTooth(n, ctx.numbering, lang)} · ${n.name}`,
            tag: ctx.apptId && n.apptId === ctx.apptId ? (ar ? "محجوز اليوم · ضغطة واحدة تملأه" : "Booked for today · one tap fills it in") : n.stage === "ongoing" ? (ar ? "بدأ · اضغط للمتابعة" : "Started · tap to carry on") : ar ? "متفق عليه · اضغط عند التنفيذ" : "Agreed · tap when you do it",
            price: money(n.cost, ctx.showMoney, lang),
            on: state.fromJob && state.noteId === n.id,
            booked: !!ctx.apptId && n.apptId === ctx.apptId,
          }))
      : [];

  const teethOk = state.teeth.length > 0 || !!state.noteId;
  const reasonOk = !!ctx.option || !hasOff || !!state.reason;
  const ready = !!state.service && teethOk && reasonOk && !(ctx.option && over);
  const failed = !!ctx.error;

  return {
    title: editing ? (ar ? "تعديل الإجراء" : "Edit procedure") : ctx.startStatus === "planned" ? (ar ? "إضافة للخطة" : "Add to plan") : ar ? "تسجيل إجراء" : "Procedure note",
    who: ctx.time ? (ar ? `${ctx.patient.name} · زيارة ${ctx.time}` : `${ctx.patient.name} · ${ctx.time} visit`) : ctx.patient.name,
    jobsTitle: ar ? "شغل متفق عليه · لسه ما اتعملش" : "Agreed work · still to do",
    shotKinds: holdsPermission(ctx.role, ctx.permissions, "patients.edit") ? ["photo", "xray"] : ["photo"],
    jobsHint: state.fromJob
      ? ar
        ? "الحفظ ينهي هذا العلاج، فلا يُحسب مرتين."
        : "Saving finishes that treatment, so it is not counted twice."
      : ar
        ? "اضغط على ما تنفذه اليوم. يملأ السن والعلاج والسعر."
        : "Tap the one you do today. It fills in the tooth, treatment and price.",
    jobs,
    chart: chartView(marks, state.teeth, ctx.numbering, lang, state.child),
    chartTitle: state.child ? (ar ? "الأسنان · طفل" : "Teeth · child") : ar ? "الأسنان" : "Teeth",
    mouthChips: state.child
      ? []
      : ctx.notes
          .filter((n) => !n.teeth.length)
          .sort(newest)
          .slice(0, 3)
          .map((n) => ({ label: `${n.name} · ${WORD[n.stage][lang]}${n.stage === "planned" ? "" : ` ${dayTitle(n.ymd, ctx.today, lang)}`}`, stage: n.stage })),
    info,
    ticks: (["upper", "lower", "full"] as const).map((id) => ({ id, label: ARCH_WORD[id][lang], on: arch === id })),
    pickedText: arch ? ARCH_WORD[arch][lang] : state.teeth.length ? state.teeth.map((t) => toothLabel(t, ctx.numbering)).join(", ") : ar ? "لا شيء بعد" : "nothing yet",
    results,
    resultsTitle: q ? (results.length ? (ar ? "النتائج" : "Matches") : ar ? "لا يوجد علاج بهذا الاسم" : "No treatment with that name") : used.length ? (ar ? "الأكثر استخدامًا عندك" : "Your most used") : ar ? "العلاجات" : "Treatments",
    serviceLabel: picked ? (ar && picked.nameAr ? picked.nameAr : picked.name) : (state.service ?? ""),
    payerLabel: payerName + (payer?.format ? (ar ? " · يحتاج موافقة" : " · needs approval") : ""),
    showMoney: ctx.showMoney,
    priceLabel: p.mode === "flat" ? (ar ? "السعر · جنيه" : "Price · EGP") : p.mode === "per_arch" ? (ar ? "سعر الفك · جنيه" : "Price per jaw · EGP") : ar ? "سعر السن · جنيه" : "Price per tooth · EGP",
    discLine:
      dmax === null
        ? ""
        : over
          ? ctx.option
            ? ar
              ? `أعلى من حدّك ${dmax}% · قلّله عشان يتضاف للخطة`
              : `Over your ${dmax}% limit · lower it to add this to the plan`
            : ar
              ? `أعلى من حدّك ${dmax}% · لازم موافقة المالك على هذا الخصم`
              : `Over your ${dmax}% limit · the owner must approve this discount`
          : ar
            ? `حدّ الخصم عندك: حتى ${dmax}% · يحدده المالك`
            : `Your discount limit: up to ${dmax}% · set by the owner`,
    over,
    reasons: hasOff && !ctx.option ? catalog.discounts.reasons.map((r) => ({ id: r, label: discountReasonLabel(r, ar), on: state.reason === r })) : [],
    payNote,
    payTotal: money(over ? p.base : p.final, ctx.showMoney, lang),
    statuses: (["planned", "ongoing", "done"] as const).map((id) => ({ id, label: ar ? WORD[id].ar : id === "planned" ? "Planned" : id === "ongoing" ? "Ongoing" : "Done", dot: id === "done" ? "#16A34A" : DOT[id], on: state.status === id })),
    canSave: ready && !ctx.saved && !ctx.busy,
    saveLabel: ctx.saved
      ? ar
        ? "تم الحفظ ✓"
        : "Saved ✓"
      : failed
        ? ar
          ? "حاول مرة أخرى"
          : "Try again"
        : editing
          ? ar
            ? "حفظ التعديلات"
            : "Save changes"
          : state.status === "planned"
            ? ar
              ? "إضافة للخطة"
              : "Add to plan"
            : over
              ? ar
                ? "حفظ · طلب موافقة المالك"
                : "Save · ask the owner"
              : ar
                ? "حفظ الإجراء"
                : "Save procedure",
    footHint: ready
      ? ar
        ? `توقيع تلقائي · ${ctx.me.name}`
        : `Signed automatically · ${ctx.me.name}`
      : !!state.service && teethOk
        ? ar
          ? "اختر سبب الخصم"
          : "Pick a reason for the discount"
        : ar
          ? "اختر سنًا وعلاجًا للحفظ"
          : "Pick a tooth and a treatment to save",
    errorLine: !failed
      ? ""
      : ctx.error === "no internet"
        ? ar
          ? "لم يُحفظ · لا يوجد إنترنت. كل ما كتبته محفوظ هنا."
          : "Not saved · no internet. Everything you typed is kept here."
        : ar
          ? `لم يُحفظ · ${ctx.error}`
          : `Not saved · ${ctx.error}`,
  };
}

// ── What goes to the website ───────────────────────────────────────────────

const STATUS: Record<Stage3, string> = { planned: "Planned", ongoing: "Ongoing", done: "Completed" };

export function saveBody(state: ProcState, ctx: ProcCtx): Record<string, unknown> {
  const kept = state.kept;
  const typed = state.price.trim() === "" ? null : Number(state.price);
  const value = Number(state.discount) || 0;
  // Money this dentist may not see is not his to change: a new note is priced by the website from
  // its list, and an edit hands back exactly what the note already carried.
  const discount = ctx.showMoney
    ? value > 0
      ? { discountMode: state.dmode === "pct" ? "percent" : "fixed", discountValue: value, discountReason: state.reason || null }
      : { discountMode: "none", discountValue: null, discountReason: null }
    : { discountMode: kept ? kept.discountMode : "none", discountValue: kept ? kept.discountValue : null, discountReason: kept ? kept.discountReason : null };
  const unitCost = ctx.showMoney ? typed : kept ? kept.unitCost : null;
  const common = {
    clinicId: ctx.clinicId,
    patientId: ctx.patient.id,
    selectedTeeth: state.teeth,
    ...(unitCost !== null && Number.isFinite(unitCost) ? { unitCost } : {}),
    status: STATUS[state.status],
    note: state.details.trim(),
    payerId: state.payerId,
    ...discount,
  };
  if (state.noteId && kept) {
    return {
      action: "update",
      noteId: state.noteId,
      ...common,
      // A note of two treatments keeps both unless the dentist picked another.
      procedures: state.service === kept.procedures.join(" + ") ? kept.procedures : [state.service],
      doctorId: kept.doctorId,
      date: kept.date || ctx.today,
      ...(kept.pricingMode ? { pricingMode: kept.pricingMode } : {}),
    };
  }
  return { action: "create", ...common, appointmentId: ctx.apptId || null, procedures: [state.service], doctorId: ctx.dentistId || ctx.me.staffId || null, date: ctx.today, requestKey: ctx.requestKey };
}

/** The line shown once the website has answered a save. */
export function savedLine(result: Row, lang: Lang): string {
  if (result.discountRequested === true) return lang === "ar" ? "حُفظ بالسعر الكامل · تم سؤال المالك عن الخصم" : "Saved at full price · the owner was asked about the discount";
  return lang === "ar" ? "تم الحفظ" : "Saved";
}
