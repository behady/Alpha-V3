/**
 * The small words the reports share, so "4", "14" and "158" always say what they count.
 *
 * Arabic counts its nouns differently at one, two, three-to-ten and eleven-up, and a Latin number
 * followed by "%" changes sides when an Arabic word stands before it. Both were being got wrong
 * one report at a time; here they are answered once.
 */

const UNITS = {
  payment: { ar: ["دفعة واحدة", "دفعتين", "دفعات", "دفعة"], en: ["payment", "payments"] },
  treatment: { ar: ["علاج واحد", "علاجين", "علاجات", "علاج"], en: ["treatment", "treatments"] },
  patient: { ar: ["مريض واحد", "مريضين", "مرضى", "مريض"], en: ["patient", "patients"] },
  day: { ar: ["يوم واحد", "يومين", "أيام", "يوم"], en: ["day", "days"] },
  visit: { ar: ["موعد واحد", "موعدين", "مواعيد", "موعد"], en: ["visit", "visits"] },
  labCase: { ar: ["حالة واحدة", "حالتين", "حالات", "حالة"], en: ["case", "cases"] },
  plan: { ar: ["خطة واحدة", "خطتين", "خطط", "خطة"], en: ["plan", "plans"] },
  expense: { ar: ["مصروف واحد", "مصروفين", "مصروفات", "مصروف"], en: ["expense", "expenses"] },
  item: { ar: ["صنف واحد", "صنفين", "أصناف", "صنف"], en: ["item", "items"] },
  time: { ar: ["مرة واحدة", "مرتين", "مرات", "مرة"], en: ["time", "times"] },
} as const;

export type CountUnit = keyof typeof UNITS;

/** "3 دفعات", "دفعتين", "11 دفعة"; "3 payments". */
export function countText(n: number, unit: CountUnit, isAr: boolean): string {
  const u = UNITS[unit];
  const num = Math.round(n).toLocaleString("en-US");
  if (!isAr) return `${num} ${n === 1 ? u.en[0] : u.en[1]}`;
  if (n === 1) return u.ar[0];
  if (n === 2) return u.ar[1];
  // 103–110 count like 3–10; 100, 101 and 102 like 11.
  const rest = n % 100;
  return `${num} ${rest >= 3 && rest <= 10 ? u.ar[2] : u.ar[3]}`;
}

/** A number and its sign that must not be pulled apart by the Arabic around them. */
export function ltr(text: string): string {
  return `\u2066${text}\u2069`;
}

/** "37%" for use INSIDE a sentence. A cell holding nothing else does not need it. */
export function pctText(n: number, digits = 0): string {
  return ltr(`${n.toFixed(digits)}%`);
}

/** "3 م", "12 م", "9 ص"; "3 PM". */
export function hourLabel(h: number, isAr: boolean): string {
  const twelve = h % 12 || 12;
  return isAr ? `${twelve} ${h >= 12 ? "م" : "ص"}` : `${twelve} ${h >= 12 ? "PM" : "AM"}`;
}

/** A staff record saved with an email instead of a name reads as the part before the @. */
export function personName(name: string): string {
  const t = name.trim();
  return /^\S+@\S+$/.test(t) ? t.split("@")[0] : t;
}
