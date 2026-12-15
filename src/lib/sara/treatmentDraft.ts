import { foldName } from "./patientFile";
import { nameMatches } from "./priceAnswer";
import { clearWinner, rankTreatments } from "./treatmentSearch";
import { resolveListPrice } from "@/lib/discountMath";
import { serviceMenuFilter } from "@/lib/serviceMenu";
import { resolveActiveListId, type PriceList } from "@/lib/priceLists";

/**
 * "I did a filling on 16 for Ahmed": the dentist says it, Sara fills a card, the dentist saves it.
 *
 * Pure on purpose. The route reads the patient, the price list and the asker's own staff row; this
 * turns what was said into a draft the chat widget shows as editable boxes. It writes nothing: the
 * card's Save button is the only thing that reaches /api/clinical/procedures, where the price and
 * the commission are worked out again from the clinic's own records.
 */

type Row = Record<string, unknown>;

export type DraftPatient = { id: string; name: string; phone: string; fileId: string };

/** One treatment the dentist named, as the model passed it. */
export type SaidTreatment = { treatment: string; tooth?: string; note?: string; ongoing?: boolean };

export type DraftOption = { id: string; name: string; label: string };

export type TreatmentDraftItem = {
  /** What the dentist called it, kept so an unmatched name is still saved as typed. */
  said: string;
  /** The price-list row it matched, or "" when none did (then `said` is saved as free text). */
  serviceId: string;
  /** The row's key name (`services.name`): what the save sends, so the server finds the row. */
  serviceName: string;
  /** What the person reads: the Arabic name in an Arabic chat when the row has one. */
  serviceLabel: string;
  /** Several rows fitted equally well, so none was picked: the card offers these to tap. */
  options: DraftOption[];
  /** "16", "16,17", or free text when it is not a tooth number ("upper arch"). */
  tooth: string;
  note: string;
  /** Still going (a first root-canal visit): saved In progress instead of Done. */
  ongoing: boolean;
  /** The list price of one unit, only when this person may see money. */
  price?: number;
};

export type TreatmentDraft = {
  patientId: string;
  patientName: string;
  date: string;
  /** The asker's own staff id when they are a dentist; "" and the card asks. */
  doctorId: string;
  doctorName: string;
  /** The list the treatment is charged from (the patient's own, else the clinic default). */
  priceListId: string;
  /** The patient's own list, sent with the save the way the procedure editor sends it. */
  patientListId: string;
  /** May this person see prices? (Never a dentist in chair mode.) */
  showPrices: boolean;
  items: TreatmentDraftItem[];
};

export type PatientPick =
  | { ok: true; patient: DraftPatient }
  | { ok: false; error: string; candidates?: DraftPatient[] };

/** Exactly one patient, or the reason there is not (with the names to ask between). */
export function pickDraftPatient(found: readonly DraftPatient[], asked: string): PatientPick {
  if (!asked.trim()) return { ok: false, error: "Say which patient: a name, a phone number or a file number." };
  if (found.length === 0) {
    return { ok: false, error: "No patient matches that. Say so, and ask for the phone number or the name as it is written in the file. Do not log the work under another patient." };
  }
  if (found.length > 1) {
    return {
      ok: false,
      candidates: found.slice(0, 6),
      error: "More than one patient matches. List these (name and phone) and ask which one; then call log_treatment again with that patient's id.",
    };
  }
  return { ok: true, patient: found[0] };
}

// --- tooth numbers ---------------------------------------------------------------------------------

const ARABIC_DIGITS = /[٠-٩۰-۹]/g;
const toLatinDigits = (s: string) =>
  s.replace(ARABIC_DIGITS, (d) => String((d.charCodeAt(0) & 0xf) % 10));

/** FDI codes: permanent 11–48, milk teeth 51–85. */
export function isToothCode(code: string): boolean {
  if (!/^\d{2}$/.test(code)) return false;
  const q = Number(code[0]);
  const n = Number(code[1]);
  if (q >= 1 && q <= 4) return n >= 1 && n <= 8;
  if (q >= 5 && q <= 8) return n >= 1 && n <= 5;
  return false;
}

/** Every tooth number in a piece of text, in order, once each: «سنة ١٦ و17» → ["16","17"]. */
export function teethInText(raw: string): string[] {
  const nums = toLatinDigits(String(raw || "")).match(/\d+/g) || [];
  return Array.from(new Set(nums.filter(isToothCode)));
}

/**
 * What goes in the tooth box: the tooth numbers when there are any, else the words as said
 * ("upper arch"), else "".
 */
export function toothBox(raw: string): string {
  const teeth = teethInText(raw);
  if (teeth.length > 0) return teeth.join(",");
  return String(raw || "").trim();
}

/**
 * The tooth box as the save sends it, the same split the procedure editor makes: chart teeth when
 * every part is a tooth number (they decide how many units a per-tooth price charges), otherwise
 * the text as a free label and no teeth.
 */
export function teethForSave(box: string): { selectedTeeth: string[]; tooth: string } {
  const text = toLatinDigits(String(box || "")).trim();
  if (!text) return { selectedTeeth: [], tooth: "" };
  // «16 و17», "16 and 17", "16-17", "16،17": the joining words are not parts.
  const parts = text
    .split(/[\s,،;/+-]+/)
    .map((p) => p.replace(/^و/, "").trim())
    .filter((p) => p && p.toLowerCase() !== "and");
  if (parts.length > 0 && parts.every(isToothCode)) return { selectedTeeth: Array.from(new Set(parts)), tooth: "" };
  return { selectedTeeth: [], tooth: text };
}

// --- treatment names -------------------------------------------------------------------------------

/** Words that say where or how, not what: they never decide which treatment it was. */
const FILLER = new Set([
  "the", "a", "an", "of", "on", "for", "and", "with", "to", "tooth", "teeth", "number", "no",
  "سنه", "سن", "ضرس", "ضروس", "اسنان", "علي", "في", "رقم", "و", "ل", "لل",
]);

/**
 * One word as the matcher compares it: Arabic folded (أ/إ/آ, ة, ى), the colloquial ظ written ض
 * («تنظيف» = «تنضيف»), «ال» and its «و/ب/ل» forms dropped («الحشو» = «حشو»), and an English
 * plural made singular.
 */
function wordKey(word: string): string {
  let w = word.replace(/ظ/g, "ض");
  const al = w.match(/^(?:وال|بال|فال|كال|لل|ال)(.{2,})$/);
  if (al) w = al[1];
  if (/^[a-z]{4,}s$/.test(w) && !w.endsWith("ss")) w = w.slice(0, -1);
  return w;
}

/** A name as a string of compared words: digits, punctuation and filler words removed. */
export function treatmentKey(name: string): string {
  return foldName(toLatinDigits(String(name || "")))
    .replace(/[\d.,،;:()\-_/+"'«»]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map(wordKey)
    .filter((w) => w && !FILLER.has(w))
    .join(" ");
}

type Candidate = { row: Row; tier: number; spread: number };

/**
 * The price-list row a spoken name means.
 *
 *   3 — the same words («حشو كومبوزيت» = «الحشو الكومبوزيت»).
 *   2 — every word said is in the row's name («crown» → "Zirconia Crown"); fewer extra words win.
 *   1 — every word of the row's name was said («تنضيف جير» → «تنضيف»); the longer row name wins.
 *
 * Several rows tied at the best tier and spread means it could be any of them («حشو» → composite
 * or amalgam): none is picked, and the card offers them. A wrong treatment saved quietly is worse
 * than one tap.
 */
export function matchTreatment(
  services: readonly Row[],
  said: string,
): { row: Row | null; options: Row[] } {
  const spellings = String(said || "").split("|").map((s) => s.trim()).filter(Boolean).slice(0, 4);
  let best: Candidate[] = [];
  for (const spelling of spellings) {
    const q = treatmentKey(spelling);
    if (!q) continue;
    const qWords = q.split(" ").length;
    for (const row of services) {
      for (const name of [row.name, row.nameAr]) {
        const s = treatmentKey(typeof name === "string" ? name : "");
        if (!s) continue;
        const sWords = s.split(" ").length;
        const tier = s === q ? 3 : nameMatches(s, q) ? 2 : nameMatches(q, s) ? 1 : 0;
        if (tier === 0) continue;
        // Lower is better: extra words on the row for tier 2, words the row left out for tier 1.
        const spread = tier === 2 ? sWords - qWords : tier === 1 ? qWords - sWords : 0;
        const c: Candidate = { row, tier, spread };
        const top = best[0];
        if (!top || tier > top.tier || (tier === top.tier && spread < top.spread)) best = [c];
        else if (tier === top.tier && spread === top.spread && !best.some((b) => b.row === row)) best.push(c);
      }
    }
    // The first spelling that finds anything wins, as with patient names.
    if (best.length > 0) break;
  }
  if (best.length === 0) {
    // No name says it word for word: find what it MEANS («تلبيس زركون» → «طربوش زركونيا»).
    const ranked = rankTreatments(services, said, 5);
    const winner = clearWinner(ranked);
    if (winner) return { row: winner, options: [] };
    return { row: null, options: ranked.map((r) => r.row) };
  }
  if (best.length === 1) return { row: best[0].row, options: [] };
  return { row: null, options: best.map((b) => b.row).slice(0, 5) };
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const label = (row: Row, isAr: boolean) => (isAr && text(row.nameAr)) || text(row.name);

/** The card's starting point. Nothing here is saved; every box can be changed before Save. */
export function buildTreatmentDraft(args: {
  patient: DraftPatient;
  /** The clinic's `services` rows (id, name, nameAr, price, prices, listId). */
  services: readonly Row[];
  lists: readonly PriceList[];
  /** The patient's own price list (`patients.defaultPriceListId`), if any. */
  patientListId?: string | null;
  branchId?: string | null;
  items: readonly SaidTreatment[];
  /** A note for the whole visit; it goes on the first treatment. */
  note?: string;
  /** YYYY-MM-DD as asked; anything else, or a day after today, becomes today. */
  date?: string;
  today: string;
  doctorId: string;
  doctorName: string;
  showPrices: boolean;
  isAr: boolean;
}): { ok: true; draft: TreatmentDraft } | { ok: false; error: string } {
  const said = args.items
    .map((i) => ({ ...i, treatment: text(i.treatment) }))
    .filter((i) => i.treatment)
    .slice(0, 8);
  if (said.length === 0) return { ok: false, error: "Say what was done: at least one treatment." };

  const listId = resolveActiveListId([...args.lists], null, args.patientListId || null, args.branchId || null) || "";
  const onMenu = serviceMenuFilter(args.lists, [], listId || null);
  const menu = args.services.filter((s) => onMenu({ id: String(s.id ?? ""), listId: text(s.listId) || null, prices: (s.prices as Record<string, unknown>) || null }));

  const visitNote = text(args.note);
  const items = said.map((i, n): TreatmentDraftItem => {
    const { row, options } = matchTreatment(menu, i.treatment);
    const first = i.treatment.split("|")[0].trim();
    const ownNote = text(i.note);
    const note = n === 0 && visitNote ? [ownNote, visitNote].filter(Boolean).join(" — ") : ownNote;
    // The tooth may have been left inside the treatment's own words («حشو 16»).
    const tooth = toothBox(text(i.tooth) || (teethInText(first).length > 0 ? first : ""));
    return {
      said: first.replace(/\s+/g, " "),
      serviceId: row ? String(row.id ?? "") : "",
      serviceName: row ? text(row.name) : "",
      serviceLabel: row ? label(row, args.isAr) : "",
      options: options.map((o) => ({ id: String(o.id ?? ""), name: text(o.name), label: label(o, args.isAr) })),
      tooth,
      note,
      ongoing: i.ongoing === true,
      ...(args.showPrices && row ? { price: resolveListPrice(row as { price?: number; prices?: Record<string, number> }, listId || null) } : {}),
    };
  });

  const asked = text(args.date);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked <= args.today ? asked : args.today;

  return {
    ok: true,
    draft: {
      patientId: args.patient.id,
      patientName: args.patient.name,
      date,
      doctorId: args.doctorId,
      doctorName: args.doctorName,
      priceListId: listId,
      patientListId: String(args.patientListId || ""),
      showPrices: args.showPrices,
      items,
    },
  };
}

