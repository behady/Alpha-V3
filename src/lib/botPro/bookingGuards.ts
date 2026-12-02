/**
 * Two questions the Pro brain's code asks before it lets a booking through, read from the chat
 * itself and not from what the model says about it.
 *
 *   - Has the patient been told about the appointment they already have? The model marks a second
 *     booking `extraAppointment`, and a model that ticks that on every booking (Gemini Flash-Lite
 *     did, 28/11/2026) books a second cleaning for someone who only forgot the first.
 *   - Has the patient seen, or named, the time being booked? "الأول" answered to a message that
 *     offered no times was booked into the first row of a list the patient never read.
 *
 *   - Did the patient speak of a second person at all? A booking "for someone else" asks for a
 *     new name and opens a new file on this phone; a model that picks it for the writer himself
 *     would give a known patient a second file.
 *
 * Pure functions of text: no model, no Firestore.
 *
 * Run: npm run test:pro-answer
 */
import { arabicTimeLabel } from "@/lib/arabicDateTime";
import type { AiThreadLine } from "@/lib/bot/aiReply";
import type { ProAppointment } from "./person";
import { normalizeForMatch } from "./tools";

/** Arabic-Indic (U+0660-0669) and Persian (U+06F0-06F9) digits to ASCII. */
const foldDigits = (s: string): string =>
  String(s || "")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

const fold = (s: string) => normalizeForMatch(foldDigits(s));

/** A number standing on its own: "8/11" is not inside "28/11", "6:00" is not inside "16:00". */
const stands = (text: string, token: string) => new RegExp(`(?<![\\d:/])${token.replace(/[/.]/g, "\\$&")}(?!\\d)`).test(text);

/** "2026-12-02" as the patient reads it: "2/12". */
function dayMonth(dateKey: string): string {
  const [, m, d] = String(dateKey || "").split("-").map(Number);
  return d && m ? `${d}/${m}` : "";
}

/** "06:00 PM" as the patient reads it: "6:00". */
function clockOf(time: string): string {
  return (foldDigits(arabicTimeLabel(time)).match(/\d{1,2}:\d{2}/) || [""])[0];
}

const clinicLines = (thread: AiThreadLine[]) => thread.filter((l) => l.author !== "patient").map((l) => foldDigits(l.text || ""));

/** The clinic's side of this chat has already named the date of an appointment the patient has. */
export function toldAboutAppointment(upcoming: ProAppointment[], thread: AiThreadLine[]): boolean {
  const said = clinicLines(thread);
  return upcoming.some((a) => {
    const date = dayMonth(a.date);
    return !!date && said.some((t) => stands(t, date));
  });
}

/** Folded forms (ة→ه, أ→ا): "زيادة", "إضافي", "كمان", and the English a patient would type. */
const WANTS_EXTRA = /زياد|اضافي|كمان|extra|additional|another/;

/** The patient's own message asks for one more appointment in so many words. */
export const asksForExtra = (question: string): boolean => WANTS_EXTRA.test(fold(question));

/**
 * Somebody else, as a patient writes them: family, a friend, "someone with me". Whole words after
 * the attached و / ل / ب / ال are taken off, so "لاختي" and "واختي" count and "بنتظر" does not.
 */
const OTHER_PEOPLE = new Set(
  [
    "مراتي", "زوجتي", "جوزي", "زوجي", "ابني", "بنتي", "ولدي", "اولادي", "ولادي", "عيالي", "طفلي", "طفلتي",
    "اخويا", "اخي", "اختي", "اخواتي", "امي", "ماما", "مامتي", "والدتي", "ابويا", "بابا", "والدي",
    "جدي", "جدتي", "خالي", "خالتي", "عمي", "عمتي", "حماتي", "حمايا", "خطيبتي", "خطيبي",
    "صاحبي", "صاحبتي", "صديقي", "صديقتي", "قريبي", "قريبتي", "زميلي", "زميلتي", "جاري", "جارتي",
    "wife", "husband", "son", "daughter", "kid", "kids", "mother", "mom", "father", "dad", "sister", "brother", "friend", "fiancee", "fiance",
  ].map(fold)
);
/** Said in more than one word. Folded; matched as written. */
const OTHER_PHRASES = [
  "حد معايا", "معايا حد", "حد تاني", "شخص تاني", "واحد تاني", "واحده تانيه", "احنا الاتنين", "لينا احنا",
  "هي كمان", "هو كمان", "ليا وليها", "ليا وليه", "بنت خال", "ابن خال", "بنت عم", "ابن عم", "اجيب", "هجيب", "جايب معايا",
  "with me", "both of us", "two of us", "someone else",
].map(fold);

/** "ولبنتي" as "ولبنتي", "لبنتي", "بنتي": the word, then without the joined و/ف, then without ل/ال/ب. */
function forms(word: string): string[] {
  const noAnd = word.replace(/^[وف]/, "");
  const strip = (w: string) => w.replace(/^(?:لل|ال|ل|ب)/, "");
  return [word, noAnd, strip(word), strip(noAnd)];
}

function namesAnotherPerson(text: string): boolean {
  const t = fold(text);
  if (OTHER_PHRASES.some((p) => t.includes(p))) return true;
  return t.split(/[^\p{L}]+/u).some((w) => !!w && forms(w).some((f) => OTHER_PEOPLE.has(f)));
}

/** The patient's own words, in this message or earlier in the chat, speak of a second person. */
export function mentionsAnotherPerson(question: string, thread: AiThreadLine[]): boolean {
  if (namesAnotherPerson(question)) return true;
  return thread.filter((l) => l.author === "patient").slice(-10).some((l) => namesAnotherPerson(l.text || ""));
}

/** The hour as Egyptians write it in words, folded. "ست" is left out: it is also "lady". */
const HOUR_WORDS: Record<number, string[]> = {
  1: ["واحده"],
  2: ["اتنين", "اثنين"],
  3: ["تلاته", "ثلاثه"],
  4: ["اربعه", "اربع"],
  5: ["خمسه", "خمس"],
  6: ["سته"],
  7: ["سبعه", "سبع"],
  8: ["تمانيه", "ثمانيه"],
  9: ["تسعه", "تسع"],
  10: ["عشره"],
  11: ["حداشر"],
  12: ["اتناشر"],
};

/** The patient's own message names this slot's hour: "6:30", "الساعة 6", "٦", "ستة". */
export function namesSlotTime(question: string, slotKey: string): boolean {
  const clock = clockOf(String(slotKey || "").split("|")[1] || "");
  if (!clock) return false;
  const hour = clock.split(":")[0];
  const q = fold(question);
  if (stands(q, clock) || stands(q, hour)) return true;
  return (HOUR_WORDS[Number(hour)] || []).some((w) => new RegExp(`(?<![\\p{L}])${w}(?![\\p{L}])`, "u").test(q));
}

/** An earlier message from the clinic offered this very slot: its date and its hour, in one message. */
export function slotWasSaid(slotKey: string, thread: AiThreadLine[]): boolean {
  const [day = "", time = ""] = String(slotKey || "").split("|");
  const date = dayMonth(day);
  const clock = clockOf(time);
  if (!date || !clock) return false;
  return clinicLines(thread).some((t) => stands(t, date) && stands(t, clock));
}

/** "لبنتي", "ولمراتي", "for my son": the person is who the booking is FOR, not only somebody coming along. */
function namesWhoItIsFor(text: string): boolean {
  const t = fold(text);
  if (/\bfor (my|our)\b/.test(t)) return true;
  return t.split(/[^\p{L}]+/u).some((w) => {
    const m = w.match(/^[وف]?(?:ل|لل)(.+)$/);
    return !!m && OTHER_PEOPLE.has(m[1]);
  });
}

/** The patient asked for an appointment FOR somebody else, in this message or one of their last six. */
export function askedForAnotherPerson(question: string, thread: AiThreadLine[]): boolean {
  if (namesWhoItIsFor(question)) return true;
  return thread.filter((l) => l.author === "patient").slice(-6).some((l) => namesWhoItIsFor(l.text || ""));
}

/** Folded. "متسجل الموعدان بنفسك", "ليه هتحولني", "متحولنيش", "احجزلي انت", "don't transfer me". */
const REFUSES_TRANSFER = /بنفسك|هتحولن|تحولني|تحولنيش|بلاش تحويل|من غير تحويل|خلصها انت|احجز\S* انت|سجل\S* انت|do it yourself|don.?t transfer|no transfer/;

/** The patient's own message turns down a transfer, or tells the assistant to do it itself. */
export const refusesTransfer = (question: string): boolean => REFUSES_TRANSFER.test(fold(question));
