/**
 * Firestore: document `settings/whatsapp`
 *
 * Path: settings (collection) / whatsapp (document id)
 */
export type WhatsAppTemplateType =
  | "new"
  | "edit"
  | "cancel"
  | "invoice"
  | "treatment"
  | "reminder24h"
  | "google_review"
  | "reactivation"
  /** The instant reply to a brand-new lead — see functions/leadWelcome.js. */
  | "lead_welcome"
  /** After each ortho (braces instalment) payment — clinics with the `orthoPlans` add-on only. */
  | "ortho_payment";

export interface WhatsAppMessageTemplate {
  id: string;
  type: WhatsAppTemplateType;
  message: string;
  isActive: boolean;
}

/**
 * Owner alert toggles: module_action → send WhatsApp to ownerNumber.
 * Recommended keys (UI writes these):
 * - appointment_add | appointment_edit | appointment_delete
 * - finance_add | finance_edit | finance_delete
 *
 * Legacy / alternate keys (e.g. appointment_new) may exist; treat as optional booleans.
 */
export type OwnerAlertKey =
  | "appointment_add"
  | "appointment_edit"
  | "appointment_delete"
  | "finance_add"
  | "finance_edit"
  | "finance_delete"
  /** The evening three-line summary of the day, to the owner's number. */
  | "daily_digest";

export type WhatsAppOwnerAlerts = Partial<Record<OwnerAlertKey | string, boolean>>;

/**
 * How this clinic's messages actually leave.
 *
 * `auto`   — the gateway sends them unattended.
 * `manual` — the message is prepared and WhatsApp opens with it typed; a person presses send.
 *
 * Manual is not a degraded mode. A clinic with no commercial registration cannot be verified for
 * the official WhatsApp Business API at all, and automating an ordinary WhatsApp account risks
 * that number being restricted — which for a clinic means losing contact with its own patients.
 * Click-to-send avoids both, at the cost of a tap per message.
 *
 * Absent, the server decides: manual when no gateway is configured, auto when one is.
 */
export type WhatsAppDeliveryMode = "auto" | "manual";

export interface WhatsAppSettingsDocument {
  isPatientAutomationEnabled: boolean;
  /** Weekly "we miss you" to patients whose last completed visit is older than `recallAfterMonths`. */
  isRecallEnabled?: boolean;
  recallAfterMonths?: number;
  /** The day after a completed visit, ask for a Google review (needs the clinic's review link). */
  isReviewRequestEnabled?: boolean;
  /** Send the 24h reminder as the template with confirm / reschedule buttons. Needs Meta approval. */
  useReminderButtons?: boolean;
  /** One "still interested?" the day after a bot lead asked and did not book. Needs Meta approval. */
  isLeadFollowupEnabled?: boolean;
  /** "How are you feeling?" the morning after a procedure, with the aftercare line. Needs Meta approval. */
  isCheckinEnabled?: boolean;
  /** A polite rebook message the day after a no-show. Needs Meta approval. */
  isNoShowRecoveryEnabled?: boolean;
  templates: WhatsAppMessageTemplate[];
  ownerNumber: string;
  ownerAlerts: WhatsAppOwnerAlerts;
  deliveryMode?: WhatsAppDeliveryMode;
  /**
   * Which built-in wording the clinic started from — `bilingual` or `arabic`. Only decides the
   * fallback body for a template the clinic never edited; see lib/whatsappDefaultBodies.
   */
  templatePack?: "bilingual" | "arabic";
  /**
   * Print "to stop, reply STOP" at the bottom of every automated patient message.
   *
   * On unless explicitly turned off. What restricts a WhatsApp number is recipients reporting it,
   * and a visible way out is what an irritated patient uses instead of the report button — so the
   * clinic that most needs this is exactly the one who would never go looking for the setting.
   */
  optOutFooterEnabled?: boolean;
  /**
   * Answer patients who message the clinic's WhatsApp, rather than only sending to them.
   *
   * Off until switched on, and it needs a working gateway: in manual delivery there is nobody at
   * a screen when the patient writes, and a reply queued for someone to tap tomorrow is not a
   * conversation. See lib/bot/respond, which re-checks every gate itself.
   */
  botEnabled?: boolean;
  /**
   * Answer numbers with no patient record.
   *
   * Off by default, and that default is the ban-protection one: answering unknown numbers means
   * answering wrong numbers and anyone who ever saw the clinic's number — strangers who never
   * asked to be messaged, which is exactly the traffic that gets a number reported.
   */
  botAnswerStrangers?: boolean;
  /**
   * Bot bookings land as Confirmed instead of Unconfirmed.
   *
   * Off by default: the desk reviews every request, and the bot cannot fill a calendar
   * unattended. A clinic that trusts the flow flips this and the booking is final the moment the
   * patient taps a time — the slot recomputation at write time keeps that safe against
   * double-booking either way.
   */
  botAutoConfirmBookings?: boolean;
  /**
   * Let the model answer free-text questions the buttons could not. Runs ONLY after every free
   * path failed (menu, digits, taps), at most three answers per conversation, one credit each
   * from the clinic's monthly AI pool. Prices are quoted as ranges with "reception confirms";
   * complaints, named-staff questions and anything medical hand to a person.
   */
  botAiEnabled?: boolean;
  /**
   * "ai_first": the model leads every conversation like a salesperson and decides when to open
   * the booking; the fixed routes keep only safety (pain, complaints, opt-out) and the calendar.
   * "assisted" (default): buttons and keyword answers first, the model last.
   */
  botMode?: "assisted" | "ai_first";
  /**
   * Which model answers when the AI replies. "standard" (default) is today's brain. "pro" is the
   * more capable one; it only takes effect when the clinic has the whatsappPro add-on and runs
   * AI-first, otherwise the standard brain answers.
   */
  botAiBrain?: "standard" | "pro";
  /**
   * What the bot does with a symptom ("my tooth hurts", "my gum is swollen").
   *
   * "handoff" (default): a person is told and the bot steps back — the cautious setting.
   * "dentist": the AI answers like a dentist first — asks what hurts and since when, gives safe
   * general advice, then offers the earliest appointment. Real emergencies (bleeding that will
   * not stop, a swollen face with fever, trauma, trouble swallowing) still go to a person.
   */
  botClinicalMode?: "handoff" | "dentist";
  /** AI replies allowed per conversation. 0 = unlimited. Absent: 3 assisted, unlimited in ai_first. */
  botAiMaxReplies?: number;
  /**
   * Minutes the bot stays out of a thread after a staff member replies in it. Default 15.
   * 0 means the bot answers the very next message; a long value means "once a person is in,
   * the bot is out until someone hands back".
   */
  botHumanClaimMinutes?: number;
  /** The owner's standing instructions to the bot, in their own words. Sent verbatim. */
  botCoaching?: string;
  /**
   * The owner's structured preferences for the AI (focus, tone, prices, never-say, handoff).
   * Only ever makes the AI stricter. Written without empty or default keys — see lib/bot/brief.
   */
  botBrief?: BotBrief;
  /** The name the assistant introduces itself with, once ("معاك سارة من ألفا"). Empty: no name. */
  botPersonaName?: string;
  /**
   * Human pacing: a reading pause before the reply, long answers split into two bubbles a few
   * seconds apart, and no menu buttons under ordinary answers in salesperson mode. Default on.
   */
  botHumanTouch?: boolean;
  /** One free in-window "still there?" 20 minutes after a patient goes quiet mid-chat. Default on. */
  botQuietNudge?: boolean;
  /**
   * The clinic's own words for that reminder. Empty or absent: the standard line. Read by
   * functions/quietNudge.js, which sends it exactly as written (500 characters at most).
   */
  botQuietNudgeText?: string;
  /**
   * No dentist names anywhere the bot writes: booking/cancel cards, slot labels, the AI's replies
   * (both brains), and no "who would you like to book with?" question — the patient gets the first
   * free chair. Staff notifications still name the dentist. Default off.
   */
  botHideDoctorNames?: boolean;
  /** Add "the clinic is closed — we open at…" under a hand-off reply while the clinic is shut. Default off. */
  botClosedNote?: boolean;
  /**
   * May the assistant cancel an appointment itself? Default on.
   *
   * Forwarding a cancellation left the slot on the calendar and the desk chasing a message; a
   * patient cancelling their own booking is the one calendar change nobody needs to approve.
   */
  botCanCancel?: boolean;
  /**
   * Over-the-counter medicines the clinic authorises the assistant to name, and the exact words
   * it must use for each.
   *
   * The assistant never writes these sentences: it chooses one, and the clinic's own text is sent
   * verbatim, which is the same rule that makes `botFacts` safe to quote. Empty (the default)
   * means it names nothing at all and every medicine question goes to the dentist.
   */
  botMedicines?: BotMedicine[];
  /**
   * The questions asked before any of them is named — allergies, pregnancy, chronic illness,
   * other medicines, and who the medicine is for.
   *
   * Sent as one message, once per conversation, before the first suggestion. A clinic can reword
   * it; leaving it empty uses the built-in wording rather than skipping the step.
   */
  botMedicineScreening?: string;
  /** Answers to the questions the clinic's data cannot supply. See BotFacts. */
  botFacts?: BotFacts;
  /**
   * The clinic's own scripts: trigger words → the exact reply. Matched before every built-in
   * answer and before the AI, and sent verbatim — the scripted bot's equivalent of a receptionist's
   * sticky notes. Free: no model is consulted for a script.
   */
  botScripts?: BotScript[];
  /**
   * Answer new leads automatically. Separate from `isPatientAutomationEnabled` on purpose: a
   * clinic may happily remind its own patients while wanting no machine to greet strangers,
   * or the reverse. Off until a manager turns it on — nothing messages anybody by surprise.
   */
  isLeadAutoReplyEnabled?: boolean;
  updatedAt?: string;
}

/**
 * The answers to the questions patients ask that no other part of the system stores.
 *
 * Every field here was found by tracing real patient messages through the assistant and watching
 * it hand them to a receptionist — or, worse, answer them from the model's general knowledge of
 * dentistry in the clinic's own voice. "How long do braces take", "do you take instalments", "is
 * there parking", "can I just walk in": the clinic knows all of it, and nothing had ever asked.
 *
 * Every field is optional and empty means the same thing everywhere: the bot says a person will
 * confirm, and never guesses. Filling one in converts that question from a staffed interruption
 * into a free instant answer — so these are worth money, but no field is ever required.
 *
 * Written by the clinic in its own words and sent verbatim. The bot does not rephrase them, which
 * is what makes them safe to quote: a sentence the clinic wrote is a sentence the clinic meant.
 */
/** One scripted answer. `triggers` are words or phrases; any one of them in a message fires it. */
export interface BotScript {
  id: string;
  /** A short name for the list — "Kids", "Whitening", "Parking". Shown to staff only. */
  title?: string;
  triggers: string[];
  /** Sent verbatim, in whatever language it was written. */
  reply: string;
  /** Absent means on. */
  enabled?: boolean;
  /**
   * Fire only when the message asks nothing else: "العنوان فين لو سمحت" yes, "العنوان فين وبكام
   * الطربوش" no — that one goes on to the AI, which can answer both. Absent means fire on any
   * message that holds a trigger.
   */
  aloneOnly?: boolean;
}

/** The AI brief the owner fills in under Auto-reply. Absent field means the default. */
export interface BotBrief {
  /** What the clinic most wants to sell or talk about. */
  focus?: string;
  /** Voice only. Absent means friendly. */
  tone?: "friendly" | "formal" | "short";
  /**
   * Absent means ranges ("يبدأ من" + reception confirms). "exact" says the list price as it is,
   * with no "starting from". "consult" forbids quoting a price at all.
   */
  prices?: "ranges" | "exact" | "consult";
  /** Topics the AI must not discuss. */
  neverSay?: string;
  /** Situations that always go to a person. */
  handoffWhen?: string;
}

export interface BotFacts {
  /** Can a patient turn up without an appointment, and what happens if they do. */
  walkIn?: string;
  /** Instalments and payment plans. */
  installments?: string;
  /**
   * How a patient can pay: cash, card, InstaPay, a wallet. "بتقبلوا فيزا؟" is asked every week and
   * had nowhere to be written, so the assistant handed each one to the desk.
   */
  payment?: string;
  /** Current offers or the discount policy — including "we don't discount", which is an answer. */
  offers?: string;
  /** A Google Maps link. "ابعتلي اللوكيشن" wants a pin, and a street address is not one. */
  mapsUrl?: string;
  /** Parking, and how to find the entrance. */
  parking?: string;
  /** Which insurers or corporate schemes are accepted, if any. */
  insurance?: string;
  /**
   * Treatments the clinic does NOT do.
   *
   * The one field here that prevents an invention rather than enabling an answer: the model is
   * told to treat a near-enough service in the price list as a yes, so an implant enquiry at a
   * clinic that does no implants can be answered with the price of something adjacent.
   */
  notOffered?: string;
  /** How long appointments take. The per-service durationMinutes field is empty on every clinic. */
  durations?: string;
  /** Typical number of sessions for the longer treatments. */
  sessions?: string;
  /** Standard aftercare — eating, rinsing, painkillers — as the clinic words it. */
  aftercare?: string;
  /**
   * Why this clinic: the one or two sentences the desk says when somebody hesitates. Used under
   * price answers, and as the whole reply to "it's expensive" and "somewhere else is cheaper".
   */
  whyUs?: string;
  /** The consultation terms — "الكشف مجاني", "200 ج.م بتتخصم من العلاج" — the strongest close there is. */
  consultation?: string;
  /** YYYY-MM-DD. After this day the offers text is treated as ended everywhere, automatically. */
  offersUntil?: string;
  /**
   * A few lines per dentist — specialty, years, manner — so "who is best for braces" gets an
   * answer instead of a person. Anything about a dentist not written here still hands over.
   */
  dentists?: string;
}

/** Firestore path helper */
export const WHATSAPP_SETTINGS_DOC_REF = { collection: "settings", docId: "whatsapp" } as const;

/**
 * Firestore: collection `whatsapp_logs` (top-level; query by patientId)
 *
 * Each document may use auto-id; include patientId for indexing.
 */
export type WhatsAppLogStatus = "pending" | "sent" | "delivered" | "failed" | string;

export interface WhatsAppLogEntry {
  id?: string;
  patientId: string;
  type: string;
  message: string;
  status: WhatsAppLogStatus;
  timestamp: string;
  /** Optional metadata for debugging */
  meta?: Record<string, unknown>;
}

/**
 * One medicine the clinic has authorised, in the clinic's own words.
 *
 * `text` is what the patient receives, character for character. Nothing here is a prescription
 * the assistant composes — it is a sentence a dentist wrote once, for a situation they expect,
 * and the assistant's only judgement is which of them fits what was asked. `whenToUse` never
 * reaches the patient; it is what the model reads to choose.
 */
export interface BotMedicine {
  id: string;
  /** A short label for the settings list: "مسكن عادي", "مضمضة بعد الخلع". */
  label: string;
  /** When this one applies, for the model's eyes only: "وجع بسيط بعد الحشو". */
  whenToUse?: string;
  /** The exact sentence sent to the patient, including the dose and the caution. */
  text: string;
}
