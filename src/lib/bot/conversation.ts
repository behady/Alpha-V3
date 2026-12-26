import { FieldValue } from "firebase-admin/firestore";
import { adminClinicDoc } from "@/lib/adminClinicDb";
import { phoneMatchKey } from "@/lib/patientPhone";
import { waUserIdKey } from "@/lib/waUserId";
import { socialKey } from "@/lib/socialAddress";
import type { BotState } from "./engine";
import { readStoredAd, type AdReferral } from "./adReferral";
import { mergeClicks, type AdClick } from "@/lib/metaConversions";
import { MAX_REPLIES_PER_MINUTE, REPLY_BURST_MS, repliesInLastMinute } from "./burstGuard";
import { botPauseActive } from "./botSwitch";
import type { GroupVisit } from "./party";

/**
 * What the bot remembers between one message and the next.
 *
 * Without this every message is judged alone, which is the difference between a bot and an
 * autoresponder: "١" only means "book me an appointment" if something remembers that a menu was
 * just sent. One document per phone number per clinic, and the clinic is in the path, so two
 * clinics can never read each other's conversations even if the same person is a patient at both.
 *
 * Deliberately short-lived. A conversation that has gone quiet is not paused, it is over: someone
 * answering "١" three days after the menu means something different from answering it in thirty
 * seconds, and treating those the same is how a bot books an appointment nobody asked for.
 */

const COLLECTION = "whatsapp_conversations";

/** Silence longer than this ends the conversation; the next message starts a fresh one. */
export const CONVERSATION_TTL_MS = 60 * 60 * 1000;

/**
 * How many times the bot will speak to one number within an hour.
 *
 * This is ban protection, not tidiness. A number that answers instantly, endlessly, at any hour is
 * exactly what an automated account looks like from the outside, and the clinic's own number is
 * what gets restricted. A patient who genuinely needs more than this needs a person anyway.
 */
// A full booking costs four replies (menu, days, times, confirmation); a patient who books and
// asks about hours is at six. Eight was hit by the first real test session within the hour, and
// the silence read as breakage — the cap must fit a legitimate conversation with room to spare
// while still strangling anything resembling a flood.
export const MAX_REPLIES_PER_HOUR = 15;
const RATE_WINDOW_MS = 60 * 60 * 1000;

/**
 * A conversation cannot run forever even inside the hour.
 *
 * The engine hands off long before this in normal use; the cap exists for the case the engine has
 * a loop in it that nobody spotted. A bot stuck repeating itself is worse than a silent one.
 */
export const MAX_TURNS = 40;

/**
 * How long an unhandled handoff keeps the bot quiet.
 *
 * Long enough that "someone will contact you" is not undone by the bot re-greeting them an hour
 * later; bounded so a handoff nobody clears cannot mute a patient's number for good. Staff
 * marking it handled ends it early.
 */
/**
 * How long a staff "take over" stored without the manual flag holds the thread (12 hours). It
 * lives in lib/bot/botSwitch — pure, so the chat list can import it — and is re-exported here for
 * anything that already reads it from this module.
 */
export { BOT_PAUSE_MAX_MS } from "./botSwitch";

export const HANDOFF_HOLD_MS = 24 * 60 * 60 * 1000;

/**
 * How long a staff member's own message to the patient keeps the bot out of the thread.
 *
 * The default. A clinic can shorten or lengthen it (Settings → WhatsApp, `botHumanClaimMinutes`);
 * the first desk to use this found an hour far too long — a receptionist who answered one
 * question did not mean to take the bot off the patient for the rest of the hour.
 */
export const DEFAULT_HUMAN_CLAIM_MINUTES = 15;
export const HUMAN_CLAIM_MS = DEFAULT_HUMAN_CLAIM_MINUTES * 60 * 1000;

/** Minutes → ms, clamped to something sane; anything unset or nonsense means the default. */
export function humanClaimMsFromSetting(minutes: unknown): number {
  const n = Number(minutes);
  if (!Number.isFinite(n) || n < 0) return HUMAN_CLAIM_MS;
  return Math.min(24 * 60, Math.max(0, Math.round(n))) * 60 * 1000;
}

export type PendingNameOf = "writer" | "several" | "relatives" | "unsure";

export interface BotConversation {
  phoneKey: string;
  phone: string;
  state: BotState;
  turns: number;
  patientId?: string;
  patientName?: string;
  /** Epoch ms of the last message from the patient. */
  lastMessageAt: number;
  /** Epoch ms when the current rate-limit window opened. */
  windowStartedAt: number;
  /** Replies sent inside the current window. */
  repliesInWindow: number;
  /**
   * The numbered options the last booking message offered, so "2" next turn means something.
   *
   * Stored days are YYYY-MM-DD keys and times are the canonical `hh:mm AM/PM` strings the
   * calendar uses — the exact values the booking write needs, never re-derived from the label
   * text the patient saw.
   */
  pendingDays?: string[];
  pendingTimes?: string[];
  /**
   * The slot keys the assistant offered in its own sentence last turn, in the order it said them.
   *
   * Not the same thing as `pendingTimes`, which belongs to the numbered list. This is what makes
   * "the first one" answerable: without it, a patient picking from two times the assistant spoke
   * aloud was sent back to the dentist menu to start again.
   */
  pendingSlots?: string[];
  /**
   * A medicine the assistant is about to name, held while the safety questions are answered.
   *
   * The clinic authorises the sentence; this is the gap between choosing it and being allowed to
   * send it, which is the whole point of the feature — nothing is named until somebody has said
   * who it is for and what else they take.
   */
  pendingMedicine?: string;
  /** When the patient answered those questions, and cleared. Screening is once per conversation. */
  medicineScreenedAtMs?: number;
  /** The day the pending times belong to. */
  pendingDate?: string;
  /** The branches the patient was asked to choose from, by id, in the order they read them. */
  pendingBranches?: string[];
  /**
   * The branch this sitting's booking is for (clinics with two or more branches). Unlike the
   * options above it is not cleared by a turn that does not repeat it: written as it stands on
   * this object, and forgotten only when the conversation expires.
   */
  pendingBranch?: string;
  /** The dentist list last offered; the final entry "" means "any chair". */
  pendingDoctors?: string[];
  /** The dentist the patient chose for this booking; "" or absent means any. */
  pendingDoctor?: string;
  /** The service the patient named when they asked to book, carried onto the appointment. */
  pendingTreatment?: string;
  /**
   * A day the patient named when they asked to book, kept across the dentist step.
   *
   * A clinic with several dentists has to ask which one before it can check a day, so "بكره"
   * waits here and the chosen dentist's times for that day come back instead of a list of days.
   */
  pendingDayWord?: string;
  /**
   * The booking is for someone else — a wife, a child, a parent — and the name we are about to
   * ask for is theirs, not the sender's. Without this "عايز احجز لمراتي" booked the husband.
   */
  pendingForRelative?: boolean;
  /**
   * Whose name that question asked for, when not one relative's: the writer's own, everybody's, or
   * everybody's when the writer is not one of them ("لبنتي وابني"). `unsure`: the
   * bot could not tell who a visit is for and asked; the writer may well answer with their own name.
   */
  pendingNameOf?: PendingNameOf;
  /**
   * The people this sitting's booking is for, when names were given (lib/bot/party): one name that
   * is not the sender, or several. Carried until they are booked, so "الساعة 8" said two messages
   * after the names still lands on the right person's file.
   */
  pendingParty?: string[];
  /** The names with their times the patient was just asked to agree to; nothing is booked yet. */
  pendingGroup?: GroupVisit[];
  /**
   * The appointment being moved, while the patient walks through the day and time lists.
   * Set by the reschedule flow; the final pick moves this appointment instead of adding one.
   */
  pendingReschedule?: string;
  /** How the conversation ended, for the playbook: booked, handoff, or unset while it is live. */
  outcome?: string;
  /** A staff member replied recently or paused the bot (not merely a handoff flag). */
  staffActive?: boolean;
  /** Staff pressed "take over" and that take-over still holds (12h at most). */
  staffPaused?: boolean;
  /** When a staff member last wrote to this patient (0 after «رجّع البوت»). See lib/bot/staffHold. */
  staffWroteAtMs?: number;
  /** Severity of a hand-off still waiting for a person; absent when none is open. See lib/bot/deskFirst. */
  openHandoffSeverity?: HandoffSeverity;
  /** When staff took the thread over, while that take-over still holds. */
  pausedAtMs?: number;
  /** The service the model last heard the patient wanting; the treatment when a booking follows. */
  lastInterest?: string;
  /** Everyone booked from this chat besides (or as well as) the sender. Written only when a relative was. */
  bookedPatientIds?: string[];
  /** Files on this number the desk opened, whose visit was asked about here by name. Not a booking of the bot's. */
  familyPatientIds?: string[];
  /** What the assistant remembers from earlier conversations with this number (nightly summary). */
  memory?: string;
  /** The patient last wrote in Latin script, so the fixed lines and the buttons go out in English. */
  lastLatin?: boolean;
  /** A lid (hidden-number) sender typed their phone; nobody was on file for it, so it lives here. */
  claimedPhone?: string;
  /**
   * Why the previous turn answered the way it did.
   *
   * Read so a fault can tell a blip from a pattern: one model failure is asked about again, the
   * way a person whose signal dropped would; two in a row is a fault and goes to a human.
   */
  lastReason?: string;
  /**
   * A person owns this thread right now.
   *
   * True while a handoff is open (raised by the bot, not yet marked handled by staff, and younger
   * than a day) or while a staff member has written to this patient within the clinic's claim
   * minutes, or has taken the thread over. The bot must stay silent for as long as this is
   * true — the one-hour conversation expiry used to
   * reset the state to "new" underneath a live handoff, so the bot re-greeted, with buttons, a
   * patient a receptionist was mid-conversation with.
   */
  humanOwned?: boolean;
  /** AI answers already spent in this conversation. The cap lives in the caller. */
  aiReplies?: number;
  /** Prior AI exchanges, oldest first, for continuity. Dies with the conversation. */
  aiHistory?: Array<{ q: string; a: string }>;
  /**
   * This sender said stop, and could not be matched to a patient record to say it there.
   *
   * Exists for `@lid` senders — WhatsApp's anonymised ids, which hide the phone and therefore the
   * patient. Carried across conversation expiry on purpose: the chat lapsing after an hour must
   * not mean the bot greets someone who asked to be left alone, and this flag is the only place
   * that request can live when there is no patient document to hold it.
   */
  optedOut?: boolean;
  /**
   * The ad or post this number first arrived from.
   *
   * Written once by `recordAdReferral`, and — like the memory — it outlives the conversation on
   * purpose: the ad is where this person came from, whichever hour they write back in, and the
   * report that says which ad brought bookings needs it still there when the booking happens.
   */
  ad?: AdReferral;
  /** When `ad` was first recorded (epoch ms). Written by `recordAdReferral` alongside it. */
  adAt?: number;
  /**
   * Every ad click this number has arrived from, newest first, at most ten.
   *
   * `ad` is first-ad-wins on purpose — the reports credit the creative that brought the person.
   * Meta's Conversions API needs the opposite: the click id that came BEFORE the booking, which
   * for somebody who tapped a second ad a month later is the second one. So the clicks are kept
   * beside `ad` rather than instead of it. Written only by `recordAdReferral`; read-only here,
   * and `saveConversation` never writes it, so a turn can never clobber the list.
   */
  adClicks?: AdClick[];
  /** When this ad-referred person first wrote something (an ad tap alone opens a chat). */
  adTypedAt?: number;
  /**
   * When the bot last spoke to this number, newest last, inside the last minute only.
   *
   * The hourly cap is ban protection; this is manners. Twelve bubbles in sixty seconds under a
   * forwarded album stayed under the hourly cap and still read as a machine losing its mind.
   * Appended atomically on every reply (see saveConversation), so racing deliveries count.
   */
  recentReplies?: number[];
}

/**
 * The storage key for one sender.
 *
 * A phone reduces to its subscriber digits so every spelling of the same number shares one
 * conversation. An `@lid` id is NOT a phone: its digits are an opaque WhatsApp identifier, and
 * putting them through the phone reduction could collide with a real number's key — so lids get
 * their own prefix and keep every digit.
 */
/** The private rehearsal thread each staff member gets in Settings; hidden from the Chats page. */
export function playgroundChatId(uid: string): string {
  return `play_${String(uid || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40)}`;
}

export function conversationKey(address: string): string {
  const raw = String(address || "").trim();
  if (raw.startsWith("play_")) return raw;
  if (/@lid$/i.test(raw)) {
    const digits = raw.replace(/\D/g, "");
    return digits ? `lid_${digits}` : "unknown";
  }
  // The official channel's hidden sender (Meta's user id): its own prefix, for the same reason.
  const userKey = waUserIdKey(raw);
  if (userKey) return userKey;
  // Facebook Messenger and Instagram (lib/socialAddress): never a phone, so never reduced like one.
  const social = socialKey(raw);
  if (social) return social;
  return phoneMatchKey(raw) || raw.replace(/\D/g, "") || "unknown";
}

function ref(clinicId: string, phoneKey: string) {
  return adminClinicDoc(clinicId, COLLECTION, phoneKey);
}

/**
 * The conversation for this number, aged out if it has gone quiet.
 *
 * An expired conversation is returned as a fresh one rather than deleted: the rate-limit window is
 * a property of the *number*, not of the conversation, and dropping it would let anyone reset the
 * limit by simply waiting for the chat to lapse.
 */
export async function loadConversation(
  clinicId: string,
  phone: string,
  now: number,
  opts: { humanClaimMs?: number } = {}
): Promise<BotConversation> {
  const humanClaimMs = opts.humanClaimMs ?? HUMAN_CLAIM_MS;
  const phoneKey = conversationKey(phone);
  const snap = await ref(clinicId, phoneKey).get();

  const fresh: BotConversation = {
    phoneKey,
    phone,
    state: "new",
    turns: 0,
    lastMessageAt: now,
    windowStartedAt: now,
    repliesInWindow: 0,
  };

  if (!snap.exists) return fresh;
  const d = (snap.data() || {}) as Record<string, unknown>;

  const lastMessageAt = Number(d.lastMessageAt) || 0;
  const expired = now - lastMessageAt > CONVERSATION_TTL_MS;

  let windowStartedAt = Number(d.windowStartedAt) || now;
  let repliesInWindow = Number(d.repliesInWindow) || 0;
  if (now - windowStartedAt > RATE_WINDOW_MS) {
    windowStartedAt = now;
    repliesInWindow = 0;
  }

  /*
   * Is a person handling this thread?
   *
   * Two signals, either is enough. A handoff the bot raised stays open until staff mark it
   * handled (handledAtMs after handoffAtMs) — with a one-day ceiling so an unattended inbox
   * cannot silence the bot forever. And a staff member writing to the patient from the app
   * claims the thread for the clinic's claim minutes, so the bot never answers over a human
   * mid-conversation. (A staff QUESTION holds longer; respond.ts reads that from the thread —
   * see lib/bot/staffHold.)
   */
  const handoffAtMs = Number(d.handoffAtMs) || 0;
  const handledAtMs = Number(d.handledAtMs) || 0;
  const humanActiveAtMs = Number(d.humanActiveAtMs) || 0;
  const openHandoff =
    d.needsHuman === true && handoffAtMs > now - HANDOFF_HOLD_MS && !(handledAtMs > handoffAtMs);
  // A third signal, with no clock on it: staff pressed "take over" in the chat screen. It holds
  // until they hand the thread back, because a person mid-conversation should not have to keep
  // re-claiming it every hour to stop the bot barging in.
  /*
   * "Take over" used to be forever. A receptionist who paused the bot on a Thursday and forgot
   * silenced that patient's number permanently — no bot, no nudge, no SLA, because botPaused is
   * excluded from all three. It now lapses like every other claim, just far more slowly: a shift,
   * not an hour. "Hand back" still clears it instantly.
   *
   * Except a hand-switched Off (the bot switch route, `botPausedManual`): the owner ruled on
   * 2026-12-10 that one stays off until somebody switches it back on. Pauses stored without the
   * flag keep the 12-hour lapse above — see lib/bot/botSwitch.
   */
  const pausedAt = Number(d.botPausedAtMs) || Number(d.botPausedAt) || 0;
  const paused = botPauseActive(d, now);
  const humanOwned = openHandoff || humanActiveAtMs > now - humanClaimMs || paused;

  /*
   * A handoff staff have marked handled releases the bot — including from the stored state.
   *
   * The turn that raised the handoff saved "handed_off" as the next state, and that stored value
   * would otherwise keep the bot silent for the rest of the hour even after a person had dealt
   * with it and clicked Handled. Released conversations resume at the menu rather than the
   * greeting: the patient was mid-conversation with a human, and a fresh "أهلاً 👋" with the
   * opt-out footer under it would read as the machine barging back in.
   */
  const storedState = (d.state as BotState) || "new";
  const released = storedState === "handed_off" && !humanOwned && handledAtMs > handoffAtMs;

  return {
    phoneKey,
    phone,
    // The conversation resets; the rate limit, a recorded opt-out and a live handoff do not.
    state: humanOwned ? "handed_off" : expired ? "new" : released ? "awaiting_choice" : storedState,
    humanOwned,
    // A person has actually written or paused the bot — as opposed to a flag raised for one.
    staffActive: humanActiveAtMs > now - humanClaimMs || paused,
    staffPaused: paused,
    staffWroteAtMs: humanActiveAtMs || undefined,
    openHandoffSeverity: openHandoff ? (d.severity === "urgent" || d.severity === "complaint" ? d.severity : "normal") : undefined,
    pausedAtMs: paused ? pausedAt || undefined : undefined,
    turns: expired ? 0 : Number(d.turns) || 0,
    patientId: typeof d.patientId === "string" ? d.patientId : undefined,
    familyPatientIds: Array.isArray(d.familyPatientIds) && d.familyPatientIds.length ? d.familyPatientIds.map(String).slice(-12) : undefined,
    bookedPatientIds: Array.isArray(d.bookedPatientIds) && d.bookedPatientIds.length ? d.bookedPatientIds.map(String).slice(-12) : undefined,
    patientName: typeof d.patientName === "string" ? d.patientName : undefined,
    lastMessageAt,
    windowStartedAt,
    repliesInWindow,
    optedOut: d.optedOut === true,
    ad: readStoredAd(d.ad) || undefined,
    adAt: Number(d.adAt) || undefined,
    adClicks: (() => {
      const clicks = mergeClicks(d.adClicks, []);
      return clicks.length ? clicks : undefined;
    })(),
    adTypedAt: Number(d.adTypedAt) || undefined,
    recentReplies: recentRepliesFrom(d.recentReplies, now, ref(clinicId, phoneKey)),
    // Expired options are not carried: a list of "tomorrow's" times from last week books the
    // wrong day if a stray "1" arrives after the chat lapses.
    pendingDays: !expired && Array.isArray(d.pendingDays) ? d.pendingDays.map(String) : undefined,
    pendingTimes: !expired && Array.isArray(d.pendingTimes) ? d.pendingTimes.map(String) : undefined,
    pendingSlots: !expired && Array.isArray(d.pendingSlots) ? d.pendingSlots.map(String) : undefined,
    pendingMedicine: !expired && typeof d.pendingMedicine === "string" ? d.pendingMedicine : undefined,
    // Survives expiry: what somebody said about their own allergies does not lapse in an hour.
    medicineScreenedAtMs: Number(d.medicineScreenedAtMs) || undefined,
    pendingDate: !expired && typeof d.pendingDate === "string" ? d.pendingDate : undefined,
    pendingBranches: !expired && Array.isArray(d.pendingBranches) ? d.pendingBranches.map(String) : undefined,
    pendingBranch: !expired && typeof d.pendingBranch === "string" && d.pendingBranch ? d.pendingBranch : undefined,
    pendingDoctors: !expired && Array.isArray(d.pendingDoctors) ? d.pendingDoctors.map(String) : undefined,
    pendingDoctor: !expired && typeof d.pendingDoctor === "string" ? d.pendingDoctor : undefined,
    pendingTreatment: !expired && typeof d.pendingTreatment === "string" ? d.pendingTreatment : undefined,
    pendingDayWord: !expired && typeof d.pendingDayWord === "string" ? d.pendingDayWord : undefined,
    pendingForRelative: !expired && d.pendingForRelative === true,
    pendingNameOf: !expired && ["writer", "several", "relatives", "unsure"].includes(String(d.pendingNameOf)) ? (d.pendingNameOf as PendingNameOf) : undefined,
    pendingParty: !expired && Array.isArray(d.pendingParty) && d.pendingParty.length ? d.pendingParty.map(String) : undefined,
    pendingGroup: !expired ? readGroup(d.pendingGroup) : undefined,
    pendingReschedule: !expired && typeof d.pendingReschedule === "string" ? d.pendingReschedule : undefined,
    outcome: !expired && typeof d.outcome === "string" ? d.outcome : undefined,
    lastInterest: !expired && typeof d.lastInterest === "string" ? d.lastInterest : undefined,
    // Memory outlives the conversation on purpose: it is what makes the next one warm.
    memory: typeof d.memory === "string" ? d.memory : undefined,
    // Survives expiry with the memory: the language somebody speaks does not lapse in an hour.
    lastLatin: d.lastLatin === true,
    claimedPhone: typeof d.claimedPhone === "string" && d.claimedPhone ? d.claimedPhone : undefined,
    lastReason: typeof d.lastReason === "string" ? d.lastReason : undefined,
    aiReplies: !expired ? Number(d.aiReplies) || 0 : 0,
    aiHistory:
      !expired && Array.isArray(d.aiHistory)
        ? d.aiHistory
            .filter((h: unknown) => h && typeof h === "object")
            .map((h: any) => ({ q: String(h.q || ""), a: String(h.a || "") }))
        : undefined,
  };
}

/** The stored group offer, or nothing when any row of it is unreadable: half an offer is not agreed to. */
function readGroup(raw: unknown): GroupVisit[] | undefined {
  if (!Array.isArray(raw) || !raw.length) return undefined;
  const rows = raw.map((v) => ({ name: String(v?.name || "").trim(), key: String(v?.key || ""), ...(v?.other === true ? { other: true } : {}) }));
  return rows.every((v) => v.name && v.key.split("|").length >= 2) ? rows : undefined;
}

/**
 * The reply stamps that still matter, and a trim of the ones that do not.
 *
 * Only the last minute counts, so the stored list is filtered on read. The list grows by one
 * per reply forever otherwise; once it is clearly stale it is rewritten in the background to
 * the fresh stamps. Not atomic, and does not need to be: losing a stamp from a minute ago costs
 * nothing, and the append on the reply path stays an arrayUnion.
 */
function recentRepliesFrom(raw: unknown, now: number, docRef: FirebaseFirestore.DocumentReference): number[] {
  const all = Array.isArray(raw) ? raw.map(Number).filter((t) => Number.isFinite(t) && t > 0) : [];
  const fresh = all.filter((t) => t > now - REPLY_BURST_MS);
  if (all.length > 24 && fresh.length < all.length) {
    void docRef.set({ recentReplies: fresh }, { merge: true }).catch(() => {});
  }
  return fresh;
}

/** Whether the bot is still allowed to speak to this number right now, and why not. */
export function replyAllowance(c: BotConversation, now: number = Date.now()): { allowed: boolean; reason?: string } {
  if (c.repliesInWindow >= MAX_REPLIES_PER_HOUR) return { allowed: false, reason: "rate_limited" };
  // Too many things said in the last minute: hold this one. Not a handoff, not a state change —
  // the next message a minute later is answered normally. See lib/bot/burstGuard.
  if (repliesInLastMinute(c.recentReplies, now) >= MAX_REPLIES_PER_MINUTE) return { allowed: false, reason: "burst" };
  if (c.turns >= MAX_TURNS) return { allowed: false, reason: "too_many_turns" };
  return { allowed: true };
}

/**
 * Record the turn that just happened.
 *
 * `replied` is passed rather than inferred, because a turn where the bot deliberately said nothing
 * still advances the conversation and still needs its state written — it just must not count
 * against the number's reply budget.
 */
export async function saveConversation(
  clinicId: string,
  c: BotConversation,
  next: {
    state: BotState;
    replied: boolean;
    reason: string;
    patientId?: string;
    patientName?: string;
    /** Booking options offered this turn. Absent = clear them — stale lists must not linger. */
    pending?: { branches?: string[]; days?: string[]; times?: string[]; slots?: string[]; date?: string; doctors?: string[]; doctor?: string; treatment?: string; forRelative?: boolean; nameOf?: PendingNameOf; dayWord?: string; reschedule?: string; medicine?: string; party?: string[]; group?: GroupVisit[] };
    /** The patient has answered the medicine safety questions and nothing in them was a flag. */
    medicineScreened?: boolean;
    /**
     * A spent AI exchange. Unlike pending options, absence PRESERVES what is stored: the AI
     * budget survives menu turns — a patient cannot refill it by pressing a button.
     */
    aiExchange?: { q: string; a: string };
    /** The script of THIS message: true Latin, false Arabic, absent when it says nothing either way. */
    latin?: boolean;
  },
  now: number
): Promise<void> {
  const payload: Record<string, unknown> = {
    phone: c.phone,
    state: next.state,
    // Counted by the server, not by whoever read the document first. Three messages arriving in
    // the same second used to read the same `repliesInWindow`, each add one to it, and each write
    // the same number back — so the hourly ban-protection cap counted one reply instead of three.
    turns: FieldValue.increment(1),
    lastMessageAt: now,
    lastReason: next.reason,
    windowStartedAt: c.windowStartedAt,
    // The window reset is the one case that must overwrite rather than add: a fresh hour starts
    // this turn's replies at zero, and `loadConversation` is what decides the window has rolled.
    repliesInWindow:
      c.repliesInWindow === 0 ? (next.replied ? 1 : 0) : FieldValue.increment(next.replied ? 1 : 0),
    // Overwritten every turn, cleared when not re-offered: an old list surviving into a new
    // context is how a stray digit books the wrong day.
    pendingBranches: next.pending?.branches ?? null,
    pendingBranch: c.pendingBranch ?? null,
    pendingDays: next.pending?.days ?? null,
    pendingTimes: next.pending?.times ?? null,
    pendingSlots: next.pending?.slots ?? null,
    pendingMedicine: next.pending?.medicine ?? null,
    ...(next.medicineScreened ? { medicineScreenedAtMs: now } : {}),
    pendingDate: next.pending?.date ?? null,
    pendingDoctors: next.pending?.doctors ?? null,
    pendingDoctor: next.pending?.doctor ?? null,
    pendingTreatment: next.pending?.treatment ?? null,
    pendingDayWord: next.pending?.dayWord ?? null,
    pendingForRelative: next.pending?.forRelative === true,
    pendingNameOf: next.pending?.nameOf ?? null,
    pendingParty: next.pending?.party?.length ? next.pending.party : null,
    pendingGroup: next.pending?.group?.length ? next.pending.group : null,
    pendingReschedule: next.pending?.reschedule ?? null,
    aiReplies: (c.aiReplies ?? 0) === 0 ? (next.aiExchange ? 1 : 0) : FieldValue.increment(next.aiExchange ? 1 : 0),
    // Trimmed hard: this is continuity for a three-answer conversation, not an archive.
    aiHistory: next.aiExchange
      ? [...(c.aiHistory ?? []), { q: next.aiExchange.q.slice(0, 300), a: next.aiExchange.a.slice(0, 300) }].slice(-3)
      : (c.aiHistory ?? []),
    // Appended, never rewritten: three deliveries in the same second each add their own stamp.
    ...(next.replied ? { recentReplies: FieldValue.arrayUnion(now) } : {}),
    updatedAt: FieldValue.serverTimestamp(),
  };
  // Firestore rejects an explicit undefined, and these are optional by nature.
  if (next.latin !== undefined) payload.lastLatin = next.latin;
  if (next.patientId ?? c.patientId) payload.patientId = next.patientId ?? c.patientId;
  if (next.patientName ?? c.patientName) payload.patientName = next.patientName ?? c.patientName;

  await ref(clinicId, c.phoneKey).set(payload, { merge: true });
}

/**
 * Flag a conversation for a person to pick up.
 *
 * Written onto the conversation itself rather than a separate queue, so the thing staff open shows
 * the whole exchange and not just the sentence that triggered the handoff.
 */
export async function markHandoff(
  clinicId: string,
  phoneKey: string,
  reason: string,
  details: {
    /** What the patient wrote — the thing a person needs to read to act. */
    text?: string;
    phone?: string;
    patientId?: string;
    patientName?: string;
    /** How loudly staff should be told. Drives the notification, not the flag. */
    severity?: HandoffSeverity;
  } = {}
): Promise<void> {
  const payload: Record<string, unknown> = {
    needsHuman: true,
    handoffReason: reason,
    handoffAt: FieldValue.serverTimestamp(),
  };
  // Firestore rejects an explicit undefined; optional by nature.
  if (details.text?.trim()) payload.lastInbound = details.text.trim().slice(0, 300);
  if (details.phone) payload.phone = details.phone;
  if (details.patientId) payload.patientId = details.patientId;
  if (details.patientName) payload.patientName = details.patientName;

  /*
   * The clock starts when the patient first needed a person, not when they last wrote.
   *
   * Re-stamping `handoffAtMs` on every turn is how a patient who keeps writing — "hello?",
   * "anyone there?" — kept resetting their own fifteen-minute alarm, so the escalation that
   * exists precisely for them never fired. A handoff that is still open keeps its original
   * moment; a genuinely new one (staff had already handled the last) starts fresh.
   *
   * Severity only ever climbs while a handoff is open: an ordinary question arriving after a
   * swollen face must not quietly downgrade the row staff are looking at.
   */
  const RANK: Record<string, number> = { normal: 0, complaint: 1, urgent: 2 };
  const snap = await ref(clinicId, phoneKey).get();
  const prev = snap.exists ? snap.data() || {} : {};
  const openAt = Number(prev.handoffAtMs) || 0;
  const handled = Number(prev.handledAtMs) || 0;
  const stillOpen = prev.needsHuman === true && openAt > 0 && handled < openAt;
  const now = Date.now();
  payload.handoffAtMs = stillOpen ? openAt : now;
  const wanted = details.severity ?? "normal";
  const prevSeverity = typeof prev.severity === "string" ? prev.severity : "normal";
  payload.severity = stillOpen && (RANK[prevSeverity] ?? 0) > (RANK[wanted] ?? 0) ? prevSeverity : wanted;
  // The reason staff read follows the severity that won, so the row explains the worst thing on it.
  if (stillOpen && payload.severity === prevSeverity && prevSeverity !== wanted && typeof prev.handoffReason === "string") {
    payload.handoffReason = prev.handoffReason;
  }
  await ref(clinicId, phoneKey).set(payload, { merge: true });
}

export type HandoffSeverity = "urgent" | "complaint" | "normal";

/**
 * A staff member just wrote to this patient from the app: the thread is theirs for a while.
 *
 * Written by the reply route. Two voices in one thread is worse than one slow voice, and until
 * this existed nothing told the bot a human had stepped in — it would answer the patient's next
 * message over the top of the receptionist's.
 */
export async function markHumanActive(clinicId: string, address: string, uid?: string): Promise<void> {
  await ref(clinicId, conversationKey(address)).set(
    {
      phone: address,
      humanActiveAtMs: Date.now(),
      // Replying is handling. The inbox row closes with the reply rather than needing a second click.
      needsHuman: false,
      handledAtMs: Date.now(),
      ...(uid ? { handledBy: uid } : {}),
    },
    { merge: true }
  );
}

/**
 * The stamp of the latest staff message, read fresh.
 *
 * A turn loads the conversation once, then the model thinks for ten to thirty seconds. This is
 * the second look, just before the send (lib/bot/deskFirst). Never throws: a failed read is 0,
 * and the answer goes out as it did before the rule existed.
 */
export async function staffWroteAtNow(clinicId: string, phoneKey: string): Promise<number> {
  const snap = await ref(clinicId, phoneKey).get().catch(() => null);
  return Number(snap?.data()?.humanActiveAtMs) || 0;
}

/**
 * Record a "not now": the sender declined, politely, for the time being.
 *
 * Read by the quiet-nudge function and the lead follow-up job, both of which skip a conversation
 * that carries it. Kept as a millisecond stamp like `nudgedAtMs`, so the Functions copy can compare
 * it without a Timestamp import.
 */
export async function markConversationDeclined(clinicId: string, address: string): Promise<void> {
  await ref(clinicId, conversationKey(address)).set(
    { phone: address, declinedAtMs: Date.now(), updatedAt: FieldValue.serverTimestamp() },
    { merge: true }
  );
}

/**
 * Record "stop" for a sender who has no patient record to record it on.
 *
 * The `@lid` case: the phone is hidden, so `whatsappOptOut` on the patient cannot be reached.
 * This flag is what the bot checks instead, and it survives the conversation expiring. One-way
 * here, like the patient-record version — only a person can decide the sender changed their mind.
 */
export async function markConversationOptedOut(clinicId: string, address: string): Promise<void> {
  await ref(clinicId, conversationKey(address)).set(
    { phone: address, optedOut: true, optedOutAt: FieldValue.serverTimestamp() },
    { merge: true }
  );
}
