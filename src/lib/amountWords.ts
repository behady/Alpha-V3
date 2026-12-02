/**
 * A sum of money written out in words — the "مبلغ وقدره" line of a cash voucher.
 *
 *   12500  →  فقط اثنا عشر ألفاً وخمسمائة جنيه لا غير
 *   12500  →  Twelve thousand five hundred pounds only
 *
 * Pure functions, no imports: the receipt renderer and its tests both run them in plain Node.
 *
 * The Arabic follows what Egyptian receipts write by hand rather than full classical grammar: the
 * counted noun after the number stays "جنيه", the number itself is masculine, and the thousands
 * take their three usual forms (ألف / ألفان / ثلاثة آلاف / أحد عشر ألفاً).
 */

const AR_ONES = [
  "", "واحد", "اثنان", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة", "عشرة",
  "أحد عشر", "اثنا عشر", "ثلاثة عشر", "أربعة عشر", "خمسة عشر", "ستة عشر", "سبعة عشر", "ثمانية عشر", "تسعة عشر",
];
const AR_TENS = ["", "", "عشرون", "ثلاثون", "أربعون", "خمسون", "ستون", "سبعون", "ثمانون", "تسعون"];
const AR_HUNDREDS = ["", "مائة", "مائتان", "ثلاثمائة", "أربعمائة", "خمسمائة", "ستمائة", "سبعمائة", "ثمانمائة", "تسعمائة"];

type ArScale = { one: string; two: string; plural: string; counted: string };
const AR_SCALES: ArScale[] = [
  { one: "ألف", two: "ألفان", plural: "آلاف", counted: "ألفاً" },
  { one: "مليون", two: "مليونان", plural: "ملايين", counted: "مليوناً" },
  { one: "مليار", two: "ملياران", plural: "مليارات", counted: "ملياراً" },
];

/** 1–999 in Arabic words. */
function arBelowThousand(n: number): string {
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const r = n % 100;
  if (h) parts.push(AR_HUNDREDS[h]);
  if (r) {
    if (r < 20) parts.push(AR_ONES[r]);
    else {
      const u = r % 10;
      const t = Math.floor(r / 10);
      // Units come before tens: واحد وعشرون.
      parts.push(u ? `${AR_ONES[u]} و${AR_TENS[t]}` : AR_TENS[t]);
    }
  }
  return parts.join(" و");
}

/** One group of three digits with its scale word: 12 thousand → اثنا عشر ألفاً. */
function arGroup(g: number, scale: ArScale): string {
  if (g === 1) return scale.one;
  if (g === 2) return scale.two;
  const r = g % 100;
  const words = arBelowThousand(g);
  if (r >= 3 && r <= 10) return `${words} ${scale.plural}`;
  if (r >= 11) return `${words} ${scale.counted}`;
  // 100, 200, 300… of a scale: the hundred leans on the noun, and مائتان drops its nun (مائتا ألف).
  return `${words.replace(/مائتان$/, "مائتا")} ${scale.one}`;
}

function arInteger(n: number): string {
  if (n === 0) return "صفر";
  const parts: string[] = [];
  const groups: number[] = [];
  for (let rest = n; rest > 0; rest = Math.floor(rest / 1000)) groups.push(rest % 1000);
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (!g) continue;
    parts.push(i === 0 ? arBelowThousand(g) : arGroup(g, AR_SCALES[Math.min(i, AR_SCALES.length) - 1]));
  }
  return parts.join(" و");
}

/** Whole units and hundredths of a money amount, never negative, never a rounding hair off. */
function splitAmount(amount: number): { whole: number; cents: number } {
  const total = Math.round(Math.abs(Number(amount) || 0) * 100);
  return { whole: Math.floor(total / 100), cents: total % 100 };
}

const AR_CURRENCY: Record<string, { unit: string; cent: string }> = {
  EGP: { unit: "جنيه", cent: "قرشاً" },
  SAR: { unit: "ريال", cent: "هللة" },
  AED: { unit: "درهم", cent: "فلساً" },
  USD: { unit: "دولار", cent: "سنتاً" },
};

export function amountInArabicWords(amount: number, currency = "EGP"): string {
  const { whole, cents } = splitAmount(amount);
  const code = (currency || "EGP").trim().toUpperCase();
  const cur = AR_CURRENCY[code];
  const main = `${arInteger(whole)} ${cur ? cur.unit : code}`;
  const fraction = !cents ? "" : cur ? ` و${arInteger(cents)} ${cur.cent}` : ` و${cents}/100`;
  return `فقط ${main}${fraction} لا غير`;
}

// -------------------------------------------------------------------------------------------------
// English
// -------------------------------------------------------------------------------------------------

const EN_ONES = [
  "", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
  "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
];
const EN_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const EN_SCALES = ["", "thousand", "million", "billion"];

function enBelowThousand(n: number): string {
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const r = n % 100;
  if (h) parts.push(`${EN_ONES[h]} hundred`);
  if (r) parts.push(r < 20 ? EN_ONES[r] : r % 10 ? `${EN_TENS[Math.floor(r / 10)]}-${EN_ONES[r % 10]}` : EN_TENS[r / 10]);
  return parts.join(" ");
}

function enInteger(n: number): string {
  if (n === 0) return "zero";
  const parts: string[] = [];
  const groups: number[] = [];
  for (let rest = n; rest > 0; rest = Math.floor(rest / 1000)) groups.push(rest % 1000);
  for (let i = groups.length - 1; i >= 0; i--) {
    if (!groups[i]) continue;
    const scale = EN_SCALES[Math.min(i, EN_SCALES.length - 1)];
    parts.push(scale ? `${enBelowThousand(groups[i])} ${scale}` : enBelowThousand(groups[i]));
  }
  return parts.join(" ");
}

const EN_CURRENCY: Record<string, { unit: string; cent: string }> = {
  EGP: { unit: "pounds", cent: "piastres" },
  SAR: { unit: "riyals", cent: "halalas" },
  AED: { unit: "dirhams", cent: "fils" },
  USD: { unit: "dollars", cent: "cents" },
};

export function amountInEnglishWords(amount: number, currency = "EGP"): string {
  const { whole, cents } = splitAmount(amount);
  const code = (currency || "EGP").trim().toUpperCase();
  const cur = EN_CURRENCY[code];
  const main = `${enInteger(whole)} ${cur ? cur.unit : code}`;
  const fraction = !cents ? "" : cur ? ` and ${enInteger(cents)} ${cur.cent}` : ` and ${cents}/100`;
  const text = `${main}${fraction} only`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
