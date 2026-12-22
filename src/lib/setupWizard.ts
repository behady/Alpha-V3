import { isValidLoginId } from "@/lib/loginId";

/**
 * The two-minute setup a brand-new clinic is walked through right after it is created.
 *
 * A fresh clinic starts with nothing: no opening hours, so the calendar offers Friday midnight;
 * no services, so the first invoice has nothing to pick from; no phone, so prescriptions print
 * without one. The welcome guide already lists those as missions, but a mission is something you
 * find later. This is the same three facts asked up front, on one screen each, with "Skip" always
 * on the button — and every step is optional, so the wizard can never trap anyone.
 *
 * Pure data and pure functions, no client imports, so the page, the tests and (one day) the
 * Android app read the same template. The page decides what to write; this file decides what to
 * offer.
 */

export const SETUP_ROUTE = "/setup";

/**
 * The clinic first, then what it offers, then who works there, then how patients reach it: its
 * details, its hours, its prices, the online booking page, the team, insurance, connecting the
 * clinic's WhatsApp, and deciding what that WhatsApp does. Each is optional, and each writes only
 * what the Settings screens write.
 *
 * The booking page comes after the details and hours it shows patients. It is asked before the
 * team, so "may patients pick their dentist?" can be answered before any dentist exists — the page
 * shows the choice only once there are dentists to choose from.
 */
export type SetupStepId = "contact" | "hours" | "services" | "booking" | "team" | "insurance" | "whatsapp" | "assistant";
export const SETUP_STEPS: SetupStepId[] = ["contact", "hours", "services", "booking", "team", "insurance", "whatsapp", "assistant"];

/**
 * Where a re-run goes when it finishes: the page the person pressed "Quick setup" on, passed as
 * `?back=`. Only a path inside this app is accepted — a `//host` or `\` would leave it, and a link
 * that sends someone off-site after they finish setting up is a phishing link with extra steps.
 */
export function setupReturnPath(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const path = raw.trim();
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return null;
  if (path === SETUP_ROUTE || path.startsWith(`${SETUP_ROUTE}?`) || path.startsWith(`${SETUP_ROUTE}/`)) return null;
  return path;
}

/**
 * The hours most Egyptian dental clinics keep: an afternoon-to-late-evening day, Friday closed.
 * Stored in the exact shape the Schedule settings screen saves (`settings/clinic_info.schedule`),
 * so the wizard and that screen are two doors into one record.
 */
export const DEFAULT_SCHEDULE = {
  start: "10:00",
  end: "22:00",
  slotDuration: "30",
  offDays: ["Friday"] as string[],
};

/** Day names exactly as the Schedule screen stores them — capitalised English. */
export const WEEK_DAYS = ["Saturday", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"] as const;

export interface ServiceTemplate {
  /** Stable id for the checkbox and the tests, never written to Firestore. */
  key: string;
  name: { en: string; ar: string };
  /** EGP. A starting point the clinic edits, not a recommendation. */
  price: number;
  durationMinutes: number;
  requiresLab?: boolean;
  estimatedLabFee?: number;
}

/**
 * A working price list for a general practice in Egypt, priced for 2026. The point is that every
 * name in it is something a receptionist will actually pick on the first day; niche work belongs
 * on the Prices screen later. Lab fees mark the crowns and dentures so the lab board has
 * something to estimate from.
 */
export const SERVICE_TEMPLATES: ServiceTemplate[] = [
  { key: "consult", name: { en: "Consultation", ar: "كشف" }, price: 200, durationMinutes: 20 },
  { key: "scaling", name: { en: "Scaling & Polishing", ar: "تنظيف وتلميع" }, price: 600, durationMinutes: 45 },
  { key: "composite", name: { en: "Composite Filling", ar: "حشو كومبوزيت" }, price: 800, durationMinutes: 45 },
  { key: "pedo-filling", name: { en: "Pediatric Filling", ar: "حشو أطفال" }, price: 600, durationMinutes: 30 },
  { key: "fluoride", name: { en: "Fluoride Application", ar: "فلورايد" }, price: 400, durationMinutes: 20 },
  { key: "rct-anterior", name: { en: "Root Canal — Anterior", ar: "علاج عصب — أمامي" }, price: 2500, durationMinutes: 60 },
  { key: "rct-molar", name: { en: "Root Canal — Molar", ar: "علاج عصب — ضرس" }, price: 3500, durationMinutes: 90 },
  { key: "post-core", name: { en: "Post & Core", ar: "دعامة وقلب" }, price: 1500, durationMinutes: 45 },
  { key: "ext-simple", name: { en: "Extraction — Simple", ar: "خلع بسيط" }, price: 700, durationMinutes: 30 },
  { key: "ext-surgical", name: { en: "Extraction — Surgical", ar: "خلع جراحي" }, price: 2000, durationMinutes: 60 },
  { key: "whitening", name: { en: "Teeth Whitening", ar: "تبييض الأسنان" }, price: 3500, durationMinutes: 60 },
  { key: "pano", name: { en: "Panoramic X-ray", ar: "أشعة بانوراما" }, price: 400, durationMinutes: 15 },
  { key: "ortho-consult", name: { en: "Orthodontic Consultation", ar: "استشارة تقويم" }, price: 300, durationMinutes: 30 },
  { key: "zirconia", name: { en: "Zirconia Crown", ar: "طربوش زركون" }, price: 5000, durationMinutes: 60, requiresLab: true, estimatedLabFee: 1800 },
  { key: "pfm", name: { en: "PFM Crown", ar: "طربوش بورسلين على معدن" }, price: 3000, durationMinutes: 60, requiresLab: true, estimatedLabFee: 1000 },
  { key: "veneer", name: { en: "E-max Veneer", ar: "فينير إيماكس" }, price: 6000, durationMinutes: 60, requiresLab: true, estimatedLabFee: 2000 },
  { key: "implant", name: { en: "Dental Implant (fixture)", ar: "زراعة أسنان (الفيكسشر)" }, price: 15000, durationMinutes: 90 },
  { key: "denture", name: { en: "Complete Denture", ar: "طقم كامل" }, price: 8000, durationMinutes: 60, requiresLab: true, estimatedLabFee: 3000 },
];

export type ServiceChoice = {
  key: string;
  price: number;
  selected: boolean;
  /**
   * The name as the clinic typed it. Absent or blank on a template row means "the template's
   * name" — the box shows that name as its placeholder, so an emptied box reads as the default,
   * not as a service called nothing. A custom row has no template to fall back on: blank drops it.
   */
  name?: string;
  /** A row the clinic added itself, below the template. */
  custom?: boolean;
};

/** Every template ticked, at its template price: the wizard's opening state. */
export function initialServiceChoices(): ServiceChoice[] {
  return SERVICE_TEMPLATES.map((t) => ({ key: t.key, price: t.price, selected: true }));
}

/** Default length for a service the clinic typed itself; the Prices screen can change it later. */
export const CUSTOM_SERVICE_MINUTES = 30;

/** A blank row for a service that is not on the template, with a key no other row has. */
export function customServiceChoice(existing: ServiceChoice[]): ServiceChoice {
  let n = 1;
  while (existing.some((c) => c.key === `custom-${n}`)) n++;
  return { key: `custom-${n}`, name: "", price: 0, selected: true, custom: true };
}

/**
 * The service documents to create from the ticked rows.
 *
 * Returns the fields the Prices screen writes for a hand-added service, minus `category` and
 * `icon` — those come from keyword matching that lives in a client module, so the page adds them
 * from the ENGLISH name whichever language the stored name is in. Rows with a zero or nonsense
 * price are dropped rather than written as free.
 */
export function serviceDocsFrom(
  choices: ServiceChoice[],
  language: "en" | "ar"
): Array<{ englishName: string; doc: Record<string, unknown> }> {
  const out: Array<{ englishName: string; doc: Record<string, unknown> }> = [];
  for (const choice of choices) {
    if (!choice.selected) continue;
    const t = choice.custom ? undefined : SERVICE_TEMPLATES.find((x) => x.key === choice.key);
    if (!t && !choice.custom) continue;
    const typed = (choice.name ?? "").trim();
    const name = typed || (t ? t.name[language] : "");
    if (!name) continue;
    const price = Number(choice.price);
    if (!Number.isFinite(price) || price <= 0) continue;
    out.push({
      // The category matcher only knows English keywords. A template row keeps its English
      // name for that even when renamed; a typed row has only what was typed.
      englishName: t ? t.name.en : name,
      doc: {
        name,
        // Both names from the start, so a clinic set up in English can read its list in Arabic.
        nameAr: t ? t.name.ar : language === "ar" ? name : "",
        price,
        requiresLab: t?.requiresLab === true,
        estimatedLabFee: t?.estimatedLabFee ?? 0,
        durationMinutes: t?.durationMinutes ?? CUSTOM_SERVICE_MINUTES,
        pricingMode: "per_tooth",
        prices: {},
        createdAt: new Date().toISOString(),
        seededBy: "setup-wizard",
      },
    });
  }
  return out;
}

/** The nested `schedule` object the Schedule screen would save for these choices. */
export function scheduleDocFrom(input: {
  start: string;
  end: string;
  slotDuration: string;
  offDays: string[];
  /** Per-day hours / two shifts (lib/dayHours); null when every day keeps the same hours. */
  days?: Record<string, Array<{ start: string; end: string }>> | null;
}): Record<string, unknown> {
  return {
    start: input.start,
    end: input.end,
    slotDuration: input.slotDuration,
    offDays: input.offDays.filter((d) => (WEEK_DAYS as readonly string[]).includes(d)),
    // null, never undefined: Firestore refuses a write carrying undefined, and null is what
    // switches per-day hours off for a clinic that had them on.
    days: input.days ?? null,
    configuredAt: new Date().toISOString(),
  };
}

/** Egyptian mobile and landline numbers as people type them; anything else is stored as typed. */
export function normalizePhone(value: string): string {
  const digits = value.replace(/[^\d+]/g, "");
  if (/^01\d{9}$/.test(digits)) return digits;
  if (/^\+201\d{9}$/.test(digits)) return "0" + digits.slice(3);
  if (/^201\d{9}$/.test(digits)) return "0" + digits.slice(2);
  return value.trim();
}

/* ---------- The team ------------------------------------------------------------------------- */

/** The roles the wizard offers, as the Staff & logins form offers them — Owner is never one. */
export const SETUP_TEAM_ROLES = ["Dentist", "Receptionist", "Assistant", "Admin"] as const;

/** Firebase Auth refuses a shorter password; saying so before the round trip saves one. */
export const MIN_STAFF_PASSWORD = 6;

/**
 * The first thing wrong with a new colleague's login, or null when it can be sent. The server
 * checks again; this only spares a failed request for a typo the screen can see.
 */
export function teamMemberProblem(form: { name: string; email: string; password: string }): "name" | "email" | "password" | null {
  if (!form.name.trim()) return "name";
  // An email, or a mobile number for staff who have none (lib/loginId).
  if (!isValidLoginId(form.email)) return "email";
  if (form.password.length < MIN_STAFF_PASSWORD) return "password";
  return null;
}

/* ---------- Online booking ------------------------------------------------------------------- */

/** The lengths the Online booking screen offers, stored as it stores them — strings. */
export const BOOKING_DURATIONS = ["15", "30", "45", "60"] as const;

export type BookingAnswers = {
  enabled: boolean;
  enableDoctorSelection: boolean;
  defaultDurationMinutes: string;
};

function bookingDuration(value: unknown): string | null {
  const v = String(value ?? "");
  return (BOOKING_DURATIONS as readonly string[]).includes(v) ? v : null;
}

/**
 * The booking step's opening answers from `settings/onlineBooking`. A clinic that never set a
 * length gets its own appointment length when the booking screen offers it — a clinic that books
 * in 45-minute slots should not have its online requests hold 30.
 */
export function bookingAnswersFrom(raw: Record<string, unknown> | undefined, slotDuration: string): BookingAnswers {
  return {
    enabled: raw?.enabled === true,
    enableDoctorSelection: raw?.enableDoctorSelection === true,
    defaultDurationMinutes: bookingDuration(raw?.defaultDurationMinutes) ?? bookingDuration(slotDuration) ?? "30",
  };
}

/**
 * The fields to merge into `settings/onlineBooking` — the ones the Online booking screen writes,
 * minus the cover image, which the wizard never touches. Switching the page off writes only the
 * switch, so turning it back on later finds the clinic's other choices where it left them.
 */
export function bookingDocFrom(a: BookingAnswers): Record<string, unknown> {
  if (!a.enabled) return { enabled: false };
  return {
    enabled: true,
    enableDoctorSelection: a.enableDoctorSelection,
    defaultDurationMinutes: bookingDuration(a.defaultDurationMinutes) ?? "30",
  };
}

/* ---------- WhatsApp: the questions, and what each answer writes ------------------------------ */

/**
 * Who picks up when a patient writes — the same four choices as Settings → WhatsApp Bot, stored as
 * the same three fields (botEnabled + botMode + botAiEnabled) the server reads.
 */
export type AnswerMode = "off" | "bot" | "both" | "ai";

/**
 * The bot facts the wizard asks for: the seven questions patients ask most that every clinic can
 * answer in one line. The rest of BotFacts (aftercare, sessions, dentists…) is longer writing and
 * stays on the Bot screen.
 */
export const SETUP_FACT_KEYS = ["consultation", "installments", "payment", "walkIn", "parking", "mapsUrl", "insurance"] as const;
export type SetupFactKey = (typeof SETUP_FACT_KEYS)[number];

export type WhatsAppAnswers = {
  /** Booking confirmations, the 24-hour reminder, the invoice — `isPatientAutomationEnabled`. */
  autoMessages: boolean;
  /** "We miss you" after six months without a visit — `isRecallEnabled`. */
  recall: boolean;
  /** Ask for a Google review the day after a visit — `isReviewRequestEnabled`. */
  reviews: boolean;
  answerMode: AnswerMode;
  answerStrangers: boolean;
  autoConfirm: boolean;
  personaName: string;
  facts: Record<SetupFactKey, string>;
};

/** What this clinic's plan allows, so an answer can never switch on something it has not bought. */
export type WhatsAppAllowance = { messages: boolean; bot: boolean; ai: boolean };

export function answerModeOf(doc: Record<string, unknown> | undefined): AnswerMode {
  if (doc?.botEnabled !== true) return "off";
  if (doc.botMode === "ai_first") return "ai";
  return doc.botAiEnabled === true ? "both" : "bot";
}

/**
 * Who answers once auto-reply is on, read apart from the on/off switch (`botEnabled`). The owner
 * picks "AI only", sets it up and rehearses it in the test chat while patients still get no
 * automatic reply; the switch on the Chats page is the only thing that lets it talk to them.
 */
export function chosenAnswerMode(doc: Record<string, unknown> | undefined): Exclude<AnswerMode, "off"> {
  if (doc?.botMode === "ai_first") return "ai";
  return doc?.botAiEnabled === true ? "both" : "bot";
}

/**
 * The best choice the plan allows. AI modes fall back to the scripted bot rather than to nothing,
 * because a clinic that asked for "AI" still asked for an answer; the bot itself falls back to
 * "off" — nobody, which is what the clinic has without it.
 */
export function clampAnswerMode(mode: AnswerMode, allowed: WhatsAppAllowance): AnswerMode {
  if (mode === "off") return "off";
  if (!allowed.bot) return "off";
  if ((mode === "both" || mode === "ai") && !allowed.ai) return "bot";
  return mode;
}

/**
 * The wizard's opening answers, read from what is already stored — so running it a second time
 * shows the clinic's real settings and "Save" changes nothing that was not touched.
 *
 * A clinic that never opened the WhatsApp screens gets the recommended starting point instead:
 * messages on, the AI answering (a plan without AI falls back to the scripted bot through
 * clampAnswerMode), new numbers answered too — most first messages are ad leads, and leaving them
 * unanswered was the weakest default the 2026-12 sign-up review found — and bookings reviewed by
 * the desk.
 */
export function answersFromSettings(raw: Record<string, unknown> | undefined): WhatsAppAnswers {
  const facts = (raw?.botFacts && typeof raw.botFacts === "object" ? raw.botFacts : {}) as Record<string, unknown>;
  const fresh = !raw || Object.keys(raw).length === 0;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  return {
    autoMessages: fresh ? true : raw.isPatientAutomationEnabled === true,
    recall: raw?.isRecallEnabled === true,
    reviews: raw?.isReviewRequestEnabled === true,
    answerMode: fresh ? "ai" : answerModeOf(raw),
    answerStrangers: fresh ? true : raw?.botAnswerStrangers === true,
    autoConfirm: raw?.botAutoConfirmBookings === true,
    personaName: str(raw?.botPersonaName),
    facts: Object.fromEntries(SETUP_FACT_KEYS.map((k) => [k, str(facts[k])])) as Record<SetupFactKey, string>,
  };
}

/** A maps link pasted without its scheme still has to open. Anything empty stays empty. */
export function normalizeLink(value: string): string {
  const v = value.trim();
  if (!v) return "";
  return /^https?:\/\//i.test(v) ? v : `https://${v}`;
}

/**
 * The fields to merge into `settings/whatsapp`.
 *
 * Only what the plan allows is written: an answer about a locked feature is left out entirely
 * rather than written as off, so a clinic that later buys the add-on finds its old setting where
 * it left it. No value is ever `undefined` — Firestore refuses the whole write for one.
 *
 * `botFacts` is written key by key, including empty strings: the fields were prefilled from the
 * stored ones, so an emptied box is the clinic deleting that answer, and an empty fact already
 * means "a person will confirm" everywhere it is read. `setDoc(..., { merge: true })` merges the
 * map, so facts this wizard does not ask about are kept.
 */
export function whatsappDocFromAnswers(a: WhatsAppAnswers, allowed: WhatsAppAllowance): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (allowed.messages) {
    out.isPatientAutomationEnabled = a.autoMessages;
    // "No automatic messages" has to mean none: the recall and review sweeps each check only
    // their own switch (api/automation/recall, api/automation/reviews), not the master one, so
    // leaving them as stored would keep sending after the owner said no.
    out.isRecallEnabled = a.autoMessages && a.recall;
    out.isReviewRequestEnabled = a.autoMessages && a.reviews;
  }
  const mode = clampAnswerMode(a.answerMode, allowed);
  if (allowed.bot) {
    out.botEnabled = mode !== "off";
    out.botMode = mode === "ai" ? "ai_first" : "assisted";
    out.botAiEnabled = mode === "both" || mode === "ai";
  }
  if (mode !== "off") {
    out.botAnswerStrangers = a.answerStrangers;
    out.botAutoConfirmBookings = a.autoConfirm;
    out.botPersonaName = a.personaName.trim();
    const facts: Record<string, string> = {};
    for (const k of SETUP_FACT_KEYS) facts[k] = k === "mapsUrl" ? normalizeLink(a.facts[k]) : a.facts[k].trim();
    out.botFacts = facts;
  }
  return out;
}

/**
 * A starting answer to "do you take insurance?" from the insurers the clinic just set up. Only
 * offered when the clinic has not written its own; the clinic can reword it.
 */
/**
 * A starting answer to "what does a consultation cost?" from the price list the services step
 * just saved, so the clinic is not asked the same price twice. Empty when there is no
 * consultation row with a price; the clinic can reword it.
 */
export function consultationFactFrom(services: Array<Record<string, unknown>>, language: "en" | "ar"): string {
  const isConsult = (s: Record<string, unknown>) =>
    [s.name, s.nameAr].some((n) => typeof n === "string" && /^(كشف|الكشف|consultation)$/i.test(n.trim()));
  const row = services.find((s) => isConsult(s) && Number(s.price) > 0);
  if (!row) return "";
  const price = Number(row.price).toLocaleString("en-US");
  return language === "ar" ? `الكشف ${price} جنيه.` : `A consultation is ${price} EGP.`;
}

export function insuranceFactFrom(names: string[], language: "en" | "ar"): string {
  const clean = names.map((n) => n.trim()).filter(Boolean);
  if (clean.length === 0) return "";
  return language === "ar"
    ? `بنتعامل مع: ${clean.join("، ")}. هات كارت التأمين معاك في الزيارة.`
    : `We work with: ${clean.join(", ")}. Please bring your insurance card to the visit.`;
}
