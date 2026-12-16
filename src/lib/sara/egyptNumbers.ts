/**
 * Prices as Egyptian dentists say them: «ألفين», «ألف وخمسمية», «تلتلاف», «ميتين», «ألفين ونص»,
 * «٢٠٠٠», "2k", "2.5k".
 *
 * Pure. The model passes the price words as they were said (`price_said`) and this turns them into
 * a number, so a spoken price never depends on the model doing Egyptian arithmetic. When the words
 * do not say one clear number (no number at all, or «2 ونص» with nothing saying thousands), the
 * answer is null and the summary asks: a wrong price saved quietly is worse than one question.
 */

/**
 * Letters as the readers here compare them, one output letter per input letter (so a position in
 * the result is a position in what was said): lower case, أ/إ/آ → ا, ة → ه, ى → ي, Arabic-Indic
 * digits → 0-9. Harakat and the tatweel are dropped; `at` maps each kept letter back.
 */
export function foldKeepingPlaces(raw: string): { text: string; at: number[] } {
  let text = "";
  const at: number[] = [];
  const s = String(raw || "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    // Harakat carry no meaning here; a tatweel («الـ6») only joins letters, so it splits words.
    if (/[ً-ْٰ]/.test(ch)) continue;
    let c = ch === "ـ" ? " " : ch.toLowerCase();
    if (c.length !== 1) c = ch;
    if (/[أإآٱ]/.test(c)) c = "ا";
    else if (c === "ة") c = "ه";
    else if (c === "ى" || c === "ئ") c = "ي";
    else if (c === "ؤ") c = "و";
    else if (c === "٫") c = ".";
    else if (c === "٬") c = ",";
    else {
      const d = "٠١٢٣٤٥٦٧٨٩".indexOf(c);
      const e = "۰۱۲۳۴۵۶۷۸۹".indexOf(c);
      if (d >= 0) c = String(d);
      else if (e >= 0) c = String(e);
    }
    text += c;
    at.push(i);
  }
  return { text, at };
}

const MONTHS =
  "يناير|فبراير|مارس|ابريل|مايو|يونيو|يوليو|اغسطس|سبتمبر|اكتوبر|نوفمبر|ديسمبر|" +
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";

/**
 * Phone numbers, dates and times blanked out (same length, spaces), so their digits are never read
 * as a tooth or a price: «01012345678», "+20 10 1234 5678", «2026-12-16», «16/12/2026», «16 ديسمبر»,
 * «يوم 16», «الساعة 11», "10:30". A bare «16/12» stays: «16/26» is how some write two teeth.
 * Takes text already folded by foldKeepingPlaces.
 */
export function blankDatesAndPhones(folded: string): string {
  const blank = (m: string) => " ".repeat(m.length);
  return folded
    .replace(/(?:\+|00)\d(?:[\s-]?\d){8,}/g, blank)
    .replace(/(?<!\d)0\d(?:[\s-]?\d){7,}/g, blank)
    .replace(/\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/g, blank)
    .replace(/\d{1,2}[-/.]\d{1,2}[-/.]\d{4}/g, blank)
    .replace(/\d{1,2}:\d{2}/g, blank)
    .replace(new RegExp(`\\d{1,2}\\s*(?:${MONTHS})(?![a-z])`, "g"), blank)
    .replace(new RegExp(`(?<![a-z])(?:${MONTHS})\\.?\\s*\\d{1,2}(?!\\d)`, "g"), blank)
    .replace(/(?:يوم|اليوم|تاريخ|بتاريخ|الساعه|ساعه|شهر|الشهر)\s*\d+/g, blank);
}

/** 1-90 as said (Egyptian and written forms). «ست» alone is a number only in a price. */
const SMALL: Record<string, number> = {
  واحد: 1, اتنين: 2, اثنين: 2, تلاته: 3, ثلاثه: 3, تلات: 3, ثلاث: 3, اربعه: 4, اربع: 4, خمسه: 5, خمس: 5,
  سته: 6, ست: 6, سبعه: 7, سبع: 7, تمانيه: 8, ثمانيه: 8, تمنيه: 8, تمان: 8, ثمان: 8, تسعه: 9, تسع: 9,
  عشره: 10, عشر: 10, حداشر: 11, اتناشر: 12, تلتاشر: 13, اربعتاشر: 14, اربعطاشر: 14, خمستاشر: 15,
  خمسطاشر: 15, ستاشر: 16, سطاشر: 16, سبعتاشر: 17, سبعطاشر: 17, تمنتاشر: 18, تمنطاشر: 18, تسعتاشر: 19,
  تسعطاشر: 19, عشرين: 20, تلاتين: 30, ثلاثين: 30, اربعين: 40, خمسين: 50, ستين: 60, سبعين: 70,
  تمانين: 80, ثمانين: 80, تسعين: 90,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twenty: 20, fifty: 50,
};
/** Hundreds said as one word («خمسمية» is 500). A plain «مية» after a unit multiplies («خمس مية»). */
const HUNDREDS: Record<string, number> = {
  ميه: 100, مائه: 100, ميت: 100, hundred: 100, ميتين: 200, مئتين: 200, مائتين: 200, تلتميه: 300, تلاتميه: 300,
  ثلاثمائه: 300, ثلثمائه: 300, ربعميه: 400, اربعميه: 400, اربعمائه: 400, خمسميه: 500, خمسمائه: 500,
  ستميه: 600, ستمائه: 600, سبعميه: 700, سبعمائه: 700, تمنميه: 800, تمانميه: 800, ثمانمائه: 800,
  تسعميه: 900, تسعمائه: 900,
};
/** Thousands said as one word («تلتلاف» is 3000). */
const THOUSANDS: Record<string, number> = {
  الفين: 2000, الفان: 2000, تلتلاف: 3000, تلاتلاف: 3000, تلاتتلاف: 3000, ثلاثتلاف: 3000, اربعتلاف: 4000,
  اربعلاف: 4000, خمستلاف: 5000, خمسلاف: 5000, ستلاف: 6000, ستتلاف: 6000, سبعتلاف: 7000, سبعلاف: 7000,
  تمنتلاف: 8000, تمانتلاف: 8000, تمنلاف: 8000, تسعتلاف: 9000, تسعلاف: 9000, عشرتلاف: 10000,
};
/** "× 1000" after a number, or 1000 alone («ألف»). */
const TIMES_1000 = new Set(["الف", "الاف", "تلاف", "k", "thousand", "thousands"]);
const PARTS: Record<string, number> = { نص: 0.5, نصف: 0.5, ربع: 0.25, half: 0.5, quarter: 0.25 };
const CURRENCY = new Set(["جنيه", "جنيها", "جنيهات", "ج", "جم", "le", "egp", "pound", "pounds", "l", "e"]);
/** Words that say "the price is": the number after them is a price («ب 2000», «سعره 2000»). */
const CUE = new Set(["ب", "سعر", "سعره", "بسعر", "السعر", "price", "for", "at", "خليه", "خليها", "خلي"]);
/** Words that neither start nor end a number («ألفين بس», «ألف و500»). */
const SKIP = new Set(["و", "and", "بس", "only", "a"]);
const MINUS = new Set(["الا", "except"]);

type Kind = "digit" | "small" | "hundred" | "thousand" | "times" | "part" | "join" | "minus" | "currency" | "cue" | "other";

function kindOf(word: string): { kind: Kind; value: number; cue?: boolean } {
  if (/^\d/.test(word)) return { kind: "digit", value: Number(word) };
  const look = (w: string): { kind: Kind; value: number } | null => {
    if (w in SMALL) return { kind: "small", value: SMALL[w] };
    if (w in HUNDREDS) return { kind: "hundred", value: HUNDREDS[w] };
    if (w in THOUSANDS) return { kind: "thousand", value: THOUSANDS[w] };
    if (TIMES_1000.has(w)) return { kind: "times", value: 1000 };
    if (w in PARTS) return { kind: "part", value: PARTS[w] };
    if (MINUS.has(w)) return { kind: "minus", value: 0 };
    if (SKIP.has(w)) return { kind: "join", value: 0 };
    if (CURRENCY.has(w)) return { kind: "currency", value: 0 };
    if (CUE.has(w)) return { kind: "cue", value: 0 };
    return null;
  };
  const hit = look(word);
  if (hit) return hit;
  // «بألفين», «وخمسمية»: the letter in front is "for" or "and".
  if (word.length > 2 && (word[0] === "ب" || word[0] === "و")) {
    const rest = look(word.slice(1));
    if (rest && rest.kind !== "cue" && rest.kind !== "currency" && rest.kind !== "join") return { ...rest, cue: word[0] === "ب" };
  }
  return { kind: "other", value: 0 };
}

type Group = { total: number; current: number; scale: number; cued: boolean; words: boolean; lastDigit: boolean; minus: boolean };
const newGroup = (cued = false): Group => ({ total: 0, current: 0, scale: 1, cued, words: false, lastDigit: false, minus: false });
const started = (g: Group) => g.total !== 0 || g.current !== 0;

/**
 * The price the words say, or null. `hint` is the list price of the treatment: when it is in the
 * thousands, a bare small number («ب 2 ونص», «ب 3») means thousands. Without such a hint a number
 * under 50 or with a half is not taken as a price (nobody charges 2.5): the summary asks instead.
 */
export function parseEgyptPrice(said: string, hint?: number | null): number | null {
  const folded = blankDatesAndPhones(foldKeepingPlaces(said).text).replace(/(\d)[,،](?=\d{3}(?!\d))/g, "$1");
  const words = folded.match(/\d+(?:\.\d+)?|[a-z]+|[ء-ي]+/g) || [];
  const groups: Group[] = [];
  let g = newGroup();
  let others = 0;
  const close = (cued = false) => {
    if (started(g)) groups.push(g);
    g = newGroup(cued);
  };
  for (const w of words) {
    const k = kindOf(w);
    if (k.cue) close(true);
    switch (k.kind) {
      case "digit":
        // Two numbers one after the other («2000 1500») are two numbers, not one.
        if (g.lastDigit) close();
        g.current += k.value;
        g.scale = 1;
        g.lastDigit = true;
        if (k.value >= 100) g.cued = true;
        continue;
      case "small":
        g.current += k.value;
        g.scale = 1;
        break;
      case "hundred":
        if (k.value === 100 && g.current > 0 && g.current < 10) g.current *= 100;
        else g.current += k.value;
        g.scale = 100;
        break;
      case "thousand":
        g.total += k.value;
        g.scale = 1000;
        break;
      case "times":
        g.total += (g.current || 1) * 1000;
        g.current = 0;
        g.scale = 1000;
        break;
      case "part": {
        // «ألفين ونص» is 2500, «مية ونص» 150, «2 ونص» 2.5 (then thousands only if something says so).
        const sign = g.minus ? -1 : 1;
        if (g.scale === 1000 && g.current === 0) g.total += sign * k.value * 1000;
        else if (g.scale === 100) g.current += sign * k.value * 100;
        else g.current += sign * k.value;
        g.minus = false;
        break;
      }
      case "minus":
        g.minus = true;
        g.lastDigit = false;
        continue;
      case "join":
        continue;
      case "currency":
        if (started(g)) {
          g.cued = true;
          close();
        }
        continue;
      case "cue":
        close(true);
        continue;
      default:
        others += 1;
        close();
        continue;
    }
    g.words = true;
    g.cued = true;
    g.lastDigit = false;
  }
  close();
  if (groups.length === 0) return null;
  // The number said as a price; a lone number when nothing else was said («2000»).
  const pick = groups.find((x) => x.cued) || (groups.length === 1 && others === 0 ? groups[0] : null);
  if (!pick) return null;
  let value = pick.total + pick.current;
  if (!(value > 0)) return null;
  const whole = Number.isInteger(value);
  if (value < 50 || !whole) {
    // «ب 2 ونص» for a treatment listed at 3000 is 2500; with no such list price it is unclear,
    // and so is a thousands reading far from the list price («ب 16» for a 3000 crown).
    const thousands = value * 1000;
    if (typeof hint === "number" && hint >= 1000 && thousands >= hint / 4 && thousands <= hint * 4) value = thousands;
    else return null;
  }
  if (value > 1_000_000) return null;
  return Math.round(value * 100) / 100;
}
