/**
 * "I booked it for you" — said by the model on a turn where nothing was booked.
 *
 * Asnany, 21/12/2026: shown the times list, a patient answered "خمسة ان شاءالله"; the model wrote
 * "تمام، حجزت لحضرتك يوم الخميس 24/12 الساعة 5:00 م" as a plain answer. No booking tool was
 * called, her appointment stayed at 7:00, and the reminder she got the next day said 7:00. The
 * same evening another patient read "تم تسجيل بيانات حضرتك وهنأكد مع حضرتك ميعاد يوم 9/1" — no
 * appointment, and nobody at the desk was told.
 *
 * A booking exists only when the code wrote one, so a plain answer that says it is done is checked
 * here for either brain. Narrow on purpose: the model's own "done" in the first person, not a
 * question ("حضرتك حجزت قبل كده؟") or a condition ("لو حجزت النهارده"). And a sentence that names
 * the patient's real appointment — its clock, or its date when no clock is said — is a recap, and
 * stays. What is left goes to the desk with an honest line instead of a false one.
 */

const AR = "ء-يٱ-ۓ";

const DONE = new RegExp(
  [
    // "حجزت لحضرتك" / "حجزتلك" / "حجزنالك" / "حجزنا لحضرتك"
    `(?<![${AR}])حجز(?:ت|نا)\\s*ل(?:ك|كي|حضرتك)(?![${AR}])`,
    // "تم الحجز" / "تم حجز ميعادك" / "تم تأكيد الحجز" / "تم تأكيد ميعادك" / "تم تسجيل بيانات حضرتك"
    `(?<![${AR}])تم\\s+(?:ال)?حجز`,
    `(?<![${AR}])تم\\s+ت[أا]كيد\\s+(?:ال)?(?:حجز|ميعاد|موعد)`,
    `(?<![${AR}])تم\\s+تسجيل\\s+(?:ال)?(?:حجز|ميعاد|موعد|بيانات)`,
    `(?<![${AR}])اتحجز(?![${AR}])`,
    `(?<![${AR}])الحجز\\s+(?:تم|اتأكد|اتاكد)(?![${AR}])`,
    "\\bi(?:'ve| have)? booked\\b",
    "\\b(?:is|are|you're|you are) (?:now )?booked\\b",
    "\\bbooking (?:is )?(?:confirmed|done)\\b",
    "\\bappointment (?:is )?(?:confirmed|booked)\\b",
  ].join("|"),
  "i"
);

/** "لو تم الحجز…", "لما يتم الحجز", "بعد ما تم الحجز هنبعتلك": talk about a booking, not a claim. */
const HYPOTHETICAL = new RegExp(`(?<![${AR}])(?:لو|لما|اذا|إذا|عشان|علشان|قبل ما|بعد ما|أول ما|اول ما)\\s+[^.!؟?\\n]{0,25}$`);

/** Does this reply tell the patient a booking was made just now? */
export function saysBookingDone(text: string): boolean {
  const t = String(text || "");
  for (const sentence of t.split(/[.!؟?\n]+/)) {
    const m = sentence.match(DONE);
    if (!m) continue;
    if (HYPOTHETICAL.test(sentence.slice(0, m.index ?? 0))) continue;
    // "هل تم الحجز" is a question even without its mark.
    if (/(?:^|\s)هل\s*$/.test(sentence.slice(0, m.index ?? 0))) continue;
    return true;
  }
  return false;
}

const western = (s: string): string =>
  s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));

/**
 * Is the sentence about this real appointment? Its clock when the reply says a clock (12-hour, so
 * "7:00" matches 19:00); else its date as "24/12". A reply with neither names nothing real.
 *
 * `minutes` is the appointment's time as minutes after midnight; `dateKey` is YYYY-MM-DD.
 */
export function namesAppointment(text: string, appt: { dateKey: string; minutes: number | null }): boolean {
  const t = western(String(text || ""));
  const clocks = [...t.matchAll(/(\d{1,2}):(\d{2})/g)].map((m) => `${Number(m[1]) % 12}:${m[2]}`);
  if (clocks.length) {
    if (appt.minutes === null) return false;
    const own = `${Math.floor(appt.minutes / 60) % 12}:${String(appt.minutes % 60).padStart(2, "0")}`;
    return clocks.every((c) => c === own);
  }
  const [, month, day] = appt.dateKey.split("-").map(Number);
  if (!month || !day) return false;
  return new RegExp(`(?<!\\d)0?${day}\\s*[/-]\\s*0?${month}(?!\\d)`).test(t);
}

/** What the patient reads instead: true, and the desk is told in the same turn. */
export const BOOKING_TO_DESK_REPLY = "هأكد الميعاد مع الاستقبال وأرجع لحضرتك 🙏";
