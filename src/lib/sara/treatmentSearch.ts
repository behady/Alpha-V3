import { foldName } from "./patientFile";

/**
 * "Which treatment on the price list does the person mean?" — by meaning, not by exact name.
 *
 * The owner (2026-12-15): "she needs the treatment name exactly; she should think about the
 * treatment he asked about even if it is not in the list and find the best matches". People say
 * «تلبيس» for «طربوش», «عصب» for "Root Canal", «تنضيف جير» for «تنظيف وتلميع», "cap" for crown, and
 * misspell («كمبوزيت»). So each word is mapped to the treatment IDEA it names (a crown, a root
 * canal…), and two names are compared by the ideas they share, then by their letters. The result
 * is a ranked short list; the caller decides whether the top one is clear enough to use alone.
 *
 * Pure: no database. Used by the price answer and by the "log my work" card.
 */

type Row = Record<string, unknown>;

/**
 * Words → the treatment idea they name. Egyptian everyday words, the words price sheets use, and
 * English, all pointing at one idea. Keys are compared after folding (أ/إ/آ → ا, ة → ه, ى → ي) and
 * after «ال» is dropped, so write them that way.
 */
const IDEAS: Record<string, string[]> = {
  filling: ["حشو", "حشوه", "حشوات", "filling", "fillings", "restoration", "restore"],
  composite: ["كومبوزيت", "كمبوزيت", "كومبوزت", "ضوئي", "ضوء", "composite", "resin"],
  amalgam: ["امالجم", "املجم", "مملغم", "ملغم", "فضه", "amalgam", "silver"],
  glassionomer: ["جلاس", "ايونومر", "ايونيمر", "glass", "ionomer", "gic"],
  cosmetic: ["تجميلي", "تجميل", "cosmetic", "aesthetic", "esthetic"],
  rootcanal: ["عصب", "اعصاب", "جدور", "جذور", "جذر", "rootcanal", "root", "canal", "rct", "endo", "endodontic", "pulpectomy", "pulpotomy"],
  retreatment: ["اعاده", "retreatment", "retreat", "redo"],
  crown: ["طربوش", "طرابيش", "تلبيس", "تلبيسه", "تاج", "تيجان", "كراون", "crown", "crowns", "cap", "caps"],
  zirconia: ["زركون", "زركونيا", "zircon", "zirconia"],
  porcelain: ["بورسلين", "بورسلان", "خزف", "porcelain", "pfm", "metal-ceramic"],
  emax: ["ايماكس", "emax", "e-max"],
  ceramic: ["سيراميك", "ceramic"],
  temporary: ["مؤقت", "موقت", "مؤقته", "temporary", "temp", "provisional"],
  bridge: ["كوبري", "كباري", "جسر", "bridge"],
  veneer: ["قشره", "قشور", "فينير", "لومينير", "لامينيت", "veneer", "veneers", "laminate", "laminates", "lumineers"],
  implant: ["زرع", "زراعه", "زرعه", "غرسه", "implant", "implants"],
  graft: ["عضم", "عظم", "graft", "bone"],
  sinus: ["جيب", "سينس", "sinus", "lift"],
  extraction: ["خلع", "شيل", "extraction", "extract", "removal", "pull"],
  surgical: ["جراحي", "جراحه", "surgical", "surgery"],
  wisdom: ["عقل", "wisdom"],
  impacted: ["مدفون", "مدفونه", "impacted"],
  cleaning: ["تنضيف", "تنظيف", "جير", "رواسب", "scaling", "cleaning", "clean", "prophylaxis", "prophy"],
  polishing: ["تلميع", "polish", "polishing"],
  whitening: ["تبييض", "تبيض", "تفتيح", "whitening", "bleaching", "bleach"],
  ortho: ["تقويم", "ortho", "orthodontic", "orthodontics", "braces", "aligner", "aligners"],
  retainer: ["مثبت", "retainer"],
  denture: ["طقم", "اطقم", "denture", "dentures", "prosthesis"],
  partial: ["متحرك", "متحركه", "جزئي", "partial", "removable"],
  complete: ["كامل", "complete", "full"],
  flexible: ["مرن", "مرنه", "flexible", "valplast"],
  post: ["دعامه", "دعامات", "فايبر", "فيبر", "post", "core", "fiber", "fibre"],
  xray: ["اشعه", "اكسراي", "xray", "x-ray", "radiograph", "periapical"],
  panorama: ["بانوراما", "panoramic", "pano", "opg"],
  ct: ["مقطعيه", "cbct", "ct"],
  consultation: ["كشف", "استشاره", "consultation", "consult", "exam", "examination", "checkup", "check"],
  gum: ["لثه", "gum", "gums", "gingival", "periodontal", "perio"],
  kids: ["اطفال", "طفل", "عيال", "pediatric", "paediatric", "child", "children", "kids", "pedo", "milk"],
  fluoride: ["فلورايد", "فلوريد", "fluoride", "varnish"],
  sealant: ["سيلانت", "شقوق", "sealant", "sealants", "fissure"],
  cyst: ["كيس", "cyst"],
  splint: ["جبيره", "splint", "nightguard", "guard"],
  recement: ["لصق", "لاصق", "تثبيت", "recement", "cement", "cementation"],
  first: ["اولي", "اول", "first"],
  session: ["جلسه", "جلسات", "session", "sessions", "visit"],
};

/** Ideas that make it a DIFFERENT treatment when only one side has them (a child's filling ≠ a filling). */
const DECIDING = new Set(["rootcanal", "crown", "extraction", "implant", "veneer", "whitening", "ortho", "denture", "bridge", "xray", "panorama", "cleaning", "filling", "consultation", "kids"]);

/** Ideas that make a treatment a special case of a plainer one. */
const PARTICULAR = new Set(["kids", "surgical", "impacted", "temporary", "retreatment", "first"]);

const WORD_IDEA = new Map<string, string>();
for (const [idea, ws] of Object.entries(IDEAS)) for (const w of ws) WORD_IDEA.set(foldWord(w), idea);

/** Words that say where, how many or which tooth: they never decide the treatment. */
const FILLER = new Set([
  "the", "a", "an", "of", "on", "for", "and", "with", "to", "in", "per", "price", "cost", "how", "much",
  "tooth", "teeth", "unit", "number", "no", "one", "treatment", "treatments", "procedure",
  "علاج", "تركيب", "عمل", "سنه", "سن", "سنان", "ضرس", "ضروس", "اسنان", "علي", "على", "في", "من", "رقم", "و", "ل", "لل", "بكام", "سعر", "اسعار", "كام", "عملت", "عملتله", "عملتلها", "واحد", "واحده", "للسنه", "للضرس", "الواحده",
]);

function foldWord(w: string): string {
  let x = foldName(w).replace(/ظ/g, "ض").replace(/ذ/g, "د");
  const al = x.match(/^(?:وال|بال|فال|كال|لل|ال)(.{2,})$/);
  if (al) x = al[1];
  return x;
}

function wordsOf(name: string): string[] {
  return foldName(String(name || ""))
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[\d.,،;:()\-_/+"'«»*|]+/g, " ")
    .replace(/root canal/g, "rootcanal")
    .split(" ")
    .filter(Boolean)
    .map(foldWord)
    .filter((w) => w.length > 1 && !FILLER.has(w));
}

/** Closeness of two spellings of one word: same, one inside the other, or one letter off. */
function wordsClose(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) >= 4 && (a.includes(b) || b.includes(a))) return true;
  if (Math.min(a.length, b.length) >= 4 && editDistance(a, b) <= 1) return true;
  if (Math.min(a.length, b.length) >= 6 && editDistance(a, b) <= 2) return true;
  return false;
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}

/** A word's idea: by the table, or by a close spelling of a table word («كومبزيت»). */
function ideaOf(w: string): string | null {
  const hit = WORD_IDEA.get(w);
  if (hit) return hit;
  if (w.length < 4) return null;
  for (const [k, idea] of WORD_IDEA) if (k.length >= 4 && wordsClose(w, k)) return idea;
  return null;
}

type Parsed = { words: string[]; ideas: Set<string>; loose: string[] };
function parse(name: string): Parsed {
  const words = wordsOf(name);
  const ideas = new Set<string>();
  const loose: string[] = [];
  for (const w of words) {
    const idea = ideaOf(w);
    if (idea) ideas.add(idea);
    else loose.push(w);
  }
  return { words, ideas, loose };
}

/** 0..1: how sure we are that `said` names `row`'s treatment. */
function score(said: Parsed, row: Parsed): number {
  if (said.words.length === 0 || row.words.length === 0) return 0;
  // Ideas: what both name, against all either names.
  const shared = [...said.ideas].filter((i) => row.ideas.has(i)).length;
  const ideasAll = new Set([...said.ideas, ...row.ideas]).size;
  // A deciding idea on one side only (said "crown", row is an implant) rules the row out,
  // unless the row has none of its own deciding ideas to disagree with ("VIP package").
  const saidDeciding = [...said.ideas].filter((i) => DECIDING.has(i));
  const rowDeciding = [...row.ideas].filter((i) => DECIDING.has(i));
  if (saidDeciding.length > 0 && rowDeciding.length > 0 && !saidDeciding.some((i) => row.ideas.has(i))) return 0;
  // Leftover words (brand names, "VIP", numbers spelled out): close spellings count.
  let looseHits = 0;
  for (const w of said.loose) if (row.loose.some((v) => wordsClose(w, v)) || row.words.some((v) => wordsClose(w, v))) looseHits += 1;
  const looseAll = said.loose.length + row.loose.length;
  const units = ideasAll + looseAll;
  if (units === 0) return 0;
  const raw = (2 * shared + 2 * looseHits) / (ideasAll + shared + looseAll + looseHits || 1);
  // Everything the person said is on the row: a strong match even when the row says more.
  const allSaid = said.ideas.size + said.loose.length > 0 && [...said.ideas].every((i) => row.ideas.has(i)) && looseHits === said.loose.length;
  // A row missing a deciding idea the person said is a weak match at best.
  const missingDeciding = saidDeciding.some((i) => !row.ideas.has(i));
  let s = allSaid ? Math.max(raw, 0.7 + 0.3 * raw) : raw;
  if (missingDeciding) s *= 0.5;
  // The row is a more particular treatment than the one asked about (a child's filling, a root-canal filling).
  if (saidDeciding.length > 0 && rowDeciding.some((i) => !said.ideas.has(i))) s *= 0.85;
  // …or a special case of it the person did not say (a child's, a surgical, a temporary one).
  if ([...row.ideas].some((i) => PARTICULAR.has(i) && !said.ideas.has(i))) s *= 0.85;
  return Math.min(1, s);
}

export type RankedTreatment<T extends Row = Row> = { row: T; score: number };

/**
 * The price-list rows that best fit what was said, best first, at most `limit`. `said` may hold
 * several spellings separated by | («تلبيس زركون|zirconia crown»); each row keeps its best score.
 */
export function rankTreatments<T extends Row>(rows: readonly T[], said: string, limit = 5, floor = 0.34): RankedTreatment<T>[] {
  const spellings = String(said || "").split("|").map((s) => s.trim()).filter(Boolean).slice(0, 4).map(parse);
  if (spellings.length === 0) return [];
  const out: RankedTreatment<T>[] = [];
  for (const row of rows) {
    const names = [row.name, row.nameAr].filter((n): n is string => typeof n === "string" && n.trim() !== "").map(parse);
    let best = 0;
    for (const s of spellings) for (const n of names) best = Math.max(best, score(s, n));
    if (best >= floor) out.push({ row, score: Math.round(best * 100) / 100 });
  }
  // Ties: the shorter name is the plainer treatment («حشو كومبوزيت» before «حشو كومبوزيت اطفال»).
  const len = (r: Row) => wordsOf(String(r.nameAr || r.name || "")).length;
  return out.sort((a, b) => b.score - a.score || len(a.row) - len(b.row)).slice(0, limit);
}

/** The top row alone when it is clearly the one meant; otherwise null (show the list instead). */
export function clearWinner<T extends Row>(ranked: readonly RankedTreatment<T>[]): T | null {
  const [top, next] = ranked;
  if (!top || top.score < 0.6) return null;
  if (next && top.score - next.score < 0.15) return null;
  return top.row;
}
