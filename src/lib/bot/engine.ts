import { isOptOutReply, normalizeReplyText } from "@/lib/patientMessaging";
import type { BotFacts, BotScript } from "@/types/whatsapp";
import { voiceFor, type Gender } from "@/lib/arabicNames";
import { adGreetingLine, adSubjectText, type AdReferral } from "./adReferral";

/**
 * What the bot says next, given what it said last.
 *
 * A pure function on purpose. Everything that talks to Firestore, the gateway or the clock lives
 * in lib/bot/conversation and the webhook; this file is the part with the judgement in it, so it
 * can be exercised exhaustively in a test rather than by messaging a real phone and reading a real
 * patient's record afterwards — which is how the last two bugs had to be found.
 *
 * The rule underneath every branch: when the bot is unsure, a person takes over. A dental clinic
 * is not a shop, and a wrong answer here is not a wrong answer about a delivery date. Silence with
 * a handoff is always available and is always the safe move.
 */

/** Where a conversation has got to. Stored verbatim, so add rather than renumber. */
export type BotState =
  /** Nothing said yet, or the last exchange expired. */
  | "new"
  /** The menu has been sent; we are waiting for a choice. */
  | "awaiting_choice"
  /** Asked once more after something unrecognised. One retry only. */
  | "reprompted"
  /** Asked an unrecognised sender for their name, to create their patient record. */
  | "booking_name"
  /** The branches were sent; waiting for the pick (only clinics with two or more). */
  | "booking_branch"
  /** A dentist list was sent; waiting for the pick (only clinics with several dentists). */
  | "booking_doctor"
  /** A list of days was sent; waiting for the patient to pick one. */
  | "booking_day"
  /** A list of times for the chosen day was sent; waiting for a pick. */
  | "booking_time"
  /** Several people's names and times were read out; waiting for a yes before anything is booked. */
  | "booking_group"
  /** A human owns this conversation now. The bot stays quiet until it expires. */
  | "handed_off";

/**
 * Work the engine wants done but cannot do itself — everything that needs Firestore or a clock.
 *
 * The engine stays pure: it decides WHAT happens (list the days, book slot 3) and the caller
 * performs it and composes the visible text. The alternative — the engine returning finished
 * prose about data it never saw — is how a bot confirms an appointment that was never written.
 */
export type BotAction =
  /** On the way: the reply is already written; the caller pushes the desk. */
  | { type: "arriving" }
  | { type: "list_doctors" }
  /** The branch the patient chose: a tap carries its id, a typed number its place on the list. */
  | { type: "pick_branch"; branchId: string }
  | { type: "pick_branch"; index: number }
  /** Typed pick from the stored dentist list; index 1-based, last row is "any". */
  | { type: "list_days_doctor_index"; index: number }
  /** `doctorName` empty means "any chair". Travels inside tap ids so stale taps stay exact. */
  | { type: "list_days"; doctorName?: string }
  /** `index` is 1-based, exactly the number the patient typed. */
  | { type: "list_times"; index: number }
  | { type: "book"; index: number }
  /** A tapped day button — the date travels IN the id, so the tap is stale-proof. */
  | { type: "list_times_date"; dateKey: string; doctorName?: string }
  /** A tapped time button — date and time both travel in the id. */
  | { type: "book_slot"; dateKey: string; time: string; doctorName?: string }
  /**
   * An unrecognised sender told us their name; create the patient, then continue booking.
   * `forRelative` means the name is somebody else's — the sender is booking for a wife, a child,
   * a parent — and the record is theirs, not the sender's.
   */
  | { type: "register"; name: string; forRelative?: boolean; /** The writer is one of them, or the only one: "ليا", "انا ومنى احمد" (party.nameAnswer). */ self?: "with" | "bare"; /** Two or more people named in the one answer. */ names?: string[] }
  /** "تمام" to the names and times just read out: book them all. */
  | { type: "group_yes" }
  /** Neither a yes nor new names, with no model to ask: read the same offer out again. */
  | { type: "group_again" }
  /** Different names at the group offer, with no model to ask: offer again for these. `only` = nobody else; no names with it = the sender alone. */
  | { type: "group_names"; names: string[]; only?: boolean }
  /**
   * "تمام" / "اوك" / 👍. Mostly a reply to the clinic's own reminder, so the caller checks for an
   * appointment in the next two days and confirms it — that reply is a patient saying "I'll be
   * there", and it used to be answered with a menu.
   */
  | { type: "ack" }
  /** The reply was not a valid pick; show the same options again. */
  | { type: "relist" }
  /** Read this patient's next appointment out of the calendar and tell them about it. */
  | { type: "my_appointment" }
  /**
   * A cancellation, a reschedule request, or "I am running late".
   *
   * The bot deliberately does not act on any of these itself. Moving somebody's slot on a keyword
   * match is the kind of confident wrong that a clinic pays for twice, so the appointment is
   * looked up, a person is alerted with it in hand, and the patient is told that happened. What
   * changes versus before is only that the message stops being thrown away.
   */
  | { type: "appointment_change"; kind: "cancel" | "reschedule" | "late" }
  /**
   * Move an existing appointment through the same day/time lists booking uses.
   *
   * "عايز اغير الميعاد" used to be a handoff. It is the commonest request after booking itself
   * and the one the calendar can answer alone: find the appointment, offer days, move it.
   */
  | { type: "reschedule_start" }
  /** Is the clinic open at this exact moment? Needs the clock, which the engine does not have. */
  | { type: "open_now" }
  /** The clinic's own service list, rendered from Firestore. */
  | { type: "price_list" }
  /**
   * Free text nobody understood, on a clinic that switched the AI fallback on. The caller runs
   * the model; the engine only decides that this message has earned the expensive path — which
   * is exactly the clinic's cost model: buttons free, AI only for what buttons cannot do.
   */
  | {
      type: "ai";
      question: string;
      /** The message is a symptom and the clinic chose dentist mode: answer as one, then book. */
      clinical?: boolean;
    };

/**
 * A button tap, decoded from the id the button carried.
 *
 * WhatsApp lets a patient tap buttons on ANY earlier message, however old, and the first live
 * test did exactly that: a tap on a stale menu was read against the CURRENT step's numbering and
 * booked the wrong day. So tap ids carry their whole meaning — `d2026-08-30` is that date
 * whenever it is tapped, `t2026-08-30|04:30 PM` is that exact slot — and interpreting them needs
 * no conversation state at all. Typed digits remain stateful; only they need the stored lists.
 */
export function parseTapId(
  text: string
):
  | { kind: "menu"; choice: "1" | "2" | "3" }
  | { kind: "branch"; branchId: string }
  | { kind: "doctor"; doctorName: string }
  | { kind: "day"; dateKey: string; doctorName: string }
  | { kind: "time"; dateKey: string; time: string; doctorName: string }
  | { kind: "back_menu" }
  | { kind: "back_days" }
  | null {
  const t = text.trim();
  if (t === "m1" || t === "m2" || t === "m3") return { kind: "menu", choice: t[1] as "1" | "2" | "3" };
  if (t === "back_menu") return { kind: "back_menu" };
  if (t === "back_days") return { kind: "back_days" };
  if (t.startsWith("br|")) return { kind: "branch", branchId: t.slice(3).trim() };
  if (t.startsWith("dr|")) return { kind: "doctor", doctorName: t.slice(3).trim() };
  const day = /^d(\d{4}-\d{2}-\d{2})(?:\|(.*))?$/.exec(t);
  if (day) return { kind: "day", dateKey: day[1], doctorName: (day[2] || "").trim() };
  const time = /^t(\d{4}-\d{2}-\d{2})\|([^|]+)(?:\|(.*))?$/.exec(t);
  if (time) return { kind: "time", dateKey: time[1], time: time[2].trim(), doctorName: (time[3] || "").trim() };
  return null;
}

export interface BotContext {
  /** Clinic display name, for the greeting. */
  clinicName: string;
  /** The patient's name when we know them; absent for a number we do not recognise. */
  patientName?: string;
  /** Opening hours, already formatted for reading. Empty when the clinic has not set any. */
  hoursText?: string;
  /** Where the clinic is. Empty when unset. */
  addressText?: string;
  /** The clinic's phone, for the one message that tells a patient to ring it. */
  clinicPhone?: string;
  /** Answers the clinic wrote for the questions its data cannot supply. Any field may be absent. */
  facts?: BotFacts;
  /** The clinic's own trigger→reply scripts. Checked before every built-in answer (lib/bot/scripts). */
  scripts?: BotScript[];
  /** The clinic wrote an offer and its end date has passed: `facts.offers` is blank on purpose. */
  offersExpired?: boolean;
  /**
   * The ad or post this person arrived from. The greeting names it, the clinic's scripts are
   * matched against it, and the model is told — a person who tapped a whitening ad is asking
   * about whitening before they have typed a word.
   */
  ad?: AdReferral;
  /** The offer sentence for the ad's service, when the clinic wrote one (caller resolves it). */
  adOfferLine?: string;
  /**
   * This turn is not a message: the person opened the chat from an ad and has not typed yet.
   * Greet, name the ad, offer the menu — and nothing else, since there is nothing to answer.
   */
  welcome?: boolean;
  /** A switched clinic's campaign welcome, set only on an ad's first message (rules/welcome). */
  welcomeBubbles?: string[];
  /** The patient has an appointment within two days — a one-word "تمام" then confirms it. */
  hasSoonAppointment?: boolean;
  /** Guessed from the patient's name, so the reply is not addressed to every woman as a man. */
  gender?: Gender;
  /** A day the patient named in THIS message ("بكره", "الخميس"), as a date key. */
  dayWord?: string;
  /** The branch the patient named in THIS message, when they were asked (lib/bot/branchChoice). */
  branchNamed?: string;
  /** A service the patient named in this message, matched against the clinic's own list. */
  serviceMatch?: string;
  /** This message asks to book for somebody else. */
  relative?: boolean;
  /** The name being collected is a relative's (stored on the conversation by the caller). */
  forRelative?: boolean;
  /** Several names were asked for, or said to be coming: every line of the answer is a person. */
  severalNames?: boolean;
  /** Whether real booking can be offered: schedule configured AND the sender is a known patient. */
  canOfferBooking?: boolean;
  /**
   * Schedule configured, real phone in hand, but nobody on file for it — a NEW patient. Booking
   * asks their name first and creates the record, exactly as the public booking page does.
   */
  canRegister?: boolean;
  /**
   * WhatsApp hid the sender's number (a lid) and they have not typed it yet. Booking asks for the
   * number instead of handing off; everything else is answered as for any stranger.
   */
  phoneHidden?: boolean;
  /** How many dentists the clinic has. Two or more and booking starts by choosing one. */
  doctorCount?: number;
  /**
   * Whether the AI fallback may run for THIS message: the clinic switched it on AND this
   * conversation still has AI answers left in its budget. The caller owns both facts.
   */
  aiAvailable?: boolean;
  /**
   * Sales mode: the model leads. Every informational message goes to it; the fixed routes keep
   * safety, the calendar actions, and the two one-word courtesies that confirm an appointment.
   */
  aiFirst?: boolean;
  /**
   * The bot's previous message carried the numbered menu (or said "send 3 to change it"), so a
   * bare digit now is a menu key. Without it, in salesperson mode a digit answers whatever the
   * model last asked: "3:00 or 6:00?" → "٣" is three o'clock, not "talk to a person".
   */
  menuShown?: boolean;
  /** Settings → WhatsApp: what a symptom gets — a person (default) or the AI as a dentist first. */
  clinicalMode?: "handoff" | "dentist";
  /**
   * A person holds this thread: staff took it over, wrote inside the claim minutes, or asked the
   * patient something the patient is now answering (lib/bot/staffHold). Not a bot-raised flag.
   */
  heldByStaff?: boolean;
  /**
   * How many numbered options the last booking message listed. The options themselves live in
   * the conversation document; the engine only needs to know whether "4" is a choice or noise.
   */
  optionCount?: number;
  /** The times list ("HH:MM", in list order) when the last list was times: "2- 4:00" is checked against it. */
  optionTimes?: string[];
}

export interface BotDecision {
  /** What to send. Empty means say nothing at all — unless `action` asks the caller to compose. */
  reply: string;
  /** Data work for the caller; when set, the caller builds the reply text. */
  action?: BotAction;
  next: BotState;
  /**
   * Put this conversation in front of a person.
   *
   * Set on every path the bot cannot finish itself, including the ones where it also sends a
   * holding reply — the patient is told someone is coming, and someone actually has to come.
   */
  handoff: boolean;
  /** Short machine-readable note for the conversation log, so a quiet turn is explainable. */
  reason: string;
}

const SILENT = (next: BotState, reason: string): BotDecision => ({ reply: "", next, handoff: false, reason });

/**
 * Things a patient sends that must never be answered by a machine.
 *
 * The judgement lives in lib/bot/clinicalTriage, which matches whole words rather than fragments —
 * see the note there for why a substring scan turned "the appointments" into a medical emergency
 * and let a knocked-out tooth through. Re-exported so callers keep one import.
 */
export { needsHuman, triageMessage } from "./clinicalTriage";
import { needsHuman, triageMessage } from "./clinicalTriage";
import { competitorReply, expensiveReply, offersExpiredReply, thinkingReply } from "./sales";
import { asksForLocation, looksLikeQuestion, quickIntent, saysTooFar, type QuickIntent } from "./quickAnswers";
import { agreesToGroup, justOne, nameAnswer, takesBack } from "./party";
import { matchScript } from "./scripts";
import { mapLinesBesideAddress } from "./careNote";

/*
 * The voice.
 *
 * Every reply used to address the patient as a man with a bare imperative — `معاك`, `ابعت`,
 * `اختار` — in a specialty where most adult patients are women, and with a formal-Arabic phrase
 * every few lines (`شكراً لتواصلك`, `في انتظارك`). Egyptians read that texture as a call-centre
 * template. A receptionist says `حضرتك`, softens the imperative, and inflects for who is in front
 * of her; the name on the record is enough to do the same.
 */
function greeting(ctx: BotContext): string {
  const v = voiceFor(ctx.gender ?? "unknown");
  const who = ctx.patientName?.trim() ? ` يا ${ctx.patientName.trim()}` : "";
  const lines = [
    `أهلاً بحضرتك${who} 👋`,
    `${v.withYou} المساعد الآلي لـ *${ctx.clinicName}*.`,
    // Somebody who tapped an ad is told, first, that they reached the place the ad was about.
    // The menu below is the same; what changes is that the opening line is about THEIR reason.
    ...(ctx.ad ? ["", adGreetingLine(ctx.ad, { offerLine: ctx.adOfferLine })] : []),
    "",
    `${v.send} رقم الاختيار:`,
    ctx.canOfferBooking ? "*1* — حجز موعد" : "*1* — التحدث مع الاستقبال للحجز",
    "*2* — مواعيد العمل والعنوان",
    "*3* — التحدث مع الاستقبال",
  ];
  return lines.join("\n");
}

function hoursAndAddress(ctx: BotContext): string {
  const lines: string[] = [`🏥 *${ctx.clinicName}*`];
  if (ctx.hoursText?.trim()) {
    lines.push("", "🕐 *مواعيد العمل:*", ctx.hoursText.trim());
  }
  if (ctx.addressText?.trim()) {
    lines.push("", "📍 *العنوان:*", ctx.addressText.trim());
  }
  if (!ctx.hoursText?.trim() && !ctx.addressText?.trim()) {
    // Nothing configured. Saying so beats inventing hours, and beats an empty message.
    return "الاستقبال هيبعتلك مواعيد العمل والعنوان حالاً.";
  }
  const v = voiceFor(ctx.gender ?? "unknown");
  lines.push("", `لأي حاجة تانية ${v.send} *3* وحد من الاستقبال هيرد على حضرتك.`);
  return lines.join("\n");
}

const HANDOFF_REPLY = "تمام، حد من الاستقبال هيتواصل مع حضرتك في أقرب وقت 🙏";
/** A lid sender who wants to book: the number first, because WhatsApp did not pass it on. */
export const ASK_PHONE_REPLY = "عشان نحجزلك ميعاد، ابعتلنا رقم موبايلك الأول 📱 (واتساب مش بيظهرلنا رقم حضرتك).";

/*
 * The model's sentence when it chose to open the booking for a hidden number. A promise of times
 * ("هختارلك أقرب ميعاد متاح 👇", "ثواني بدورلك") can never be kept until the number comes, so
 * those sentences go; the kind words stay. If what is left already asks for the number, it is
 * sent as it is; otherwise the ask is added. 18/12/2026: a patient in pain waited for times
 * that never came, and Haiku kept the promise 4 times in 4 even with the rule in the prompt.
 */
const TIME_PROMISE = /👇|هختار|هشوف|هدور|هدوّر|بدور|بدوّر|بفتح|هفتح|ثواني|ثانية|لحظة|لحظات|أقرب ميعاد|اقرب ميعاد|المواعيد المتاحة|مواعيد متاحة/;
const ASKS_NUMBER = /رقم (?:موبايل|الموبايل|تليفون|التليفون|تلفون|الهاتف|هاتف)|رقمك/;

export function hiddenNumberReply(intro: string): string {
  const kept: string[] = [];
  for (const sentence of intro.split(/\n+|(?<=[.!؟?])\s+/).map((x) => x.trim()).filter(Boolean)) {
    if (!TIME_PROMISE.test(sentence)) {
      kept.push(sentence);
      continue;
    }
    // "أحسن حاجة الدكتور يشوفك، وهختارلك أقرب ميعاد 👇": the clauses before the promise stay.
    const before: string[] = [];
    for (const clause of sentence.split("،")) {
      if (TIME_PROMISE.test(clause)) break;
      before.push(clause.trim());
    }
    const head = before.filter(Boolean).join("، ");
    if (head) kept.push(/[.!؟?]$/.test(head) ? head : `${head}.`);
  }
  const text = kept.join(" ").trim();
  if (!text) return ASK_PHONE_REPLY;
  return ASKS_NUMBER.test(text) ? text : `${text}\n\n${ASK_PHONE_REPLY}`;
}

/**
 * The reply to a message that needs a clinician.
 *
 * It tells the patient to ring if it is urgent, so it has to hand them the number to ring. The
 * fixed version of this string did not: a swollen face at 1am was told to phone the clinic and
 * given nothing to phone, on a channel where looking the number up means leaving the conversation.
 */
export function clinicalReplyText(clinicPhone?: string): string {
  /*
   * Written to be read by somebody in pain, or by a parent asking about their child.
   *
   * The old wording — "your message has reached us, this message needs someone from the clinic to
   * look at it themselves" — described the clinic's internal procedure to a person who had just
   * said their face was swollen. It is the one reply the model never gets to soften, because
   * triage runs before the model precisely so that these messages cannot be answered by it, so it
   * has to carry its own warmth.
   */
  return `ألف سلامة عليك 🙏\nالكلام ده لازم الدكتور يشوفه بنفسه عشان نطمن عليك، وأنا بوصّل رسالتك للعيادة دلوقتي حالاً.\n\n${urgentCallLine(clinicPhone)}`;
}

/**
 * Where to call when it cannot wait.
 *
 * Kept apart from the sentence in front of it because those two things answer to different
 * masters: the number must appear on every medical handoff, word for word, while the sentence
 * introducing it is better written fresh each time by whoever is actually talking to the patient.
 */
export function urgentCallLine(clinicPhone?: string): string {
  return clinicPhone?.trim()
    ? `لو الموضوع مستعجل، كلمنا على طول على ${clinicPhone.trim()}`
    : "لو الموضوع مستعجل، كلمنا على تليفون العيادة على طول.";
}

/** A bare number 1..99 in any digit script, or null. "٣" and "3." are the same answer. */
export function numberChoice(text: string): number | null {
  const n = normalizeReplyText(text)
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  if (!/^\d{1,2}$/.test(n)) return null;
  return parseInt(n, 10);
}

/**
 * A numbered list line pasted or typed back: "2- 4:00", "1 - السبت 19/12", "3) 5:00 م".
 *
 * Asnany, 19/12/2026: shown the times list, a patient answered "2- 4:00" — option 2, written the
 * way the list wrote it. numberChoice wants a bare digit, so the pick went to the model, which
 * said "registered, one moment" and reopened the day list; the chat ended with a hand-off.
 * Only a dash, a closing bracket or "." followed by a space marks the number as the option:
 * "4:00" and "4.30" are times, and must stay with the time readers.
 */
export function listLineChoice(text: string, times?: string[]): number | null {
  // The raw text, not normalizeReplyText: that strips "." and ")", the very marks read here.
  const n = String(text || "")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\*/g, "")
    .trim();
  const m = n.match(/^(\d{1,2})\s*(?:[-–—)]|\.(?=\s))\s*\S/);
  if (!m) return null;
  const pick = parseInt(m[1], 10);
  // "2- 5:00" when option 2 is 4:00 says two different things: the model asks which one.
  const clock = n.slice(m[0].length - 1).match(/(\d{1,2}):(\d{2})/);
  const listed = times?.[pick - 1]?.match(/^(\d{1,2}):(\d{2})/);
  if (clock && listed && (Number(clock[1]) % 12 !== Number(listed[1]) % 12 || clock[2] !== listed[2])) return null;
  return pick;
}

const HOUR_WORDS: Record<string, number> = {
  واحده: 1, اتنين: 2, اثنين: 2, تلاته: 3, ثلاثه: 3, اربعه: 4, خمسه: 5, سته: 6, سبعه: 7,
  تمانيه: 8, ثمانيه: 8, تسعه: 9, عشره: 10, حداشر: 11, اتناشر: 12,
};
/** Words around an hour that say nothing about which one: "الساعة خمسة ان شاء الله تمام". */
const HOUR_FILLER = new Set(
  "الساعه ساعه ان انشاء انشاءالله شاء شاءالله الله باذن بامر تمام ممكن يبقي خليها خليه ياريت اوك ok م مساء مساءا بالليل العصر المغرب الضهر pm".split(" ")
);

/**
 * An hour said in words at the times list: "خمسة ان شاءالله", "الساعة 5", "7 م".
 *
 * Asnany, 21/12/2026: shown "3:00 م / 5:00 م / 9:00 م", a patient answered "خمسة ان شاءالله".
 * Not a digit, not a list line, so it went to the model — which wrote "حجزت لحضرتك الساعة 5:00"
 * and booked nothing. The hour is read here instead, and only when it can mean one thing: exactly
 * one listed time has that hour, and the same number is not also a different option on the list
 * ("خمسة" with six options up is the fifth line or five o'clock — the model asks which).
 * Returns the option number, or null.
 */
export function spokenHourChoice(text: string, times?: string[]): number | null {
  if (!times?.length) return null;
  const words = String(text || "")
    .replace(/[ً-ْـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .toLowerCase()
    .replace(/[^a-z0-9:ء-ي]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  if (!words.length || words.length > 6) return null;
  const marked = words.some((w) => w === "الساعه" || w === "م" || w === "pm" || w === "مساء" || w === "بالليل" || w === "العصر");
  const rest = words.filter((w) => !HOUR_FILLER.has(w));
  if (rest.length !== 1) return null;
  const clock = rest[0].match(/^(\d{1,2})(?::(\d{2}))?$/);
  const hour = clock ? Number(clock[1]) : HOUR_WORDS[rest[0]];
  if (!hour || hour > 12) return null;
  const minutes = clock?.[2] ?? "00";
  const hits = times
    .map((t, i) => ({ m: String(t).match(/^(\d{1,2}):(\d{2})/), i }))
    .filter(({ m }) => m && Number(m[1]) % 12 === hour % 12 && m[2] === minutes);
  if (hits.length !== 1) return null;
  const pick = hits[0].i + 1;
  // The same number is another line of the list, and nothing says "o'clock": two readings.
  if (!marked && !clock?.[2] && hour <= times.length && hour !== pick) return null;
  return pick;
}

/** The single word "1", "١", "1." and so on. Patients answer a numbered menu in every shape. */
function menuChoice(text: string): "1" | "2" | "3" | null {
  const n = normalizeReplyText(text)
    // Arabic-Indic digits, same fold the phone code does.
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  if (n === "1" || n === "١") return "1";
  if (n === "2" || n === "٢") return "2";
  if (n === "3" || n === "٣") return "3";
  return null;
}

/**
 * Opening the booking flow — from the button, the digit, or the words "عايز احجز".
 *
 * One function because there are now three doors into it and they must behave identically. The
 * typed door is the one that was missing: a patient who writes the word instead of tapping the
 * button reached the model, which is the single path in the system that cannot book anything.
 */
function startBooking(ctx: BotContext): BotDecision {
  if (ctx.canOfferBooking) {
    // Dentists first when there is a choice to make, else straight to days.
    return (ctx.doctorCount ?? 0) >= 2
      ? { reply: "", action: { type: "list_doctors" }, next: "booking_doctor", handoff: false, reason: "booking_doctors" }
      : { reply: "", action: { type: "list_days" }, next: "booking_day", handoff: false, reason: "booking_days" };
  }
  if (ctx.canRegister) {
    // A real phone with nobody on file: a NEW patient. Their name is the only missing piece.
    const v = voiceFor(ctx.gender ?? "unknown");
    const sendUs = v.send === "ابعتي" ? "تبعتيلنا" : "تبعتلنا";
    // No "أهلاً بيك" in front: this is mid-conversation, after the menu has already greeted them.
    return { reply: `عشان نسجل الحجز، ياريت حضرتك ${sendUs} الاسم الكامل 🙏`, next: "booking_name", handoff: false, reason: "ask_name" };
  }
  if (ctx.phoneHidden) return { reply: ASK_PHONE_REPLY, next: "awaiting_choice", handoff: false, reason: "ask_phone" };
  // No configured schedule, or an unidentifiable sender: the honest answer is a person — never a
  // promise that a slot is held, which is the one lie a clinic cannot afford.
  return { reply: HANDOFF_REPLY, next: "handed_off", handoff: true, reason: "booking_request" };
}

/**
 * The name question greets only when nothing has been said yet in this sitting.
 *
 * It no longer opens with "أهلاً بيك": that welcome reached patients half-way through a booking.
 * But a new patient whose very first message is "عايز احجز" (a menu or assisted clinic answers
 * that without the model), or who taps an old "book" button after an hour of quiet, has not been
 * greeted at all — so that one reply opens with the welcome the menu would have given.
 */
const FIRST_WELCOME = "أهلاً وسهلاً 👋";
function welcomedIfFirst(d: BotDecision, state: BotState): BotDecision {
  return state === "new" && d.reason === "ask_name" && d.reply ? { ...d, reply: `${FIRST_WELCOME}\n\n${d.reply}` } : d;
}

/** Just the address, for someone who asked where the clinic is rather than when it opens. */
function locationReply(ctx: BotContext): string {
  if (!ctx.addressText?.trim()) return "";
  const lines = ["📍 *العنوان:*", ctx.addressText.trim()];
  // "ابعتلي اللوكيشن" asks for a pin. A street address answers a different question, so the map
  // link goes out alongside it whenever the clinic has saved one.
  const mapLines = mapLinesBesideAddress(ctx.addressText, ctx.facts?.mapsUrl);
  if (mapLines) lines.push("", mapLines);
  if (ctx.clinicPhone?.trim()) lines.push("", `📞 ${ctx.clinicPhone.trim()}`);
  return lines.join("\n");
}

/**
 * Answer from something the clinic wrote, or fetch a person.
 *
 * The empty case is the important one. These questions — instalments, parking, how long braces
 * take — are exactly the ones a model will answer confidently from general knowledge, so an
 * unfilled field must route to a human rather than fall through to the model. That is the whole
 * safety property: the bot states a fact only when a human at this clinic typed it.
 */
function factReply(fact: string | undefined, reason: string, alsoHandoff = false): BotDecision {
  const text = fact?.trim();
  if (!text) {
    return { reply: HANDOFF_REPLY, next: "handed_off", handoff: true, reason: `${reason}_unknown` };
  }
  return alsoHandoff
    ? { reply: `${text}\n\nولو محتاج تفاصيل أكتر، الاستقبال هيتواصل معاك.`, next: "handed_off", handoff: true, reason }
    : { reply: text, next: "awaiting_choice", handoff: false, reason };
}

/**
 * Turn a recognised intent into a turn, or return null to let the chain carry on.
 *
 * Returning null matters as much as returning an answer: when the clinic has not configured an
 * address there is nothing honest to say, so the message falls through to the model or to a
 * person rather than being answered with an empty heading.
 */
function answerIntent(intent: QuickIntent, ctx: BotContext): BotDecision | null {
  switch (intent) {
    case "human":
      return { reply: HANDOFF_REPLY, next: "handed_off", handoff: true, reason: "asked_for_human" };

    case "complaint":
      // Never answered by a machine, so never paid for either. The wording is the management one
      // the AI path already used — an unhappy patient should not be able to tell which route
      // their message took.
      return {
        reply: "وصلتنا رسالتك 🙏 حد من إدارة العيادة هيتواصل معاك في أقرب وقت.",
        next: "handed_off",
        handoff: true,
        reason: "complaint",
      };

    case "booking": {
      // For somebody else: their name first, then the usual flow books under that record.
      if (ctx.relative && (ctx.canOfferBooking || ctx.canRegister)) {
        return { reply: "تمام، الحجز لمين؟ ياريت تبعتلنا الاسم الكامل بتاعه 🙏", next: "booking_name", handoff: false, reason: "ask_relative_name" };
      }
      // "ممكن ميعاد بكره": the day is already chosen, so offer its times rather than a list of
      // days that starts with the one they just named. Clinics with a dentist choice still ask
      // that first — the day cannot be checked against a calendar nobody has picked.
      if (ctx.dayWord && ctx.canOfferBooking && (ctx.doctorCount ?? 0) < 2) {
        return { reply: "", action: { type: "list_times_date", dateKey: ctx.dayWord }, next: "booking_time", handoff: false, reason: "booking_times" };
      }
      return startBooking(ctx);
    }

    case "my_appointment":
      return { reply: "", action: { type: "my_appointment" }, next: "awaiting_choice", handoff: false, reason: "my_appointment" };

    case "cancel":
      return { reply: "", action: { type: "appointment_change", kind: "cancel" }, next: "handed_off", handoff: true, reason: "cancel_request" };
    case "reschedule":
      return { reply: "", action: { type: "reschedule_start" }, next: "awaiting_choice", handoff: false, reason: "reschedule_start" };
    case "arriving":
      return { reply: "تمام، في انتظار حضرتك 🌷", action: { type: "arriving" }, next: "awaiting_choice", handoff: false, reason: "arriving" };

    case "late":
      return { reply: "", action: { type: "appointment_change", kind: "late" }, next: "handed_off", handoff: true, reason: "late_notice" };

    case "open_now":
      return { reply: "", action: { type: "open_now" }, next: "awaiting_choice", handoff: false, reason: "open_now" };

    case "hours": {
      const reply = hoursAndAddress(ctx);
      return reply ? { reply, next: "awaiting_choice", handoff: false, reason: "hours" } : null;
    }

    case "location": {
      const reply = locationReply(ctx);
      return reply ? { reply, next: "awaiting_choice", handoff: false, reason: "location" } : null;
    }

    case "price_list":
      return { reply: "", action: { type: "price_list" }, next: "awaiting_choice", handoff: false, reason: "price_list" };

    /*
     * The clinic's own words, sent verbatim.
     *
     * A fact the clinic wrote is a fact the clinic meant, so none of these is rephrased. When the
     * field is empty the answer is a person — never the model, which has no data for any of this
     * and would fill the gap with textbook dentistry in the clinic's voice.
     */
    case "walk_in":
      return factReply(ctx.facts?.walkIn, "walk_in");
    case "installments":
      return factReply(ctx.facts?.installments, "installments");
    case "offers": {
      // An ended offer is not an unknown: the patient gets "that one ended", not a person.
      if (!ctx.facts?.offers?.trim() && ctx.offersExpired) {
        return { reply: offersExpiredReply(ctx.gender), next: "awaiting_choice", handoff: false, reason: "offers_expired" };
      }
      return factReply(ctx.facts?.offers, "offers");
    }

    /*
     * Objections, answered like a salesperson who knows the clinic — from its instalment terms
     * and its own "why us" line. With neither written there is nothing honest to say, so the
     * price objection fetches a person and lands in the misses list as a field worth filling.
     */
    case "expensive": {
      const r = expensiveReply({ gender: ctx.gender, facts: ctx.facts });
      return r.known
        ? { reply: r.text, next: "awaiting_choice", handoff: false, reason: "objection_price" }
        : { reply: "فاهمين حضرتك تماماً 🙏 الاستقبال هيكلمك ويشرحلك الخيارات المتاحة.", next: "handed_off", handoff: true, reason: "objection_price_unknown" };
    }
    case "thinking":
      return { reply: thinkingReply({ gender: ctx.gender }), next: "awaiting_choice", handoff: false, reason: "objection_thinking" };
    case "competitor": {
      const r = competitorReply({ facts: ctx.facts });
      return r.known
        ? { reply: r.text, next: "awaiting_choice", handoff: false, reason: "objection_competitor" }
        : { reply: HANDOFF_REPLY, next: "handed_off", handoff: true, reason: "objection_competitor_unknown" };
    }
    case "parking":
      return factReply(ctx.facts?.parking, "parking");
    case "insurance":
      return factReply(ctx.facts?.insurance, "insurance");
    case "duration":
      return factReply(ctx.facts?.durations, "duration");
    case "aftercare":
      // Aftercare always flags a person as well: the clinic's general note is a useful start and
      // is never the whole answer for the patient who is actually asking.
      return factReply(ctx.facts?.aftercare, "aftercare", true);

    /*
     * Courtesy, answered in one line and never with the menu.
     *
     * A patient replying "تمام" to their own appointment reminder used to receive the full booking
     * menu with the unsubscribe footer under it — the clinic answering someone confirming
     * attendance by teaching them how to opt out.
     */
    case "ack":
      // The caller decides what "تمام" confirms — usually tomorrow's appointment.
      return { reply: "", action: { type: "ack" }, next: "awaiting_choice", handoff: false, reason: "ack" };
    case "thanks":
      return { reply: "العفو 🙏 تحت أمر حضرتك في أي وقت.", next: "awaiting_choice", handoff: false, reason: "thanks" };
    case "greeting":
      return { reply: greeting(ctx), next: "awaiting_choice", handoff: false, reason: "greeted" };
  }
  return null;
}

/**
 * Decide the next turn.
 *
 * `state` is what the previous turn stored. A conversation that has gone quiet for long enough is
 * passed in as "new" by the caller rather than being aged in here, so the clock stays outside.
 */
export function decideBotReply(args: {
  state: BotState;
  text: string;
  ctx: BotContext;
}): BotDecision {
  const { state, text, ctx } = args;

  // An opt-out is handled before the bot ever sees the message — and if one reaches here anyway,
  // answering it would be the rudest possible response to "stop messaging me".
  if (isOptOutReply(text)) return SILENT("handed_off", "opt_out");

  /*
   * The chat was opened from an ad and nothing has been typed. There is no question to answer
   * and no intent to read, so this is the greeting — with the ad named in it — and the menu.
   * Deterministic and free on purpose: most ad taps never type, and spending a model call on
   * each of them would be paying twice for the click. Only ever at the start of a conversation;
   * a stray welcome event mid-booking must not reset the list the patient is answering.
   */
  if (!text.trim() && ctx.welcome && (state === "new" || state === "awaiting_choice")) {
    return { reply: greeting(ctx), next: "awaiting_choice", handoff: false, reason: "ad_welcome" };
  }
  if (!text.trim()) return SILENT(state, "empty_message");

  // Checked before everything, including the menu: a patient in pain who happens to type "2"
  // is still a patient in pain.
  if (needsHuman(text)) {
    /*
     * Dentist mode: the clinic chose to have the AI answer a symptom the way a dentist at the
     * desk would — ask what hurts and since when, reassure, then offer the earliest slot —
     * instead of promising a call-back. Only ordinary symptoms qualify. The phrase list is the
     * systemic and emergency material (diabetes, blood pressure, cannot swallow, after the
     * anaesthetic) and stays with a person whatever the setting; and without the AI switched on
     * there is nobody to answer as a dentist, so the promise of a person stands.
     */
    const dentist = ctx.clinicalMode === "dentist" && ctx.aiAvailable && triageMessage(text).reason !== "phrase";
    // A person holds this thread: the model does not answer as the desk dentist over them. The
    // patient's words go to that person (the caller flags it urgent). The emergency phrases are
    // never `dentist`, so they still get the fixed safety line with the clinic's number below.
    if (dentist && ctx.heldByStaff) return SILENT("handed_off", "already_with_a_human");
    if (dentist) {
      return { reply: "", action: { type: "ai", question: text, clinical: true }, next: "awaiting_choice", handoff: false, reason: "clinical_ai" };
    }
    return { reply: clinicalReplyText(ctx.clinicPhone), next: "handed_off", handoff: true, reason: "clinical" };
  }

  /*
   * Button taps first, and from ANY state — including handed_off. A tap is unambiguous intent
   * aimed at a specific button the clinic itself offered; unlike free text it cannot be
   * misread, and making it dead after a handoff turns every old message into a field of broken
   * buttons. The id says everything; the caller validates dates against today.
   */
  const tap = parseTapId(text);
  if (tap) {
    switch (tap.kind) {
      case "menu":
        if (tap.choice === "1") {
          if (ctx.canOfferBooking) {
            return (ctx.doctorCount ?? 0) >= 2
              ? { reply: "", action: { type: "list_doctors" }, next: "booking_doctor", handoff: false, reason: "booking_doctors" }
              : { reply: "", action: { type: "list_days" }, next: "booking_day", handoff: false, reason: "booking_days" };
          }
          if (ctx.canRegister) {
            return welcomedIfFirst({ reply: "عشان نسجل حجزك، ابعتلنا اسمك الكامل من فضلك 🙏", next: "booking_name", handoff: false, reason: "ask_name" }, state);
          }
          if (ctx.phoneHidden) return { reply: ASK_PHONE_REPLY, next: "awaiting_choice", handoff: false, reason: "ask_phone" };
          return { reply: HANDOFF_REPLY, next: "handed_off", handoff: true, reason: "booking_request" };
        }
        if (tap.choice === "2") {
          return { reply: hoursAndAddress(ctx), next: "awaiting_choice", handoff: false, reason: "hours" };
        }
        return { reply: HANDOFF_REPLY, next: "handed_off", handoff: true, reason: "asked_for_human" };
      case "back_menu":
        return { reply: greeting(ctx), next: "awaiting_choice", handoff: false, reason: "back_to_menu" };
      case "back_days":
        return { reply: "", action: { type: "list_days" }, next: "booking_day", handoff: false, reason: "booking_back" };
      case "branch":
        return { reply: "", action: { type: "pick_branch", branchId: tap.branchId }, next: "booking_day", handoff: false, reason: "booking_branch_picked" };
      case "doctor":
        return { reply: "", action: { type: "list_days", doctorName: tap.doctorName }, next: "booking_day", handoff: false, reason: "booking_days" };
      case "day":
        return { reply: "", action: { type: "list_times_date", dateKey: tap.dateKey, doctorName: tap.doctorName }, next: "booking_time", handoff: false, reason: "booking_times" };
      case "time":
        return { reply: "", action: { type: "book_slot", dateKey: tap.dateKey, time: tap.time, doctorName: tap.doctorName }, next: "awaiting_choice", handoff: false, reason: "booking_book" };
    }
  }

  // A person is already dealing with this. Two voices in one thread is worse than one slow voice.
  if (state === "handed_off") return SILENT("handed_off", "already_with_a_human");

  /*
   * What the patient meant, when they typed instead of tapping.
   *
   * Everything recognised here is answered from data the clinic already has, for free. Before it
   * existed the only free doors were a tapped button and a typed digit, so "where are you",
   * "thanks", "I want to book" and a thumbs-up each cost one of a conversation's three AI answers
   * — and the real question then arrived with the budget gone.
   */
  // LOCATION is whole-word, so "الموقع" and the typo "اللوكيش" read as nothing: the name step
  // registered them as the patient's NAME, and a menu clinic re-prompted. They ask where we are.
  const intent = quickIntent(text) ?? (asksForLocation(text) ? "location" : null);

  // Asking for a person works from anywhere, including out of a booking loop. A patient who has
  // given up on the menu must never have to find the right digit to escape it.
  if (intent === "human") {
    return { reply: HANDOFF_REPLY, next: "handed_off", handoff: true, reason: "asked_for_human" };
  }

  /*
   * The clinic's own scripts, before every built-in answer and before the model.
   *
   * A script is the clinic saying "when they ask THIS, say exactly THAT" — more specific than
   * any keyword route here and free, so it outranks both. Two things still beat it: asking for
   * a person (above), and the time-critical intents — a cancellation, a "running late", a
   * complaint — because a patient cancelling with a word that happens to be a trigger must be
   * cancelled, not read a paragraph about whitening. A name typed at the name step is a name.
   *
   * A campaign's own welcome (below) also comes first: "المكان فين" as an ad's first message gets
   * the offer, the address and the booking question, where a script would send the address alone.
   */
  const TIME_CRITICAL = new Set<QuickIntent>(["cancel", "late", "reschedule", "my_appointment", "complaint"]);
  if (state !== "booking_name" && !ctx.welcomeBubbles?.length && !(intent && TIME_CRITICAL.has(intent))) {
    const script = matchScript(text, ctx.scripts);
    if (script) {
      return { reply: script.reply, next: state === "new" ? "awaiting_choice" : state, handoff: false, reason: "script" };
    }
    /*
     * The first message of an ad conversation is matched against the AD too, not only the words
     * typed. "مرحبا" from someone who tapped the whitening ad is a question about whitening, and
     * a clinic that wrote a script for its whitening offer (trigger: تبييض) wants it to answer
     * here — that is how a clinic gives each ad its own opening line without any new setting.
     */
    if (state === "new" && ctx.ad) {
      const adScript = matchScript(adSubjectText(ctx.ad), ctx.scripts);
      if (adScript) return { reply: adScript.reply, next: "awaiting_choice", handoff: false, reason: "ad_script" };
    }
  }

  /*
   * A question in the middle of a form is still a question.
   *
   * The bot asked for a name and got "اسعار حشو العادى كام"; it listed dentists and got "قولي
   * السعر الأول". Taking those as the answer to its own question registered a patient called
   * "how much is a filling" and picked a dentist for someone who was asking a price. When the
   * message asks something, the form is set aside and the question is answered — the sales
   * model re-opens the booking itself once the patient is satisfied.
   */
  const INFO_INTENTS = new Set<QuickIntent>([
    "price_list", "hours", "open_now", "location", "parking", "installments", "offers", "insurance",
    "competitor", "expensive", "aftercare", "duration", "walk_in", "my_appointment",
  ]);
  // "بكرة ينفع؟" at the day list is a day pick with a question mark on it, not a change of subject.
  const namesADay = state === "booking_day" && !!ctx.dayWord;
  const namesABranch = state === "booking_branch" && !!ctx.branchNamed;
  const asksSomething = !namesADay && !namesABranch && (looksLikeQuestion(text) || (intent !== null && INFO_INTENTS.has(intent)));

  if (state === "booking_name" && !asksSomething) {
    /*
     * The sender is answering "what is your name". Anything that looks like a name is one — this
     * is how the public booking page has always worked, and demanding more ceremony from a chat
     * than from a web form would be backwards. Digits are not names; they are almost certainly a
     * stray tap at an old list, so the question is asked again rather than a patient called "3".
     */
    const typed = text.replace(/\s+/g, " ").trim();
    // "الحجز لمين؟" — "ليا": not a patient called ليا.
    const answer = nameAnswer(text, ctx.severalNames === true);
    if (ctx.forRelative === true && answer.self === "bare" && !answer.names.length) {
      return { reply: "", action: { type: "register", name: "", forRelative: true, self: "bare" }, next: "booking_day", handoff: false, reason: "registered" };
    }
    /*
     * A sentence is not a name. A voice note answering this step — "ازي حضرتك أنا من بلبيس" —
     * was registered as the patient's name and given an appointment; `nameFromReply` (behind namesFromReply) only
     * returns something that looks like one, and drops the spoken "اسمي …" in front of it.
     */
    // Two or more people in the one answer, each on a line: read before the lines are joined, or
    // two brothers become one patient with a four-word name (Asnany, 24/12/2026).
    const names = answer.names;
    const self = answer.self === "with" || ctx.forRelative === true ? answer.self : undefined;
    const name = names[0] ?? null;
    // In AI mode a greeting, a question, a booking word or any other sentence at the name step
    // is talk, not a name: "Hi" must not be registered as somebody called Hi.
    if (ctx.aiFirst && ctx.aiAvailable && (!name || quickIntent(typed) !== null || /[?؟]/.test(typed))) {
      return { reply: "", action: { type: "ai", question: text }, next: state, handoff: false, reason: "ai" };
    }
    if (!name || numberChoice(typed) !== null) {
      return { reply: "معلش، ياريت الاسم بالحروف (مش أرقام) عشان نكمل الحجز 🙏", next: "booking_name", handoff: false, reason: "ask_name_again" };
    }
    return {
      reply: "",
      action: { type: "register", name, forRelative: ctx.forRelative === true, ...(names.length > 1 ? { names } : {}), ...(self ? { self } : {}) },
      next: "booking_day",
      handoff: false,
      reason: "registered",
    };
  }

  /*
   * The names and times of a group were read out and nothing is written yet. A plain yes books
   * them; it is read here, before "تمام" can mean "I will come to the appointment I already have".
   */
  if (state === "booking_group" && !asksSomething) {
    if (agreesToGroup(text)) return { reply: "", action: { type: "group_yes" }, next: "awaiting_choice", handoff: false, reason: "booking_book" };
    // A name to change, another hour, "لأ": the model reads it with the offer in front of it.
    if (ctx.aiFirst && ctx.aiAvailable) return { reply: "", action: { type: "ai", question: text }, next: state, handoff: false, reason: "ai" };
    if (intent === "cancel") return { reply: HANDOFF_REPLY, next: "handed_off", handoff: true, reason: "booking_abandoned" };
    if (/^\s*(?:0|٠|لا|لأ|no)\s*[.!]*\s*$/iu.test(text)) return { reply: "", action: { type: "list_days" }, next: "booking_day", handoff: false, reason: "booking_back" };
    if (justOne(text)) return { reply: "", action: { type: "group_names", names: [], only: true }, next: "booking_group", handoff: false, reason: "group_offer" };
    // "سارة محمد بس", "لا سارة محمد": the words around a corrected name.
    const only = takesBack(text);
    const bare = text.replace(/(?<![\p{L}])(?:لا|لأ|بس|فقط|خلاص|only|just|no)(?![\p{L}])/giu, " ").trim();
    const said = nameAnswer(bare);
    // "انا ومنى بس" to a menu: read back again, rather than somebody called "ومنى".
    const names = intent || said.self ? [] : said.names;
    return names.length
      ? { reply: "", action: { type: "group_names", names, ...(only ? { only } : {}) }, next: "booking_group", handoff: false, reason: "group_offer" }
      : { reply: "", action: { type: "group_again" }, next: "booking_group", handoff: false, reason: "group_offer" };
  }

  // Mid-booking means "answering a numbered list" — unless the message is a question, in which
  // case the list is set aside and the question wins (see above).
  const inBooking =
    (state === "booking_branch" || state === "booking_doctor" || state === "booking_day" || state === "booking_time") && !asksSomething;

  // Mid-booking the digits own the conversation, but abandoning it is still allowed: relisting the
  // same days at someone who just said "cancel" is the loop that has no exit.
  if (inBooking && intent === "cancel") {
    return { reply: HANDOFF_REPLY, next: "handed_off", handoff: true, reason: "booking_abandoned" };
  }

  /*
   * Sales mode. Anything that is talk rather than an action goes to the model, before the
   * keyword answers — the clinic asked for a salesperson, not a menu with a model behind it.
   * Actions stay deterministic (cancelling, "my appointment"), digits still mean the menu, and
   * "تمام" still confirms tomorrow's appointment instead of costing a credit.
   *
   * Booking is deliberately NOT on that list. "عايز احجز" typed at a salesperson is the start of
   * a conversation — what for, when, which dentist — and the model runs it, opening the day and
   * time lists (open_booking) when it judges the moment right. A typed booking word used to
   * jump straight to the lists, which is how a price question landed at the dentist step. A
   * tapped "book" button and a typed digit still open the lists directly: those are the
   * clinic's own buttons, and a tap is not talk.
   */
  // A campaign chat opens with the running offer's own messages, in the clinic's words.
  if (!inBooking && ctx.welcomeBubbles?.length) {
    return { reply: ctx.welcomeBubbles.join("\n---\n"), next: "awaiting_choice", handoff: false, reason: "campaign_welcome" };
  }

  if (!inBooking && ctx.aiFirst && ctx.aiAvailable && numberChoice(text) === null) {
    // "تمام" confirms an appointment only when there is one to confirm; after a sales pitch it
    // is agreement, and agreement is the model's moment, not a canned "we're here if you need us".
    // Cancelling, running late, moving, "my appointment": the model handles these too — it has
    // actions for the first three and the appointment in its context — so the answer comes in
    // the patient's own language instead of a fixed Arabic line. Complaints still escalate.
    /*
     * A complaint goes to the model too now.
     *
     * The fixed line — "we've received your message, management will contact you" — is correct
     * and completely cold: it does not apologise, does not ask what happened, and reads like a
     * form. The model answers an angry patient in their own words and STILL raises the same
     * flag and the same notification through handoff_complaint, so nothing is lost but the
     * coldness. Only the courtesies stay deterministic, because they cost nothing to get right.
     */
    const ACTIONS = new Set<QuickIntent>(["thanks", "arriving", ...(ctx.hasSoonAppointment ? (["ack"] as QuickIntent[]) : [])]);
    // "لا شكرا بعيد عليا" thanks nobody: it refuses, with a reason the model can answer (another
    // branch, or a person). The fixed "العفو" closed that chat on 26/11/2026.
    const farNotThanks = intent === "thanks" && saysTooFar(text);
    if (!intent || !ACTIONS.has(intent) || farNotThanks) {
      return { reply: "", action: { type: "ai", question: text }, next: "awaiting_choice", handoff: false, reason: "ai" };
    }
  }

  if (!inBooking && intent) {
    const answered = answerIntent(intent, ctx);
    if (answered) return welcomedIfFirst(answered, state);
  }

  if (state === "new") {
    /*
     * No intent we could read. Before, the greeting was returned here no matter what the message
     * said, so "التنظيف بكام" as an opening line was answered with a menu and the question was
     * discarded — while the identical message one turn later was answered correctly. With the
     * model available it now gets a real answer on the first try; without it, the greeting.
     */
    if (ctx.aiAvailable) {
      return { reply: "", action: { type: "ai", question: text }, next: "awaiting_choice", handoff: false, reason: "ai" };
    }
    return { reply: greeting(ctx), next: "awaiting_choice", handoff: false, reason: "greeted" };
  }

  // Mid-booking, the patient is answering a numbered list the caller stored. Zero always means
  // "back" — a patient who picked the wrong day must not need a human to undo it.
  if (inBooking) {
    // A day named in words at the day list picks that day, exactly as its digit would have.
    if (namesADay && ctx.dayWord) {
      return { reply: "", action: { type: "list_times_date", dateKey: ctx.dayWord }, next: "booking_time", handoff: false, reason: "booking_times" };
    }
    if (namesABranch && ctx.branchNamed) {
      return { reply: "", action: { type: "pick_branch", branchId: ctx.branchNamed }, next: "booking_day", handoff: false, reason: "booking_branch_picked" };
    }
    const n =
      numberChoice(text) ??
      listLineChoice(text, state === "booking_time" ? ctx.optionTimes : undefined) ??
      (state === "booking_time" ? spokenHourChoice(text, ctx.optionTimes) : null);
    if (n === 0) {
      if (state === "booking_time") {
        return { reply: "", action: { type: "list_days" }, next: "booking_day", handoff: false, reason: "booking_back" };
      }
      return { reply: greeting(ctx), next: "awaiting_choice", handoff: false, reason: "back_to_menu" };
    }
    if (n !== null && n >= 1 && n <= (ctx.optionCount ?? 0)) {
      if (state === "booking_branch") {
        return { reply: "", action: { type: "pick_branch", index: n }, next: "booking_day", handoff: false, reason: "booking_branch_picked" };
      }
      if (state === "booking_doctor") {
        return { reply: "", action: { type: "list_days_doctor_index", index: n }, next: "booking_day", handoff: false, reason: "booking_days" };
      }
      return state === "booking_day"
        ? { reply: "", action: { type: "list_times", index: n }, next: "booking_time", handoff: false, reason: "booking_times" }
        : { reply: "", action: { type: "book", index: n }, next: "awaiting_choice", handoff: false, reason: "booking_book" };
    }
    // Not a pick. In AI mode the model answers with the options still on the table — a "Hi" or
    // a question mid-list used to get the same list thrown back, which reads as a machine.
    if (ctx.aiFirst && ctx.aiAvailable) {
      return { reply: "", action: { type: "ai", question: text }, next: state, handoff: false, reason: "ai" };
    }
    // Same options again rather than a human: mis-typing a digit is not confusion, and the turn
    // caps in lib/bot/conversation still bound how long this can go on.
    return { reply: "", action: { type: "relist" }, next: state, handoff: false, reason: "booking_relist" };
  }

  const choice = menuChoice(text);

  // Salesperson mode with no menu on the screen: the digit is an answer to the model's own
  // question (a time it offered, "one session?" → "1"), so the model reads it with the thread.
  if (choice && ctx.aiFirst && ctx.aiAvailable && !ctx.menuShown) {
    return { reply: "", action: { type: "ai", question: text }, next: state, handoff: false, reason: "ai" };
  }

  if (choice === "1") return startBooking(ctx);
  if (choice === "2") {
    return { reply: hoursAndAddress(ctx), next: "awaiting_choice", handoff: false, reason: "hours" };
  }
  if (choice === "3") {
    return { reply: HANDOFF_REPLY, next: "handed_off", handoff: true, reason: "asked_for_human" };
  }

  /*
   * Free text that matched nothing. With the AI fallback on, this is the one moment it runs —
   * after every free check failed, never instead of them. Without it (or with its budget spent),
   * the old ladder stands: one re-prompt, then a person — a bot that asks the same question
   * three times has already failed, and the third ask is what makes someone report the number.
   */
  if (ctx.aiAvailable) {
    return { reply: "", action: { type: "ai", question: text }, next: "awaiting_choice", handoff: false, reason: "ai" };
  }

  if (state === "awaiting_choice") {
    return {
      reply: `معلش، مفهمتش قصد حضرتك 🙏\n\n${greeting(ctx)}`,
      next: "reprompted",
      handoff: false,
      reason: "reprompt",
    };
  }

  return { reply: HANDOFF_REPLY, next: "handed_off", handoff: true, reason: "gave_up" };
}
