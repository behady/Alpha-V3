import { normalizeReplyText } from "@/lib/patientMessaging";
import { parseDayWord } from "./dayWords";
import { readTimePreference } from "./slotPreference";

/**
 * What a patient meant, when the buttons were not tapped.
 *
 * The assistant used to have exactly two free doors: a tapped button and a typed digit. Everything
 * else — every greeting, every thank-you, every "where are you", every "I want to book" typed as
 * words — fell through to the AI, which costs a credit and is capped at three answers per
 * conversation. So a patient who opened the way Egyptians actually open ("لو سمحت" … "ازيك" … then
 * the real question) spent two thirds of the budget on courtesy and hit the give-up ladder with
 * their actual question. That is measured, not theoretical: the live test conversation spent one
 * of its three answers on the word "Hello".
 *
 * This layer sits between the digits and the model. Everything it recognises is answered from data
 * the clinic already has, for free, instantly — which leaves the paid path for the questions that
 * genuinely need judgement. It is a deliberately dumb keyword matcher, and that is the point: it
 * must never be the reason a message is misread, so anything it is not sure about it declines and
 * passes on down the chain.
 */

export type QuickIntent =
  /** "I want to talk to a person." Escapes every state, including a stuck booking loop. */
  | "human"
  /** Cancelling. Time-critical and currently thrown away. */
  | "cancel"
  /** Moving an appointment. */
  | "reschedule"
  /** Running late — a message with a fifteen-minute shelf life. */
  | "late"
  /** "I'm on my way" — answered warmly in code and pushed to the desk; never a hand-off. */
  | "arriving"
  /** A question about an appointment they already have. */
  | "my_appointment"
  /** Wants to book. */
  | "booking"
  /** "Are you open right now" — needs the clock, not just the hours. */
  | "open_now"
  /** Opening hours. */
  | "hours"
  /** Where the clinic is. */
  | "location"
  /** Wants the price list, with no service named. */
  | "price_list"
  /*
   * The questions no part of the system stored an answer to, until the clinic wrote one.
   *
   * Each of these reached a receptionist every single time — or reached the model, which had no
   * data and either handed off after charging a credit or answered from general dentistry
   * knowledge in the clinic's voice. With the matching fact filled in they are free and instant;
   * with it empty they still hand off, so an unconfigured clinic is no worse off than before.
   */
  | "walk_in"
  | "installments"
  | "offers"
  | "parking"
  | "insurance"
  | "duration"
  | "aftercare"
  /*
   * The three objections that end most sales conversations. Each used to be a dead end: "غالي"
   * reached the model with nothing to say, "هفكر" was a courtesy nobody followed up, "في أرخص"
   * was a handoff. Now each is answered from the clinic's own words and recorded as a lead.
   */
  | "expensive"
  | "thinking"
  | "competitor"
  /** "OK", "sure", a thumbs-up. Confirmation of something the clinic said. */
  | "ack"
  /** Thanks, praise, a closing. */
  | "thanks"
  /** A bare greeting with no question attached. */
  | "greeting"
  /**
   * An unhappy patient.
   *
   * Complaints are handed to a person under every circumstance — that is the clinic's rule and it
   * is not negotiable — so routing them through the model was paying a credit to arrive somewhere
   * the free path reaches instantly. It also cost a turn: the model only saw the message on the
   * SECOND send, so an angry patient's first message was answered with the cheerful booking menu.
   */
  | "complaint";

export function normalize(raw: string): string {
  return normalizeReplyText(raw)
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[:؛;]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Whole-word or whole-phrase containment, with a leading و split off so `وعايز` still matches.
 *
 * Both sides go through the same normaliser. That is not a detail: the normaliser folds ى→ي and
 * ة→ه, so a keyword written the correct way — `على مرات` — could never match the folded text
 * `علي مرات`, and the intent silently never fired. Normalising the needle here means the lists
 * can be written in ordinary Arabic and still work.
 */
export function has(text: string, needles: string[]): boolean {
  const loose = text.replace(/(^|\s)و(?=\S{2,})/g, "$1و ");
  for (const raw of needles) {
    const n = normalize(raw);
    if (!n) continue;
    if (` ${text} `.includes(` ${n} `)) return true;
    if (` ${loose} `.includes(` ${n} `)) return true;
  }
  return false;
}

/** Emoji that mean "received, thanks" and nothing else. */
const ACK_EMOJI = /^[\p{Extended_Pictographic}‍️\s]+$/u;
const ACK_EMOJI_ALLOWED = ["👍", "👌", "✅", "🙏", "❤", "❤️", "😊", "🌹", "💐", "🤝", "☺"];

const HUMAN = [
  "عايز اكلم حد", "عاوز اكلم حد", "اكلم حد", "عايز حد", "عاوز حد", "حد يكلمني", "حد يرد عليا",
  "عايز اتكلم", "ممكن اكلم حد", "موظف", "الاستقبال", "حد من الاستقبال", "بشري", "مش عايز بوت",
  // "الدكتور" on its own is not a request for a person: "الدكتور كتبلي إيه؟", "الدكتور قال
  // إيه؟", "مين الدكتور؟" are questions ABOUT the dentist, and reading them as "put me through"
  // sent a patient asking about their own prescription to an empty reception desk at 4am.
  "عايز ادكتور", "عايز اكلم الدكتور", "ممكن اكلم الدكتور", "وصلني بالدكتور",
  "customer service", "talk to someone", "human", "agent", "operator",
];
const CANCEL = [
  "مش هعرف اجي", "مش هقدر اجي", "مش هاجي", "مش جاي", "مش هينفع اجي", "هلغي", "الغي الحجز",
  // The replies a reminder actually gets when the answer is no.
  "مش هينفع", "مش هقدر", "مش هلحق", "مش هعرف", "معلش مش هعرف", "مش هينفع بكره", "مش هقدر بكره",
  "الغي", "الغيه", "الغيها", "كنسل", "cancel",
  "الغي الميعاد", "عايز الغي", "عاوز الغي", "معتذر", "اعتذر", "الغاء الحجز", "الغاء الميعاد",
  "cancel my appointment", "cant come", "can not come", "cancel booking",
];
const RESCHEDULE = [
  "اجل", "نأجل", "ناجل", "اجله", "اجلها", "تأجيل", "تاجيل", "عايز اغير الميعاد", "اغير الميعاد",
  "اغير المعاد", "نغير الميعاد", "عايز اعدل الميعاد", "ممكن نقدم الميعاد", "ممكن نأخر الميعاد",
  "بدل الميعاد", "reschedule", "postpone", "change my appointment", "move my appointment",
  // The reminder template's second button, and the ways people type the same thing.
  "تعديل الميعاد", "تعديل المعاد", "اعدل الميعاد", "نعدل الميعاد", "عايز اعدل",
];
const LATE = [
  "هتأخر", "هتاخر", "هوصل متأخر", "هوصل متاخر", "متأخر شويه", "متاخر شويه", "هتأخر شويه",
  "هتاخر شويه", "في زحمه هتأخر", "running late", "will be late", "im late",
];
/*
 * On the way to the clinic. These reached the desk as "the bot could not answer" (bot misses,
 * Dec 2026). With a day or a time in the message it is a booking ("انا جاى بكره"), and with a
 * question mark it is a question ("انتو في الطريق ده فين؟") — neither is arriving.
 */
const ARRIVING = [
  "بالطريق", "في الطريق", "فى الطريق", "انا جاي", "انا جايه", "انا جايا", "جاي اهو", "جايه اهو",
  "ورا معادي علطول", "ورا ميعادي علطول", "قربت اوصل", "قربت", "وصلت تحت", "انا تحت", "on my way", "omw",
];

export function isArriving(raw: string): boolean {
  if (/[?؟]/.test(raw)) return false;
  const text = normalize(raw);
  if (!text || !has(text, ARRIVING)) return false;
  if (parseDayWord(raw, "2000-01-01")) return false;
  return readTimePreference(raw) === null;
}

const MY_APPOINTMENT = [
  "ميعادي", "معادي", "موعدي", "حجزي", "ميعادي امتى", "الميعاد بتاعي", "المعاد بتاعي",
  "الموعد بتاعي", "الحجز بتاعي", "معايا ميعاد", "معايا حجز", "عندي ميعاد", "عندي حجز",
  "ميعادي الساعه كام", "ميعادي امتي", "اكد الميعاد", "تأكدولي الميعاد", "تاكدولي الميعاد",
  "my appointment", "my booking",
];
const BOOKING = [
  "احجز", "حجز", "اححز", "عايز احجز", "عاوز احجز", "ممكن احجز", "نفسي احجز", "ابغى احجز",
  "عايز ميعاد", "عاوز ميعاد", "ممكن ميعاد", "عايز موعد", "ممكن موعد", "عايز اتكشف", "عايز كشف",
  "مواعيد فاضيه", "مواعيد فاضية", "ميعاد فاضي", "اقرب ميعاد", "اقرب موعد", "امتى فاضي",
  "المواعيد المتاحه", "المواعيد المتاحة", "في مواعيد", "احجزلي", "احجزلى",
  "book", "booking", "appointment", "a7gz", "ahgz", "3ayez a7gz", "3awz a7gz",
];
const OPEN_NOW = [
  "فاتحين دلوقتي", "فاتحين دلوقت", "مفتوح دلوقتي", "شغالين دلوقتي", "شغالين دلوقت",
  "انتو فاتحين", "انتوا فاتحين", "العياده فاتحه", "العياده مفتوحه", "فاتحين النهارده",
  "open now", "are you open", "still open",
];
const HOURS = [
  "مواعيد العمل", "مواعيدكم", "المواعيد بتاعتكم", "مواعيد العياده", "بتفتحوا", "بتقفلوا",
  "بتسكروا", "لحد امتى", "لحد امتي", "بتشتغلوا", "شغالين امتى", "الساعه كام بتفتحوا",
  "امتى بتفتحوا", "مواعيد الشغل", "بتفتحوا الجمعه", "اجازتكم", "الاجازه",
  "opening hours", "working hours", "what time do you open", "what time do you close",
];
const LOCATION = [
  "فين العياده", "فين العيادة", "فين مكانكم", "العنوان", "عنوانكم", "عنوان العياده",
  "مكانكم فين", "المكان فين", "فين بالظبط", "لوكيشن", "اللوكيشن", "لوكيشن العياده",
  "ابعتلي اللوكيشن", "ابعتلي العنوان", "جوجل ماب", "google map", "location", "address",
  "where are you", "where is the clinic", "pin",
];
const PRICE_LIST = [
  "قايمه الاسعار", "قائمة الاسعار", "الاسعار", "اسعاركم", "قائمه الاسعار", "ابعتلي الاسعار",
  "عايز الاسعار", "الاسعار عندكم", "price list", "your prices",
];
const WALK_IN = [
  "من غير ميعاد", "من غير حجز", "من غير معاد", "لازم ميعاد", "لازم حجز", "لازم معاد",
  "اجي على طول", "اجي مباشره", "ينفع اجي دلوقتي", "من غير ما احجز", "walk in", "walkin",
  "without appointment", "without booking",
];
const INSTALLMENTS = [
  "تقسيط", "بالتقسيط", "على مرات", "على دفعات", "دفعات", "اقساط", "قسط", "بالاقساط",
  "ادفع على مرتين", "instalment", "installment", "instalments", "installments", "payment plan",
];
const OFFERS = [
  "خصم", "خصومات", "تخفيض", "تخفيضات", "عرض", "عروض", "في عرض", "في خصم", "اوفر",
  "discount", "offer", "offers", "promotion",
];
const PARKING = [
  "باركن", "باركنج", "ركنه", "اركن", "مكان للعربيه", "جراج", "جراچ", "parking", "park my car",
];
const INSURANCE = [
  "تامين", "تأمين", "التامين", "بتتعاملوا مع تامين", "شركة تامين", "تامين طبي", "كارت طبي",
  "insurance", "insured", "medical card",
];
const DURATION = [
  "بياخد قد ايه", "بتاخد قد ايه", "بياخد وقت", "بتاخد وقت", "قد ايه وقت", "الجلسه قد ايه",
  "هقعد قد ايه", "بياخد كام ساعه", "المده", "مده الجلسه", "كام جلسه", "كام جلسات",
  "how long does it take", "how long", "how many sessions",
];
const AFTERCARE = [
  "بعد الحشو", "بعد التنظيف", "بعد التركيب", "بعد الجلسه", "ينفع اكل بعد", "اكل ايه بعد",
  "اشرب بعد", "اغسل سناني بعد", "تعليمات بعد", "after the filling", "after treatment",
];

const ACK = [
  "تمام", "اوك", "ok", "okay", "ماشي", "حاضر", "اكيد", "ايوه", "ايوة", "اه", "هحضر",
  "هاجي", "هجي", "ان شاء الله", "انشاءالله", "تمام شكرا", "اوك ماشي", "تمام يا فندم",
  "طيب", "تم", "عظيم", "noted", "sure", "fine", "will do",
  // The reminder template's first button ("تأكيد الحضور") arrives as its label.
  "تأكيد الحضور", "تاكيد الحضور", "تأكيد", "تاكيد", "اكد", "مؤكد", "confirm", "confirmed",
  // The recall template's "not now" button: a polite no, answered with one line and no menu.
  "مش دلوقتي", "مش دلوقت",
  // The check-in template's first button.
  "كله تمام", "كله تمام الحمد لله", "الحمد لله تمام", "احسن", "بقيت احسن",
];
const THANKS = [
  // "تسلمي": the assistant introduces herself as a woman, and patients thank her that way.
  "شكرا", "شكرآ", "متشكر", "متشكره", "مشكور", "تسلم", "تسلمي", "تسلمو", "تسلم ايدك", "تسلم ايديكم",
  "ربنا يخليك", "ربنا يكرمك", "جزاكم الله خيرا", "الله يكرمكم", "شكرا جزيلا", "شكرا ليكم",
  "thanks", "thank you", "thx", "appreciated",
];
const COMPLAINT = [
  "مش نظام", "ده مش نظام", "اسلوب وحش", "معامله وحشه", "المعامله وحشه", "زعلان", "زعلانه",
  "متضايق", "متضايقه", "مستني ساعه", "مستني كتير", "قعدت مستني", "تاخير", "التاخير",
  "محدش رد", "مفيش حد رد", "بعتلكوا ومحدش رد", "هشتكي", "هعمل شكوي", "شكوى", "شكوي",
  "تجربه سيئه", "مش هرجع تاني", "ندمت", "فلوسي", "ضيعتوا وقتي", "وحش اوي", "زفت",
  "complaint", "unacceptable", "terrible service", "very disappointed", "waste of time",
];
const COURTESY_OPENER = [
  "لو سمحت", "لو سمحتوا", "من فضلك", "من فضلكم", "ممكن سؤال", "عندي سؤال", "عندي استفسار",
  "ممكن استفسار", "ممكن اسأل", "ممكن اساله", "excuse me", "quick question", "a question",
];
/**
 * A booking for somebody else.
 *
 * "عايز احجز لمراتي" booked the husband: the flow resolved the patient from the sender's phone
 * and never read who the visit was for. When one of these appears beside a booking, the flow asks
 * for the other person's name before it asks for a day.
 */
const RELATIVE_WORDS = [
  "لمراتي", "لجوزي", "لابني", "لبنتي", "لولدي", "لوالدتي", "لوالدي", "لامي", "لابويا", "لاخويا",
  "لاختي", "لجدي", "لجدتي", "لخالتي", "لعمتي", "لعمي", "لخالي", "للولد", "للبنت", "لحد",
  "لمامتي", "لبابا", "لماما", "لابنى", "لبنتى", "لطفلي", "للطفل", "لعيالي", "لولادي",
  "مراتي", "جوزي", "ابني", "بنتي", "والدتي", "والدي", "امي", "ابويا",
  "for my wife", "for my husband", "for my son", "for my daughter", "for my mother", "for my father", "for my kid",
];

export function mentionsRelative(raw: string): boolean {
  return has(normalize(raw), RELATIVE_WORDS);
}

const EXPENSIVE = [
  "غالي", "غاليه", "غالي اوي", "غاليين", "غاليه اوي", "السعر عالي", "السعر كبير", "السعر كتير",
  "كتير عليا", "كتير اوي", "مبلغ كبير", "مش قادر ادفع", "مش هقدر ادفع", "مش معايا", "فوق ميزانيتي",
  "اكتر من ميزانيتي", "مش هقدر على المبلغ", "expensive", "too expensive", "too much", "pricey",
  "cant afford", "can't afford", "over my budget",
];
const THINKING = [
  "هفكر", "هفكر وهرد", "هفكر وارد", "خليني افكر", "لسه هفكر", "هشوف وهرد", "هشوف وارد", "هرجعلك",
  "هبقى اكلمك", "هبقي اكلمك", "هبقى ابعتلك", "هبقي ابعتلك", "هبقى ارد", "هبقي ارد", "هستشير",
  "هسال واقولك", "هشاور", "let me think", "ill think", "i'll think", "will get back", "get back to you",
  "ill let you know", "i'll let you know",
];
const COMPETITOR = [
  // Named against another place, not against an alternative material: "في بديل ارخص من الزيركون"
  // is a treatment question for the model, "في مكان ارخص" is somebody walking away.
  "مكان ارخص", "مكان تاني ارخص", "عياده ارخص", "عياده تانيه ارخص", "غيركم ارخص", "انتو اغلى",
  "اغلى من غيركم", "ليه اغلى", "لقيت ارخص", "عرض احسن في مكان", "cheaper elsewhere", "other clinic is cheaper",
  "another clinic is cheaper", "you are more expensive",
];

/** A message with one of these in it is asking something, whatever else it says. */
const QUESTION_WORDS = [
  "بكام", "كام", "ايه", "ازاي", "امتي", "فين", "ينفع", "ممكن", "هل", "بتعملوا", "بتعملو", "عندكم",
  "عندكو", "how", "what", "when", "where", "can", "do you",
];

/** Money words that are not in PRICE_LIST because alone they are not a request for the list. */
const PRICE_WORDS = ["سعر", "السعر", "اسعار", "الاسعار", "بكام", "كام", "تكلفه", "التكلفه", "price", "cost", "how much"];

/**
 * The patient asked what something costs. No bare "كام": "الساعة كام" and "عندكم كام فرع" ask
 * the time and the branches, not a price.
 */
const PRICE_ASK = [
  "سعر", "السعر", "سعره", "سعرها", "اسعار", "الاسعار", "بكام", "بكم", "تكلفه", "التكلفه", "تكلفته", "تكلفتها",
  "تمن", "التمن", "price", "prices", "cost", "how much",
];

export function asksPrice(raw: string): boolean {
  const text = normalize(raw);
  return Boolean(text) && has(text, PRICE_ASK);
}

/**
 * Is this message asking something, rather than answering the question the bot just put?
 *
 * The bot asks for a name and gets "اسعار حشو العادى كام"; it lists dentists and gets "قولي
 * السعر الأول". Both were taken as the answer to the bot's question — one patient was registered
 * under the name "how much is a filling". A question mark, a question word or a money word means
 * the patient changed the subject, and the subject they changed to is what gets answered.
 */
export function looksLikeQuestion(raw: string): boolean {
  if (/[?؟]/.test(raw)) return true;
  const text = normalize(raw);
  if (!text) return false;
  return has(text, QUESTION_WORDS) || has(text, PRICE_WORDS);
}

const GREETING = [
  "السلام عليكم", "سلام عليكم", "سلام", "صباح الخير", "مساء الخير", "صباح النور", "اهلا",
  "اهلين", "هاي", "هلا", "مرحبا", "ازيك", "ازيكم", "عامل ايه", "الو", "السلام",
  "hi", "hello", "hey", "good morning", "good evening", "salam", "asalamo 3alikom",
];

/**
 * The intent behind a free-text message, or null to let the rest of the chain decide.
 *
 * Order is the whole design. A message can honestly contain several of these — "تمام هحجز بكره"
 * is an acknowledgement AND a booking — and the one that costs the patient most to have missed
 * wins. So a request for a person outranks everything, the time-critical ones (cancelling, running
 * late) come next because they expire, and courtesy comes last because it is the only category
 * where being wrong costs nothing.
 */
/**
 * "Not now." A polite no to the whole conversation, not to one question.
 *
 * The recall button's "مش دلوقتي" already reads as an acknowledgement so the bot answers it with
 * one gracious line. What it did not do was REMEMBER it: an hour later the quiet-nudge asked
 * "still with me?", and the next day the lead follow-up asked again — the exact sequence that
 * turns a "not now" into a STOP. A decline marks the conversation and snoozes the lead for a
 * person to pick up in two weeks; no automation writes to that number again meanwhile.
 */
const DECLINE = [
  "مش دلوقتي", "مش دلوقت", "مش دلوقتى", "بعدين", "لما افضى", "لما افضي", "مش محتاج", "مش محتاجه", "مش محتاجة",
  "مش عايز", "مش عايزه", "مش عايزة", "مش هحجز", "مش مهتم", "مش مهتمه", "مش مهتمة", "لا شكرا", "لأ شكرا", "لا متشكر",
  "خلاص شكرا", "مش حاليا", "مش حالياً", "في وقت تاني", "وقت تاني", "هفكر", "هشوف وابلغك", "هبلغك",
  // Too far to come. Said to a clinic with one address, that is a no — and it was being nudged.
  "بعيد عليا", "بعيد عليه", "بعيد علينا", "بعيد عني", "بعيد عنى", "المكان بعيد", "العنوان بعيد", "العياده بعيده عليا", "مشوار عليا", "too far",
  "not now", "later", "maybe later", "no thanks", "no thank you", "not interested", "some other time", "i'll think about it",
];

/**
 * Does the message say the clinic is too far? Whole words only, so a name or "بعيدا عن" in a long
 * sentence is not it, and a question about distance ("هو بعيد عن المترو؟") is a question.
 *
 * Read by the engine beside the thank-you: "لا شكرا بعيد عليا" is a refusal with a reason the
 * clinic can answer (another branch), not a courtesy. Asnany, 26/11/2026.
 */
const TOO_FAR = ["بعيد", "بعيده", "بعيدة", "مشوار", "too far", "far"];

export function saysTooFar(raw: string): boolean {
  if (/[?؟]/.test(raw)) return false;
  const text = normalize(raw);
  return Boolean(text) && has(text, TOO_FAR);
}

export function isDecline(raw: string): boolean {
  const text = normalize(raw);
  if (!text) return false;
  // A decline is short. "مش دلوقتي، بكرة الساعة 5 ينفع؟" is a booking with a preference in front.
  if (text.split(/\s+/).length > 6) return false;
  // "هو بعيد عن المترو؟" asks; it does not refuse.
  if (/[?؟]/.test(raw)) return false;
  return has(text, DECLINE);
}

/**
 * Is the patient asking where the clinic is?
 *
 * LOCATION above matches whole words only, which is right for picking ONE intent but missed the
 * real asks: "الموقع", and the typo "في انتظار اللوكيش" — a patient who asked three times for the
 * pin and got the street address three times. These are stems, read on their own and outside
 * quickIntent's order, because "الأحد 3 عصرا.. ابعتلي اللوكيشن" is a booking AND a location ask.
 */
const LOCATION_ASK: RegExp[] = [
  /لوك[يا]?ش/u, // لوكيشن، اللوكيشن، اللوكيش، لوكشن
  /عنوان(?!ي)/u, // not "عنواني": that is the patient's own address
  /خريط/u,
  /(^| )و?(ال)?(جوجل ?)?ماب(س)?( |$)/u,
  /(^| )و?(ال)?موقع(كم|ك|كو)?( |$)/u,
  /فين (العياده|مكانكم|مكان|المكان|بالظبط)|(المكان|مكانكم|العياده) فين|(^| )(انتو|انتوا|انتم) فين/u,
  /(^| )(اي|انهي) منطقه( |$)/u, // "من فضلكم في اي منطقة" (14/11, the same patient, before the pin)
  /\b(location|address|google maps?|directions|where (are|r) (you|u)|where is (the|your) clinic)\b/,
  /\b(send|drop|share)( me)?( the| a| your)? (pin|map)\b/,
];
/** "موقع على النت" is a website, not a place. */
const NOT_A_PLACE = /(^| )(النت|ويب|website|فيس|فيسبوك|انستا|انستجرام|الصفحه)( |$)/u;
/** "ابعتلي" / "تبعتلي" / "send": a request, whatever polite "later" or "I'll let you know" sits beside it. */
const SEND_VERB = /(^| )و?(ابعت|تبعت|ارسل|ترسل)|\bsend\b/u;

export function asksForLocation(raw: string): boolean {
  const text = normalize(raw);
  // "لا العنوان بعيد عليا" names the address to say no. "ماشي ابعتلي اللوكيشن وهبلغك" asks for it.
  if (!text || (isDecline(raw) && !SEND_VERB.test(text)) || NOT_A_PLACE.test(text)) return false;
  return LOCATION_ASK.some((re) => re.test(text));
}

export function quickIntent(raw: string): QuickIntent | null {
  const text = normalize(raw);
  if (!text) return null;

  // A message made only of friendly emoji is an acknowledgement, not a question. Before this it
  // was free text, so a thumbs-up was billed as one of the conversation's three AI answers.
  if (ACK_EMOJI.test(raw.trim()) && ACK_EMOJI_ALLOWED.some((e) => raw.includes(e))) return "ack";

  if (has(text, HUMAN)) return "human";
  // Beside asking for a person, because it means the same thing and is never said as calmly.
  if (has(text, COMPLAINT)) return "complaint";
  // Before cancelling: "مش هقدر ادفع" is a money objection wearing the "مش هقدر" of "I can't come".
  if (has(text, EXPENSIVE)) return "expensive";
  if (has(text, CANCEL)) return "cancel";
  if (has(text, LATE)) return "late";
  if (isArriving(raw)) return "arriving";
  if (has(text, RESCHEDULE)) return "reschedule";

  /*
   * "My appointment" before "an appointment". Both contain the same noun and they need opposite
   * answers: one is a lookup, the other opens the booking flow. Reading "الميعاد بتاعي بكره صح؟"
   * as a booking request would offer a patient who already has a slot a second one.
   */
  if (has(text, MY_APPOINTMENT)) return "my_appointment";

  /*
   * Walking in before booking, because "من غير حجز" and "لازم ميعاد" contain the booking words
   * and mean the opposite of booking. Reading them as a booking request opens the day list at a
   * patient who was asking whether they need one at all.
   */
  if (has(text, WALK_IN)) return "walk_in";
  if (has(text, BOOKING)) return "booking";

  // "Now" before "hours": they share every word, and only one of them needs a clock.
  if (has(text, OPEN_NOW)) return "open_now";
  if (has(text, HOURS)) return "hours";
  if (has(text, LOCATION)) return "location";
  if (has(text, PARKING)) return "parking";

  // Money questions before the generic price list: "في تقسيط" is not a request for prices.
  if (has(text, INSTALLMENTS)) return "installments";
  if (has(text, OFFERS)) return "offers";
  if (has(text, INSURANCE)) return "insurance";
  if (has(text, COMPETITOR)) return "competitor";
  if (has(text, PRICE_LIST)) return "price_list";

  if (has(text, AFTERCARE)) return "aftercare";
  if (has(text, DURATION)) return "duration";
  // After every concrete question: "هفكر بس التقويم بكام" is a price question, not a goodbye.
  if (!/[?؟]/.test(raw) && !has(text, QUESTION_WORDS) && has(text, THINKING)) return "thinking";

  /*
   * Courtesy last, and only when it is the whole message. "شكرا" alone is a closing; "شكرا، التقويم
   * بكام؟" is a price question wearing a polite hat, and answering the hat would waste the turn.
   */
  const tokens = text.split(" ").filter(Boolean);
  if (tokens.length <= 4) {
    if (has(text, ACK)) return "ack";
    if (has(text, THANKS)) return "thanks";
    if (has(text, GREETING)) return "greeting";
    /*
     * "لو سمحت" on its own — the doorknock. Egyptian WhatsApp is multi-message by default: the
     * courtesy arrives, then the greeting, then the real question. Each of those used to be a
     * paid answer, so the budget was gone before the patient had asked anything.
     */
    if (has(text, COURTESY_OPENER)) return "greeting";
  }
  // A greeting with a long tail is a greeting plus a question we could not read: let the model see
  // it whole rather than answering the "hello" and dropping the rest.
  return null;
}
