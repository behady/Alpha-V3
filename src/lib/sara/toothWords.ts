import { blankDatesAndPhones, foldKeepingPlaces } from "./egyptNumbers";

/**
 * Teeth as Egyptian dentists say them, turned into FDI codes: «6 تحت شمال» → 36, "UL3" → 23,
 * «الضرس الأول فوق يمين» → 16, «ضرس العقل اللي تحت شمال» → 38, «الستات اللي تحت» → 36 and 46,
 * «D فوق يمين» / «4 لبني تحت شمال» → milk teeth.
 *
 * Right and left are the PATIENT's (the dental convention). FDI quadrants: 1 upper right,
 * 2 upper left, 3 lower left, 4 lower right; milk teeth 5-8 in the same order.
 *
 * Never a guess: a tooth said without its jaw or its side («6 تحت», «الضرس اللي شمال») comes back
 * as `unclear`, so the summary asks that one thing. A bare number («6») is not a tooth at all: it
 * may be a count, a price or a day. Two-digit FDI codes («36», «سنة ١٦») are read exactly as before.
 *
 * Pure: no database.
 */

type Jaw = "up" | "down";
type Side = "right" | "left";
type Noun = "molar" | "premolar" | "incisor";

type Word =
  | { t: "jaw"; v: Jaw }
  | { t: "side"; v: Side }
  /** 1-8 said as a number; `needsTooth`: only right after «سنة»/"tooth" («واحد» is usually "one"). */
  | { t: "num"; v: number; needsTooth?: boolean }
  | { t: "ord"; v: number }
  | { t: "name"; v: number }
  /** Both of them: «الستات» (the sixes), «الأنياب» (the canines). */
  | { t: "plural"; v: number }
  | { t: "noun"; v: Noun; plural?: boolean }
  /** «قاطع جانبي» is the lateral (2), «قاطع أوسط» the central (1). */
  | { t: "mod"; v: number }
  | { t: "front" }
  | { t: "tooth"; plural?: boolean }
  | { t: "milk" }
  | { t: "both" }
  | { t: "pluralS" }
  | { t: "join" };

const L = (words: string, w: Word): Array<[string, Word]> => words.split(" ").map((k) => [k, w]);

/** Every word the reader knows, as folded (أ→ا, ة→ه, ى→ي) and without «ال». */
const LEXICON = new Map<string, Word>([
  ...L("فوق علوي علويه فوقاني فوقانيه upper up top maxillary maxilla", { t: "jaw", v: "up" }),
  ...L("تحت سفلي سفليه تحتاني تحتانيه lower down bottom low mandibular mandible", { t: "jaw", v: "down" }),
  ...L("يمين يمني right rt", { t: "side", v: "right" }),
  ...L("شمال يسار يسري شمالي left lt", { t: "side", v: "left" }),
  ...L("اول اولي first", { t: "ord", v: 1 }),
  ...L("تاني تانيه ثاني ثانيه second", { t: "ord", v: 2 }),
  ...L("تالت تالته ثالث ثالثه third", { t: "ord", v: 3 }),
  ...L("رابع رابعه fourth", { t: "ord", v: 4 }),
  ...L("خامس خامسه fifth", { t: "ord", v: 5 }),
  ...L("سادس سادسه sixth", { t: "ord", v: 6 }),
  ...L("سابع سابعه seventh", { t: "ord", v: 7 }),
  ...L("تامن تامنه ثامن ثامنه eighth", { t: "ord", v: 8 }),
  ...L("ثنيه تنيه", { t: "name", v: 1 }),
  ...L("رباعيه", { t: "name", v: 2 }),
  ...L("ناب canine cuspid", { t: "name", v: 3 }),
  ...L("عقل wisdom", { t: "name", v: 8 }),
  ...L("ثنايا تنايا centrals", { t: "plural", v: 1 }),
  ...L("رباعيات laterals", { t: "plural", v: 2 }),
  ...L("انياب canines", { t: "plural", v: 3 }),
  ...L("تلاتات threes", { t: "plural", v: 3 }),
  ...L("اربعات fours", { t: "plural", v: 4 }),
  ...L("خمسات fives", { t: "plural", v: 5 }),
  ...L("ستات sixes", { t: "plural", v: 6 }),
  ...L("سبعات sevens", { t: "plural", v: 7 }),
  ...L("تمانات تمنات eights", { t: "plural", v: 8 }),
  ...L("ضرس molar", { t: "noun", v: "molar" }),
  ...L("ضروس molars", { t: "noun", v: "molar", plural: true }),
  ...L("ضاحك premolar bicuspid", { t: "noun", v: "premolar" }),
  ...L("ضواحك premolars bicuspids", { t: "noun", v: "premolar", plural: true }),
  ...L("قاطع incisor", { t: "noun", v: "incisor" }),
  ...L("قواطع incisors", { t: "noun", v: "incisor", plural: true }),
  ...L("جانبي جانبيه lateral", { t: "mod", v: 2 }),
  ...L("اوسط مركزي central", { t: "mod", v: 1 }),
  ...L("قدام امامي اماميه front", { t: "front" }),
  ...L("سنه سن tooth", { t: "tooth" }),
  ...L("سنان اسنان teeth", { t: "tooth", plural: true }),
  ...L("لبني لبنيه لبن milk primary baby deciduous", { t: "milk" }),
  ...L("both bilateral ناحيتين جهتين", { t: "both" }),
  ...L("s", { t: "pluralS" }),
  ...L("و and اللي الي ال علي ع في من ناحيه جهه جنب فك رقم number no side the on of at in jaw ده دي دا", { t: "join" }),
]);
const NUM_WORDS: Record<string, number> = {
  تلاته: 3, ثلاثه: 3, اربعه: 4, خمسه: 5, سته: 6, سبعه: 7, تمانيه: 8, ثمانيه: 8, تمنيه: 8,
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
};
for (const [k, v] of Object.entries(NUM_WORDS)) LEXICON.set(k, { t: "num", v });
// «واحد», «اتنين», "one": a tooth number only right after «سنة»/«رقم»/"tooth" («سنة اتنين»).
for (const [k, v] of [["واحد", 1], ["اتنين", 2], ["اثنين", 2], ["one", 1]] as const) LEXICON.set(k, { t: "num", v, needsTooth: true });

/** A word as the lexicon knows it: «والستة», «عاليمين», «للشمال» lose their «و/ب/ع/ل» and «ال». */
function wordOf(raw: string): Word | null {
  // «الاتنين» (with «ال») is "both of them"; «اتنين» alone is the number two.
  if (raw === "الاتنين" || raw === "الاثنين") return { t: "both" };
  const tries = [raw];
  const al = (w: string) => {
    const m = w.match(/^(?:ال|لل)(.{2,})$/);
    return m ? m[1] : null;
  };
  const a = al(raw);
  if (a) tries.push(a);
  const pre = raw.match(/^[وبفعكل](.{2,})$/);
  if (pre) {
    tries.push(pre[1]);
    const b = al(pre[1]);
    if (b) tries.push(b);
  }
  for (const w of tries) {
    const hit = LEXICON.get(w);
    if (hit) return hit;
  }
  return null;
}

/** Why a tooth phrase could not be read: its side, its jaw, or which tooth at all. */
export type ToothUnclear = { phrase: string; missing: "side" | "jaw" | "which" };

export type TeethRead = {
  /** Every tooth, FDI, in the order said, once each. */
  teeth: string[];
  /** The two-digit codes said as such («36»): read exactly as they always were. */
  fdi: string[];
  /** The teeth said in words or Palmer codes. */
  spoken: string[];
  /** The first phrase that names a tooth but not where it is; null when there is none. */
  unclear: ToothUnclear | null;
  /** Where in the text the teeth were said ([start, end) of each phrase read or asked about). */
  spans: Array<[number, number]>;
};

/** FDI codes: permanent 11–48, milk teeth 51–85. */
export function isFdiCode(code: string): boolean {
  if (!/^\d{2}$/.test(code)) return false;
  const q = Number(code[0]);
  const n = Number(code[1]);
  if (q >= 1 && q <= 4) return n >= 1 && n <= 8;
  if (q >= 5 && q <= 8) return n >= 1 && n <= 5;
  return false;
}

const QUAD: Record<Jaw, Record<Side, number>> = { up: { right: 1, left: 2 }, down: { left: 3, right: 4 } };

type Group = {
  start: number;
  end: number;
  nums: number[];
  jaws: Jaw[];
  sides: Side[];
  plural: boolean;
  milk: boolean;
  tooth: boolean;
  front: boolean;
  noun: Noun | null;
  /** Milk-tooth letters said (A=1 … E=5); "A" counts only beside a milk word ("A" is also "a"). */
  letters: Array<{ v: number; isA: boolean }>;
  last: "num" | "jaw" | "side" | "tooth" | null;
  /** Where its first number was said: the order the teeth come back in. */
  numAt: number;
  /** A two-digit code stood in this phrase («سنة 16 فوق»): the phrase is already a tooth. */
  direct: boolean;
  /** A jaw or side came after the group's numbers: another number starts a new phrase. */
  placedAfterNum: boolean;
  /** A number said as a digit or a number word («6», «ستة»), not as a tooth's name. */
  digit: boolean;
  /** The jaw and side of the phrase right before, when this one was split off it by «و». */
  carried: { jaws: Jaw[]; sides: Side[] } | null;
  /** The kind an ordinal was counted in («الضرس الأول»): «والتاني» after it is the second molar. */
  nounUsed: Noun | null;
};

const newGroup = (): Group => ({
  start: -1, end: -1, nums: [], jaws: [], sides: [], plural: false, milk: false, tooth: false, front: false,
  noun: null, letters: [], last: null, placedAfterNum: false, direct: false, numAt: -1, digit: false, carried: null, nounUsed: null,
});

/**
 * Read every tooth in a piece of text. FDI codes anywhere (as before), Palmer codes ("UL6",
 * "lr 8", "URD"), and phrases of words: a run of tooth words, jaw and side words and joining
 * words («و», «اللي», "the"), broken by any other word.
 */
export function readTeeth(raw: string): TeethRead {
  const original = String(raw || "");
  const { text: folded, at } = foldKeepingPlaces(original);
  let text = blankDatesAndPhones(folded);

  const found: Array<{ pos: number; codes: string[]; fdi: boolean }> = [];
  const spans: Array<[number, number]> = [];
  const span = (start: number, end: number) => spans.push([at[start], at[end - 1] + 1]);
  // Palmer: U/L (jaw) + R/L (side) + 1-8 or a milk letter A-E.
  text = text.replace(/(?<![a-z0-9])([ul])([rl]) ?([1-8a-e])(?![a-z0-9])/g, (m, jaw: string, side: string, n: string, pos: number) => {
    const milk = /[a-e]/.test(n);
    const q = QUAD[jaw === "u" ? "up" : "down"][side === "r" ? "right" : "left"] + (milk ? 4 : 0);
    const t = milk ? n.charCodeAt(0) - 96 : Number(n);
    found.push({ pos, codes: [`${q}${t}`], fdi: false });
    span(pos, pos + m.length);
    return " ".repeat(m.length);
  });

  let unclear: ToothUnclear | null = null;
  let g = newGroup();
  // As said, without a leading «لل/ول/بال» («للسنة اللي فوق» is asked as «السنة اللي فوق»).
  const phraseOf = (x: Group) =>
    original.slice(at[x.start], at[x.end - 1] + 1).trim().replace(/^[وبفع]?لل/, "ال").replace(/^[وبفع](?=ال)/, "");
  const finish = () => {
    const x = g;
    g = newGroup();
    if (x.start < 0) return;
    const ask = (missing: ToothUnclear["missing"]) => {
      span(x.start, x.end);
      if (!unclear) unclear = { phrase: phraseOf(x), missing };
    };
    const nums = [...x.nums];
    const milkLetters = x.letters.filter((l) => !l.isA || x.milk);
    const milk = x.milk || milkLetters.length > 0;
    nums.push(...milkLetters.map((l) => l.v));
    // «القاطع» alone is the central; «سنة قدام» the front one.
    if (nums.length === 0 && x.noun === "incisor") nums.push(1);
    if (nums.length === 0 && x.front) nums.push(1);
    let jaws = [...new Set(x.jaws)];
    let sides = [...new Set(x.sides)];
    // «السابعة تحت يمين والتامنة»: a tooth said by its name right after a placed one is on the
    // same side. Not a bare digit («6 فوق يمين و3 جلسات» is three visits), not «والستات» (both).
    if (x.carried && !x.digit && !x.plural) {
      if (jaws.length === 0) jaws = [...x.carried.jaws];
      if (sides.length === 0) sides = [...x.carried.sides];
    }
    const placed = jaws.length > 0 || sides.length > 0;
    if (nums.length === 0) {
      if (x.direct) return;
      // «الضرس اللي شمال»: a tooth, somewhere, but which one?
      if ((x.tooth || x.noun) && placed) ask("which");
      return;
    }
    // Both of them: «الستات اللي تحت» is the left and the right one.
    if (x.plural) {
      if (jaws.length > 0 && sides.length === 0) sides = ["right", "left"];
      else if (sides.length > 0 && jaws.length === 0) jaws = ["up", "down"];
      else if (!placed) {
        ask("jaw");
        return;
      }
    }
    // A number with nowhere: not a tooth (a count, a price, a day).
    if (jaws.length === 0 && sides.length === 0) return;
    if (jaws.length === 0 || sides.length === 0) {
      ask(jaws.length === 0 ? "jaw" : "side");
      return;
    }
    const codes: string[] = [];
    for (const jaw of jaws) {
      for (const side of sides) {
        for (const n of nums) {
          if (milk && n > 5) continue;
          const code = `${QUAD[jaw][side] + (milk ? 4 : 0)}${n}`;
          if (isFdiCode(code)) codes.push(code);
        }
      }
    }
    codes.sort();
    if (codes.length > 0) {
      found.push({ pos: x.numAt >= 0 ? x.numAt : x.start, codes, fdi: false });
      span(x.start, x.end);
    }
  };

  const re = /\d+(?:\.\d+)?|[a-z]+|[ء-ي]+/g;
  let m: RegExpExecArray | null;
  let prev = "";
  while ((m = re.exec(text))) {
    const w = m[0];
    const start = m.index;
    const end = start + w.length;
    const mark = () => {
      if (g.start < 0) g.start = start;
      g.end = end;
    };
    const addNum = (v: number, digit = false) => {
      if (g.nums.length > 0 && g.placedAfterNum) {
        const carried = { jaws: [...g.jaws], sides: [...g.sides] };
        finish();
        g.carried = carried;
      }
      mark();
      if (digit) g.digit = true;
      if (g.numAt < 0) g.numAt = start;
      g.nums.push(v);
      g.last = "num";
    };
    const before = prev;
    prev = w;
    if (/^\d/.test(w)) {
      if (/^\d{2}$/.test(w) && isFdiCode(w)) {
        // A two-digit code is a tooth wherever it stands, as it always was.
        found.push({ pos: start, codes: [w], fdi: true });
        span(start, end);
        g.direct = true;
        continue;
      }
      if (/^[1-8]$/.test(w)) {
        if (g.noun) g.noun = null;
        addNum(Number(w), true);
        continue;
      }
      finish();
      continue;
    }
    // A milk-tooth letter: one capital A-E standing alone ("D فوق يمين").
    if (/^[a-e]$/.test(w) && /^[A-E]$/.test(original[at[start]])) {
      if (g.letters.length > 0 && g.placedAfterNum) finish();
      mark();
      g.letters.push({ v: w.charCodeAt(0) - 96, isA: w === "a" });
      g.last = "num";
      continue;
    }
    // "follow up 6 months" is not the upper 6.
    if ((w === "up" && before === "follow") || (w === "down" && before === "go")) {
      finish();
      continue;
    }
    const word = wordOf(w);
    if (!word) {
      finish();
      continue;
    }
    switch (word.t) {
      case "jaw":
      case "side": {
        const list = word.t === "jaw" ? g.jaws : g.sides;
        // «6 فوق يمين و7 تحت شمال»: a second jaw after the numbers is a new phrase — but
        // «فوق وتحت» (one right after the other) is both.
        if (list.length > 0 && g.nums.length + g.letters.length > 0 && g.last !== word.t) finish();
        mark();
        (word.t === "jaw" ? g.jaws : g.sides).push(word.v as never);
        if (g.nums.length + g.letters.length > 0) g.placedAfterNum = true;
        g.last = word.t;
        break;
      }
      case "num":
        if (word.needsTooth && g.last !== "tooth") {
          finish();
          break;
        }
        g.noun = null;
        addNum(word.v, true);
        break;
      case "ord": {
        // «تاني» alone is "again" and «اول جلسة» "first visit": an ordinal is a tooth only as
        // «التانية» (with «ال»), in English, or after «ضرس»/«سنة».
        if (!g.noun && g.last !== "tooth" && /^[\u0621-\u064a]/.test(w) && !/^[وبفعل]?(?:ال|لل)/.test(w)) break;
        // «الضرس الأول» is the first MOLAR (6), «الضاحك التاني» the second premolar (5).
        let v = word.v;
        const noun = g.noun ?? (g.nums.length > 0 && g.placedAfterNum ? g.nounUsed : null);
        if (noun === "molar" && v <= 3) v += 5;
        else if (noun === "premolar" && v <= 2) v += 3;
        else if (noun === "premolar") break;
        g.noun = null;
        addNum(v);
        g.nounUsed = noun;
        break;
      }
      case "name":
        g.noun = null;
        addNum(word.v);
        break;
      case "plural":
        addNum(word.v);
        g.plural = true;
        break;
      case "mod":
        if (g.noun === "incisor") {
          g.noun = null;
          addNum(word.v);
        }
        break;
      case "noun":
        if (g.nums.length > 0 && g.placedAfterNum) finish();
        mark();
        g.noun = word.v;
        if (word.plural) g.plural = true;
        g.last = "tooth";
        break;
      case "tooth":
        mark();
        g.tooth = true;
        if (word.plural && g.nums.some((n) => n === 8)) g.plural = true;
        g.last = "tooth";
        break;
      case "front":
        mark();
        g.front = true;
        break;
      case "milk":
        mark();
        g.milk = true;
        break;
      case "both":
        mark();
        g.plural = true;
        break;
      case "pluralS":
        // "6s": both sixes.
        if (g.last === "num" && /\d$/.test(before)) g.plural = true;
        break;
      case "join":
        if (w === "رقم" || w === "number" || w === "no") g.last = "tooth";
        break;
    }
  }
  finish();

  found.sort((a, b) => a.pos - b.pos);
  const teeth = Array.from(new Set(found.flatMap((f) => f.codes)));
  const fdi = Array.from(new Set(found.filter((f) => f.fdi).flatMap((f) => f.codes)));
  const spoken = Array.from(new Set(found.filter((f) => !f.fdi).flatMap((f) => f.codes)));
  return { teeth, fdi, spoken, unclear, spans };
}

/**
 * The text with its tooth phrases taken out, so «حشو كومبوزيت 6 تحت شمال» is matched against the
 * price list as «حشو كومبوزيت»: the jaw and side words are where, not what.
 */
export function withoutTeeth(raw: string): string {
  const s = String(raw || "");
  const { spans } = readTeeth(s);
  if (spans.length === 0) return s;
  // A code inside a phrase («سنة 16 فوق») overlaps it: join them before cutting.
  const merged: Array<[number, number]> = [];
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    const last = merged[merged.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  let out = s;
  for (const [a, b] of merged.reverse()) out = out.slice(0, a) + " " + out.slice(b);
  return out.replace(/\s+/g, " ").trim();
}

/** The one question a tooth phrase leaves, in the person's language. */
export function toothQuestion(u: ToothUnclear, isAr: boolean): string {
  if (u.missing === "side") return isAr ? `«${u.phrase}» يمين ولا شمال؟` : `"${u.phrase}": right or left?`;
  if (u.missing === "jaw") return isAr ? `«${u.phrase}» فوق ولا تحت؟` : `"${u.phrase}": upper or lower?`;
  return isAr ? `«${u.phrase}» أنهي سنة بالظبط؟` : `Which tooth is "${u.phrase}"?`;
}
