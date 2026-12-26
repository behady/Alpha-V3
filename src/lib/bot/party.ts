/**
 * One chat, several people.
 *
 * Asnany, 24/12/2026: a family booked three visits from one phone. The names came two to a
 * message, then two messages two seconds apart, then under the hour ("الساعة 8 / name"). The bot
 * asked for the name twice, lost one person altogether and wrote two visits on the wrong file,
 * because every step of a booking knew exactly one person: whoever owns the phone.
 *
 * This file is the reading part, kept pure so it is tested without a phone or a calendar: which
 * names a message holds, which of them the model may be believed about, which file on the number
 * is whose, and which times sit one after the other. respond.ts does the writing.
 *
 * The rule under all of it: a booking for two or more is never written until the patient has read
 * the names with their times and agreed. A name read wrong is then a sentence they correct, not a
 * visit on the calendar.
 */
import { guessGender } from "@/lib/arabicNames";
import { nameFromReply } from "./nameGuard";

/** More people than this in one go is the desk's to arrange (a school, a company). */
export const MAX_PARTY = 5;

/** One person and the time they are getting: `date|time|doctor`, as every slot key in the bot. */
export type GroupVisit = { name: string; key: string; /** Said to be another person, though the name could be the sender's own ("محمد" booking for his friend محمد سمير). */ other?: boolean };

/** What the model says a booking is for. The time is only there when that person asked for their own. */
export type PartyPerson = { name: string; slot?: string };

/** One spelling of a name for comparing: marks, alef and final ya/ta forms vary by keyboard. */
export function foldName(name: string): string {
  return String(name || "")
    .replace(/[ً-ْـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/['’.-]/g, "")
    // "عبد الله" and "عبدالله" are one name.
    .replace(/(^|\s)(و?[لب]?)عبد\s+ال/g, "$1$2عبدال")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * The same person written shorter or longer: "زياد" and "زياد محمد علي". Word for word from the
 * front, so "احمد محمد" and "احمد حسن" stay two people.
 */
export function samePerson(a: string, b: string): boolean {
  const x = foldName(a).split(" ").filter(Boolean);
  const y = foldName(b).split(" ").filter(Boolean);
  if (!x.length || !y.length) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.every((w, i) => long[i] === w);
}

/** "مدام منى", "د/ محمد", "Dr. Samer": the title in front, never the name ("سيد" is a name). */
const TITLES = new Set(
  ["د", "دكتور", "دكتوره", "الدكتور", "الدكتوره", "م", "مهندس", "مهندسه", "ا", "استاذ", "استاذه", "الاستاذ", "الاستاذه", "مدام", "انسه", "الانسه", "حاج", "حاجه", "الحاج", "الحاجه", "mr", "mrs", "ms", "miss", "dr", "eng", "prof"].map(foldName)
);
/** The words of a name on file, folded, without titles or marks. */
function fileWords(name: string): string[] {
  const words = foldName(String(name || "").replace(/[/.\\,،()]+/g, " ")).split(" ").filter(Boolean);
  while (words.length > 1 && TITLES.has(words[0])) words.shift();
  // "ساره" and "سارا" are one spelling of one name.
  return words.map((w) => (w.length > 2 ? w.replace(/ه$/, "ا") : w));
}

/** What each Arabic letter may be in Latin. Long vowels must be there; short ones may be. */
const LATIN: Record<string, string> = {
  ب: "b+", ت: "t+", ث: "(?:th|s|t)", ج: "(?:g+|j)", ح: "h+", خ: "kh", د: "d+", ذ: "(?:z|th|dh)", ر: "r+", ز: "z+", س: "s+", ش: "(?:sh|ch)", ص: "s+", ض: "d+",
  ط: "t+", ظ: "(?:z|th)", ع: "[aeo]?", غ: "(?:gh|g)", ف: "(?:f+|ph)", ق: "(?:q|k|c)", ك: "(?:k+|c)", ل: "l+", م: "m+", ن: "n+", ه: "h+", ء: "", ئ: "", ؤ: "",
  و: "(?:ou|oo|o|u|w+|v)", ي: "(?:ee|ei|ie|ia|ya|ai|ay|i|y)", ا: "a+",
};
/** Names whose last letter is ى, read "a": منى is Mona, while علي is Aly. Folded, the two look alike. */
const ENDS_IN_A = new Set(["مني", "هدي", "نهي", "ليلي", "سلمي", "ندي", "جني", "لبني", "يمني", "سهي", "نجوي", "سلوي", "رضوي", "بشري", "ذكري", "مصطفي", "يحيي", "موسي", "عيسي"]);
/**
 * "Samer" and "سامر": one name in two scripts. The vowels are compared as well as the consonants,
 * because brothers are told apart by nothing else: Mohamed is محمد and not محمود, Samer not سمير.
 * In doubt it is NOT the same person. A second file is tidied up in a minute; a visit on a
 * brother's file is not noticed until he is in the chair.
 */
function sameAcross(latin: string, arabicWord: string): boolean {
  const l = latin.toLowerCase().replace(/[^a-z]/g, "");
  const bare = arabicWord.replace(/^ال(?=.{3})/, "");
  const a = ENDS_IN_A.has(bare) ? bare.replace(/ي$/, "ا") : bare;
  if (a === "عمرو") return /^amro?u?$/.test(l);
  const letters = [...a];
  let re = "^(?:el|al)?";
  letters.forEach((c, i) => {
    const last = i === letters.length - 1;
    if (LATIN[c] === undefined) re += "(?!)";
    else if (i === 0 && c === "ا") re += letters[1] === "ي" || letters[1] === "و" ? "" : "[aeiou]";
    else if (last && c === "ا") re += "a+h?";
    else re += LATIN[c];
    // A short vowel is one of a, e, o, u and never doubled; "i" is how a long ي is usually typed.
    if (!last && !"اوي".includes(c) && !"اوي".includes(letters[i + 1])) re += "[aeou]?";
  });
  return new RegExp(re + "$").test(l);
}

/**
 * A name against a patient file: the same, shorter or longer, or with a middle name left out
 * ("زياد توفيق" is the file "زياد محمد توفيق"). The first names must agree and the rest keep
 * their order. Looser than samePerson on purpose, and only for files: two people named in one
 * message are never merged by it.
 */
export function fitsFile(a: string, b: string): boolean {
  const arabic = (s: string) => /[\u0600-\u06FF]/.test(s);
  // "محمد السيد" and "محمد سيد", "ابو زيد" and "ابوزيد": one family name, typed two ways.
  const family = (words: string[]) =>
    words.join(" ").replace(/(^|\s)ابو\s+(?=\S)/g, "$1ابو").split(" ").map((w, i) => (i > 0 && w.length >= 5 ? w.replace(/^ال/, "") : w));
  const x = family(fileWords(a));
  const y = family(fileWords(b));
  const same = (p: string, q: string) => (arabic(p) === arabic(q) ? p === q : arabic(p) ? sameAcross(q, p) : sameAcross(p, q));
  if (!x.length || !y.length || !same(x[0], y[0])) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  let at = 0;
  for (const w of long) if (at < short.length && same(short[at], w)) at += 1;
  return at === short.length;
}

/** The names once each, in order, the fuller spelling kept. The caller checks MAX_PARTY. */
export function uniqueNames(names: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of names) {
    const name = String(raw || "").replace(/\s+/g, " ").trim();
    if (!name) continue;
    const at = out.findIndex((n) => samePerson(n, name));
    if (at < 0) out.push(name);
    else if (name.length > out[at].length) out[at] = name;
  }
  return out;
}

/**
 * Egyptian men's first names, for one question only: is the "و" glued to this word an "and"?
 * "محمد وعلي" is two people, "محمد وهدان" is one. (Women's names are arabicNames' own list.)
 */
const MALE_FIRST = new Set(
  [
    "محمد", "احمد", "محمود", "مصطفى", "علي", "عمر", "عمرو", "يوسف", "ياسين", "ياسر", "حسن", "حسين", "ابراهيم", "اسماعيل",
    "خالد", "طارق", "كريم", "اسلام", "ايمن", "اشرف", "عادل", "سامي", "سامح", "سعيد", "سيد", "شريف", "هاني", "هشام", "هيثم",
    "مروان", "مازن", "مالك", "ماجد", "مجدي", "معاذ", "مؤمن", "مهند", "نادر", "نبيل", "ناصر", "رامي", "رامز", "رضا", "زياد",
    "زين", "سليم", "سيف", "ادهم", "ادم", "انس", "اياد", "باسم", "بلال", "تامر", "جمال", "حازم", "حاتم", "حمزه", "حمدي",
    "عبدالله", "عبدالرحمن", "عثمان", "عصام", "علاء", "عماد", "فادي", "فارس", "فهد", "كمال", "محسن", "منير", "موسى", "عيسى",
    "يحيى", "يونس", "اسامه", "بدر", "جورج", "مينا", "بيتر", "مايكل", "كيرلس", "ابانوب", "توفيق", "رامى", "صلاح", "عبده", "فؤاد",
    "ايهاب", "حسام", "حماده", "شادي", "مراد", "صبري", "رجب", "رمضان", "شعبان", "فتحي", "فوزي", "لطفي", "مدحت", "ممدوح", "منصور", "ناجي",
    "جابر", "جلال", "حامد", "حسني", "خليل", "رأفت", "رشاد", "زكريا", "زكي", "سامر", "سالم", "سمير", "شهاب", "شوقي", "صابر", "طه", "ضياء",
    "عاطف", "عامر", "عزت", "فاروق", "فايز", "فريد", "فكري", "ماهر", "محروس", "مصعب", "معتز", "منتصر", "يسري", "يزن", "ريان", "سليمان",
    "سعد", "رائد", "داود", "جرجس", "مرقس", "بيشوي", "مارك", "نعيم", "لؤي", "رؤوف", "عبدالعزيز", "خليفه",
  ].map(foldName)
);
/** Names that begin with the letter, and would read as "and" plus another name. */
const STARTS_WITH_WAW = new Set(["وهبه", "وهبي", "وهدان", "وليد", "وائل", "وسام", "وسيم", "وفاء", "ولاء", "وعد", "ورده", "ورد", "وجدي", "وجيه", "وحيد", "وديع", "وصال", "وداد", "ونس", "ونيس", "وايل", "وئام", "وجدان", "وديد", "وديده", "وديعه", "وهيب", "وهيبه", "وحيده", "وجيهه", "وصفي", "وصفيه", "وضاح", "وفيق", "وفيقه", "وافي", "واصف", "وليم", "ويليام", "ويصا", "وسن", "وتين", "ورود", "وردة", "وسيله", "وسيمه", "وقاص", "وليده", "وليام", "وجنات", "وديان", "وسميه", "ويلسون", "واعي", "وداعه", "وضحى"].map(foldName));

export function isFirstName(word: string): boolean {
  const w = foldName(word);
  if (w.length < 2) return false;
  if (/^عبدال./.test(w)) return true;
  // Only names on the lists count; guessGender also guesses from an ending, which is too loose here.
  return MALE_FIRST.has(w) || STARTS_WITH_WAW.has(w) || (guessGender(w) === "female" && !/[هء]$/.test(w)) || ["فاطمه", "ساره", "هبه", "نوره", "مروه", "اميره", "خديجه", "عائشه", "حبيبه", "ايه", "اسماء", "شيماء", "دعاء", "هناء", "الاء", "اسراء", "هاله", "غاده", "سميره", "صفاء", "رحمه", "نجلاء", "امينه", "ناديه", "ساميه", "منيره", "صفيه", "زهره", "رقيه", "علياء", "لمياء", "شهيره", "عزيزه"].includes(w);
}

/** "مراتي منى": who they are to the sender, in front of the name or instead of it. */
const RELATION = new Set(
  [
    "مراتي", "زوجتي", "المدام", "جوزي", "زوجي", "ابني", "بنتي", "ولدي", "اخويا", "اخي", "اختي", "امي", "ماما", "والدتي", "ابويا", "بابا", "والدي",
    "حماتي", "حمايا", "زميلي", "زميلتي", "حفيدي", "حفيدتي", "طفلي", "طفلتي", "جارتي", "قريبي", "قريبتي", "بناتي",
    "صاحبي", "صاحبتي", "صديقي", "صديقتي", "خطيبتي", "خطيبي", "خالتي", "خالي", "عمتي", "عمي", "ولادي", "اولادي", "عيالي",
  ].map(foldName)
);

/** What is written beside a name without being one: the treatment, the place, the age. */
const NOT_PEOPLE = new Set(
  [
    "لوحدي", "اللي", "هكشف", "هحجز", "التليفون", "الموبايل", "الرقم",
    "عنواني", "العنوان", "رقمي", "تليفوني", "موبايلي", "نمرتي", "سني", "عمري",
    "تنظيف", "تنضيف", "تبييض", "تلميع", "حشو", "حشوه", "خلع", "تقويم", "زرع", "زراعه", "تركيب", "تركيبه", "تركيبات", "طربوش", "عصب", "جير", "اسنان", "سنان",
    "ضرس", "ضروس", "سنه", "فينير", "ابتسامه", "اشعه", "استشاره", "متابعه", "الم", "وجع", "مدينه", "شارع", "فرع", "عمره", "عمرها", "سنها", "محافظه",
    "الصبح", "العصر", "المغرب", "العشا", "الضهر", "مساء", "صباحا", "السبت", "الاحد", "الاتنين", "الاثنين", "التلات", "الثلاثاء", "الاربع", "الاربعاء", "الخميس", "الجمعه",
    "اتنين", "تلاته", "شخصين", "فردين", "افراد", "اشخاص", "الاسماء", "الاسامي", "موعد", "موعدين", "ميعادين", "مواعيد", "الساعه",
    // Courtesies and answers about time, which the shape of a name lets through.
    "شاء", "ربنا", "يخليك", "يخليكي", "جدا", "ضروري", "يناسبني", "مناسب", "فندم", "يوم", "الجاي", "الجايه", "بكره", "النهارده", "tomorrow", "today", "works", "please",
    "cleaning", "whitening", "filling", "braces", "implant", "checkup", "appointment", "appointments",
  ].map(foldName)
);
const holdsNotPeople = (part: string): boolean => foldName(part.replace(/[^\p{L}\p{M}\s]+/gu, " ")).split(" ").some((w) => NOT_PEOPLE.has(w));

/** "الاسم/ سارة محمد", "مدام/ منى", "حاضر": written before a name, on a line or side of its own. */
const LABELS = new Set(["الاسم", "اسم", "الاسم بالكامل", "الاسم كامل", "اسم المريض", "اسم المريضه", "الاسم الكامل", "name", "full name", "حاضر", "اتفضل", "اتفضلي", "تمام", "ماشي", "اوك", "اوكي", "ok", "okay"].map(foldName));
const isLabel = (part: string): boolean => {
  const f = foldName(part.replace(/[^\p{L}\p{M}\s]+/gu, " "));
  return LABELS.has(f) || (Boolean(f) && f.split(" ").every((w) => TITLES.has(w)));
};
/**
 * "خليها الساعة 5", "الميعاد مش مناسب": a request about the time, sent beside the name. The name must
 * not be taken and the rest dropped: the visit would be written at the hour they just refused.
 */
const asksForTime = (part: string): boolean =>
  /(?<![\p{L}])و?(?:الساعه|ساعه|يوم|السبت|الاحد|الحد|الاتنين|الاثنين|التلات|الثلاثاء|الاربع|الاربعاء|الخميس|الجمعه|بكره|بكرا|النهارده|انهارده|الصبح|العصر|المغرب|العشا|الضهر|بليل|مساء|صباحا|الميعاد|ميعاد|موعد|الموعد|مواعيد|مناسب|مناسبه|يناسبني|خلي|خليه|خليها|خليهم|خلينا|خليني|خليك|خليكي|خلوه|خلوها|خلوهم|عايز|عايزه|عاوز|عاوزه|محتاج|محتاجه|غير|بدل|مش|بس|ينفع|ممكن|tomorrow|today|instead|change|not|but)(?![\p{L}])/u.test(foldName(part.replace(/[^\p{L}\p{M}\s]+/gu, " ")));

/** "مراتي منى احمد" → "منى احمد"; "مراتي" alone → "". */
/** "بنت اختي", "ابن عمي", "واحد صاحبي": a relation in two words. */
const KIN_OF = new Set(["بنت", "ابن", "بنات", "ولاد", "مرات", "جوز", "واحد", "واحده"]);
/** "وابني", "لابني", "ولابني" as well as "ابني". */
const bareForms = (word: string): string[] => [/^/, /^و/, /^و?ل(?=.{2})/].map((lead) => foldName(word).replace(lead, ""));
const isRelation = (word: string): boolean => bareForms(word).some((w) => RELATION.has(w));
/** Names that begin with ل themselves: "لمى" is not "for مى". */
const STARTS_WITH_LAM = new Set(["لمي", "لميس", "لميا", "لمياء", "لمار", "لبني", "لبيب", "لوي", "ليلي", "لجين", "لطفي", "لطيف", "لطيفه", "لينا", "ليان", "لارا", "لامار"].map(foldName));
/** "لنبيل": ل and a first name we know. */
const forWhom = (word: string): boolean => {
  const w = foldName(word);
  return /^ل\p{L}{3,}$/u.test(w) && !STARTS_WITH_LAM.has(w) && !isFirstName(w) && isFirstName(w.slice(1));
};
const NO_FATHER = new Set(["منى", "هدى", "سلمى", "ليلى", "مريم", "فاطمة", "سارة", "زينب", "نادية", "سعاد", "هبة", "مروة", "أميرة", "ياسمين", "شيماء", "أسماء", "دعاء", "هالة", "غادة", "سميرة", "عائشة", "خديجة", "آية", "إسراء", "ندى", "يمنى", "بسمة", "رانيا", "داليا", "دينا", "نجلاء", "سماح", "حبيبة"].map(foldName));
function withoutRelation(part: string): string {
  const words = part.trim().split(/\s+/);
  if (words.length > 1 && bareForms(words[0]).some((w) => KIN_OF.has(w)) && RELATION.has(foldName(words[1]))) words.shift();
  // "لابني آدم" answers "for whom?" as naturally as "ابني آدم" does.
  while (words.length && isRelation(words[0])) words.shift();
  // So do "لمنى" and "باسم منى كمال". باسم is a man's name too, and what follows it is then his
  // father's: only a name no father has says it means "under the name".
  if (words.length > 1 && foldName(words[0]) === "باسم" && NO_FATHER.has(foldName(words[1]))) words.shift();
  if (words.length && forWhom(words[0])) words[0] = words[0].replace(/^ل/u, "");
  return words.join(" ");
}

/** "زياد محمد وتوفيق محمد" → the two halves. Untouched when the و may belong to the name. */
function splitAnd(part: string): string[] {
  // "وعبد الله" is "and" plus one name of two words: held together while the words are read.
  const loose = part.replace(/(^|\s)(و?)عبد\s+ال/g, "$1$2عبد\u0001ال").split(/\s+(?:و|and|&|\+)\s+/iu);
  const out: string[] = [];
  for (const piece of loose) {
    const words = piece.trim().split(/\s+/).filter(Boolean);
    let run: string[] = [];
    words.forEach((word, i) => {
      const glued = i > 0 && /^و\S{2,}$/u.test(word) && !STARTS_WITH_WAW.has(foldName(word)) && (isFirstName(word.slice(1).replace("\u0001", " ")) || RELATION.has(foldName(word.slice(1))));
      if (glued) {
        out.push(run.join(" "));
        run = [word.slice(1)];
      } else run.push(word);
    });
    if (run.length) out.push(run.join(" "));
  }
  return out.map((o) => o.replace(/\u0001/g, " ")).filter(Boolean);
}

/** What stands between two names: a new line, a comma, a list mark. */
const BETWEEN = /[\n\r،,؛;/|•]+/u;
/** "1- زياد", "٢. توفيق", "- منى": the mark in front, never part of the name. */
const LIST_MARK = /^\s*(?:[\d٠-٩]{1,2}\s*[-–—.)ـ:]\s*|[-–—*•]\s*)/u;

/**
 * Every name in an answer to "what are the names?", in the order written.
 *
 * All or nothing past the first oddity: when a part is neither a name nor an empty courtesy
 * (a number, "شكرا"), the message is talk and [] is returned, so the caller treats it exactly as
 * it always treated a sentence at the name step. One name returns one name.
 *
 * `several` = the names of several people were asked for. Without it one person is answering, and
 * what they add on a second line is their town or their job far more often than a relative: only a
 * full name that begins like one, or carries the first one's family name, is another person.
 */
export function namesFromReply(text: string, several = true): string[] {
  const raw = String(text || "");
  const read = nameFromReply(raw.replace(/\s+/g, " "));
  // One word alone is taken as it always was; "حشو عصب" and "مدينة نصر" are nobody.
  const whole = read && !(/\s/.test(read) && NOT_PEOPLE.has(foldName(read).split(" ")[0])) ? read : null;
  const written = raw
    .split(BETWEEN)
    .flatMap((p) => splitAnd(p.replace(LIST_MARK, "")))
    .map((p) => p.trim())
    .filter(Boolean);
  if (written.length < 2) {
    const bare = withoutRelation(raw.replace(/\s+/g, " "));
    if (bare === raw.replace(/\s+/g, " ").trim()) return whole ? [whole] : [];
    // "ابني" alone: no name yet.
    const theirs = bare && !holdsNotPeople(bare) ? nameFromReply(bare) : null;
    return theirs ? [theirs] : [];
  }
  const parts = written.filter((p) => !isLabel(p));
  // The caller hears "no name", and the model reads the whole message with the time that is held.
  if (parts.some(asksForTime)) return [];
  if (parts.length < 2) {
    const one = parts.length && !holdsNotPeople(parts[0]) ? nameFromReply(withoutRelation(parts[0])) : null;
    return one ? [one] : [];
  }
  if (!several) {
    // "سارة" then "محمد علي": one name over two lines, unless a full name came first.
    const opening = nameFromReply(parts[0]);
    const second = nameFromReply(parts[1]);
    const joined = opening && second && !/\s/.test(opening) && !holdsNotPeople(parts[0]) && !holdsNotPeople(parts[1])
      ? // "سارة" and then "سارة محمد": the second is the whole of it.
        foldName(second).split(" ")[0] === foldName(opening) ? second : nameFromReply(`${opening} ${second}`)
      : null;
    if (joined) parts.splice(0, 2, joined);
    if (parts.length < 2) return joined ? [joined] : [];
  }
  if (!several) {
    const first = holdsNotPeople(parts[0]) ? null : nameFromReply(withoutRelation(parts[0]));
    const rest = parts.slice(1);
    if (!first) return whole ? [whole] : [];
    const family = new Set(foldName(first).split(" ").slice(1));
    const people = rest
      .filter((p) => !holdsNotPeople(p))
      .map((p) => nameFromReply(withoutRelation(p)))
      .filter((n): n is string => {
        const words = foldName(n ?? "").split(" ").filter(Boolean);
        return words.length > 1 && (isFirstName(words[0]) || words.slice(1).some((w) => family.has(w)));
      })
      // The same name again, longer or in the other alphabet, is the same person.
      .filter((n) => !fitsFile(first, n));
    if (people.length) return uniqueNames([first, ...people]);
    // "محمد" then "احمد": the two halves of one name, as it was always read.
    if (!/\s/.test(first)) return whole ? [whole] : [];
    const aside = (p: string) => holdsNotPeople(p) || nameFromReply(p) !== null || /^[+\d٠-٩\s-]{7,}$/.test(p) || /شكر/.test(p);
    return rest.every(aside) ? [first] : whole ? [whole] : [];
  }
  const names: string[] = [];
  for (const part of parts) {
    // The treatment or the town on a line of its own is beside the names, not one of them.
    if (holdsNotPeople(part)) continue;
    const bare = withoutRelation(part);
    // "زياد ومراتي": somebody is coming whose name was not said. Half a list books half a family.
    if (!bare) return [];
    // One word with "ال" that is no name we know ("القاهرة") is not enough to be a person.
    if (/^ال\S+$/u.test(bare) && !isFirstName(bare) && !["السيد", "الهام", "المعتز"].includes(foldName(bare))) return whole ? [whole] : [];
    const name = nameFromReply(bare);
    if (name) names.push(name);
    // A phone number or a thank-you beside the names is not a reason to lose them.
    else if (!/^[+\d٠-٩\s-]{7,}$/.test(part) && !/^(?:و?شكرا|و?شكراً|و?لكم الشكر|thanks|thank you)$/iu.test(part)) return whole ? [whole] : [];
  }
  return names.length ? uniqueNames(names) : whole ? [whole] : [];
}

/** Words that lead into a name inside a booking sentence: "باسم زياد", "الاسم توفيق". */
const NAMED_AS = /(?:باسم|بإسم|الاسم|اسمه|اسمها|الاسامي|الأسامي|الاسماء|الأسماء|under the name|name is)\s*:?\s*/iu;

/**
 * Parts of a booking message that LOOK like names, for asking the model about them.
 *
 * Never booked from directly: "تنضيف اسنان" on a line of its own passes every rule a name does.
 * The model skips optional fields about as often as it fills them, so when it books and names
 * nobody while the message holds something like a name, it is asked once more (aiReply and the
 * Pro loop). `known` are words that are not people here: the sender, services, dentists, branches.
 */
export function possibleNames(text: string, known: readonly string[] = []): string[] {
  const lines = String(text || "").split(BETWEEN).map((l) => l.replace(LIST_MARK, "").trim()).filter(Boolean);
  const out: string[] = [];
  for (const [i, line] of lines.entries()) {
    const after = line.split(NAMED_AS);
    if (after.length > 1) {
      out.push(...namesFromReply(after[after.length - 1]));
      continue;
    }
    // The first line of several is the request itself; a lone line without "باسم" is a sentence.
    if (lines.length < 2 && i === 0) {
      // ...except whom it is for, when we know the name: "احجز لنبيل عادل".
      for (const m of line.matchAll(/(?<![\p{L}])و?ل(\p{L}{3,})(?![\p{L}])/gu)) if (isFirstName(m[1])) out.push(m[1]);
      continue;
    }
    out.push(...namesFromReply(line));
  }
  const notPeople = known.map(foldName).filter((k) => k.length > 1);
  return uniqueNames(out.filter((n) => {
    if (holdsNotPeople(n)) return false;
    // One word is a name only when we know it as one: "الأول", "بكره" stand on a line of their own too.
    if (!/\s/.test(n) && !isFirstName(n)) return false;
    const f = foldName(n);
    return !notPeople.some((k) => k === f || ` ${k} `.includes(` ${f} `) || ` ${f} `.includes(` ${k} `));
  }));
}

/** "دكتور كريم" is who they want to see, not who is coming. */
const TITLE_BEFORE = "(?:د|دكتور|دكتوره|الدكتور|الدكتوره|dr|doctor)";

/**
 * The people the model says this booking is for, kept only when the patient wrote them.
 *
 * Every word of the name must stand in the patient's own messages, it must pass as a name, and it
 * must not be the dentist they asked for. A name the model made up, or took from our side of the
 * chat, opens a file for nobody. The names already on this number's files (`onFile`) are the
 * exception: "ليا ولمراتي" is answered with the names we hold. Accepts plain strings too: a model
 * asked for objects sends both.
 */
export function readPeople(value: unknown, patientSaid: readonly string[], doctors: readonly string[] = [], onFile: readonly string[] = []): PartyPerson[] {
  const list = Array.isArray(value) ? value : typeof value === "string" && value.trim() ? value.split(BETWEEN) : [];
  const said = ` ${foldName(patientSaid.join(" \n ").replace(/[^\p{L}\p{M}'’.\-\s]+/gu, " "))} `;
  const words = new Set(said.split(/\s+/).filter(Boolean));
  // The dentist they asked for, taken out: "دكتور محمد" must not hide "محمد سامي" two lines below.
  const withoutDentist = new Set(said.replace(new RegExp(`(?<![\\p{L}])${TITLE_BEFORE}\\s+\\S+`, "gu"), " ").split(/\s+/).filter(Boolean));
  const wrote = (w: string) => words.has(w) || words.has(`و${w}`) || words.has(`ل${w}`) || words.has(`ول${w}`);
  const out: PartyPerson[] = [];
  for (const item of list) {
    const o = (item && typeof item === "object" ? item : { name: item }) as { name?: unknown; slot?: unknown; slotKey?: unknown; slotId?: unknown };
    const name = nameFromReply(withoutRelation(String(o.name ?? "")));
    if (!name || holdsNotPeople(name)) continue;
    const folded = foldName(name);
    const known = onFile.some((f) => fitsFile(f, name));
    if (!known && !folded.split(" ").every(wrote)) continue;
    if (!known && !["", "و", "ل", "ول", "ب"].some((c) => withoutDentist.has(c + folded.split(" ")[0]))) continue;
    if (doctors.some((d) => foldName(d) === folded)) continue;
    if (out.some((p) => samePerson(p.name, name))) continue;
    const slot = String(o.slot ?? o.slotKey ?? o.slotId ?? "").trim();
    out.push({ name, ...(slot ? { slot } : {}) });
  }
  return out;
}

/**
 * Whose file is this name, among the files on the number? The same spelling first, then the one
 * file it is short for; two files it could equally be mean it is nobody's yet.
 */
export function fileForName<T extends { name: string }>(name: string, family: readonly T[]): T | null {
  const same = family.filter((f) => foldName(f.name) === foldName(name));
  if (same.length) return same[0];
  const near = family.filter((f) => fitsFile(f.name, name));
  return near.length === 1 ? near[0] : null;
}

/**
 * `count` free times in a row, the first being the one they chose, each starting when the one
 * before it is over. Later times first; when the day runs out, the nearest before. Null when the
 * chosen time is gone or the day has no room for everybody. Minutes of the day, sorted or not.
 */
export function backToBack(free: readonly number[], from: number, count: number, lengthMinutes: number): number[] | null {
  const need = Math.max(1, lengthMinutes);
  const all = [...new Set(free)].sort((a, b) => a - b);
  if (!all.includes(from) || count < 1) return null;
  const taken = [from];
  for (const m of all) if (taken.length < count && m >= Math.max(...taken) + need) taken.push(m);
  for (const m of [...all].reverse()) if (taken.length < count && m + need <= Math.min(...taken)) taken.push(m);
  return taken.length === count ? taken.sort((a, b) => a - b) : null;
}

const YES = new Set(
  ["تمام", "ماشي", "اوك", "اوكي", "ايوه", "ايوا", "اه", "نعم", "اكيد", "موافق", "موافقه", "مناسب", "مناسبين", "حلو", "اكد", "اكدهم", "اكدي", "احجز", "احجزي", "احجزهم", "احجزيهم", "ثبت", "ثبتهم", "ok", "okay", "yes", "yep", "sure", "confirm", "tamam", "tmam", "mashy", "aywa",
    "مظبوط", "مظبوطه", "بالظبط", "بالضبط", "مضبوط", "صح", "ياريت", "ريت", "كويس", "كويسه", "كويسين", "جميل", "ممتاز", "عظيم", "اشطا", "اشطه", "يلا", "موافقين", "اوكيه", "تمم", "احجزلنا", "احجزيلنا", "اكدلي", "اكديلي", "اكدلنا", "ااكد", "اتفقنا", "توكلنا", "الفل", "perfect", "great", "good", "correct"].map(foldName)
);
const YES_TOO = new Set(
  ["كده", "جدا", "اوي", "شكرا", "يا", "فندم", "الاتنين", "كلهم", "خلاص", "الله", "على", "بركه", "الحجز", "المواعيد", "لو", "سمحت", "سمحتي", "زي", "ان", "شاء", "باذن", "تسلم", "تسلمي", "تسلموا", "بالمواعيد", "كلنا", "please", "thanks", "thank", "you", "them", "it", "both", "all", "keda", "shokran"].map(foldName)
);

/**
 * A yes to the names and times just read out, and nothing else: "تمام", "ايوه اكد الحجز", "👍".
 * A number, a question, a "لأ" or any other word is not a yes; the model reads those.
 */
export function agreesToGroup(text: string): boolean {
  const raw = String(text || "").trim();
  if (/^(?:👍|👌|✅|🆗|\p{Emoji_Modifier}|️|\s)+$/u.test(raw)) return true;
  if (/[?؟\d٠-٩]/.test(raw)) return false;
  const words = foldName(raw.replace(/[^\p{L}\p{M}\s]+/gu, " ")).split(" ").filter(Boolean);
  if (!words.length || words.length > 6) return false;
  return words.some((w) => YES.has(w)) && words.every((w) => YES.has(w) || YES_TOO.has(w));
}

const NO = /(?<![\p{L}])(?:لا|لأ|مش|غير|بدل|لكن|بس|من غير|شيل|شيلي|الغي|الغاء|no|not|instead|only|except|without)(?![\p{L}])/u;

/** The patient is taking something back or narrowing it: "لا زياد بس", "من غير منى". */
export const takesBack = (text: string): boolean => NO.test(foldName(text));

/** "انا بس", "شخص واحد", "لا واحدة بس": one is coming, not the several just read out. */
export const justOne = (text: string): boolean =>
  /^(?:لا |لأ )?(?:(?:انا|احنا)(?: (?:شخص|فرد))? (?:واحد|واحده|بس|لوحدي)(?: بس| فقط)?|(?:شخص|فرد) واحد(?: بس| فقط)?|(?:واحد|واحده) (?:بس|فقط)|just me|only me|only one|one person)$/u.test(foldName(text.replace(/[^\p{L}\p{M}\s]+/gu, " ")));

/** A yes with more words around it: "ايوه الساعة 7 كويس". Used only when the offer itself is unchanged. */
export function leansYes(text: string): boolean {
  const t = foldName(text);
  if (/[?؟]/.test(t) || NO.test(t)) return false;
  return t.replace(/[^\p{L}\p{M}\s]+/gu, " ").split(/\s+/).some((w) => YES.has(w));
}

/** "احجزلي انا", "ليا انا بس": the booking is for whoever is writing, whatever was said before. */
export function onlyMe(text: string): boolean {
  const t = foldName(text);
  if (speaksOfSeveral(text) || selfToo(text)) return false;
  if (/(?<![\p{L}])(?:ليا انا|لي انا|لنفسي|انا بس|ليا بس|ميعاد ليا|الحجز ليا|احجز ليا|باسمي انا|احجزلي انا|انا اللي|for me|for myself|just me)(?![\p{L}])/u.test(t)) return true;
  if (/^\s*(?:ليا|لي|انا|me)\s*[.!]*\s*$/u.test(t)) return true;
  // "هي مش هتقدر تيجي، احجزلي بكره": the other one is out, and the writer is in.
  return /(?<![\p{L}])مش\s+(?:هتقدر|هيقدر|هتيجي|هييجي|هيجي|جايه|جاي|قادره|قادر)(?![\p{L}])/u.test(t) && /(?<![\p{L}])(?:احجزلي|احجزيلي|ليا)(?![\p{L}])/u.test(t);
}

/**
 * Who the booking is for after this message.
 *
 * The model repeats the whole list when it is asked to and forgets half of it when it is not, so
 * a shorter list only counts when the patient took something back; new names join the ones held.
 */
export function mergeParty(held: readonly string[], named: readonly string[], text: string): string[] {
  if (!named.length) return onlyMe(text) ? [] : [...held];
  if (!held.length || takesBack(text)) return uniqueNames(named);
  return uniqueNames([...held, ...named]);
}

/** The same people at the same times (the dentist of a slot may be left out by one side). */
export function sameGroup(a: readonly GroupVisit[], b: readonly GroupVisit[]): boolean {
  const slot = (v: GroupVisit) => v.key.split("|").slice(0, 2).join("|");
  return a.length === b.length && a.every((v, i) => slot(v) === slot(b[i]) && samePerson(v.name, b[i].name));
}

/** "لمراتي", "لابني", "لحد تاني", "for my son": the visit is somebody else's. */
export function forSomeoneElse(text: string): boolean {
  const t = foldName(text).replace(/[^\p{L}\p{M}\s]+/gu, " ");
  const words = t.split(/\s+/);
  return words.some((w) => w.startsWith("ل") && w.length > 3 && RELATION.has(w.slice(1))) || /(?<![\p{L}])(?:لحد تاني|لشخص تاني|for my (?:wife|husband|son|daughter|mother|mom|father|dad|brother|sister|friend|kids?|child|children|fiancee?)|for someone else)(?![\p{L}])/u.test(t);
}

/** "ليا", "لنفسي", "انا": the answer to "who is it for?" that is not a name. */
export const isSelfAnswer = (text: string): boolean =>
  justOne(text) ||
  /^(?:لا |لا لا )?(?:(?:انا )?لوحدي|(?:انا )?(?:اللي )?(?:هكشف|هحجز|هاجي|جاي|جايه)(?: لوحدي| بس)?)$/u.test(foldName(text.replace(/[^\p{L}\p{M}\s]+/gu, " "))) ||
  /^(?:(?:الحجز|الميعاد|ده|دي|هو|هي|لا|اه|ايوه) )*(?:ليا|لي|لنفسي|انا|باسمي|بتاعي|لحضرتي|me|myself|for me|for myself)(?: (?:انا|بس|شخصيا|نفسي|المريض|المريضه|صاحب الرقم|صاحبه الرقم|يا \S+|لو سمحت|طبعا))*$/u.test(foldName(text.replace(/[^\p{L}\p{M}\s]+/gu, " ")));

/** The words after "انا و" begin with somebody: "مراتي منى", "لابن اختي يوسف", "منى". */
function startsWithPerson(words: readonly string[], firsts: ReadonlySet<string> = new Set()): boolean {
  const known = (w: string) => RELATION.has(w) || TITLES.has(w) || isFirstName(w) || firsts.has(w) || w === "هو" || w === "هي";
  return [words[0] ?? "", (words[0] ?? "").replace(/^ل(?=.{2})/, "")].some((w) => known(w) || (KIN_OF.has(w) && RELATION.has(words[1] ?? "")));
}

/**
 * The answer to "send me the names". "انا ومنى احمد", "منى احمد وانا": the writer is one of them
 * (`with`), and the و is not part of anybody's name. "انا" on a line of its own beside a name is
 * `bare`: the writer too, or how they open their own name.
 */
/**
 * "ونبيل عادل": نبيل, joined on. In an answer that lists people a word that opens with و is "and",
 * unless the name itself does (وليد, وائل): an unknown name is not a reason to open a file for
 * "ونبيل". Asked for ONE name, the و is taken off only before somebody we know: "انا وهران سمير"
 * is one person giving a name. Null when there is nothing to take off.
 */
function withoutAnd(piece: string, several: boolean): string | null {
  const m = /^و(\s*)(\S.+)$/u.exec(piece.trim());
  if (!m) return null;
  if (m[1]) return m[2];
  const word = foldName(piece).split(" ")[0];
  // Nor what they did or who they are: "وصلت", "والله", "والدة سلمى", "ولي امرها", "واخد ميعاد".
  if ((word.length < 4 || !several) && !startsWithPerson(foldName(m[2]).split(" "))) return null;
  return STARTS_WITH_WAW.has(word) || /^و(?:صلت|الله|الد|لي$|اخد|اقف|اثق|حشت)/u.test(word) ? null : m[2];
}

export function nameAnswer(text: string, several = true): { names: string[]; self?: "with" | "bare" } {
  let self: "with" | "bare" | undefined;
  const kept: string[] = [];
  let changed = false;
  for (const piece of String(text || "").split(BETWEEN)) {
    let s = piece.replace(LIST_MARK, "").trim();
    if (!s) continue;
    if (/^و\s*\S/u.test(s) && isSelfAnswer(s.replace(/^و\s*/u, ""))) {
      self = "with";
      continue;
    }
    if (isSelfAnswer(s)) {
      self ??= "bare";
      continue;
    }
    const opens = /^(?:[اأإآ]نا|ليا|لي|لنفسي)\s+(و.+)$/u.exec(s);
    const joined = opens ? withoutAnd(opens[1], several) : null;
    if (joined) {
      self = "with";
      s = joined;
    }
    const closes = /^(.+?)\s+و\s*[اأإآ]نا$/u.exec(s);
    if (closes) {
      self = "with";
      s = closes[1];
    }
    // "ومها علي" on the next line: one more person, and the و is not hers.
    const more = withoutAnd(s, several);
    if (more && (kept.length || self || startsWithPerson(foldName(more).split(" ")))) {
      s = more;
      changed = true;
    }
    kept.push(s);
  }
  if (!self) return { names: namesFromReply(changed ? kept.join("\n") : text, several) };
  const names = kept.length ? namesFromReply(kept.join("\n"), several || self === "with") : [];
  // Something stands beside "انا" that was not understood: not an answer of "انا" alone.
  return self === "bare" && kept.length && !names.length ? { names } : { self, names };
}

/**
 * "ليا ولمراتي منى": the sender is one of them, though only the other was named. The و has to join a
 * person on: "انا والدته", "انا ولي امره" say who is writing, not who is coming. `names` = the people
 * the model read in this message: one of them close behind the و is joined on whatever they are called
 * ("انا وسكرتيرتي هدى").
 */
export const selfToo = (text: string, names: readonly string[] = []): boolean => {
  const t = foldName(text);
  const firsts = new Set(names.map((n) => foldName(n).split(" ")[0]));
  const joined = [...t.matchAll(/(?<![\p{L}])(?:انا|ليا|لي|me)\s+(?:(و|and)\s|و(\p{L}+(?:\s+\p{L}+){0,3}))/gu)].some((m) => {
    if (m[1]) return true;
    const words = m[2].split(/\s+/);
    // "انا وسام", "انا وليد": the و is the name's own.
    if (firsts.has(`و${words[0]}`) || STARTS_WITH_WAW.has(`و${words[0]}`)) return false;
    if (startsWithPerson(words, firsts)) return true;
    // Who is writing, or what they did: "والدة سلمى", "ولي امر سلمى", "واخد ميعاد", "وصلت مع سلمى".
    if (/^(?:الد|لي$|اثق|اخد|اقف|صلت|الله|حش)/u.test(words[0])) return false;
    const near = words.findIndex((w, i) => i > 0 && firsts.has(w));
    return near > 0 && !words.slice(0, near).some((w) => /^(?:و?احجز|عايز|عاوز|محتاج|مع$|عن$|في$|من$|ان$|انا$)/u.test(w));
  });
  // "احجزلي ولابني آدم" as well: a relative joined on to "book for me".
  return joined || [...t.matchAll(/(?<![\p{L}])و?(?:احجزلي|احجزيلي|احجز لي)\s+و(?:ل)?(\p{L}+)/gu)].some((m) => RELATION.has(m[1]));
};

/** "ابني احمد": the name is given as a relative's, whatever the sender is called. */
export function calledRelative(text: string, name: string): boolean {
  const words = foldName(text).replace(/[^\p{L}\p{M}\s]+/gu, " ").split(/\s+/);
  const first = foldName(name).split(" ")[0];
  return words.some((w, i) => w === first && i > 0 && (isRelation(words[i - 1]) || RELATION.has(words[i - 1].replace(/^و?ب/, ""))));
}

/**
 * Which of these files the message says the visit is FOR: "احجز لنبيل", "باسم نبيل", "ابني نبيل",
 * "نبيل عايز يكشف". The name standing anywhere else is not enough: "كشف على سناني" is not علي, and
 * "العنوان ايه" is not آية.
 */
export function bookedFor<T extends { patientName: string }>(text: string, files: readonly T[]): T[] {
  const words = withoutDentists(foldName(text).replace(/[^\p{L}\p{M}\s]+/gu, " ").trim()).split(/\s+/).filter(Boolean);
  const wants = /^(?:عايز|عايزه|عاوز|عاوزه|محتاج|محتاجه|هييجي|هيجي|هتيجي)$/u;
  const meant = files.filter((f) => {
    const first = foldName(f.patientName).split(" ")[0];
    if (!first) return false;
    return words.some((w, i) => {
      if ((w === `ل${first}` || w === `ول${first}`) && (w !== "لايه" || /ل(?:آي|اية)/u.test(text))) return true;
      if (w !== first && w !== `و${first}`) return false;
      const before = words[i - 1] ?? "";
      if (/^(?:باسم|ل|لل)$/u.test(before) || isRelation(before) || (/^(?:مدام|استاذ|استاذه)$/u.test(before) && first !== "ايه")) return true;
      return first !== "ايه" && before !== "انا" && before !== "اسمي" && wants.test(words[i + 1] ?? "");
    });
  });
  return meant.length > 1 ? visitsNamed(text, meant) : meant;
}

/** "لبنتي وابني", "لمراتي ولبنتي": two relatives, and neither name. */
export function severalRelatives(text: string): boolean {
  const words = foldName(text).replace(/[^\p{L}\p{M}\s]+/gu, " ").split(/\s+/);
  if (words.some((w) => /^و?ل(?:ولاد|اولاد|عيال|بنات)ي$/u.test(w))) return true;
  return forSomeoneElse(text) && words.some((w, i) => i > 0 && w.startsWith("و") && isRelation(w) && isRelation(words[i - 1]));
}

/**
 * "احجز لنبيل", "الحجز باسم نبيل": the message says who the visit is for. Only a first name we know
 * after ل, or whatever follows باسم; two loose words on a line ("مستني ردكم") name nobody.
 */
export function saysWhoFor(text: string, notThem: readonly string[]): boolean {
  const skip = new Set(notThem.flatMap((n) => foldName(n).split(" ")));
  const words = withoutDentists(foldName(text).replace(/[^\p{L}\p{M}\s]+/gu, " ").trim()).split(/\s+/);
  return words.some((w, i) => {
    const m = /^و?ل(\p{L}{3,})$/u.exec(w);
    if (m && w !== "لايه" && isFirstName(m[1]) && !skip.has(m[1])) return true;
    return i > 0 && words[i - 1] === "باسم" && isFirstName(w) && !skip.has(w);
  });
}

/** No ال: "الغي الميعاد ابني تعبان" is the writer's own visit, and the reason for it. */
const VISIT_OF = /^(?:و?ل?(?:ميعاد|معاد|موعد|حجز|كشف)|بتاع)$/u;
/** "الغي ميعاد ابني", "ابني تعبان، الغي ميعاده": a relative's visit, and no name. Never the writer's. */
export function relativesVisit(text: string): boolean {
  const words = foldName(text).replace(/[^\p{L}\p{M}\s]+/gu, " ").split(/\s+/);
  // "عندي حجز واحد" counts visits.
  const relation = (w: string) => RELATION.has(w) || (KIN_OF.has(w) && !/^واحده?$/u.test(w));
  if (words.some((w, i) => i > 0 && VISIT_OF.test(words[i - 1]) && relation(w))) return true;
  return words.some((w) => /^و?(?:ميعاد|معاد|موعد|حجز)(?:ه|ها|هم)$/u.test(w)) && words.some((w) => isRelation(w));
}

/** One more person besides the one already named: "وعايز احجز لابني كمان". */
export const oneMore = (text: string): boolean => /(?<![\p{L}])(?:و?كمان|و?برضو|و?برضه|also|too|as well|another)(?![\p{L}])/u.test(foldName(text));

/** The writer means themselves as the one to book: "احجزلي", "ليا". */
export const saysForMe = (text: string): boolean => /(?<![\p{L}])(?:و?احجزلي|و?احجزيلي|ليا|for me|book me)(?![\p{L}])/u.test(foldName(text));

/** "ميعادي", "حجزي": the writer's own visit. */
export const saysMine = (text: string): boolean =>
  /(?<![\p{L}])(?:و?ميعادي|و?معادي|و?موعدي|و?حجزي|بتاعي|my (?:appointment|booking|visit)|mine)(?![\p{L}])/u.test(foldName(text)) || /^\s*(?:انا|ليا|me)\s*[.!]*\s*$/u.test(foldName(text));

/** Is this message itself asking to cancel or move something? */
export const asksChange = (text: string): boolean =>
  !/[?؟]/.test(text) && /(?<![\p{L}])(?:الغ[يىه]\p{L}*|الغاء|كنسل\p{L}*|اغير|نغير|غير|اعدل|نعدل|عدل|تعديل|اجل|اأجل|نأجل|ناجل|تاجيل|انقل|cancel|reschedule|move|change)(?![\p{L}])/u.test(foldName(text));

/** "مع دكتور احمد", "د. احمد": the dentist, taken out. He may share a first name with their son. */
function withoutDentists(folded: string, doctors: readonly string[] = []): string {
  const theirs = new Set(doctors.flatMap((d) => foldName(d).split(" ")));
  const words = folded.split(/\s+/);
  const title = new RegExp(`^(?:و|ب|ل|لل|ولل)?${TITLE_BEFORE}$`, "u");
  const out: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    if (!title.test(words[i])) {
      out.push(words[i]);
      continue;
    }
    out.push("دكتور");
    i += 1;
    while (i + 1 < words.length && theirs.has(words[i + 1])) i += 1;
  }
  return out.join(" ");
}

/** "الميعاد على يوم الاحد", "الغيه على طول": the preposition, which folded is spelled like the name علي. */
const withoutOn = (folded: string): string =>
  folded
    .replace(/(?<![\p{L}])علي(?=\s*(?:[\d٠-٩]|(?:يوم|بكره|بكرا|النهارده|بعد|الساعه|ساعه|طول|فكره|الاسبوع|اسبوع|الشهر|شهر|اول|اخر|السبت|الاحد|الحد|الاتنين|الاثنين|التلات|الثلاثاء|الاربع|الاربعاء|الخميس|الجمعه|الصبح|العصر|المغرب|العشا|الضهر|بليل|واحده|اتنين|تلاته|اربعه|خمسه|سته|سبعه|تمانيه|تسعه|عشره)(?![\p{L}])))/gu, " ")
    .replace(/((?<![\p{L}])و?ال(?:ميعاد|معاد|موعد|حجز|كشف))\s+(?:علي|هنا|ايه)(?![\p{L}])/gu, "$1");

/** "نبيل بس", "بقولك نبيل لو سمحت", right under "تقصد ميعاد مين؟": the name, without what is said around it. */
export const bareAnswer = (text: string): string =>
  foldName(text.replace(/[^\p{L}\p{M}\s]+/gu, " ")).replace(/(?<![\p{L}])(?:لا|بس|فقط|بقولك|بقولكم|قلتلك|قولتلك|قلت|يا فندم|لو سمحت|لو سمحتي|من فضلك|طبعا)(?![\p{L}])/gu, " ").replace(/\s+/g, " ").trim();

/** What may stand before the owner of a visit: "ميعاد نبيل", "الغي نبيل", "اقصد نبيل". */
const OWNER_AFTER = /^(?:و?(?:ال|ل|لل)?(?:ميعاد|معاد|موعد|حجز|كشف|زياره)|و?الغ[يىه]\p{L}*|و?الغاء|و?كنسل\p{L}*|ا?غير|نغير|تغيير|اعدل|نعدل|عدل|تعديل|اجل|ناجل|تاجيل|انقل|بتاع|بتاعه|باسم|اسم|اقصد|قصدي|هو|هي|خلاص|معلش|لا|اه|ايوه|cancel|move|reschedule|change|for|of)$/u;
/** Is the name at this word the one the message is about, or only mentioned ("مع منى", "نفس يوم منى")? */
function ownsIt(words: readonly string[], at: number): boolean {
  let i = at - 1;
  while (i >= 0 && (TITLES.has(words[i]) || RELATION.has(words[i]))) i -= 1;
  // Opening the message, the name owns the visit only when nothing else is said of them than that
  // they are not coming, or to cancel: "منى هتيجي، الغي التاني" is the other person's.
  if (i < 0) {
    const after = words.slice(at + 1);
    const next = after.findIndex((w) => /^(?:مش|و?الغ[يىه]\p{L}*|و?كنسل\p{L}*|عايز|عايزه|عاوز|عاوزه|مش)$/u.test(w));
    return (next === -1 ? after.length : next) <= 2;
  }
  if (!OWNER_AFTER.test(words[i])) return false;
  // "لنفس ميعاد منى", "بعد ميعاد منى": hers is the measure, not the one to move.
  return i === 0 || !/^(?:ل|ب|و)?(?:نفس|زي|بعد|قبل|جنب|مع|عشان|علشان|same|with|after|before)$/u.test(words[i - 1]);
}

export type FamilyMember = { id: string; name: string; sender: boolean };
/**
 * Whose visit does "الغي ..." mean? Cancelling the wrong person's is the worst thing this chat can
 * do, so there are three answers and only one of them acts: the people it clearly means; "unclear"
 * when somebody is named beside "خلي", "بس", "مش" or "ميعادي" ("الغي ميعادي وخلي ميعاد نبيل"),
 * and the patient is asked; null when it points at nobody.
 */
export function whoseChange(text: string, family: readonly FamilyMember[], doctors: readonly string[] = []): FamilyMember[] | "unclear" | null {
  const t = withoutDentists(withoutOn(foldName(text)).replace(/[^\p{L}\p{M}\s]+/gu, " ").replace(/\s+/g, " ").trim(), doctors);
  const named = visitsNamed(t, family.map((f) => ({ ...f, patientName: f.name })));
  const first = named.length === 1 ? fileWords(named[0].name)[0] : "";
  // "منى احمد مش هتيجي" is a cancellation of hers; "انا مش جاي، نبيل بس" is not one of his.
  const rest = t
    .replace(/(?<![\p{L}])انا (?:عايز|عايزه|عاوز|عاوزه|محتاج|محتاجه|حابب|حابه|كنت)(?![\p{L}])/gu, " ")
    .replace(new RegExp(`(${first || "(?!)"}(?: \\S+){0,2}) مش (?:هتقدر|هيقدر|هتعرف|هيعرف|هتيجي|هييجي|هيجي|جايه|جاي|قادره|قادر)(?![\\p{L}])`, "u"), "$1");
  const keeps =
    /(?<![\p{L}])(?:و?(?:خلي|خليه|خليها|خليهم|خلينا|خليني|خليك|خليكي|خلوه|خلوها|خلوهم)|و?سيب\p{L}*|زي ما|و?(?:هتيجي|هييجي|هيجي|هنيجي|جايه|جاي|جايين|هتحضر|هيحضر)|في ميعاد(?:ها|ه|هم)|و?التاني|و?التانيه|و?الباقي|coming|other|و?مش|ماعدا|ما عدا|الا|بس|و?انا|لكن|keep|except|only|not|but)(?![\p{L}])/u.test(rest) ||
    /(?<![\p{L}])(?:الغ[يىه]\p{L}*|الغاء|كنسل\p{L}*)(?![\p{L}]).*(?<![\p{L}])غير(?![\p{L}])/u.test(rest);
  const mine = saysMine(text);
  if (!named.length) {
    if (/(?<![\p{L}])(?:كلهم|كلنا|الاتنين|المواعيد كلها|كل المواعيد|both|all of them)(?![\p{L}])/u.test(t)) return keeps ? "unclear" : [...family];
    // The writer may have no file here yet (a parent whose children were booked): then nobody is meant.
    return mine && family.some((f) => f.sender) ? family.filter((f) => f.sender) : null;
  }
  if (keeps || mine) return "unclear";
  // Named, but not as the owner of the visit: "اغير الميعاد عشان ابقى مع منى" is about the writer's.
  const words = t.split(" ");
  const owned = named.some((x) => words.some((w, i) => ["", "ل", "ب"].some((c) => w.startsWith(c) && sameWord(w.slice(c.length), fileWords(x.name)[0])) && ownsIt(words, i)));
  if (!owned) return "unclear";
  // Two names written, not two people one name could mean: "سامر ونبيل" against "احمد" twice.
  const firsts = new Set(named.map((x) => fileWords(x.name)[0]));
  if (named.length > 1 && firsts.size < named.length) return "unclear";
  // The best match hides a second person named more shortly: "سامر عادل ونبيل".
  const all = family.filter((f) => visitsNamed(t, [{ patientName: f.name }]).length && !named.some((x) => fileWords(x.name)[0] === fileWords(f.name)[0]));
  return family.filter((f) => named.some((x) => x.id === f.id) || all.includes(f));
}

/** One word of a message against one word of a name on file, in either alphabet. */
function sameWord(said: string, onFile: string): boolean {
  const w = said.length > 2 ? said.replace(/ه$/, "ا") : said;
  return w === onFile || (/^[a-z]/.test(onFile) && /^[ء-ي]/.test(w) && w.length > 2 && sameAcross(onFile, w)) || (/^[a-z]/.test(w) && /^[ء-ي]/.test(onFile) && w.length > 2 && sameAcross(w, onFile));
}

/**
 * Whose visit is this message about, among the family's visits? The ones whose first name it says,
 * and of those the best match ("منى احمد" is not "منى كمال"). Empty when it names nobody.
 */
export function visitsNamed<T extends { patientName: string }>(text: string, visits: readonly T[]): T[] {
  const words = withoutDentists(withoutOn(foldName(text)).replace(/[^\p{L}\p{M}\s]+/gu, " ").trim()).split(/\s+/).filter(Boolean);
  const has = (w: string) => ["", "و", "ل", "ب", "ول"].some((c) => words.some((x) => x.startsWith(c) && sameWord(x.slice(c.length), w)));
  const score = (v: T) => {
    const [first, ...rest] = fileWords(v.patientName);
    return first && has(first) ? 1 + rest.filter(has).length : 0;
  };
  const best = Math.max(0, ...visits.map(score));
  return best ? visits.filter((v) => score(v) === best) : [];
}

/** "لشخصين", "انا ومراتي", "3 افراد": the name question then asks for a name on each line. */
export function speaksOfSeveral(text: string): boolean {
  const t = foldName(String(text || ""));
  return (
    /(?<![\p{L}])(?:ل|ال)?(?:شخصين|فردين|اتنين افراد|اتنين اشخاص|احنا الاتنين|لينا كلنا|العيله كلها|for two|two people|both of us|three of us|two of us)(?![\p{L}])/u.test(t) ||
    /(?:[2-9٢-٩]|تلات|تلاته|اربع|اربعه|خمس|خمسه)\s*(?:افراد|اشخاص|انفار|people|persons)/u.test(t) ||
    /(?<![\p{L}])(?:انا|ليا|لي|me)\s+(?:و\s*(?:ل)?|and\s+(?:my\s+)?)(?:مراتي|زوجتي|جوزي|زوجي|ابني|بنتي|ولادي|عيالي|اولادي|اخويا|اختي|امي|ماما|والدتي|بابا|ابويا|والدي|صاحبي|صاحبتي|خطيبتي|خطيبي|wife|husband|son|daughter|kids|mother|father|brother|sister|friend)/u.test(t)
  );
}
