/**
 * The desk app's Chats page (desk part 7), pure: the chat list and its chips, a thread's lines and
 * day breaks, whether the box may send, the bot's state, and the ready answers.
 *
 * Every rule here is the website's chat screen's (components/ai/ChatsPanel.tsx): the same
 * conversation documents, the bot's own pause rule (lib/bot/botSwitch), the staff-question hold
 * (lib/bot/staffHold) and Meta's 24-hour window. Prototype: apps/staff/design/desk-prototype/Chats.dc.html.
 */
import { botPauseActive } from "@/lib/bot/botSwitch";
import { STAFF_QUESTION_HOLD_MS, staffQuestionAt } from "@/lib/bot/staffHold";

type Lang = "en" | "ar";
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const paused = (c: Chat, nowMs: number) =>
  botPauseActive({ botPaused: c.botPaused, botPausedManual: c.botPausedManual, botPausedAtMs: c.botPausedAtMs, botPausedAt: c.botPausedAt }, nowMs);
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_CLAIM_MS = 15 * 60 * 1000;

export type Chat = Record<string, unknown> & { id: string };

/** A line's time: a plain ms number on some lines, a Firestore Timestamp on others. */
export function atOf(v: unknown): number {
  if (v && typeof v === "object" && typeof (v as { toMillis?: unknown }).toMillis === "function") return (v as { toMillis: () => number }).toMillis();
  return num(v);
}

export function lastActivity(c: Chat): number {
  return Math.max(num(c.lastAt), num(c.lastMessageAt), num(c.handoffAtMs));
}

/** The website's list: no staff rehearsals, no staff's own line, nothing that never spoke. */
export function listable(c: Chat): boolean {
  return !c.id.startsWith("play_") && c.staffLine !== true && lastActivity(c) > 0;
}

export function chatName(c: Chat, lang: Lang): string {
  return str(c.patientName) || str(c.waName) || str(c.waUsername) || str(c.phone) || (lang === "ar" ? "رقم مخفي" : "Hidden number");
}

export type ChatChip = "all" | "unread" | "needs" | "mine";
export const CHAT_CHIPS: Array<{ id: ChatChip; en: string; ar: string }> = [
  { id: "all", en: "All", ar: "الكل" },
  { id: "unread", en: "Unread", ar: "مش مقروءة" },
  { id: "needs", en: "Needs you", ar: "محتاجاك" },
  { id: "mine", en: "Mine", ar: "بتوعي" },
];

/**
 * Unread for the desk: the patient's last message still waits for someone. A chat the bot already
 * answered (its line is the last one) is handled, even though nobody at the desk opened it — the
 * website's raw `unreadCount` counts those too, which made nearly every chat look unread.
 * A chat handed to a person stays unread until it is opened.
 */
export function waitsForReading(c: Chat): boolean {
  if (num(c.unreadCount) <= 0) return false;
  if (c.needsHuman === true) return true;
  return c.lastDirection !== "out";
}

/** The header's number: messages in chats that still wait (see waitsForReading). */
export function unreadTotal(all: readonly Chat[]): number {
  return all.filter((c) => listable(c) && c.archived !== true && waitsForReading(c)).reduce((n, c) => n + num(c.unreadCount), 0);
}

export function inChatChip(c: Chat, chip: ChatChip, myUid: string): boolean {
  switch (chip) {
    case "unread":
      return waitsForReading(c);
    case "needs":
      return c.needsHuman === true;
    case "mine":
      return !!myUid && c.assignedTo === myUid;
    default:
      return true;
  }
}

/** The list: archived chats left out, chip, then search over name, number, note and tags; newest first. */
export function shownChats(all: readonly Chat[], chip: ChatChip, q: string, myUid: string): Chat[] {
  const needle = q.trim().toLowerCase().replace(/\s+/g, "");
  return all
    .filter((c) => listable(c) && c.archived !== true && inChatChip(c, chip, myUid))
    .filter((c) => {
      if (!needle) return true;
      const tags = Array.isArray(c.tags) ? (c.tags as unknown[]).map(String).join(" ") : "";
      const hay = `${str(c.patientName)}${str(c.phone)}${str(c.waUsername)}${str(c.waName)}${c.id}${tags}${str(c.note)}`.toLowerCase().replace(/\s+/g, "");
      if (hay.includes(needle)) return true;
      // "0100…" finds "+20100…": the number as the desk says it.
      const digits = needle.replace(/\D/g, "");
      return digits.length >= 4 && str(c.phone).replace(/\D/g, "").includes(digits.replace(/^0/, ""));
    })
    .sort((a, b) => lastActivity(b) - lastActivity(a));
}

export function chipCountChats(all: readonly Chat[], chip: ChatChip, myUid: string): number {
  return all.filter((c) => listable(c) && c.archived !== true && inChatChip(c, chip, myUid)).length;
}

/** "10:42 AM" today, "Yesterday", else "4 Dec". */
export function whenWord(ms: number, nowMs: number, lang: Lang): string {
  if (!ms) return "";
  const d = new Date(ms);
  const n = new Date(nowMs);
  const sameDay = d.toDateString() === n.toDateString();
  if (sameDay) {
    const h = d.getHours();
    const ap = lang === "ar" ? (h >= 12 ? "م" : "ص") : h >= 12 ? "PM" : "AM";
    return `${((h + 11) % 12) + 1}:${String(d.getMinutes()).padStart(2, "0")} ${ap}`;
  }
  const y = new Date(nowMs - 24 * 60 * 60 * 1000);
  if (d.toDateString() === y.toDateString()) return lang === "ar" ? "امبارح" : "Yesterday";
  const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
  return `${d.getDate()} ${(lang === "ar" ? MONTHS_AR : MONTHS_EN)[d.getMonth()]}`;
}

// --- The thread -----------------------------------------------------------------------------------

export type Line = {
  id: string;
  direction: "in" | "out";
  author: "patient" | "bot" | "staff" | "system";
  text: string;
  at: number;
  mediaUrl: string;
  mime: string;
  name: string;
  kind: string;
  status: "" | "sent" | "delivered" | "read" | "failed";
  transcript: string;
  errorMessage: string;
};

export function lineOf(id: string, d: Record<string, unknown>): Line {
  const author = str(d.author);
  const status = str(d.status);
  return {
    id,
    direction: d.direction === "out" ? "out" : "in",
    author: author === "bot" || author === "staff" || author === "system" ? author : "patient",
    text: typeof d.text === "string" ? d.text : "",
    at: atOf(d.at),
    mediaUrl: str(d.mediaUrl),
    mime: str(d.mime),
    name: str(d.name),
    kind: str(d.kind),
    status: status === "sent" || status === "delivered" || status === "read" || status === "failed" ? status : "",
    transcript: str(d.transcript),
    errorMessage: str(d.errorMessage),
  };
}

/** Lines oldest first, under a break per day ("Today", "Yesterday", "4 Dec"). */
export function dayGroups(lines: readonly Line[], nowMs: number, lang: Lang): Array<{ key: string; day: string; lines: Line[] }> {
  const out: Array<{ key: string; day: string; lines: Line[] }> = [];
  for (const l of [...lines].sort((a, b) => a.at - b.at)) {
    const key = new Date(l.at).toDateString();
    const last = out[out.length - 1];
    if (last && last.key === key) last.lines.push(l);
    else {
      const today = new Date(nowMs).toDateString() === key;
      const word = today ? (lang === "ar" ? "النهارده" : "Today") : whenWord(l.at, nowMs, lang);
      out.push({ key, day: word, lines: [l] });
    }
  }
  return out;
}

/** The small mark under an outgoing bubble: one tick, two, two blue, or a red "!". */
export function tickOf(status: Line["status"]): { mark: string; color: string } | null {
  switch (status) {
    case "sent":
      return { mark: "✓", color: "#64748B" };
    case "delivered":
      return { mark: "✓✓", color: "#64748B" };
    case "read":
      return { mark: "✓✓", color: "#0EA5E9" };
    case "failed":
      return { mark: "!", color: "#DC2626" };
    default:
      return null;
  }
}

/** Who wrote an outgoing line, as the bubble labels it. */
export function authorWord(l: Line, lang: Lang): string {
  if (l.direction === "in") return "";
  if (l.author === "bot") return lang === "ar" ? "البوت" : "Bot";
  if (l.author === "system") return lang === "ar" ? "النظام" : "System";
  return "";
}

/** What a line shows when it is a file and not words. */
export function mediaWord(l: Line, lang: Lang): string {
  const a = lang === "ar";
  if (l.mime.startsWith("image/") || l.kind === "image") return a ? "📷 صورة" : "📷 Photo";
  if (l.mime.startsWith("audio/") || l.kind === "audio") return a ? "🎤 رسالة صوتية" : "🎤 Voice note";
  if (l.mime.startsWith("video/") || l.kind === "video") return a ? "🎬 فيديو" : "🎬 Video";
  if (l.mediaUrl || l.kind === "document") return `📎 ${l.name || (a ? "ملف" : "File")}`;
  return "";
}

// --- The box and the bot ---------------------------------------------------------------------------

export type BoxState = { blocked: boolean; why: string; template: boolean };

/**
 * May the box send words? Meta drops a free message 24 hours after the patient's last one, so on
 * the official line the box closes and only the follow-up template goes; a patient who opted out
 * gets nothing. The other gateway delivers either way.
 */
export function boxState(c: Chat, nowMs: number, lang: Lang): BoxState {
  const a = lang === "ar";
  if (c.optedOut === true) return { blocked: true, why: a ? "المريض ده طلب ميوصلهوش رسايل." : "This patient asked for no messages.", template: false };
  const official = c.channel === "meta";
  if (!official) return { blocked: false, why: "", template: false };
  if (c.id.startsWith("lid_")) return { blocked: true, why: a ? "الرقم ده مخفي على الخط الرسمي." : "This number is hidden on the official line.", template: false };
  const lastIn = num(c.lastInboundAt);
  if (lastIn && nowMs - lastIn > REPLY_WINDOW_MS) {
    return { blocked: true, why: a ? "عدّى ٢٤ ساعة من آخر رسالة منه. ابعت رسالة المتابعة الجاهزة." : "Over 24 hours since their last message. Send the ready follow-up.", template: true };
  }
  return { blocked: false, why: "", template: false };
}

/** Is the bot quiet in this chat now — by hand, a hand-off, a staff reply's minutes, or a staff question? */
export function botQuiet(c: Chat, lines: readonly Line[], nowMs: number, claimMs: number): boolean {
  if (paused(c, nowMs)) return true;
  if (c.needsHuman === true) return true;
  if (num(c.humanActiveAtMs) + claimMs > nowMs) return true;
  const asked = staffQuestionAt(lines, num(c.humanActiveAtMs), nowMs);
  return !!asked && asked + STAFF_QUESTION_HOLD_MS > nowMs;
}

/** The list row's little tags. */
export function chatTags(c: Chat, nowMs: number, lang: Lang): Array<{ text: string; bg: string; ink: string }> {
  const a = lang === "ar";
  const out: Array<{ text: string; bg: string; ink: string }> = [];
  if (c.needsHuman === true) out.push({ text: a ? "محتاجاك" : "Needs you", bg: "#FEE2E2", ink: "#B91C1C" });
  if (paused(c, nowMs)) out.push({ text: a ? "البوت مقفول" : "Bot off", bg: "#F1F5F9", ink: "#334155" });
  if (str(c.assignedName)) out.push({ text: str(c.assignedName), bg: "#E0E7FF", ink: "#3730A3" });
  return out;
}

/** The last line under the name, with who wrote it when it was not the patient. */
export function previewOf(c: Chat, lang: Lang): string {
  const text = str(c.lastText);
  if (!text) return "";
  if (c.lastDirection !== "out") return text;
  const who = str(c.lastAuthor) === "bot" ? (lang === "ar" ? "البوت: " : "Bot: ") : lang === "ar" ? "إنت: " : "You: ";
  return who + text;
}

// --- Ready answers --------------------------------------------------------------------------------

/** The website's rows of the clinic's facts (components/ai/QuickReplies). */
const FACT_ROWS: Array<{ key: string; en: string; ar: string }> = [
  { key: "consultation", en: "Consultation", ar: "الكشف" },
  { key: "mapsUrl", en: "Location link", ar: "اللوكيشن" },
  { key: "parking", en: "Parking", ar: "الباركينج" },
  { key: "walkIn", en: "Walk-ins", ar: "من غير حجز" },
  { key: "installments", en: "Instalments", ar: "التقسيط" },
  { key: "offers", en: "Offers", ar: "العروض" },
  { key: "insurance", en: "Insurance", ar: "التأمين" },
  { key: "durations", en: "How long it takes", ar: "مدة الجلسة" },
  { key: "sessions", en: "Number of sessions", ar: "عدد الجلسات" },
  { key: "aftercare", en: "Aftercare", ar: "التعليمات بعد العلاج" },
  { key: "whyUs", en: "Why us", ar: "ليه إحنا" },
];

export type Ready = { id: string; title: string; text: string };

export function readyAnswers(facts: Record<string, unknown> | null, custom: ReadonlyArray<{ id: string; title: string; text: string }>, lang: Lang): Ready[] {
  const fromFacts = FACT_ROWS.filter((r) => str(facts?.[r.key])).map((r) => ({ id: `fact_${r.key}`, title: lang === "ar" ? r.ar : r.en, text: str(facts?.[r.key]) }));
  return [...fromFacts, ...custom.filter((c) => c.text.trim())];
}

/** `{name}` becomes the patient's first name, as the website inserts it. */
export function fillReady(text: string, patientName: string): string {
  const first = patientName.trim().split(/\s+/)[0] || "";
  return text.replace(/\{name\}/g, first).replace(/\s{2,}/g, " ").trim();
}

/** POST /api/whatsapp/reply: always the clinic on screen. */
export function replyBody(clinicId: string, c: Chat, extra: Record<string, unknown>): Record<string, unknown> {
  return { clinicId, phone: str(c.phone), patientId: str(c.patientId), patientName: str(c.patientName), ...extra };
}
