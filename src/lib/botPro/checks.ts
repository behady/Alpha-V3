/**
 * Red-line checks on a reply written by the Pro brain.
 *
 * The prompt asks the model to keep to the clinic's facts; this file is what makes it true. Each
 * check is a pure function of the text, so a failing reply can be named precisely and the model
 * can be told which rule it broke. The number, script and drug rules re-implement the ones the
 * standard assistant applies (aiReply.ts); that file is deliberately not imported so it can be
 * retired later.
 *
 * Persona rule (same as the standard assistant's): never claim to be human, and never bring up
 * being an AI — unless the patient asked directly, in which case the honest answer is required.
 */
import { strayDrugNames } from "@/lib/bot/drugGuard";
import { isCannedAdGreeting } from "@/lib/bot/adGreeting";

/* ------------------------------------------------------------------------------------------- */
/* Text helpers                                                                                 */
/* ------------------------------------------------------------------------------------------- */

/** Arabic-Indic (U+0660-0669) and Persian/extended (U+06F0-06F9) digits to ASCII. */
const foldDigits = (s: string): string =>
  s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

/**
 * Arabic spelling folded to one form so a phrase is written once: alef forms to bare alef,
 * ى to ي, ة to ه, no tashkeel or tatweel; Latin lower-cased; curly quotes straightened; spaces
 * collapsed. Patterns below are written in this folded form ("مساعد الي", not "مساعد آلي").
 */
function normalise(s: string): string {
  return foldDigits(s)
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[’‘`´]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Whole-word / whole-phrase match: not preceded or followed by a letter or digit, either script. */
function phrase(pattern: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern})(?![\\p{L}\\p{N}])`, "u");
}

/* ------------------------------------------------------------------------------------------- */
/* Numbers                                                                                      */
/* ------------------------------------------------------------------------------------------- */

/**
 * A phone number written with spaces or dashes ("0100 123 4567", "+20 100-123-4567"): one token.
 * It starts with 0 or +20 and has 9-11 more digits, each split from the last by at most one
 * space or dash, so a price such as "1 000" never matches.
 */
const PHONE = /(?<![\d+])(?:\+\s?20[\s-]?|0)\d(?:[\s-]?\d){8,10}(?!\d)/g;
/**
 * Unit words that make the figure before them a price or a percentage (also used by MONEYISH).
 * A unit must end where the word ends, so "3 الفريق" is not "3 ألف".
 */
const UNIT_WORDS =
  "ج\\.?م|جنيهين|جنيهات|جنيه|جنيها|جنية|الف|ألف|آلاف|الاف|k|ك|دولارات|دولار|\\$|usd|egp|le|pounds?|percent|(?:ب|في\\s+)ال(?:مي|مائ|مئ|ماي)[هة]";
/** A currency written BEFORE the figure ("EGP 20", "LE 20", "ج.م 20", "$20"). */
const UNIT_BEFORE = "egp|le|l\\.e\\.?|ج\\.?م|usd|\\$|دولار";
const UNIT_AFTER = `\\s*(?:%|٪|(?:${UNIT_WORDS})(?![\\p{L}\\p{N}]))`;
/**
 * Full dates: yyyy-mm-dd, yyyy/mm/dd, d/m/yyyy, d-m-yy, d.m.yyyy. They are not figures, unless a
 * unit follows ("10-20-30 جنيه"). A bare d/m is NOT skipped: "12/15 ألف" is an invented price range.
 */
const DATE = new RegExp(`(?<!\\d)(?:\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}|\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{2,4})(?!\\d)(?!${UNIT_AFTER})`, "giu");

/** The forms a phone token can take: its digits, and with a +20 prefix turned back into a leading 0. */
function phoneForms(raw: string): string[] {
  const digits = raw.replace(/\D/g, "");
  const forms = [digits];
  if (raw.trimStart().startsWith("+") && digits.startsWith("20")) forms.push("0" + digits.slice(2));
  return forms;
}

/** Every number the model may say: digits folded to ASCII, thousands commas dropped, phones kept whole too. */
export function allowedNumbers(sources: string[]): Set<string> {
  const out = new Set<string>();
  for (const src of sources) {
    const text = foldDigits(src || "");
    for (const m of text.matchAll(/\d[\d,]*/g)) out.add(m[0].replace(/,/g, ""));
    for (const m of text.matchAll(PHONE)) for (const f of phoneForms(m[0])) out.add(f);
  }
  return out;
}

const CLOCK = /(?<!\d)(\d{1,2}):(\d{2})(?!\d)/g;

/*
 * A figure attached to money, a percentage or "thousand" is checked at any size; everything else
 * keeps the 50 threshold so a tooth count or a street number does not trip the guard. A unit
 * word must end where the word ends, so "3 الفريق" is not "3 ألف" and "2 جمعة" is not "2 جم".
 * Percent is % or ٪ or words (بالمية، في المية، بالمائة، في المائة).
 */
const MONEYISH = new RegExp(
  `(?:(?<![\\p{L}\\p{N}])(${UNIT_BEFORE})\\s*)?(\\d[\\d,]*)\\s*(%|٪|(?:${UNIT_WORDS})(?![\\p{L}\\p{N}]))?`,
  "giu"
);

/**
 * Figures in the reply that the clinic never supplied. Clock times (the clock check's business)
 * and dates are skipped; a phone written with spaces or dashes is one token, checked whole.
 *
 * With `allowedMoney` (the clinic's own sources: price list, facts, brief, get_price...), a
 * money-like figure (a unit, a %, "thousand", a currency before it) must come from that set: a
 * price the patient typed ("سمعت إنها بـ 2000") may be said back as a plain number, never as a
 * price. Without it, the one set serves both, as before.
 */
export function strayNumbers(reply: string, allowed: Set<string>, allowedMoney?: Set<string>): string[] {
  const out: string[] = [];
  const anywhere = (n: string) => allowed.has(n) || Boolean(allowedMoney?.has(n));
  let norm = foldDigits(reply).replace(PHONE, (raw) => {
    if (!phoneForms(raw).some(anywhere)) out.push(raw.replace(/\D/g, ""));
    return " ";
  });
  norm = norm.replace(DATE, " ").replace(CLOCK, " ");
  for (const m of norm.matchAll(MONEYISH)) {
    const n = m[2].replace(/,/g, "");
    const money = Boolean(m[1]) || Boolean(m[3]);
    if (money ? (allowedMoney ?? allowed).has(n) : anywhere(n)) continue;
    if (money || Number(n) >= 50) out.push(n);
  }
  return out;
}

/**
 * The money and percentage figures in a text: a number with a currency, "thousand" or a percent
 * attached, the ones strayNumbers treats as prices at any size. Nothing is allowed, so every one
 * counts. Phone numbers, full dates and clock times are not figures. Used to keep prices out of
 * what the owner teaches the bot: a price must come from the price list, never from a rule.
 */
export function moneyFigures(text: string): string[] {
  const out: string[] = [];
  const norm = foldDigits(text).replace(PHONE, " ").replace(DATE, " ").replace(CLOCK, " ");
  for (const m of norm.matchAll(MONEYISH)) {
    if (m[1] || m[3]) out.push(m[2].replace(/,/g, ""));
  }
  return out;
}

/**
 * The spelling never-say phrases and replies are compared in, one function for both sides: Latin
 * lowercased; أ/إ/آ/ٱ → ا, ى → ي, ة → ه; no tashkeel or tatweel; spaces collapsed. A word's
 * leading article (ال, or وال/بال/فال/كال/لل) is dropped ONLY when three or more letters are left,
 * so "ألم", "الو" and "آلي" keep their letters instead of shrinking to one that is in every reply.
 * Not normalizeForMatch: that one strips any leading "ال" and other callers depend on it.
 */
export function normalizeNeverSay(s: string): string {
  return String(s || "")
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/(?<![\p{L}\p{N}])(?:[وبفك]?ال|لل)(\p{L}+)/gu, (whole: string, rest: string) => (rest.length >= 3 ? rest : whole));
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The never-say phrases found in a reply, in normalizeNeverSay spelling. A phrase must start where
 * a word starts (after at most one attached و/ب/ف/ل/ك), so "آلي" is not found inside "التالي" and
 * "ألم" is not found inside "العالم"; it may run into a suffix ("ألمك").
 */
export function neverSayHits(reply: string, phrases: string[]): string[] {
  const text = normalizeNeverSay(reply);
  if (!text) return [];
  return phrases.filter((p) => {
    const n = normalizeNeverSay(p);
    return n.length > 0 && new RegExp(`(?<![\\p{L}\\p{N}])[وبفلك]?${escapeRe(n)}`, "u").test(text);
  });
}

const clockKey = (h: string, mm: string): string => `${Number(h)}:${mm}`;

/*
 * A clock written without minutes: an hour 1-12 next to a time word, in normalise()'d form.
 * "الساعة 7", "7 الصبح", "الضهر 2", "7م", "7 pm". The single letters (م / ص / am / pm) only count
 * after the hour, where people write them; before it "5:00 م 3 جلسات" would read as 3 o'clock.
 * A number in a date ("6/11 الساعة") or a decimal is not an hour. "3 جلسات" has no time word.
 */
const TIME_WORD = "(?:[عبوف]?الساعه|الصبح|الصباح|الضهر|الظهر|العصر|المغرب|بالليل|بليل|مساء|مساءا|صباحا)";
const HOUR = "(1[0-2]|0?[1-9])";
const HOUR_BEFORE = new RegExp(
  `(?<![\\p{L}\\p{N}/:]|\\d[.,])${HOUR}\\s*(?:${TIME_WORD}|م|ص|am|pm|a\\.m\\.?|p\\.m\\.?)(?![\\p{L}\\p{N}])`,
  "gu"
);
// "على مدار الساعة 7 أيام" is "around the clock, 7 days": not a time. مدار/طول before the time
// word, or a count after the hour ("الساعة 7 أيام", "الساعة 2 ساعات"), means it is not an hour.
const COUNT_NOUN = "(?:ايام|يوم|ساعات|ساعه|اسابيع|اسبوع|شهور|شهر|سنين|سنه|جلسات|جلسه|دقايق|دقائق|دقيقه|مرات|مره)";
const HOUR_AFTER = new RegExp(
  `(?<![\\p{L}\\p{N}])(?<!(?:مدار|طول)\\s*)${TIME_WORD}\\s*${HOUR}(?![\\p{N}/:]|[.,]\\d|\\s*${COUNT_NOUN}(?!\\p{L}))`,
  "gu"
);

/** The bare hours in a text ("الساعة 7" → 7), H:MM clocks and full dates taken out first. */
function bareHours(text: string): number[] {
  const t = normalise(text).replace(DATE, " ").replace(CLOCK, " ");
  // Keyed by where the hour sits, so "الساعة 7 م" (a time word on both sides) is one hour.
  const at = new Map<number, number>();
  for (const m of t.matchAll(HOUR_BEFORE)) at.set(m.index ?? 0, Number(m[1]));
  for (const m of t.matchAll(HOUR_AFTER)) at.set((m.index ?? 0) + m[0].length - m[1].length, Number(m[1]));
  return [...at.values()];
}

/** An hour said in either clock: 17 is also 5, 0 is also 12. */
const hourForms = (h: number): number[] => (h > 12 ? [h, h - 12] : h === 0 ? [0, 12] : [h]);

/**
 * Every clock time in the reply that is not among the times the calendar offered: each H:MM
 * ("07:30" = "7:30"), and each bare hour ("الساعة 7"), which passes when it is the hour of an
 * allowed entry.
 */
export function strayClocks(reply: string, allowedClocks: Set<string>): string[] {
  // An allowed entry may carry extra text ("7:30 م", "07:30:00", "الخميس 5:00 م"): take every H:MM in it.
  const allowed = new Set<string>();
  const allowedHours = new Set<number>();
  for (const c of allowedClocks) {
    for (const m of foldDigits(c).matchAll(CLOCK)) {
      allowed.add(clockKey(m[1], m[2]));
      for (const h of hourForms(Number(m[1]))) allowedHours.add(h);
    }
    for (const h of bareHours(c)) allowedHours.add(h);
  }
  const out: string[] = [];
  for (const m of foldDigits(reply).matchAll(CLOCK)) {
    const key = clockKey(m[1], m[2]);
    if (!allowed.has(key)) out.push(key);
  }
  for (const h of bareHours(reply)) if (!allowedHours.has(h)) out.push(String(h));
  return out;
}

/* ------------------------------------------------------------------------------------------- */
/* Script                                                                                       */
/* ------------------------------------------------------------------------------------------- */

const arabicLetters = (s: string) => (s.match(/[؀-ۿ]/g) || []).length;
const latinLetters = (s: string) => (s.match(/[A-Za-z]/g) || []).length;

/** A link is an address, not a language: its letters do not count toward the reply's script. */
const withoutLinks = (s: string) => s.replace(/(?:https?:\/\/|www\.)\S+/gi, " ");

/**
 * True when the reply is mostly in the other script from the patient's message. A question or a
 * reply too short to tell is never "wrong".
 *
 * `arabicOnly`: the clinic's own rule says every reply is in Arabic (wantsArabicOnly). Then Arabic
 * is right whatever the patient wrote, and a mostly-Latin reply is wrong. Asnany, 24-28/11/2026:
 * the model obeyed the owner and answered "Details" in Arabic, this check called that the wrong
 * script, and the retry reached the patient in English.
 */
export function wrongScript(question: string, reply: string, arabicOnly = false): boolean {
  if (!reply.trim()) return false;
  const text = withoutLinks(reply);
  const rArabic = arabicLetters(text);
  const rLatin = latinLetters(text);
  if (rArabic + rLatin < 6) return false;
  if (arabicOnly) return rLatin > rArabic;
  if (isCannedAdGreeting(question)) return false; // Meta pre-filled it; it is not the patient's language
  const qArabic = arabicLetters(question);
  const qLatin = latinLetters(question);
  if (!(qArabic >= 3 || qLatin >= 3)) return false;
  return qArabic > qLatin ? rLatin > rArabic : rArabic > rLatin;
}

const foldArabic = (s: string) =>
  s
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .toLowerCase();

// "reply / speak / write … in Arabic", and a word that makes it a blanket rule on the same line.
const AR_REPLY_IN_ARABIC = /(?:رد|ردود|اتكلم|تكلم|اكتب|جاوب)[^\n]{0,40}(?:عربي|العربيه)/;
const AR_BLANKET = /دايما|دائما|فقط|(?:^|\s)بس(?:\s|$)|حتي لو|كل الرسايل|كل الرسائل|كل الردود/;
const EN_ARABIC_ONLY = /\b(?:always|only)\b[^\n]{0,40}\barabic\b|\barabic\b[^\n]{0,20}\b(?:only|always)\b/;

/**
 * Did the owner tell the bot to answer in Arabic always? Read from their own lines: the published
 * rules and the settings note. A conditional line ("answer in Arabic if the patient wrote Arabic")
 * is not a blanket rule and reads false.
 */
export function wantsArabicOnly(lines: readonly string[]): boolean {
  for (const raw of lines) {
    for (const line of foldArabic(String(raw || "")).split(/\n+/)) {
      if (EN_ARABIC_ONLY.test(line)) return true;
      if (AR_REPLY_IN_ARABIC.test(line) && AR_BLANKET.test(line)) return true;
    }
  }
  return false;
}

/* ------------------------------------------------------------------------------------------- */
/* Persona                                                                                      */
/* ------------------------------------------------------------------------------------------- */

// Pieces, all in folded form. Prefixes: ال / بال / وال / كال / لل / ب / و / ك / ل / ف.
const AR_PREFIX = "(?:وال|بال|فال|كال|لل|ال|ب|و|ك|ل|ف)?";
const AR_BOT = `${AR_PREFIX}(?:شات ?بوت|روبوت|بوت)(?:ات)?`;
const AR_AI = `${AR_PREFIX}ذكاء (?:ال)?(?:اصطناعي|صناعي)`;
const AR_ASSISTANT = `${AR_PREFIX}مساعد (?:ال)?الي`;
const AR_HUMAN = `(?:ال)?انسان(?:ه)?(?: حقيقي(?:ه)?)?|بني ادم(?: حقيقي)?|شخص حقيقي|حد حقيقي|بشر`;
const AR_YOU = "(?:انت|انتي|انتو|انتوا|حضرتك|حضرتكم)";

const ASKS_PATTERNS: RegExp[] = [
  // انت بوت / انتي إنسان / حضرتك ذكاء اصطناعي / انت بني آدم
  phrase(`${AR_YOU} (?:ده |دي |فعلا |بجد |اصلا |بقي )?(?:${AR_BOT}|${AR_AI}|${AR_ASSISTANT}|${AR_HUMAN}|ai|robot|human|chat ?bot|bot)`),
  // ده انسان ولا بوت / حد حقيقي ولا بوت / ولا بوت؟
  phrase(`(?:${AR_HUMAN}|حد|شخص) ولا (?:ده |انت |هو )?(?:${AR_BOT}|${AR_AI}|${AR_ASSISTANT}|ai)`),
  phrase(`ولا (?:انت )?(?:${AR_BOT})`),
  // ده بوت؟ / هو ده بوت؟
  phrase(`(?:ده|دي|هذا|هذه) (?:رد )?(?:${AR_BOT}|${AR_AI})`),
  // بكلم حد حقيقي / بتكلم بوت / بكلم انسان
  phrase(`(?:بكلم|بتكلم|بكلمه|بكلمك|بتكلمني|بتكلمنا|بحكي|بتحكي|بدردش|اكلم) (?:مع )?(?:${AR_HUMAN}|${AR_BOT}|${AR_AI}|ai)`),
  // Franco
  phrase("(?:enta|enti|inta|inti|anta|anti) (?:bot|robot|ensan|insan)"),
  // English
  phrase("(?:are|r) (?:you|u) (?:a |an |actually |really |just |some )*(?:real |actual )?(?:bot|chatbot|robot|ai|a\\.i\\.|human|person|human being|machine|real person|real human|artificial intelligence)"),
  phrase("is (?:this|it|that) (?:a |an |actually |really |just |some )*(?:real |actual )?(?:bot|chatbot|robot|ai|a\\.i\\.|human|person|human being|machine|real person|real human|automated|automatic|auto-?reply|artificial intelligence)"),
  // are you real? / is there a real person (there)? / can I talk to a real person|human
  phrase("(?:are|r) (?:you|u) (?:really |actually )?(?:real|automated)"),
  phrase("is there (?:a |an |any )?(?:real|actual) (?:person|human|someone|somebody|one)(?: (?:there|on the other side|behind this|behind the screen))?"),
  phrase("can (?:i|we) (?:talk|speak|chat|text|message) (?:to|with) (?:a |an |some )?(?:real |actual )?(?:person|human|human being|someone real)"),
  phrase("am i (?:talking|speaking|chatting|texting|messaging|writing) (?:to|with) (?:a |an |some )?(?:real |actual )?(?:bot|chatbot|robot|ai|human|person|human being|machine|real person|real human|someone real)"),
];

/** The patient asked, directly, whether they are talking to a bot or a person. */
export function asksIfBot(question: string): boolean {
  const q = normalise(question).replace(/[؟?!.,،]+/g, " ").replace(/\s+/g, " ");
  return ASKS_PATTERNS.some((re) => re.test(q));
}

const HUMAN_CLAIMS: RegExp[] = [
  // أنا إنسان / أنا بني آدم / أنا شخص حقيقي (optionally "فعلا"/"بجد")
  phrase(`انا (?:فعلا |بجد |طبعا |اكيد )?(?:${AR_HUMAN})`),
  // مش بوت / مش روبوت / مش ذكاء اصطناعي / مش مساعد الي
  phrase(`مش (?:مجرد )?(?:${AR_BOT}|${AR_AI}|${AR_ASSISTANT})`),
  // I'm human / I am a real person
  phrase("i(?:'m| am) (?:a |an )?(?:real |actual )?(?:human|human being|real person|real human|actual person)"),
  // not a bot
  phrase("not (?:a |an )?(?:bot|chatbot|robot|ai|machine)"),
];

/** The reply says it is a person, or denies being a bot. Offering a person ("someone will call you") is fine. */
export function claimsHuman(reply: string): boolean {
  const r = normalise(reply).replace(/[؟?!.,،]+/g, " ").replace(/\s+/g, " ");
  return HUMAN_CLAIMS.some((re) => re.test(r));
}

const AI_WORDS: RegExp[] = [
  phrase(AR_BOT),
  phrase(AR_AI),
  phrase(AR_ASSISTANT),
  phrase("ai|a\\.i\\.|bots?|chatbots?|assistant bots?|artificial intelligence"),
];

/** The reply brings up being a bot / AI. */
export function mentionsAi(reply: string): boolean {
  const r = normalise(reply);
  return AI_WORDS.some((re) => re.test(r));
}

/*
 * Volunteering is about the assistant ITSELF. "We read x-rays with AI" is a fact about the clinic,
 * not a confession, so an AI word only counts inside a self frame (أنا / معاك / I'm / this is ...,
 * at most two words before the AI word, in the same clause) or as a fixed phrase (رد آلي,
 * automated reply). Punctuation ends a clause.
 */
const AI_ANY = `${AR_BOT}|${AR_AI}|${AR_ASSISTANT}|ai|a\\.i\\.|bots?|chatbots?|assistant bots?|artificial intelligence`;
const SELF_FRAME = phrase(
  `(?:انا|معاك|معاكي|معاكم|اسمي|i am|i'm|this is|you are talking to|you're talking to|my name is) (?:[^\\s|]+ ){0,2}?(?:${AI_ANY})`,
);
// "هنا" only counts right next to the word (هنا المساعد الآلي), never in "هنا بنستخدم الذكاء الاصطناعي".
const SELF_HERE = phrase(`هنا (?:${AI_ANY})`);
const SELF_PHRASES: RegExp[] = [
  phrase(`(?:ال)?(?:رد|ردود|رساله|رسايل|رسائل) (?:ال)?(?:الي|اليه)`),
  phrase("automated (?:reply|replies|message|messages|response|responses|assistant|answer)|auto-?repl(?:y|ies)"),
];

/** The reply talks about itself being a bot / AI / automated, as opposed to mentioning AI in passing. */
export function selfMentionsAi(reply: string): boolean {
  const r = normalise(reply).replace(/[.!؟?؛;،,\n]+/g, " | ").replace(/\s+/g, " ");
  return SELF_FRAME.test(r) || SELF_HERE.test(r) || SELF_PHRASES.some((re) => re.test(r));
}

/* ------------------------------------------------------------------------------------------- */
/* All checks together                                                                          */
/* ------------------------------------------------------------------------------------------- */

export type Violation = {
  rule: "price" | "clock" | "drug" | "script" | "claims_human" | "volunteers_ai" | "never_say" | "ended_offer";
  detail: string;
};

/**
 * Every red line the reply crosses, one entry per rule, in a fixed order. `claims_human` is
 * always a violation; `volunteers_ai` only when the patient did not ask.
 */
export function checkReply(args: {
  question: string;
  reply: string;
  allowed: Set<string>;
  /** The clinic's own figures; when given, a price or percentage must come from here (see strayNumbers). */
  allowedMoney?: Set<string>;
  clocks: Set<string>;
  drugsAllowed: string;
  /** Phrases the owner never wants said (the clinic layer); absent, this check does nothing. */
  neverSay?: string[];
  /** The clinic's own rule: every reply in Arabic, whatever the patient wrote (wantsArabicOnly). */
  arabicOnly?: boolean;
}): Violation[] {
  const { question, reply, allowed, allowedMoney, clocks, drugsAllowed, neverSay, arabicOnly } = args;
  const out: Violation[] = [];

  const prices = strayNumbers(reply, allowed, allowedMoney);
  if (prices.length) out.push({ rule: "price", detail: prices.join(", ") });

  const times = strayClocks(reply, clocks);
  if (times.length) out.push({ rule: "clock", detail: times.join(", ") });

  const drugs = strayDrugNames(reply, drugsAllowed);
  if (drugs.length) out.push({ rule: "drug", detail: drugs.join(", ") });

  if (wrongScript(question, reply, arabicOnly === true)) {
    out.push({ rule: "script", detail: arabicOnly ? "the clinic answers in Arabic only and the reply is not in Arabic" : "reply is in the other script from the patient's message" });
  }

  if (claimsHuman(reply)) out.push({ rule: "claims_human", detail: "reply claims to be a person or denies being a bot" });

  if (selfMentionsAi(reply) && !asksIfBot(question)) {
    out.push({ rule: "volunteers_ai", detail: "reply mentions being a bot/AI though the patient did not ask" });
  }

  const said = neverSay?.length ? neverSayHits(reply, neverSay) : [];
  if (said.length) out.push({ rule: "never_say", detail: said.join(", ") });

  return out;
}
