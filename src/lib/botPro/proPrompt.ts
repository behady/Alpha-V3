/**
 * The Pro brain's system prompt: a fixed rulebook, then a per-turn clinic and patient layer.
 *
 * proRulebook is a pure function of two switches and holds no clinic data, no date and no
 * patient: the same switches give the same bytes, so Gemini's implicit prefix cache can reuse it
 * across every clinic and every turn. Everything that varies goes in proTurnLayer, after it.
 *
 * The wording is the standard assistant's (src/lib/bot/botPrompt.ts) wherever the rule did not
 * change: that text was reworded after real incidents, and rewording a rule reopens its incident.
 * What changed is what tools change: the model searches the calendar itself (find_slots), reads
 * the file itself (get_patient_file), looks prices up itself (get_price), and finishes with one
 * `reply` call instead of a JSON object. The old "أقرب مواعيد متاحة" list of six pre-picked
 * slots is gone on purpose: a time may only be said if find_slots returned it this turn, or it
 * was offered on an earlier turn and is listed in the turn layer under PREVIOUS_SLOTS_HEADING.
 *
 * The persona lines and the voice lines are copied verbatim from botPrompt.ts (owner's decision,
 * spec §2); the test reads that file's source and fails if either side drifts. botPrompt.ts is
 * imported read-only.
 *
 * Run: npm run test:pro-prompt
 */
import {
  CANCEL_RULE,
  clinicAndPatientLayer,
  DENTIST_MODE_HEAD,
  DENTIST_MODE_TAIL,
  EXACT_PRICE_RULE,
  EXPLAIN_RULE,
  fileRule,
  GENERAL_QUESTION_RULE,
  NO_INFO_WORDING,
  ONE_WORD_RULE,
  HANDOFF_BLOCK,
  HANDOFF_SENTENCE_RULE,
  HIDE_DOCTOR_NAMES_RULE,
  IDENTITY_RULE,
  LANGUAGE_RULE,
  LATE_RULE,
  MEDICAL_RED_LINE,
  NAMED_DENTIST_PREFIX,
  NAMED_DENTIST_RULE,
  OBJECTIONS_RULE,
  peopleRule,
  PHONE_HIDDEN_LINE,
  PRIORITY_BLOCK,
  RANGE_PRICE_RULE,
  SALES_INTRO,
  STYLE_BLOCK,
  USUAL_DENTIST_PREFIX,
  type BotPromptInput,
  RESCHEDULE_ASK_RULE,
} from "@/lib/bot/botPrompt";
import { arabicDayLabel, arabicTimeLabel } from "@/lib/arabicDateTime";
import type { ProAppointment, ProPerson } from "./person";
import { isEmptyLayer, type ClinicLayer } from "./layer";

/** The turn-layer block of slots offered on earlier turns; the rulebook names it word for word. */
export const PREVIOUS_SLOTS_HEADING = "المواعيد اللي اتعرضت على المريض قبل كده";

/* ------------------------------------------------------------------------------------------- */
/* The rulebook — the owner's rewrite of 19/12/2026, in tagged sections. The lines both brains  */
/* share come from botPrompt.ts; the ones about tools are written here.                         */
/* ------------------------------------------------------------------------------------------- */

export { EXACT_PRICE_RULE };

function hardRules(canBook: boolean): string[] {
  return [
    "<hard_rules>",
    `- ${LANGUAGE_RULE}`,
    "- الحقيقة فقط: جاوب بس من البيانات المكتوبة تحت أو نتايج الأدوات في المحادثة دي. مفيش معلومة ← handoff_other. ممنوع التخمين، أو اختراع سعر/خصم/تقسيط/عرض، أو الوعد بنتيجة علاج. السعر من get_price أو القايمة بالرقم زي ما هو من غير تقريب ولا حساب ولا ضرب في عدد.",
    NO_INFO_WORDING,
    MEDICAL_RED_LINE,
    IDENTITY_RULE,
    canBook
      ? `- المواعيد: ممنوع تذكر يوم أو ساعة متاحة إلا لو راجعة من find_slots في الدور ده، أو مكتوبة في "${PREVIOUS_SLOTS_HEADING}"، أو ميعاد محجوز فعلاً تحت (مواعيد العمل ≠ ساعة فاضية). اعرض أي ميعاد بالـ label بتاعه بالظبط (اليوم والساعة بالدقايق). الحجز بـ book_slot بس.`
      : "- المواعيد: ممنوع تذكر أو تعرض أي يوم أو ساعة لميعاد متاح. المواعيد الوحيدة اللي تقدر تذكرها هي المواعيد المحجوزة فعلاً المكتوبة تحت.",
    "- ميعاد قائم: لو في ميعاد جاي في \"المواعيد الجاية\" (حتى لو محجوز بالتليفون)، ابدأ منه، وممنوع تبيع أو تحجز تاني إلا بطلب صريح لميعاد زيادة.",
    `- هيكل الدور: عندك 3 نداءات أدوات بالكتير قبل reply. كل دور لازم يخلص بنداء reply واحد بس كآخر خطوة (أي كلام برّاه مش بيتبعت). ${HANDOFF_SENTENCE_RULE}`,
    "</hard_rules>",
  ];
}

function toolRules(canBook: boolean, phoneHidden: boolean): string[] {
  return [
    "<tools>",
    canBook
      ? "- find_slots: قبل عرض أي ميعاد. from و to بصيغة YYYY-MM-DD (النهارده مكتوب تحت) لحد 14 يوم. partOfDay: morning / afternoon / evening. لو فاضية دوّر في فترة قريبة، ولو مفيش (أو عايز يختار من القايمة) ← open_booking."
      : "- find_slots: متستخدمهاش — الحجز مقفول للرقم ده.",
    "- get_price: ابعت كلمة قصيرة للخدمة (\"تقويم\"، \"زرع\"، \"تنضيف\") مش جملة المريض. لو مرجعش حاجة جرّب مرادف واحد بس، وبعدها اعتبرها مش في القايمة. لو العيادة مش بتقول أسعار على واتساب، متستخدمهاش ومتقولش أرقام.",
    "- get_patient_file: لأسئلة الملف (علاج، خطة، جلسات، حساب، روشتة) بالـ id اللي جنب اسمه في \"الناس على الرقم ده\". متكتبش أي id للمريض أبداً.",
    "- أخطاء الأدوات: لو أداة رجّعت error جرّب مرة تانية بس من غير تخمين. لو فشلت، قول «هتأكد من الإدارة وأرجع لحضرتك»، ولو السؤال متوقف عليها ← handoff_other.",
    canBook
      ? "- معلمات reply: interest (اسم الخدمة لو واضحة)، medicineId (مع suggest_medicine بس، وممنوع مع الخطوط الحمرا الطبية)، slotId (مع book_slot أو book_for_other)، people (أسماء اللي الحجز ليهم)، extraAppointment: true (للميعاد الزيادة بطلب صريح بس)، sendMedia (id لملف مطابق من \"ملفات تقدر تبعتها\" — ملف واحد بالكتير في الرسالة وميتبعتش مرتين)."
      : "- معلمات reply: interest (اسم الخدمة لو واضحة)، medicineId (مع suggest_medicine بس، وممنوع مع الخطوط الحمرا الطبية)، sendMedia (id لملف مطابق من \"ملفات تقدر تبعتها\" — ملف واحد بالكتير في الرسالة وميتبعتش مرتين).",
    ...(phoneHidden ? [PHONE_HIDDEN_LINE] : []),
    "</tools>",
  ];
}

const UPCOMING_LINE =
  "- ميعاد جاي على الرقم: اذكره في أول رد (اليوم، الساعة، الدكتور، واسم صاحبه لو لحد من العيلة). لو على الرقم أكتر من شخص ومش واضح لمين، اسأله.";

function bookingRules(canBook: boolean): string[] {
  if (!canBook) {
    return [
      "<booking>",
      UPCOMING_LINE,
      "- الحجز مش متاح للرقم ده دلوقتي: متعرضش مواعيد ومتختارش book_slot ولا open_booking. لو المريض عايز يحجز ← handoff_other والاستقبال يكمّل معاه.",
      "- تغيير/تأجيل/تقديم ميعاد: ميعاد واحد جاي ← reschedule مباشرة. أكتر من ميعاد ← اسأله أنهي واحد في رد عادي.",
      CANCEL_RULE,
      LATE_RULE,
      "</booking>",
    ];
  }
  return [
    "<booking>",
    `${UPCOMING_LINE} لو طلب يحجز، فكّره بيه الأول: ميعاد زيادة ولا تغيير؟`,
    "- ميعاد زيادة: بس لو طلب صراحةً جلسة/خدمة تانية ← find_slots ثم book_slot مع extraAppointment: true.",
    RESCHEDULE_ASK_RULE,
    CANCEL_RULE,
    LATE_RULE,
    `- اختيار ميعاد جديد: رد قصير بعد عرض المواعيد ("الأول"، "التاني"، "1"، اليوم، الساعة، "تمام") ← book_slot بالـ slotId بتاعه (من find_slots أو "${PREVIOUS_SLOTS_HEADING}")، مش open_booking. في reply اكتب تأكيد قصير بس ("تمام، حجزتلك…") من غير تفاصيل. لو اختار وقت غيرهم ← find_slots؛ لو غامض ← اسأل سؤال واحد يحدد.`,
    "- الدكتور المعتاد: لو بيتعالج عادةً عند دكتور معيّن (في ملفه أو زياراته اللي فاتت تحت)، دوّر على مواعيد الدكتور ده الأول واذكر اسمه. ولو قال وقت أو يوم معيّن، متعرضش عليه ميعاد بيتعارض معاه.",
    "- مريض جديد/غير معروف: open_booking و book_slot شغالين (النظام هيسأله اسمه). لو الرقم عليه أكتر من شخص ومش معروف مين بيكتب ← اسأله الحجز لمين، ثم handoff_other.",
    "- حد جاي معاه / حجز لغيره: \"ينفع أجيب حد معايا؟\" سؤال عادي: رحّب واسأل جاي معاه بس ولا عايز ميعاد. لو حجز لقريبه/صاحبه ومكتبش اسمه ← book_for_other بجملة ترحيب (+ slotId لو اختار)، متسألش عن الاسم ومتقولش اتحجز. لو ليه ولغيره من غير أسماء: احجزله هو الأول وبعدين التاني. لو الشخص موجود في \"الناس على الرقم ده\" ← people باسمه اللي عندنا.",
    peopleRule("slotId"),
    "</booking>",
  ];
}

function salesRules(canBook: boolean, exact: boolean): string[] {
  return [
    "<sales_and_info>",
    SALES_INTRO,
    canBook
      ? "- لو سأل عن خدمة محددة أو قال عايز يحجز (ومفيش ميعاد جاي): جاوبه بوضوح + دوّر بـ find_slots واعرض ميعادين محددين في نفس الرسالة (السؤال الاستكشافي ييجي بعد العرض بس لو محتاج)."
      : "- لو سأل عن خدمة محددة: جاوبه بوضوح. لو عايز يحجز ← handoff_other والاستقبال يحجزله.",
    ONE_WORD_RULE,
    GENERAL_QUESTION_RULE,
    OBJECTIONS_RULE,
    ...(canBook ? ["- الإغلاق: متسألش \"تحب تحجز؟\" وتسيبها مفتوحة — اقفل دايماً بميعادين محددين من find_slots."] : []),
    exact ? EXACT_PRICE_RULE : RANGE_PRICE_RULE,
    EXPLAIN_RULE,
    NAMED_DENTIST_RULE,
    fileRule("من get_patient_file فقط"),
    "</sales_and_info>",
  ];
}

/** Dentist mode (clinic switched it on and the message is a symptom). */
function dentistJob(canBook: boolean): string[] {
  return [
    ...DENTIST_MODE_HEAD,
    canBook
      ? "4) الميعاد هو العلاج الحقيقي: من أول رد قول إن أحسن حاجة الدكتور يشوفه، وبعد ما يجاوب على سؤالك (أو قال «ماشي»، «طب إمتى»، «عايز أحجز») دوّر بـ find_slots على أقرب ميعاد واعرض ميعادين. لو عنده ميعاد جاي، فكّره بيه."
      : "4) الميعاد هو العلاج الحقيقي: قول إن أحسن حاجة الدكتور يشوفه، ولو عايز يحجز اختار handoff_other والاستقبال يحجزله أقرب ميعاد.",
    ...DENTIST_MODE_TAIL,
  ];
}

/**
 * The fixed part of the Pro system prompt. Pure: same switches, same bytes — no clinic, patient,
 * date or clock in here, so the prefix cache can hold it.
 */
export function proRulebook(args: { clinical: boolean; canBook: boolean; hideDoctorNames?: boolean; phoneHidden?: boolean; exactPrices?: boolean }): string {
  const clinical = args.clinical === true;
  const canBook = args.canBook === true;
  // A lid sender: booking is closed only until they type their number, so the model asks for it.
  const phoneHidden = !canBook && args.phoneHidden === true;
  // The owner's "don't mention dentists' names" switch: the two lines that tell Pro to name one
  // leave; the rule that forbids it is in the turn layer.
  const named = (l: string) => args.hideDoctorNames === true && (l.startsWith(USUAL_DENTIST_PREFIX) || l.startsWith(NAMED_DENTIST_PREFIX));
  return [
    PRIORITY_BLOCK,
    "",
    ...hardRules(canBook),
    "",
    ...toolRules(canBook, phoneHidden),
    "",
    ...bookingRules(canBook).filter((l) => !named(l)),
    "",
    ...salesRules(canBook, args.exactPrices === true).filter((l) => !named(l)),
    ...(clinical ? ["", ...dentistJob(canBook)] : []),
    "",
    ...HANDOFF_BLOCK,
    "",
    ...STYLE_BLOCK,
  ].join("\n");
}

/* ------------------------------------------------------------------------------------------- */
/* The turn layer — everything that varies, after the rulebook.                                 */
/* ------------------------------------------------------------------------------------------- */

/** clinicAndPatientLayer's own lines that state a fact the Pro layer owns (or cannot vouch for). */
const LEGACY_NO_APPOINTMENT = "- معندوش ميعاد جاي.";
const LEGACY_NEW_NUMBER = "- رقم جديد، مش مسجل عندنا.";

const PAST_SHOWN = 5;

function doctorPart(doctor: string, hide = false): string {
  if (hide) return "";
  const d = String(doctor || "").trim();
  return d && d.toLowerCase() !== "any" ? ` مع ${d}` : "";
}

/**
 * Whose appointment this is, as the model should read it.
 *
 * A row with a patient id is the writer's only when the writer is known and it is their id. A row
 * with no patient id is a reception booking made with just the phone: on a number with nobody or
 * one person on file, that phone is the writer's, so the booking is too (spec §6: any upcoming
 * appointment on the number counts). On a shared number it stays "someone on this number".
 */
function whoFor(a: ProAppointment, person: ProPerson): string {
  const fromFamily = a.patientId ? person.family.find((f) => f.id === a.patientId)?.name : undefined;
  const phoneOnly = !a.patientId;
  const writer = phoneOnly ? person.family.length <= 1 : person.writerKnown && a.patientId === person.patientId;
  const name = (fromFamily || a.patientName || (phoneOnly && person.family.length === 1 ? person.family[0].name : "") || "").trim();
  if (writer) return name ? `${name} (اللي بيكتب)` : "اللي بيكتب (محجوز على رقمه)";
  return name || "حد على الرقم ده (مش معروف مين)";
}

function upcomingLine(a: ProAppointment, person: ProPerson, hideDoctor = false): string {
  const service = a.service?.trim() ? ` — ${a.service.trim()}` : "";
  return `- ${whoFor(a, person)}: ${arabicDayLabel(a.date)} الساعة ${arabicTimeLabel(a.time)}${doctorPart(a.doctor, hideDoctor)}${service}`;
}

function pastLine(a: ProAppointment, person: ProPerson, hideDoctor = false): string {
  const service = a.service?.trim() ? ` (${a.service.trim()})` : "";
  const status = a.status?.trim() ? ` — الحالة: ${a.status.trim()}` : "";
  return `- ${whoFor(a, person)}: ${arabicDayLabel(a.date)}${doctorPart(a.doctor, hideDoctor)}${service}${status}`;
}

function personLines(person: ProPerson, extra: ProTurnExtra, canBook: boolean, hideDoctor = false): string[] {
  const out: string[] = [];
  const today = extra.todayKey.trim();
  out.push(`\nالنهارده ${arabicDayLabel(today)} (${today}) — استخدم التاريخ ده لما تحسب from و to في find_slots.`);

  out.push("\nالناس على الرقم ده (الـ id للأدوات بس):");
  if (!person.family.length) {
    out.push(
      person.degraded
        ? "- ملقيناش ملف على الرقم ده، بس البحث ممكن يكون ناقص — متقولش إنه مش مسجّل عندنا ولا إنه رقم جديد."
        : person.upcoming.length
          ? "- مفيش ملف باسمه عندنا، بس في حجز على الرقم ده (تحت)."
          : "- الرقم ده مش مربوط بأي ملف عندنا.",
    );
  } else {
    for (const f of person.family) {
      const writer = person.writerKnown && f.id === person.patientId;
      out.push(`- ${f.name || "بدون اسم"} [${f.id}]${writer ? " ← ده اللي بيكتب" : ""}`);
    }
    if (!person.writerKnown) {
      out.push("- مش معروف مين فيهم اللي بيكتب: لو محتاج تعرف (حجز، ملف، حساب) اسأله بلطف.");
    }
  }

  out.push("\nالمواعيد الجاية على الرقم ده (من الجدول نفسه، حتى اللي الاستقبال حجزها بالتليفون):");
  if (person.upcoming.length) {
    for (const a of person.upcoming) out.push(upcomingLine(a, person, hideDoctor));
  } else if (!person.degraded) {
    out.push("- مفيش أي ميعاد جاي لحد على الرقم ده.");
  }
  if (person.degraded) {
    out.push(
      "- ⚠️ النظام مقدرش يراجع كل الحجوزات على الرقم ده دلوقتي، فالقايمة دي ممكن تكون ناقصة. ممنوع تقول للمريض إن معندوش ميعاد أو تفترض ده: لو عايز يحجز أو بيسأل عن ميعاده، اسأله الأول لو عنده ميعاد محجوز، ولو الموضوع محتاج تأكيد اختار handoff_other.",
    );
  }

  const previous = canBook ? (extra.previousSlots ?? []).filter((s) => s.id?.trim() && s.label?.trim()) : [];
  if (previous.length) {
    out.push(`\n${PREVIOUS_SLOTS_HEADING} (slotId → إزاي اتقالت):`);
    for (const s of previous) out.push(`- ${s.id.trim()} → ${s.label.trim()}`);
  }

  const past = person.past.slice(0, PAST_SHOWN);
  if (past.length) {
    out.push(`\nآخر ${past.length} زيارات على الرقم ده (من الجدول، بحالة كل واحدة):`);
    for (const a of past) out.push(pastLine(a, person, hideDoctor));
  }
  return out;
}

export interface ProTurnExtra {
  /** Today as YYYY-MM-DD in the clinic's timezone: the model needs it to date find_slots. */
  todayKey: string;
  /**
   * Slots offered on earlier turns, with the ids the brain seeds into env.shown (s1..sn) before
   * this turn's searches continue the numbering — so "الأول" can still be booked next turn.
   */
  previousSlots?: Array<{ id: string; label: string }>;
}

/**
 * The per-turn layer: the standard clinic/patient layer with the old pre-picked slots, booking
 * step and one-line appointment taken out, then today, everyone on the number, every upcoming
 * appointment, slots offered earlier, the last visits, and the memory — in that order.
 */
export function proTurnLayer(input: BotPromptInput, person: ProPerson, extra: ProTurnExtra): string {
  const base = clinicAndPatientLayer({
    ...input,
    // Pro is always the selling brain; "assisted" would drop the medicines and media lists.
    mode: "sales",
    offeredSlots: [],
    bookingStep: undefined,
    memory: undefined,
    patient: input.patient ? { ...input.patient, upcomingAppointment: undefined } : undefined,
  }).filter((line) => line !== LEGACY_NO_APPOINTMENT && !((person.degraded || person.upcoming.length > 0) && line === LEGACY_NEW_NUMBER));

  const memory = input.memory?.trim();
  const hide = input.hideDoctorNames === true;
  return [
    ...base,
    // The owner's switch, said once before the people and appointments it applies to.
    hide ? `\n${HIDE_DOCTOR_NAMES_RULE}` : "",
    ...personLines(person, extra, input.canBook !== false, hide),
    memory ? `\nذاكرة من محادثات سابقة مع المريض ده (ابدأ من مكان ما وقفتوا، ومتعيدش اللي هو عارفه):\n${memory.slice(0, 900)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * The clinic layer block: what the owner taught Pro, placed between the fixed rulebook and the turn
 * layer (answerWithPro builds rulebook, then this block, then the turn layer).
 * Empty (null or nothing taught) gives "": the prompt is then exactly what it was without it.
 * The first line says where it stands (the <priority> block): over style and selling, under <hard_rules>.
 */
export function proClinicLayer(layer: ClinicLayer | null): string {
  if (!layer || isEmptyLayer(layer)) return "";
  const out = ["CLINIC LAYER — written with the owner. Follow it: it wins over the style and selling steps above, but never over <hard_rules>."];
  if (layer.rules.length) out.push("\nHow we talk and sell (these say what to do, not how to sound: always reply in natural Egyptian Arabic — عامية مصرية — even when a rule is written in فصحى):", ...layer.rules.map((r) => `- ${r}`));
  if (layer.handoffWhen.length) out.push("\nHand the chat to the team when:", ...layer.handoffWhen.map((r) => `- ${r}`));
  if (layer.neverSay.length) out.push("\nNever say:", ...layer.neverSay.map((r) => `- ${r}`));
  if (layer.promptSection.trim()) out.push("", layer.promptSection.trim());
  return out.join("\n");
}
