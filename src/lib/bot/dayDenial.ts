import { arabicDayLabel, arabicTimeLabel } from "@/lib/arabicDateTime";

/**
 * "Tomorrow is full" — when the calendar says it is not.
 *
 * Asnany, 19/12/2026: a patient asked for "بكرة", the bot was handed Sunday 6 PM and 7 PM, and
 * still wrote "بكره الأحد مفيش فيه مواعيد متاحة" and offered Monday. The desk had to rescue the
 * booking from the clinic phone. A prompt rule is read by a model that already ignored the list,
 * so the check is here: find the day a reply calls full, and respond.ts asks the calendar.
 *
 * Deliberately narrow. A clause about one hour ("الساعة 4 مش متاحة"), a part of the day ("بكره
 * الصبح") or a named dentist can be true while the day still has room, so those are left to the
 * model. Only a whole day called full is checked.
 */

const AR = "[\\u0600-\\u06FF]";

function fold(s: string): string {
  return String(s || "")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[ً-ٰٟـ]/g, "");
}

const DENIAL = [
  new RegExp(`(?<!${AR})(?:مفيش|مافيش|ما فيش|مفيهوش|لا يوجد|لا توجد|مش لاقي|ملقتش|مالقيتش)(?!${AR})(?:\\s+(?:فيه|فيها|اي|خالص))*\\s+(?:مواعيد|ميعاد|معاد|مواعد|حجوزات|اماكن|مكان)(?!${AR})`),
  /(?:محجوز|محجوزه|مقفول)\s+(?:بالكامل|كله|كلها|خالص)/,
  /كله\s+محجوز/,
  /كامل العدد/,
  /fully booked|\bno (?:free |available |open )?(?:slots|appointments|times|availability|openings)\b|\bnothing (?:free|available)\b|\b(?:is|are) (?:all )?(?:booked|full)\b/i,
];

const ONE_HOUR = /الساعه\s*\d|\d{1,2}\s*:\s*\d{2}|\b\d{1,2}\s*(?:am|pm)\b|\bat \d/i;
const PART_OF_DAY = /الصبح|صباح|بدري|الضهر|الظهر|العصر|بالليل|بليل|مساء|المسا|morning|afternoon|evening|night/i;
const A_DENTIST = new RegExp(`دكتور|(?<!${AR})د\\s*\\.|\\bdr\\b|doctor`, "i");

/** JS getUTCDay order: 0 = Sunday … 6 = Saturday. */
const DAY_NAMES: Array<[RegExp, number]> = [
  [new RegExp(`(?<!${AR})(?:ال)?احد(?!${AR})|(?<!${AR})الحد(?!${AR})|\\bsunday\\b`, "i"), 0],
  [new RegExp(`(?<!${AR})ال(?:اثنين|اتنين)(?!${AR})|\\bmonday\\b`, "i"), 1],
  [new RegExp(`(?<!${AR})(?:ال)?ثلاثاء(?!${AR})|(?<!${AR})ال(?:ثلاثا|تلات|تلاته|تلاتاء)(?!${AR})|\\btuesday\\b`, "i"), 2],
  [new RegExp(`(?<!${AR})(?:ال)?اربعاء(?!${AR})|(?<!${AR})ال(?:اربع|اربعا)(?!${AR})|\\bwednesday\\b`, "i"), 3],
  [new RegExp(`(?<!${AR})(?:ال)?خميس(?!${AR})|\\bthursday\\b`, "i"), 4],
  [new RegExp(`(?<!${AR})(?:ال)?جمعه(?!${AR})|\\bfriday\\b`, "i"), 5],
  [new RegExp(`(?<!${AR})(?:ال)?سبت(?!${AR})|\\bsaturday\\b`, "i"), 6],
];

function keyToMs(key: string): number {
  return Date.parse(`${key}T00:00:00Z`);
}
function msToKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
function plusDays(key: string, n: number): string {
  return msToKey(keyToMs(key) + n * 86_400_000);
}

function dayInClause(clause: string, todayKey: string): string | null {
  const date = clause.match(/(?<!\d)(\d{1,2})\s*\/\s*(\d{1,2})(?![\d/])/);
  if (date) {
    const day = Number(date[1]);
    const month = Number(date[2]);
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      let year = Number(todayKey.slice(0, 4));
      let key = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      if (key < todayKey) {
        year += 1;
        key = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      }
      return key;
    }
  }
  for (const [re, weekday] of DAY_NAMES) {
    if (!re.test(clause)) continue;
    const todayWeekday = new Date(keyToMs(todayKey)).getUTCDay();
    return plusDays(todayKey, (weekday - todayWeekday + 7) % 7);
  }
  if (new RegExp(`(?<!${AR})بعد\\s+(?:بكره|بكرا)(?!${AR})|day after tomorrow`, "i").test(clause)) return plusDays(todayKey, 2);
  if (new RegExp(`(?<!${AR})(?:بكره|بكرا|غدا)(?!${AR})|\\btomorrow\\b`, "i").test(clause)) return plusDays(todayKey, 1);
  if (new RegExp(`(?<!${AR})(?:النهارده|الليله)(?!${AR})|\\btoday\\b|\\btonight\\b`, "i").test(clause)) return todayKey;
  return null;
}

/** The date key of the day this reply calls fully booked, or null when it calls no whole day full. */
export function deniedDay(reply: string, todayKey: string): string | null {
  const clauses = fold(reply).split(/[\n.!?؟،,؛;]/);
  for (const clause of clauses) {
    if (!DENIAL.some((re) => re.test(clause))) continue;
    if (ONE_HOUR.test(clause) || PART_OF_DAY.test(clause) || A_DENTIST.test(clause)) continue;
    const day = dayInClause(clause, todayKey);
    if (day && day >= todayKey) return day;
  }
  return null;
}

const EN_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The sentence sent instead: the day, its free times, and the usual closing question. */
export function dayOfferText(args: { dayKey: string; todayKey: string; times: string[]; english: boolean }): string {
  const { dayKey, todayKey, times, english } = args;
  const many = times.length > 1;
  if (english) {
    const d = new Date(keyToMs(dayKey));
    const label = `${EN_DAYS[d.getUTCDay()]} ${d.getUTCDate()}/${d.getUTCMonth() + 1}`;
    const day = dayKey === todayKey ? `Today (${label})` : dayKey === plusDays(todayKey, 1) ? `Tomorrow (${label})` : label;
    const clocks = times.map((t) => t.replace(/^0/, "")).join(" or ");
    return `${day} we have ${clocks} free. ${many ? "Shall I book one of them for you?" : "Shall I book it for you?"}`;
  }
  const prefix = dayKey === todayKey ? "النهارده " : dayKey === plusDays(todayKey, 1) ? "بكره " : "";
  const clocks = times.map(arabicTimeLabel).join(" أو ");
  return `${prefix}${arabicDayLabel(dayKey)} متاح الساعة ${clocks}. ${many ? "تحب حضرتك نثبت ميعاد فيهم؟" : "تحب حضرتك نثبت الميعاد ده؟"}`;
}
