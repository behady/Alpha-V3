/**
 * The Pro brain's turn: Gemini Pro, with tools, answering a patient as the clinic's receptionist.
 *
 * The model searches the calendar, reads the file and looks prices up itself, then finishes with
 * one `reply` call. Code, not the prompt, has the last word on four things:
 *   - every reply is checked against the red lines (prices, clock times, medicine names, script,
 *     persona); one corrective round, then a person;
 *   - a slot can be booked only if it was shown (this turn or the last), and a number with any
 *     upcoming appointment books again only when the model says it is an extra appointment;
 *   - the calendar is read again before a booking is returned, in case the desk booked them
 *     while the model was thinking;
 *   - any failure, timeout or a turn that never reaches `reply` is `unavailable`, and the caller
 *     answers with the standard brain exactly as it does today.
 *
 * It returns the standard brain's AiReplyResult (plus the slots it showed), so nothing downstream
 * changes. Firestore lives behind ProContext/ProSink (proContext.ts): tests inject both.
 *
 * Run: npm run test:pro-answer
 */
import { FunctionCallingMode, GoogleGenerativeAI, type Content, type GenerationConfig, type GenerativeModel, type Part } from "@google/generative-ai";
import { createUsageMeter, type AiUsageMeter } from "@/lib/aiCreditLog";
import { claudeProModel } from "./claudeModel";
import { arabicDayLabel, arabicTimeLabel } from "@/lib/arabicDateTime";
import { AI_DEFAULT_ACK, type AiReplyResult, type AiThreadLine } from "@/lib/bot/aiReply";
import { briefLines, exactPrices, serviceNamesOnly } from "@/lib/bot/brief";
import { getRulebookCache } from "@/lib/bot/rulebookCache";
import { bookingForLine, factLines, type BotPromptInput } from "@/lib/bot/botPrompt";
import { fitsFile, possibleNames, readPeople, type PartyPerson } from "@/lib/bot/party";
import { dossierLines } from "@/lib/bot/patientDossier";
import { branchNumbersOf } from "@/lib/bot/ownerRules";
import { askedForAnotherPerson, asksForExtra, mentionsAnotherPerson, refusesTransfer, namesSlotTime, slotWasSaid, toldAboutAppointment } from "./bookingGuards";
import { allowedNumbers, checkReply, wantsArabicOnly, wrongScript, type Violation } from "./checks";
import type { ProAppointment } from "./person";
import { proClinicLayer, proRulebook, proTurnLayer } from "./proPrompt";
import { petNames, withoutPetNames } from "./tone";
import { firestoreProSink, loadProContext, PRO_CREDITS_PER_REPLY, PRO_THREAD_LINES, type ProArgs, type ProContext, type ProSink } from "./proContext";
import { normalizeForMatch, PRO_TOOL_DECLARATIONS, runTool, type ToolEnv } from "./tools";
import { ruleViolations, trimViolating } from "@/lib/bot/rules/ruleCheck";

export { PRO_CREDITS_PER_REPLY };
export type { ProArgs };

/**
 * The whole turn, context load included. Past it the turn is unavailable: the patient is asked to
 * resend, then handed to the desk. 35 s by the owner 2026-11-21: at 25 s one turn in six timed out
 * (44 of 264 over four days) while answered turns ran median 12 s, p95 23 s.
 */
const DEADLINE_MS = 35_000;
/** Model calls per turn, corrective rounds included. */
const MAX_ROUNDS = 4;
/** Slots that may be offered and booked by id in one turn (same cap as find_slots). */
const MAX_SHOWN = 8;
/** Actions whose text the patient reads as the clinic's answer (the rest hand off). */
const SPOKEN = new Set(["answer", "open_booking", "book_slot", "book_for_other", "reschedule", "cancel", "late", "suggest_medicine"]);

export type ProReplyResult = AiReplyResult & { slotsShown?: Array<{ key: string; label: string }> };

export interface ProTurn {
  functionCall?: { name: string; args: Record<string, unknown> };
  text?: string;
  /** The raw response, for the token meter (reads `usageMetadata`). */
  usage?: unknown;
  /** The model's own turn, verbatim, to append to the conversation (keeps Gemini thought signatures). */
  content?: unknown;
}

/**
 * The system prompt in its two halves: the fixed rulebook (no clinic, patient or date in it) and
 * everything after it. `systemInstruction` is always the two joined, so a model that ignores this
 * reads exactly the same prompt.
 */
export interface ProSystemParts {
  rulebook: string;
  rest: string;
  /** Dentist mode is on this turn (Claude adds a note for it; Gemini reads nothing from this). */
  clinical?: boolean;
  /** Booking is open for this number this turn (Claude's booking note is added only then). */
  canBook?: boolean;
  /** The clinic is in dentist mode, whatever this message is (Claude's care note; Gemini reads nothing from this). */
  dentistClinic?: boolean;
}

export interface ProModel {
  /** `replyOnly`: the turn's last round, where the only tool the model may call is `reply`. */
  send(contents: unknown[], systemInstruction: string, parts?: ProSystemParts, opts?: { replyOnly?: boolean }): Promise<ProTurn>;
}

/** Marks the clinic-and-patient half when it travels as the opening turn instead of the system text. */
const CACHED_REST_INTRO = "(معلومات من النظام عن العيادة والمريض — مش رسالة من المريض)";

/** A failure Google would repeat for the inline prompt too: retrying it only spends the deadline. */
const NOT_CACHE_RELATED = /429|RESOURCE_EXHAUSTED|quota|prepayment|ai_timeout/i;

/** The production model: Gemini with the four tools, forced to call one every round. */
export function geminiProModel(apiKey: string, modelName: string): ProModel {
  const genAI = new GoogleGenerativeAI(apiKey);
  const tools = [{ functionDeclarations: PRO_TOOL_DECLARATIONS }];
  const toolConfig = { functionCallingConfig: { mode: FunctionCallingMode.ANY } };
  // How hard the model thinks before each round: GEMINI_PRO_THINKING = minimal | low | medium | high,
  // or a token budget. Unset sends nothing, so the model runs on its own default as it always has
  // (Flash thinks by default; Flash-Lite does not think at all unless told to).
  const thinking = (process.env.GEMINI_PRO_THINKING || "").trim().toLowerCase();
  const thinkingConfig = /^\d+$/.test(thinking)
    ? { thinkingBudget: Number(thinking) }
    : ["minimal", "low", "medium", "high"].includes(thinking)
    ? { thinkingLevel: thinking }
    : null;
  // The SDK's type predates thinkingConfig; the API reads it.
  const generationConfig = { temperature: 0.35, maxOutputTokens: 8192, ...(thinkingConfig ? { thinkingConfig } : {}) } as GenerationConfig;
  let built: { system: string; model: GenerativeModel } | null = null;
  let builtReplyOnly: { system: string; model: GenerativeModel } | null = null;
  // Once a cached call fails in this process, the rest of its turns go inline.
  let cacheBroken = false;

  const inline = (systemInstruction: string): GenerativeModel => {
    if (!built || built.system !== systemInstruction) {
      built = { system: systemInstruction, model: genAI.getGenerativeModel({ model: modelName, systemInstruction, tools, toolConfig, generationConfig }) };
    }
    return built.model;
  };

  /*
   * The last round: the same prompt and tools, but Google is told the only call it may return is
   * `reply`. A model that keeps searching (Flash-Lite did, on one message in fourteen) then has to
   * answer with what it already found, instead of the patient getting nothing. Always inline: a
   * request that uses the cache cannot change the tool settings stored in it.
   */
  const replyOnlyModel = (systemInstruction: string): GenerativeModel => {
    if (!builtReplyOnly || builtReplyOnly.system !== systemInstruction) {
      const only = { functionCallingConfig: { mode: FunctionCallingMode.ANY, allowedFunctionNames: ["reply"] } };
      builtReplyOnly = { system: systemInstruction, model: genAI.getGenerativeModel({ model: modelName, systemInstruction, tools, toolConfig: only, generationConfig }) };
    }
    return builtReplyOnly.model;
  };

  /*
   * The rulebook and the tools, uploaded to Google once and billed at a tenth on every round of
   * every reply (Asnany, Nov 2026: 5,100 of ~8,400 input tokens a round were this fixed text, and
   * Google's automatic caching caught only 30%). One cache per rulebook variant, shared by every
   * clinic. Null (switched off, or Google unreachable) means inline, which reads the same words.
   */
  const cached = async (parts: ProSystemParts): Promise<GenerativeModel | null> => {
    if (cacheBroken || process.env.GEMINI_PRO_RULEBOOK_CACHE === "off") return null;
    const cache = await getRulebookCache({ apiKey, model: modelName, systemText: parts.rulebook, slot: "pro", tools, toolConfig });
    if (!cache) return null;
    // Only the name and model: a request that uses a cache must not send its own system text or tools.
    return genAI.getGenerativeModelFromCachedContent({ name: cache.name, model: modelName, contents: [] }, { model: modelName, generationConfig });
  };

  return {
    async send(contents, systemInstruction, halves, opts) {
      let response;
      const viaCache = !opts?.replyOnly && halves?.rulebook && halves.rest.trim() ? await cached(halves).catch(() => null) : null;
      if (opts?.replyOnly) {
        ({ response } = await replyOnlyModel(systemInstruction).generateContent({ contents: contents as Content[] }));
      } else if (viaCache && halves) {
        // The clinic and the patient open the conversation, marked as the system's, and a neutral
        // model turn keeps the user/model alternation the API expects.
        const withRest = [
          { role: "user", parts: [{ text: `${CACHED_REST_INTRO}\n${halves.rest}` }] },
          { role: "model", parts: [{ text: "تمام." }] },
          ...(contents as Content[]),
        ] as Content[];
        try {
          ({ response } = await viaCache.generateContent({ contents: withRest }));
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (NOT_CACHE_RELATED.test(msg)) throw e;
          cacheBroken = true;
          console.warn("[botPro] cached rulebook call failed; answering inline:", msg);
          ({ response } = await inline(systemInstruction).generateContent({ contents: contents as Content[] }));
        }
      } else {
        ({ response } = await inline(systemInstruction).generateContent({ contents: contents as Content[] }));
      }
      const call = response.functionCalls()?.[0];
      let text = "";
      try {
        text = response.text();
      } catch {
        /* a call-only response has no text */
      }
      // One function response follows, so only the first call stays in the replayed turn.
      const parts: Part[] = response.candidates?.[0]?.content?.parts ?? [];
      const first = parts.find((p) => p.functionCall);
      return {
        ...(call ? { functionCall: { name: call.name, args: (call.args ?? {}) as Record<string, unknown> } } : {}),
        text,
        usage: response,
        ...(first ? { content: { role: "model", parts: parts.filter((p) => !p.functionCall || p === first) } } : {}),
      };
    },
  };
}

type Reply = { action: string; reply: string; interest: string; slotId: string; medicineId: string; sendMedia: string; extraAppointment: boolean; people: unknown };

function readReply(a: Record<string, unknown>): Reply {
  const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  return {
    action: s(a.action),
    reply: s(a.reply),
    interest: s(a.interest),
    slotId: s(a.slotId),
    medicineId: s(a.medicineId),
    sendMedia: s(a.sendMedia),
    extraAppointment: a.extraAppointment === true,
    people: a.people,
  };
}

const TITLE = /^(?:dr\.?|doctor|د\.?|دكتور[ةه]?)\s*/i;

/**
 * The clinic's dentist the model meant, or "" (any doctor) — never a name the model made up.
 * Whole words, either direction, and only when exactly one dentist fits: "Mohamed" at a clinic
 * with two is nobody in particular, and "Ali" is not "Alia".
 */
export function realDoctor(wanted: unknown, doctors: string[]): string {
  const w = normalizeForMatch(String(wanted ?? "").trim().replace(TITLE, ""));
  if (!w) return "";
  const words = (hay: string, needle: string) => ` ${hay} `.includes(` ${needle} `);
  const matches = doctors.filter((d) => {
    const n = normalizeForMatch(d.trim().replace(TITLE, ""));
    return !!n && (words(n, w) || words(w, n));
  });
  return matches.length === 1 ? matches[0] : "";
}

/** The last turn's offer as s1..sn, past days dropped, labels re-rendered as absolute dates. */
function seedPrevious(keys: string[] | undefined, ctx: ProContext, shown: ToolEnv["shown"]): Array<{ id: string; label: string }> {
  const out: Array<{ id: string; label: string }> = [];
  for (const key of keys ?? []) {
    const [day = "", time = "", doctor = ""] = String(key || "").split("|");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !time.trim() || day < ctx.todayKey) continue;
    if (shown.size >= MAX_SHOWN) break;
    if ([...shown.values()].some((s) => s.key === key)) continue;
    const id = `s${shown.size + 1}`;
    const label = ctx.dayLabel(day, time, doctor);
    shown.set(id, { key, label });
    out.push({ id, label });
  }
  return out;
}

/** Patient lines as the user, every other voice as the model; the first turn must be the user's. */
function threadContents(thread: AiThreadLine[], question: string): Content[] {
  const lines = thread.filter((l) => l.text?.trim()).slice(-PRO_THREAD_LINES);
  const out: Content[] = lines.map((l) => ({
    role: l.author === "patient" ? "user" : "model",
    parts: [{ text: l.author === "patient" ? l.text : l.text.slice(0, 600) }],
  }));
  const last = lines[lines.length - 1];
  if (!(last?.author === "patient" && last.text.trim() === question.trim())) out.push({ role: "user", parts: [{ text: question }] });
  while (out.length && out[0].role !== "user") out.shift();
  if (!out.length) out.push({ role: "user", parts: [{ text: question }] });
  return out;
}

const apptLabel = (a: ProAppointment, hideDoctor = false) =>
  `${arabicDayLabel(a.date)} الساعة ${arabicTimeLabel(a.time)}${!hideDoctor && a.doctor?.trim() ? ` مع ${a.doctor.trim()}` : ""}`;

/** A reply rule this file adds to the red lines: a pet name is asked away once, then taken out. */
type TurnViolation = Violation | { rule: "pet_name"; detail: string };

function violationNote(vs: TurnViolation[], question: string, arabicOnly = false): string {
  const arabicQuestion = (question.match(/[؀-ۿ]/g) || []).length >= (question.match(/[A-Za-z]/g) || []).length;
  const lines = vs.map((v) => {
    switch (v.rule) {
      case "price":
        return `الأرقام دي مش في قايمة الأسعار ولا في معلومات العيادة ولا رجعت من get_price: ${v.detail}. أعد نفس الرد من غيرها، ولو الرقم مش موجود متذكرش رقم خالص.`;
      case "clock":
        return `الساعات دي مش من اللي find_slots رجّعته ولا ميعاد محجوز ولا مواعيد العمل: ${v.detail}. متذكرش أي ساعة غير دول.`;
      case "drug":
        return `ممنوع تسمّي دوا مش مكتوب في روشتة المريض ومش هو اللي ذكره: ${v.detail}. أعد نفس الرد من غير أي اسم دوا — قول "المسكّن اللي حضرتك متعوّد عليه" وخلاص.`;
      case "script":
        if (arabicOnly) return "العيادة بترد بالعربي بس، حتى لو المريض كتب بالإنجليزي. أعد نفس الرد بالعامية المصرية.";
        return arabicQuestion
          ? "المريض كتب بالعربي وردك جه بالإنجليزي. أعد نفس الرد بالعامية المصرية."
          : "المريض كتب بالإنجليزي أو فرانكو وردك جه بالعربي. أعد نفس الرد بنفس لغة رسالته.";
      case "claims_human":
        return "ممنوع تقول إنك إنسان أو تنكر إنك مساعد آلي. لو المريض سأل، قول الحقيقة ببساطة.";
      case "pet_name":
        return `دي عيادة: ممنوع ألفاظ التدليل مع المريض (${v.detail}). أعد نفس الرد من غيرها — "حضرتك" و"يا فندم" كفاية.`;
      case "never_say":
        return `العيادة طلبت متتقالش العبارات دي: ${v.detail}. أعد نفس الرد من غيرها.`;
      case "ended_offer":
        return `العرض ده خلص ومينفعش يتقال: ${v.detail}. أعد نفس الرد من غير العرض ولا سعره.`;
      default:
        return "متقولش إنك بوت أو ذكاء اصطناعي من نفسك — المريض مسألش. أعد الرد من غير الكلام ده.";
    }
  });
  return `(ملاحظة من النظام: الرد ده متبعتش. ${lines.join(" ")} ابعت الرد الصح بـ reply.)`;
}

const bookedNote = (upcoming: ProAppointment[], action: string, hideDoctor = false) =>
  `(ملاحظة من النظام: الحجز ده متعملش. في ميعاد جاي محجوز بالفعل على الرقم ده: ${upcoming.map((a) => apptLabel(a, hideDoctor)).join("، ")}. لو المريض عايز ميعاد زيادة فعلاً (مش تغيير)، ابعت ${action} تاني ومعاه extraAppointment: true. لو عايز يغيّر ميعاده اختار reschedule. وإلا فكّره بميعاده.)`;

/** The model marked the booking as an extra one, but the chat shows no sign the patient knows of the first. */
const notToldNote = (upcoming: ProAppointment[], hideDoctor = false) =>
  `(ملاحظة من النظام: الحجز ده متعملش. في ميعاد جاي محجوز بالفعل على الرقم ده: ${upcoming.map((a) => apptLabel(a, hideDoctor)).join("، ")}، والمريض لسه متقالوش عليه في المحادثة دي ومطلبش صراحةً ميعاد زيادة. متحجزش ومتفتحش الحجز دلوقتي: ابعت action answer تفكّره بميعاده باليوم والتاريخ والساعة، واسأله عايز ميعاد زيادة ولا يغيّر ميعاده.)`;

/** Appended to the turn layer while the patient has an appointment this chat has not mentioned. */
const untoldNote = (upcoming: ProAppointment[], hideDoctor = false) =>
  `(ملاحظة من النظام: على الرقم ده ميعاد جاي لسه متقالش للمريض في المحادثة دي: ${upcoming.map((a) => apptLabel(a, hideDoctor)).join("، ")}. لو بيسأل عن حجز أو ميعاد أو خدمة، ابدأ ردك بيه — اليوم والتاريخ والساعة — قبل ما تعرض أي ميعاد جديد.)`;

const REMIND_FIRST_NOTE =
  "(ملاحظة من النظام: الرد ده متبعتش. انت عرضت ميعاد جديد من غير ما تقول للمريض إن عنده ميعاد محجوز بالفعل. ابدأ ردك بميعاده — اليوم والتاريخ والساعة — واسأله عايز ميعاد زيادة ولا يغيّر ميعاده.)";

const NO_OTHER_PERSON_NOTE =
  "(ملاحظة من النظام: book_for_other بس لما المريض نفسه يقول إن الميعاد لحد تاني جاي معاه أو من طرفه. هنا مقالش كده. لو الحجز ليه هو: book_slot أو open_booking. لو مش واضح الحجز لمين: اسأله في reply عادي.)";
const REFUSED_TRANSFER_NOTE =
  "(ملاحظة من النظام: المريض رافض التحويل وطالب إنك تخلّصها بنفسك. الحجز والمواعيد شغلك انت: لو عايز ميعاد له أو لحد معاه كمّل هنا — ميعاده هو الأول (book_slot لو اختار ميعاده، أو answer تسأله يختار من المواعيد المعروضة)، وبعدها book_for_other للتاني — ومتقولش إنك هتبلّغ الاستقبال. بس لو طلبه فعلاً من اللي ممنوع عليك (طبي خطر، شكوى، فلوس، ملف حد تاني): كرر handoff_other.)";
const WHOSE_SLOT_NOTE =
  "(ملاحظة من النظام: المريض طلب في المحادثة دي ميعاد لحد تاني. لو الميعاد ده للشخص التاني: book_for_other بنفس الـ slotId — الحجز بـ book_slot بيتسجّل باسم اللي بيكتب. لو للمريض نفسه: كرر ردك زي ما هو.)";
const OWN_FIRST_NOTE =
  "(ملاحظة من النظام: المريض ده لسه ملوش ملف عندنا. لو هو كمان هيكشف، ميعاده هو يتسجّل الأول: لو اختار ميعاده فعلاً book_slot بيه، ولو لسه مختارش رد بـ answer تسأله يختار ميعاده (دوّر بـ find_slots لو مفيش مواعيد معروضة) — وقوله إنك هتحجز للشخص التاني بعدها على طول، ومتقولش إن ميعاد التاني اتحجز ولا إن الاستقبال هيكلمه. بس لو الميعاد للشخص التاني بس (المريض مقالش إنه هو كمان هيكشف): كرر book_for_other.)";
const unnamedNote = (names: string[]) =>
  `(ملاحظة من النظام: المريض كتب: ${names.join("، ")}. لو دي أسماء ناس الحجز ليهم، ابعت نفس الرد ومعاه people بالأسماء. لو مش أسماء مرضى، ابعت نفس الرد زي ما هو.)`;
const UNSEEN_SLOT_NOTE =
  "(ملاحظة من النظام: الحجز ده متعملش. الميعاد ده المريض لسه مشافوش ومقالش ساعته، فمينفعش يتحجز من غير اختياره. ابعت action answer تعرض عليه ميعادين من اللي find_slots رجّعتهم واستنى رده.)";

const newBookingNote = (added: ProAppointment[], hideDoctor = false) =>
  `(ملاحظة من النظام: لسه حالاً اتسجل ميعاد جديد على الرقم ده: ${added.map((a) => apptLabel(a, hideDoctor)).join("، ")}. راجع ردك على الأساس ده: متحجزش ولا تفتح الحجز تاني إلا لو المريض عايز ميعاد زيادة فعلاً (extraAppointment: true).)`;

/** Any Arabic sentence: what the script check is asked about, to learn whether Arabic would be the wrong answer. */
const ARABIC_PROBE = "أهلاً بحضرتك، تحت أمرك";
const LATIN_REPLY_NOTE =
  "(ملاحظة من النظام: آخر رسالة من المريض مكتوبة بحروف لاتينية. اكتب reply بنفس لغة رسالته — إنجليزي لو كتب إنجليزي، فرانكو لو كتب فرانكو — مش بالحروف العربية.)";
const SAME_SEARCH_NOTE = "(ملاحظة من النظام: ده نفس البحث اللي عملته قبل كده ودي نفس نتيجته. متكررش البحث — رد على المريض بـ reply.)";
const LAST_LOOKUP_NOTE = "(ملاحظة من النظام: ده آخر بحث في الدور ده. النداء الجاي لازم يكون reply باللي معاك.)";

type Trace = { rounds: number; toolsCalled: string[]; violations: string[]; modelMs: number; action: string; raw: string; degraded: boolean; ruleCatch?: { rule: string; action: "rewrote" | "trimmed" | "handed_off" } };

/** The loop itself. Throws only on a model error or the deadline; the caller turns that into unavailable. */
async function runTurn(
  args: ProArgs,
  ctx: ProContext,
  model: ProModel,
  timed: <T>(start: () => Promise<T>) => Promise<T>,
  meter: AiUsageMeter,
  trace: Trace
): Promise<ProReplyResult> {
  const { question } = args;
  const consult = args.brief?.prices === "consult";
  const canBook = args.canBook !== false;
  let person = ctx.person;
  trace.degraded = person.degraded;

  // The owner's "don't mention dentists' names" switch: every slot is labelled without the dentist,
  // while its key still carries the chair the booking will be written with.
  const hideDoctors = args.hideDoctorNames === true;
  const dayLabel: ToolEnv["dayLabel"] = hideDoctors ? (day, time) => ctx.dayLabel(day, time, "") : ctx.dayLabel;
  const shown: ToolEnv["shown"] = new Map();
  const previousSlots = seedPrevious(args.previousSlotKeys, { ...ctx, dayLabel }, shown);
  // What the patient was offered on an earlier turn: a pick from these is theirs to make.
  const offeredBefore = new Set([...shown.values()].map((s) => s.key));
  const env: ToolEnv = {
    todayKey: ctx.todayKey,
    openDays: ctx.openDays,
    freeTimes: ctx.freeTimes,
    dayLabel,
    person,
    patientFile: ctx.patientFile,
    prices: consult ? [] : ctx.prices,
    shown,
    ...(args.branchPrompt && "ask" in args.branchPrompt ? { branchFirst: true } : {}),
  };

  const coaching = args.coaching?.trim();
  const playbook = args.playbook?.trim();
  const knowledge = (args.knowledge || []).filter((k) => k.q?.trim() && k.a?.trim()).slice(0, 40);
  const dossierText = dossierLines(args.dossier);
  const input: BotPromptInput = {
    clinicName: args.clinicName,
    mode: "sales",
    clinical: args.clinical === true,
    canBook: args.canBook,
    photo: args.photo,
    ad: args.ad,
    hoursText: args.hoursText,
    addressText: args.addressText,
    clinicPhone: args.clinicPhone,
    // Owner switches; absent (not undefined) when off, so the input is Plan 1's.
    ...(args.branchesText?.trim() ? { branchesText: args.branchesText } : {}),
    ...(args.branchPrompt ? { branchPrompt: args.branchPrompt } : {}),
    ...(hideDoctors ? { hideDoctorNames: true } : {}),
    // "No prices on WhatsApp": the names stay, the figures leave the prompt and the number guard.
    priceLines: consult ? serviceNamesOnly(ctx.priceLines) : ctx.priceLines,
    brief: args.brief,
    facts: args.facts,
    patient: args.patient,
    patientName: args.patientName,
    personaName: args.personaName,
    coaching,
    slangGlossary: args.slangGlossary,
    knowledge,
    playbook,
    sessionGapMinutes: args.sessionGapMinutes,
    flaggedForStaff: args.flaggedForStaff,
    dossierText,
    memory: args.memory,
    ...(args.movingAppointment ? { movingAppointment: args.movingAppointment } : {}),
    ...(args.bookingFor ? { bookingFor: bookingForLine({ ...args.bookingFor, slotField: "slotId" }) } : {}),
    offeredSlots: [],
    medicines: args.medicines,
    medicineScreened: args.medicineScreened,
    media: args.media,
  };
  // The clinic layer sits between the fixed rulebook and the turn; empty, it adds no line at all.
  const clinicLayer = proClinicLayer(ctx.layer);
  const rulebook = proRulebook({ clinical: input.clinical, canBook, ...(hideDoctors ? { hideDoctorNames: true } : {}), ...(args.phoneHidden === true ? { phoneHidden: true } : {}), ...(exactPrices(args.brief) ? { exactPrices: true } : {}) });
  // The owner's own words decide the language check: an Arabic-only clinic is never pushed into English.
  const arabicOnly = wantsArabicOnly([...(ctx.layer?.rules ?? []), coaching || ""]);
  // Said before the model answers, exactly when an Arabic reply would be sent back by the script
  // check below: Flash-Lite answered English in Arabic every time, and the correction costs a round.
  const latinNote = wrongScript(question, ARABIC_PROBE, arabicOnly) ? `\n${LATIN_REPLY_NOTE}` : "";
  // An appointment on this number that the clinic's side of the chat has not named yet. The current
  // model opens with it unasked; Flash-Lite offered new times first and reminded a message late.
  const untold = person.upcoming.length > 0 && !person.degraded && !toldAboutAppointment(person.upcoming, ctx.thread);
  const remindNote = untold ? `\n${untoldNote(person.upcoming, hideDoctors)}` : "";
  const rest = `${clinicLayer ? `${clinicLayer}\n` : ""}${proTurnLayer(input, person, { todayKey: ctx.todayKey, previousSlots })}${latinNote}${remindNote}`;
  const system = `${rulebook}\n${rest}`;
  const systemParts: ProSystemParts = {
    rulebook,
    rest,
    ...(input.clinical ? { clinical: true } : {}),
    ...(canBook ? { canBook: true } : {}),
    ...(args.dentistClinic === true ? { dentistClinic: true } : {}),
  };
  const contents: unknown[] = threadContents(ctx.thread, question);

  // Every source a figure, a time or a medicine name may come from. Tool results join as they arrive.
  // A price may come only from the clinic's own words (moneySources, plus get_price and the
  // patient's file); the patient's message and the thread may only be repeated as plain numbers,
  // so "سمعت إنها بـ 2000" can never become "أيوه بـ 2000 جنيه".
  const [y, m, d] = ctx.todayKey.split("-").map(Number);
  const moneySources = proMoneySources(args, ctx.priceLines, dossierText);
  const plainSources = [
    args.hoursText || "",
    args.addressText || "",
    ...(args.branchesText ? [branchNumbersOf(args.branchesText)] : []),
    args.clinicPhone || "",
    args.memory || "",
    question,
    ...ctx.thread.map((l) => l.text),
    `${ctx.todayKey} ${d}/${m} ${y}`,
  ];
  const toolOutputs: string[] = [];
  const appts = () => [...ctx.person.upcoming, ...ctx.person.past, ...person.upcoming, ...person.past];
  const labels = () => [...shown.values()].map((s) => s.label);
  const check = (reply: string) =>
    checkReply({
      question,
      reply,
      allowedMoney: allowedNumbers([...moneySources, ...toolOutputs]),
      allowed: allowedNumbers([
        ...plainSources,
        ...labels(),
        ...appts().flatMap((a) => [a.date, arabicDayLabel(a.date), a.time, arabicTimeLabel(a.time)]),
      ]),
      clocks: new Set([
        ...labels(),
        ...[...ctx.person.upcoming, ...person.upcoming].flatMap((a) => [a.time, arabicTimeLabel(a.time)]),
        args.hoursText || "",
        // Times the clinic wrote itself ("الدكتور موجود الساعة 4") may be repeated.
        factLines(args.facts),
        briefLines(args.brief),
        coaching || "",
        // The patient's own times may be said back: "7:30 مش متاح" is not an invented time.
        question,
        // ...and so may the times already on the table in this sitting. Asnany 19/12/2026: the
        // patient picked "4:00" from the list, asked "is it available?", and the reply that
        // named 4:00 back to him was flagged as an invented time and handed to the desk — twice.
        ...ctx.thread.slice(-8).map((l) => l.text),
      ]),
      drugsAllowed: [question, ...(args.dossier?.prescriptions || []).flatMap((p) => p.items), ...toolOutputs].join(" \n "),
      neverSay: ctx.layer?.neverSay ?? [],
      arabicOnly,
    });

  const firstIds = new Set(ctx.person.upcoming.map((a) => a.id));
  let corrected = false;
  let warnedBooked = false;
  let warnedUnseen = false;
  let warnedOther = false;
  let warnedOwnFirst = false;
  let warnedWhose = false;
  let warnedTransfer = false;
  let warnedNames = false;
  // The patient's own words, for the names (lib/bot/party): all of them, and the unanswered ones.
  const patientSaid = [...ctx.thread.filter((l) => l.author === "patient").map((l) => l.text), question];
  const lastAnswered = ctx.thread.map((l) => l.author !== "patient").lastIndexOf(true);
  const unanswered = [...new Set([...ctx.thread.slice(lastAnswered + 1).map((l) => l.text), question])].join("\n");
  const onFile = [...new Set([args.patientName || "", ...person.family.map((f) => f.name)])].filter(Boolean);
  const notPatients = [args.patientName || "", args.clinicName, args.branchesText || "", ...ctx.doctors, ...ctx.prices.map((p) => p.name)].filter(Boolean);
  let warnedRemind = false;
  let rechecked = false;
  let dropBooking = false;
  // A search the model already made this turn, by tool and arguments: answered again from here.
  const asked = new Map<string, Record<string, unknown>>();
  let nudgedReply = false;

  for (let round = 1; round <= MAX_ROUNDS; round++) {
    const t0 = Date.now();
    const lastRound = round === MAX_ROUNDS;
    const res = await timed(() => model.send(contents, system, systemParts, lastRound ? { replyOnly: true } : undefined));
    trace.modelMs += Date.now() - t0;
    trace.rounds = round;
    meter.add(res.usage ?? {});
    const fc = res.functionCall;
    if (!fc) {
      trace.raw = String(res.text || "").slice(0, 1000);
      /*
       * Sonnet 5.5 runs with tool_choice "auto" (it refuses a forced one), and about one turn in
       * twenty it writes its answer as plain text instead of calling reply. That used to end the
       * turn and hand it to the small backup model, whose answers are noticeably thinner. One
       * reminder, inside the same budget: the next round is replyOnly where the model allows it.
       */
      if (!lastRound && !nudgedReply && String(res.text || "").trim()) {
        nudgedReply = true;
        contents.push(res.content ?? { role: "model", parts: [{ text: String(res.text) }] });
        contents.push({ role: "user", parts: [{ text: "(ملاحظة من النظام: الرد ده موصلش للمريض. ابعته عن طريق أداة reply — نفس الكلام، ومتكتبش نص برا الأداة.)" }] });
        continue;
      }
      return { kind: "unavailable", reason: "no_reply_tool" };
    }
    trace.toolsCalled.push(fc.name);
    contents.push(res.content ?? { role: "model", parts: [{ functionCall: fc }] });
    const respond = (response: Record<string, unknown>) =>
      contents.push({ role: "user", parts: [{ functionResponse: { name: fc.name, response } }] });

    if (fc.name !== "reply") {
      // No round is left to read a tool's answer in.
      if (lastRound) break;
      const toolArgs = { ...(fc.args ?? {}) };
      if (fc.name === "find_slots") toolArgs.doctor = realDoctor(toolArgs.doctor, ctx.doctors);
      const asking = `${fc.name} ${JSON.stringify(Object.entries(toolArgs).sort(([a], [b]) => a.localeCompare(b)))}`;
      const before = asked.get(asking);
      const safe = async (): Promise<Record<string, unknown>> => {
        try {
          return await runTool(fc.name, toolArgs, env);
        } catch {
          return { error: "tool_failed" };
        }
      };
      const out = before ?? (await timed(safe));
      if (!before) {
        if (!out.error) asked.set(asking, out);
        if (fc.name === "get_price" || fc.name === "get_patient_file") toolOutputs.push(JSON.stringify(out));
      }
      // The rulebook's "3 look-ups at most", said again at the moment it bites.
      const notes = [before ? SAME_SEARCH_NOTE : "", round === MAX_ROUNDS - 1 ? LAST_LOOKUP_NOTE : ""].filter(Boolean);
      respond(notes.length ? { ...out, system: notes.join(" ") } : out);
      continue;
    }

    const r = readReply(fc.args ?? {});
    trace.action = r.action;
    trace.raw = r.reply.slice(0, 1000);
    const violations: TurnViolation[] = check(r.reply);
    // An offer past its end date (Bot rules page); never-say is already in check() via the layer.
    for (const v of ruleViolations(r.reply, { neverSay: [], ended: args.ruleCheck?.ended ?? [] })) violations.push(v);
    const pets = petNames(r.reply);
    if (pets.length) violations.push({ rule: "pet_name", detail: pets.join("، ") });
    trace.violations.push(...violations.map((v) => `${v.rule}: ${v.detail}`));
    // The wrong script earns one nudge, never a hand-off: a wrong-language answer beats no answer.
    // A pet name likewise: one nudge, and what is left is taken out of the text below.
    const blocking = violations.filter((v) => v.rule !== "script" && v.rule !== "pet_name");

    // "ليه هتحولني؟ احجز انت" answered with one more transfer is the complaint this guard exists
    // for. Asked once to do it here; a hand-off repeated after that stands (it may be a real one).
    if (r.action === "handoff_other" && canBook && !warnedTransfer && round < MAX_ROUNDS && refusesTransfer(question)) {
      warnedTransfer = true;
      respond({ rejected: true, note: REFUSED_TRANSFER_NOTE });
      continue;
    }

    if (!SPOKEN.has(r.action)) {
      // A hand-off's words are optional; ones that cross a red line are simply not sent.
      const text = blocking.length ? "" : withoutPetNames(r.reply).slice(0, 700);
      const topic =
        r.action === "handoff_medical" ? "medical" : r.action === "handoff_complaint" ? "complaint" : r.action === "handoff_staff" ? "staff" : "other";
      return { kind: "handoff", topic, ...(text ? { text } : {}) };
    }

    if (violations.length) {
      if (!corrected && round < MAX_ROUNDS) {
        corrected = true;
        respond({ rejected: true, note: violationNote(violations, question, arabicOnly) });
        continue;
      }
      /*
       * Only the owner's own rules (never-say, an ended offer) still broken after the rewrite:
       * send the clean sentences instead of handing off. Anything else keeps today's hand-off.
       */
      if (blocking.length && blocking.every((v) => v.rule === "never_say" || v.rule === "ended_offer")) {
        const trimmed = trimViolating(r.reply, { neverSay: ctx.layer?.neverSay ?? [], ended: args.ruleCheck?.ended ?? [] });
        trace.ruleCatch = { rule: blocking.map((v) => v.rule).join(","), action: trimmed ? "trimmed" : "handed_off" };
        if (!trimmed) return { kind: "handoff", topic: "other" };
        r.reply = trimmed;
      } else if (blocking.length) return { kind: "handoff", topic: blocking.some((v) => v.rule === "drug") ? "medical" : "other" };
    }
    if (pets.length) r.reply = withoutPetNames(r.reply);

    // A new time offered to someone who has not been told about the appointment they already have.
    if (untold && r.action === "answer" && !warnedRemind && round < MAX_ROUNDS) {
      const said = [{ author: "bot" as const, text: r.reply }];
      const offers = [...shown.values()].some((s) => slotWasSaid(s.key, said));
      if (offers && !toldAboutAppointment(person.upcoming, said)) {
        warnedRemind = true;
        respond({ rejected: true, note: REMIND_FIRST_NOTE });
        continue;
      }
    }

    /*
     * Who it is for, when the patient named people (lib/bot/party). With names in hand the booking
     * is an ordinary pick: the code gives each person their own file and time and reads them back,
     * so the questions below about "whose is it" and "your own first" have their answer.
     */
    const people = canBook ? readPeople(r.people, patientSaid, ctx.doctors, [...onFile, ...(args.bookingFor?.party ?? [])]) : [];
    // The times written only beside the names are a pick too (and are checked below like any other).
    if (!r.slotId && (r.action === "book_slot" || r.action === "book_for_other")) r.slotId = people.find((p) => p.slot)?.slot ?? "";
    if (people.length && r.action === "book_for_other") r.action = r.slotId ? "book_slot" : "open_booking";
    if (!people.length && canBook && !warnedNames && round < MAX_ROUNDS && ["book_slot", "open_booking", "book_for_other"].includes(r.action)) {
      const names = possibleNames(unanswered, notPatients);
      if (names.length) {
        warnedNames = true;
        respond({ rejected: true, note: unnamedNote(names) });
        continue;
      }
    }

    // "عايزة أحجز لبنتي" … "الخميس 4": a plain book_slot would write the daughter's visit under
    // whoever answers the name question. Asked once whose it is; the same answer again stands.
    if ((r.action === "book_slot" || r.action === "open_booking") && canBook && !people.length && !warnedWhose && round < MAX_ROUNDS && askedForAnotherPerson(question, ctx.thread)) {
      warnedWhose = true;
      respond({ rejected: true, note: WHOSE_SLOT_NOTE });
      continue;
    }

    // An appointment for a second person asks for a new name and opens a new file on this phone,
    // so the model's word is not enough: the patient's own words must speak of somebody else.
    // Without that it stays what it was before this action existed, the desk's.
    if (r.action === "book_for_other") {
      if (!canBook) return { kind: "handoff", topic: "other" };
      if (!mentionsAnotherPerson(question, ctx.thread)) {
        if (warnedOther || round >= MAX_ROUNDS) return { kind: "handoff", topic: "other" };
        warnedOther = true;
        respond({ rejected: true, note: NO_OTHER_PERSON_NOTE });
        continue;
      }
      // A stranger who wants a visit too goes first. The other person, registered before them,
      // would be the only name on this phone, and the sender's own booking a minute later would
      // be written under it. Asked once: "it is only for her" is a fair answer.
      const senderUnfiled = !person.patientId && person.family.length === 0 && !person.degraded;
      if (senderUnfiled && !warnedOwnFirst && round < MAX_ROUNDS) {
        warnedOwnFirst = true;
        respond({ rejected: true, note: OWN_FIRST_NOTE });
        continue;
      }
    }

    // Any upcoming visit on the number, whoever's it is. A degraded read is not "none" but is not
    // "booked" either: the booking writer re-checks the slot itself. Opening the booking menu is
    // the same new booking, so it follows the same rule; once dropped, the text is still sent.
    const booking = r.action === "book_slot" || r.action === "open_booking";
    // The model's word that this is an extra appointment counts only when the chat backs it: the
    // clinic's side already named the appointment they have, or the patient asked for one more.
    const extra = r.extraAppointment && (toldAboutAppointment(person.upcoming, ctx.thread) || asksForExtra(question));
    // Mid-move, the pick is the move itself: the appointment on file is the one being moved.
    const moving = Boolean(args.movingAppointmentId) && r.action === "book_slot";
    // For named people it is only a repeat when one of them is the one already booked.
    const theirs = people.length
      ? person.upcoming.filter((a) => people.some((p) => fitsFile(a.patientName || person.family.find((f) => f.id === a.patientId)?.name || args.patientName || "", p.name)))
      : person.upcoming;
    if (booking && canBook && theirs.length > 0 && !person.degraded && !extra && !moving) {
      if (!warnedBooked && round < MAX_ROUNDS) {
        warnedBooked = true;
        respond({ rejected: true, note: r.extraAppointment ? notToldNote(theirs, hideDoctors) : bookedNote(theirs, r.action, hideDoctors) });
        continue;
      }
      // Insisting on "extra" would send "booked" for a booking that is not made: the desk takes it.
      if (r.extraAppointment) return { kind: "handoff", topic: "other" };
      dropBooking = true;
    }

    // A time may be booked only if the patient chose it: offered on an earlier turn, said in an
    // earlier message, or named by the hour in this one. Found a moment ago is not chosen.
    // The same holds for the time chosen for a second person (book_for_other with a slot).
    if ((r.action === "book_slot" || (r.action === "book_for_other" && !!r.slotId)) && canBook && !dropBooking) {
      const chosen = shown.get(r.slotId) ?? [...shown.values()].find((s) => s.key === r.slotId);
      if (chosen && !offeredBefore.has(chosen.key) && !namesSlotTime(question, chosen.key) && !slotWasSaid(chosen.key, ctx.thread)) {
        if (warnedUnseen || round >= MAX_ROUNDS) return { kind: "handoff", topic: "other" };
        warnedUnseen = true;
        respond({ rejected: true, note: UNSEEN_SLOT_NOTE });
        continue;
      }
    }

    if (!rechecked && !dropBooking && canBook && (r.action === "book_slot" || r.action === "open_booking")) {
      rechecked = true;
      const fresh = await timed(() => ctx.reloadPerson());
      const added = fresh.degraded ? [] : fresh.upcoming.filter((a) => !firstIds.has(a.id));
      if (added.length) {
        person = fresh;
        env.person = fresh;
        // No round left to tell the model: the standard brain, reading the calendar afresh, answers.
        if (round >= MAX_ROUNDS) return { kind: "unavailable", reason: "recheck_no_round" };
        respond({ rejected: true, note: newBookingNote(added, hideDoctors) });
        continue;
      }
    }

    return mapAnswer(r, args, shown, canBook, dropBooking, people);
  }
  return { kind: "unavailable", reason: "no_reply_tool" };
}

/**
 * The clinic's own words a price may come from: the price list, facts, brief, coaching, playbook,
 * approved answers, the patient's file, address and phone. Never the patient's message, the thread,
 * dates or the owner's layer. The turn and the publish test (replay.ts) both build `allowedMoney`
 * from this one list.
 */
export function proMoneySources(args: ProArgs, priceLines: string, dossierText = ""): string[] {
  const consult = args.brief?.prices === "consult";
  const knowledge = (args.knowledge || []).filter((k) => k.q?.trim() && k.a?.trim()).slice(0, 40);
  return [
    consult ? "" : priceLines,
    factLines(args.facts),
    briefLines(args.brief),
    args.coaching?.trim() || "",
    args.playbook?.trim() || "",
    ...knowledge.map((k) => k.a),
    dossierText,
    // The clinic's own address and phone: "12 ألف مسكن" is a district, not a price.
    args.addressText || "",
    // Each branch's address and phone, likewise (one line per branch); absent, the list is unchanged.
    ...(args.branchesText ? [branchNumbersOf(args.branchesText)] : []),
    args.clinicPhone || "",
  ];
}

/** The standard brain's mapping (aiReply.ts), with the slot id read from what this turn showed. */
function mapAnswer(r: Reply, args: ProArgs, shown: ToolEnv["shown"], canBook: boolean, dropBooking: boolean, named: PartyPerson[] = []): ProReplyResult {
  const text = r.reply.slice(0, 900);
  const reschedule = r.action === "reschedule" && canBook;
  const appointmentChange = r.action === "cancel" || r.action === "late" ? (r.action as "cancel" | "late") : undefined;
  const chosen = shown.get(r.slotId) ?? [...shown.values()].find((s) => s.key === r.slotId);
  const bookSlot = r.action === "book_slot" && canBook && !dropBooking && chosen ? chosen.key : undefined;
  const openBooking = canBook && !dropBooking && (r.action === "open_booking" || (r.action === "book_slot" && !bookSlot));
  // The loop let it through only with canBook and a second person named by the patient.
  const forOther = r.action === "book_for_other" && canBook;
  const forOtherSlot = forOther && chosen ? chosen.key : undefined;
  const medicineId = r.action === "suggest_medicine" && (args.medicines || []).some((m) => m.id === r.medicineId) ? r.medicineId : undefined;
  const sendMedia = (args.media || []).some((m) => m.id === r.sendMedia) ? r.sendMedia : undefined;
  if (!text && !openBooking && !forOther && !bookSlot && !reschedule && !appointmentChange && !medicineId) return { kind: "handoff", topic: "other" };
  const interest = r.interest.slice(0, 60);
  // A time beside a name is one this turn showed, or nothing.
  const people = named.map((p) => {
    const own = p.slot ? shown.get(p.slot) ?? [...shown.values()].find((s) => s.key === p.slot) : undefined;
    return { name: p.name, ...(own ? { slot: own.key } : {}) };
  });
  return {
    kind: "answer",
    text: text || AI_DEFAULT_ACK,
    ...(openBooking ? { openBooking } : {}),
    ...(forOther ? { forOther } : {}),
    ...(forOtherSlot ? { forOtherSlot } : {}),
    ...(interest ? { interest } : {}),
    ...(bookSlot ? { bookSlot } : {}),
    ...(people.length ? { people } : {}),
    ...(sendMedia ? { sendMedia } : {}),
    ...(reschedule ? { reschedule } : {}),
    ...(appointmentChange ? { appointmentChange } : {}),
    ...(medicineId ? { medicineId } : {}),
    slotsShown: [...shown.values()].map((s) => ({ key: s.key, label: s.label })),
  };
}

/** Claude gets this long for a turn; what is left of the turn's deadline is Gemini's. */
const CLAUDE_BUDGET_MS = 15_000;

/** One model the turn may be answered by, in order; the next is tried only when this one is unavailable. */
export type ProAttempt = { model: ProModel; name: string; budgetMs?: number };

/**
 * Which models answer this clinic's Pro turns, by name and in order (pure: the env is passed in).
 *
 * CLAUDE_PRO_CLINICS lists the clinic ids whose turns go to Claude first (comma-separated, "*" = all). It needs
 * ANTHROPIC_API_KEY; the model is CLAUDE_PRO_MODEL (default claude-haiku-5-5). Gemini stays behind
 * it whenever its own key is set, so a Claude outage, an empty balance or a slow answer costs the
 * patient a few seconds and not the reply. Every other clinic gets exactly what it had: Gemini alone.
 */
export function proEngines(clinicId: string, env: Record<string, string | undefined>): Array<{ engine: "claude" | "gemini"; name: string }> {
  const listed = (env.CLAUDE_PRO_CLINICS || "").split(",").map((x) => x.trim()).filter(Boolean);
  // "*" in the list means every clinic.
  const claude = !!clinicId && (listed.includes("*") || listed.includes(clinicId)) && !!(env.ANTHROPIC_API_KEY || "").trim();
  return [
    ...(claude ? [{ engine: "claude" as const, name: (env.CLAUDE_PRO_MODEL || "").trim() || "claude-haiku-5-5" }] : []),
    // The Pro key only: the standard brain's key is never spent here.
    ...(env.GEMINI_PRO_API_KEY ? [{ engine: "gemini" as const, name: env.GEMINI_PRO_MODEL || "gemini-pro-latest" }] : []),
  ];
}

export async function answerWithPro(
  args: ProArgs,
  deps: { model?: ProModel; attempts?: ProAttempt[]; context?: ProContext; sink?: ProSink; charge?: boolean; record?: boolean; now?: () => number } = {}
): Promise<ProReplyResult> {
  const now = deps.now ?? Date.now;
  const deadlineAt = now() + DEADLINE_MS;
  const attempts: ProAttempt[] =
    deps.attempts ??
    (deps.model
      ? [{ model: deps.model, name: process.env.GEMINI_PRO_MODEL || "gemini-pro-latest" }]
      : proEngines(args.clinicId, process.env).map((e) =>
          e.engine === "claude"
            ? { model: claudeProModel((process.env.ANTHROPIC_API_KEY || "").trim(), e.name), name: e.name, budgetMs: CLAUDE_BUDGET_MS }
            : { model: geminiProModel(process.env.GEMINI_PRO_API_KEY || "", e.name), name: e.name }
        ));
  if (!attempts.length) return { kind: "unavailable", reason: "no_api_key" };
  const sink = deps.sink ?? firestoreProSink(args.clinicId, args.question);

  // Read once, shared by every attempt: the second model answers the same patient, same calendar.
  let context: ProContext | undefined = deps.context;
  let result: ProReplyResult = { kind: "unavailable", reason: "no_api_key" };
  let meter = createUsageMeter(attempts[0].name);

  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    const until = attempt.budgetMs ? Math.min(deadlineAt, now() + attempt.budgetMs) : deadlineAt;
    // Nothing is started for a model whose time is already gone.
    if (i > 0 && until - now() <= 0) break;

    const timers: Array<ReturnType<typeof setTimeout>> = [];
    // A thunk, so nothing (above all a paid model call) starts once the deadline has passed; a call
    // that loses the race may still reject later, and that must never be an unhandled rejection.
    const timed = <T>(start: () => Promise<T>): Promise<T> => {
      const left = until - now();
      if (left <= 0) return Promise.reject(new Error("ai_timeout"));
      const p = start();
      p.catch(() => {});
      return Promise.race([p, new Promise<never>((_, reject) => timers.push(setTimeout(() => reject(new Error("ai_timeout")), left)))]);
    };

    meter = createUsageMeter(attempt.name);
    const trace: Trace = { rounds: 0, toolsCalled: [], violations: [], modelMs: 0, action: "", raw: "", degraded: false };
    let failed = "";
    try {
      const ctx = context ?? (context = await timed(() => loadProContext(args)));
      if (ctx.blocked) return { kind: "unavailable", reason: ctx.blocked };
      result = await runTurn(args, ctx, attempt.model, timed, meter, trace);
    } catch (e) {
      failed = e instanceof Error ? e.message || "model_error" : "model_error";
      result = { kind: "unavailable", reason: failed };
    } finally {
      timers.forEach(clearTimeout);
    }

    // One row per attempt, so a model that could not answer is on record beside the one that did.
    if (deps.record !== false) {
      await sink
        .debug({
          brain: "pro",
          model: attempt.name,
          ...(i > 0 ? { after: attempts[i - 1].name } : {}),
          question: args.question.slice(0, 300),
          outcome: result.kind,
          ...(result.kind === "unavailable" ? { reason: result.reason } : {}),
          ...(result.kind === "handoff" ? { topic: result.topic } : {}),
          ...(result.kind === "answer" && result.bookSlot ? { bookSlot: result.bookSlot } : {}),
          ...(failed ? { failed } : {}),
          action: trace.action,
          rounds: trace.rounds,
          toolsCalled: trace.toolsCalled,
          violations: trace.violations,
          modelMs: trace.modelMs,
          degraded: trace.degraded,
          ...(trace.ruleCatch ? { ruleCatch: trace.ruleCatch } : {}),
          slotsShown: result.kind === "answer" ? result.slotsShown?.length ?? 0 : 0,
          raw: trace.raw,
        })
        .catch(() => {});
    }
    // An answer or a hand-off is the turn's result; only "could not answer" passes to the next model.
    if (result.kind !== "unavailable") break;
  }

  // Charged only for a delivered answer; a hand-off or a fall back costs the clinic nothing.
  if (result.kind === "answer" && deps.charge !== false) {
    await sink.charge(PRO_CREDITS_PER_REPLY, meter.snapshot()).catch(() => {});
  }
  return result;
}
