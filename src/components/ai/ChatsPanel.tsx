"use client";

import { chatWaitsForReading, waitingUnreadCount } from "@/lib/chatUnread";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Bell,
  BellOff,
  Bot,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  FileText,
  FlaskConical,
  Hand,
  Info,
  Loader2,
  MessageSquarePlus,
  MessageSquareText,
  MoreVertical,
  Paperclip,
  RotateCcw,
  Search,
  Send,
  ThumbsDown,
  ThumbsUp,
  UserCheck,
  UserPlus,
  UserRound,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import QuickReplies from "./QuickReplies";
import AutoReplySwitch from "./AutoReplySwitch";
import ChatInfoPanel, { chatAddressLabel, tagLabel, tagTone } from "./ChatInfoPanel";
import { type DocumentData, deleteDoc, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query, setDoc, startAfter, updateDoc, where } from "firebase/firestore";
import { loadPatients } from "@/lib/patientList";
import { testCaseId, turnsFromLines } from "@/lib/bot/testCases";
import { STAFF_QUESTION_HOLD_MS, staffQuestionAt } from "@/lib/bot/staffHold";
import { botPauseActive } from "@/lib/bot/botSwitch";
import { getDownloadURL, ref as storageRef, uploadBytes } from "firebase/storage";
import { auth, storage } from "@/lib/firebase";
import { chatSoundEnabled, playChatChime, requestChatNotifications, setChatSoundEnabled } from "@/lib/useChatAlerts";
import { getClinicCollection, getClinicDoc, getGlobalClinicId } from "@/lib/db-utils";
import { patientMatchesSearch } from "@/lib/flexibleSearch";
import { phoneMatchKey } from "@/lib/patientPhone";
import { useLanguage } from "@/context/LanguageContext";
import { useAuth } from "@/context/AuthContext";
import { useClinic } from "@/context/ClinicContext";
import { useUI } from "@/context/UIContext";
import { parseSocialAddress } from "@/lib/socialAddress";

/**
 * The little mark that says a chat came from Facebook Messenger or Instagram, not WhatsApp.
 * Nothing for WhatsApp chats: that is the page's normal case and needs no label.
 */
function ChannelMark({ id, size = "sm" }: { id: string; size?: "sm" | "md" }) {
  const social = parseSocialAddress(id);
  if (!social) return null;
  const ig = social.channel === "instagram";
  return (
    <span
      className={`shrink-0 inline-flex items-center justify-center rounded-full font-black text-white ${size === "md" ? "text-[10px] px-2 py-0.5" : "text-[9px] px-1.5 py-[1px]"}`}
      style={{ background: ig ? "linear-gradient(45deg,#f9a825,#e1306c,#833ab4)" : "#0866ff" }}
      title={ig ? "Instagram" : "Facebook Messenger"}
    >
      {ig ? "IG" : "FB"}
    </span>
  );
}

/**
 * Every WhatsApp conversation the clinic has, as a chat screen.
 *
 * On the official channel the clinic's number lives on Meta's servers. There is no phone with
 * WhatsApp on it to pick up and scroll — the thread the server keeps (lib/bot/thread.ts) is the
 * only copy. This is where staff read it and answer in it: a list of numbers on one side, the
 * conversation on the other, the bot's turns and the receptionist's in the same stream.
 *
 * Deliberately drawn like WhatsApp Web — wallpaper, white and green bubbles, ticks — because that
 * is the screen every receptionist already knows, and the point of the page is to be the phone
 * they no longer have. The ticks are real: they come from Meta's status webhooks, so "sent" here
 * means what it means on a phone, and a message Meta dropped shows as not delivered instead of
 * quietly looking fine.
 *
 * "Take over" is the switch that matters. A person answering a patient while the bot is also
 * answering is two voices in one thread, and until now a staff reply only silenced the bot for an
 * hour. Taking over holds it until someone hands the thread back.
 */

interface ChatRow {
  id: string;
  phone?: string;
  /** Official line: the sender's WhatsApp username and profile name — all there is when the number is hidden. */
  waUsername?: string;
  waName?: string;
  patientId?: string;
  patientName?: string;
  lastText?: string;
  lastAt?: number;
  lastMessageAt?: number;
  handoffAtMs?: number;
  lastDirection?: "in" | "out";
  lastAuthor?: string;
  lastInboundAt?: number;
  unreadCount?: number;
  needsHuman?: boolean;
  handoffReason?: string;
  severity?: "urgent" | "complaint" | "normal";
  botPaused?: boolean;
  /** Switched off by hand (the bot switch route): stays off until switched back on — no 12-hour lapse. */
  botPausedManual?: boolean;
  botPausedAtMs?: number;
  humanActiveAtMs?: number;
  channel?: "meta" | "wapilot" | "facebook" | "instagram";
  optedOut?: boolean;
  /** The team member handling this thread, so two receptionists do not answer the same person. */
  assignedTo?: string | null;
  assignedName?: string | null;
  assignedAtMs?: number;
  /** What the desk wants to remember about this thread — see ChatInfoPanel. */
  note?: string;
  /** The ad or post this chat started from — written by the bot on the first message. */
  ad?: { headline?: string; body?: string; sourceType?: string };
  tags?: string[];
  /** Out of the list until the patient writes again. Nothing is deleted. */
  archived?: boolean;
  /** Still listed and still counted; just never rings. */
  muted?: boolean;
  /**
   * A conversation the clinic is about to open: a patient picked from the directory who has no
   * conversation document yet. Exists only in this screen's memory until the first message is
   * sent, at which point the server writes the real row and this one is replaced by it.
   */
  isDraft?: boolean;
  /**
   * The signed-in person's own rehearsal with the bot (play_<uid>). Pinned at the top of the
   * list, named rather than numbered, and answered by the engine in dry-run — nothing it says
   * ever reaches WhatsApp. This is where the bot is trained before a patient meets it.
   */
  isPlayground?: boolean;
}

/** Mirrors playgroundChatId on the server: the one play_ row that belongs to this person. */
function playgroundIdFor(uid: string): string {
  return `play_${uid.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40)}`;
}

interface DirectoryPatient {
  id: string;
  name: string;
  phone: string;
}

type DeliveryStatus = "sent" | "delivered" | "read" | "failed";

interface ThreadLine {
  id: string;
  direction: "in" | "out";
  author: "patient" | "bot" | "staff" | "system";
  text: string;
  at: number;
  media?: string;
  /** Filled in a few seconds after the message lands, once the file is copied from Meta. */
  mediaUrl?: string;
  mime?: string;
  name?: string;
  kind?: string;
  status?: DeliveryStatus;
  errorMessage?: string;
  /** A voice note's words, attached a few seconds after it arrives. */
  transcript?: string;
}

/** What the clinic is about to send: a file picked from the computer, not yet uploaded. */
interface PendingFile {
  file: File;
  kind: "image" | "video" | "audio" | "document";
  previewUrl: string;
}

/** Meta's own per-type ceilings, with the bucket's 20MB as the outer wall. */
const FILE_LIMITS: Record<PendingFile["kind"], number> = {
  image: 5 * 1024 * 1024,
  video: 16 * 1024 * 1024,
  audio: 16 * 1024 * 1024,
  document: 20 * 1024 * 1024,
};

function fileKind(mime: string): PendingFile["kind"] {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "document";
}

type Filter = "all" | "unread" | "needs" | "mine" | "archived";

/** Meta drops free text sent more than 24h after the patient's last message. */
const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Default for how long a staff reply keeps the bot out of the thread; the clinic can change it. */
const HUMAN_CLAIM_MS = 15 * 60 * 1000;

/** WhatsApp's own palette for the chat surface — the one part of the app drawn to match another. */
const WA = {
  wallpaper: "#efeae2",
  incoming: "#ffffff",
  outgoing: "#d9fdd3",
  text: "#111b21",
  muted: "#667781",
  green: "#00a884",
  greenDark: "#008f72",
  readTick: "#53bdeb",
  panel: "#f0f2f5",
};

/** A faint doodle so the wallpaper reads as WhatsApp's and not as a blank beige box. */
const WALLPAPER_PATTERN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120' viewBox='0 0 120 120'%3E%3Cg fill='none' stroke='%23000' stroke-opacity='0.045' stroke-width='1.4' stroke-linecap='round'%3E%3Ccircle cx='20' cy='22' r='6'/%3E%3Cpath d='M60 12l4 8 8 1-6 6 2 8-8-4-8 4 2-8-6-6 8-1z'/%3E%3Cpath d='M96 30c6-8 16-4 14 4-2 6-14 12-14 12s-12-6-14-12c-2-8 8-12 14-4z'/%3E%3Cpath d='M14 70h18M23 61v18'/%3E%3Cpath d='M56 66c0-8 14-8 14 0 0 6-7 6-7 12'/%3E%3Ccircle cx='63' cy='84' r='1'/%3E%3Cpath d='M92 76a8 8 0 1 0 8 8'/%3E%3Cpath d='M30 104c6-6 12 0 18-6'/%3E%3Cpath d='M76 108l6-8 6 8'/%3E%3C/g%3E%3C/svg%3E\")";

/** How many chats the list reads at a time, newest first. */
const CHAT_PAGE = 150;

/**
 * Chat rows from Firestore docs. Staff rehearsals in Settings live in this collection too
 * (play_<uid>): only your own is yours to see. A staff member's own chat with the clinic number
 * (the owner asking for a report) is flagged staffLine by the webhook and is nobody's business at
 * the front desk.
 */
function chatRowsFrom(docs: { id: string; data(): unknown }[], mine: string): ChatRow[] {
  const rows: ChatRow[] = [];
  for (const d of docs) {
    const data = d.data() as DocumentData | undefined;
    const yours = !d.id.startsWith("play_") || d.id === mine;
    if (data && yours && data.staffLine !== true) {
      rows.push({ id: d.id, ...data, ...(d.id === mine ? { isPlayground: true } : {}) } as ChatRow);
    }
  }
  return rows;
}

function lastActivity(c: ChatRow): number {
  return Math.max(c.lastAt || 0, c.lastMessageAt || 0, c.handoffAtMs || 0);
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0][0] + (parts[1]?.[0] || "")).toUpperCase();
}

/** A stable pastel per number, so the same person keeps the same colour between visits. */
function avatarTone(seed: string): string {
  const tones = ["#6ac2a3", "#7fb3e0", "#e0a97f", "#c39be0", "#e08b8b", "#8bc7e0", "#b8d17f", "#e0b97f"];
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return tones[h % tones.length];
}

function listTime(ms: number, isAr: boolean): string {
  if (!ms) return "";
  const d = new Date(ms);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString(isAr ? "ar-EG" : "en-GB", { hour: "2-digit", minute: "2-digit" });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return isAr ? "أمس" : "Yesterday";
  return d.toLocaleDateString(isAr ? "ar-EG" : "en-GB", { day: "numeric", month: "short" });
}

function bubbleTime(ms: number, isAr: boolean): string {
  return ms ? new Date(ms).toLocaleTimeString(isAr ? "ar-EG" : "en-GB", { hour: "2-digit", minute: "2-digit" }) : "";
}

function dayLabel(ms: number, isAr: boolean): string {
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return isAr ? "اليوم" : "Today";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return isAr ? "أمس" : "Yesterday";
  return d.toLocaleDateString(isAr ? "ar-EG" : "en-GB", { weekday: "long", day: "numeric", month: "long" });
}

/** The system's message kinds, in the receptionist's words. Unknown slugs show as-is. */
function kindLabel(kind: string, isAr: boolean): string {
  const map: Record<string, { en: string; ar: string }> = {
    appointment_new: { en: "Booking confirmation", ar: "تأكيد حجز" },
    appointment_edit: { en: "Appointment changed", ar: "تعديل ميعاد" },
    appointment_cancel: { en: "Appointment cancelled", ar: "إلغاء ميعاد" },
    new: { en: "Booking confirmation", ar: "تأكيد حجز" },
    edit: { en: "Appointment changed", ar: "تعديل ميعاد" },
    cancel: { en: "Appointment cancelled", ar: "إلغاء ميعاد" },
    reminder24h: { en: "Reminder", ar: "تذكير" },
    reminder: { en: "Reminder", ar: "تذكير" },
    invoice: { en: "Receipt", ar: "إيصال" },
    payment: { en: "Receipt", ar: "إيصال" },
    ortho_payment: { en: "Ortho payment", ar: "دفعة تقويم" },
    google_review: { en: "Review request", ar: "طلب تقييم" },
    reactivation: { en: "We miss you", ar: "وحشتنا" },
    lead_welcome: { en: "Lead welcome", ar: "ترحيب بعميل" },
    prescription_pdf: { en: "Prescription", ar: "روشتة" },
    treatment_plan_pdf: { en: "Treatment plan", ar: "خطة علاج" },
    followup_template: { en: "Follow-up template", ar: "قالب متابعة" },
  };
  const row = map[kind];
  return row ? (isAr ? row.ar : row.en) : kind.replace(/_/g, " ");
}

function mediaLabel(media: string, isAr: boolean): string {
  const map: Record<string, { en: string; ar: string }> = {
    image: { en: "📷 Photo", ar: "📷 صورة" },
    video: { en: "🎬 Video", ar: "🎬 فيديو" },
    audio: { en: "🎤 Voice note", ar: "🎤 رسالة صوتية" },
    document: { en: "📎 File", ar: "📎 ملف" },
    sticker: { en: "Sticker", ar: "ستيكر" },
    location: { en: "📍 Location", ar: "📍 لوكيشن" },
    contacts: { en: "👤 Contact card", ar: "👤 كارت اتصال" },
  };
  const row = map[media];
  return row ? (isAr ? row.ar : row.en) : media;
}

/** "[audio]" placeholders in list previews read better as the media word. */
function previewText(text: string, isAr: boolean): string {
  const m = /^\[(\w+)\]$/.exec(text.trim());
  return m ? mediaLabel(m[1], isAr) : text;
}

export default function ChatsPanel({
  basePath = "/chats",
  heightClass = "h-[calc(100vh-190px)] min-h-[560px]",
}: {
  /** The page this panel lives on; the open chat is reflected into its URL as `?chat=`. */
  basePath?: string;
  heightClass?: string;
}) {
  const { language, isRTL } = useLanguage();
  const isAr = language === "ar";
  const { user } = useAuth();
  // The clinic is resolved a beat after the user on a direct page load; every read below needs it.
  const { clinicId } = useClinic();
  const { showToast } = useUI();
  const router = useRouter();
  const searchParams = useSearchParams();

  const [recent, setRecent] = useState<ChatRow[]>([]);
  const [pageSize, setPageSize] = useState(CHAT_PAGE);
  const [recentEnd, setRecentEnd] = useState(false);
  const [moreLoading, setMoreLoading] = useState(false);
  const [needsRows, setNeedsRows] = useState<ChatRow[]>([]);
  const [patientLastRows, setPatientLastRows] = useState<ChatRow[]>([]);
  const [mineRows, setMineRows] = useState<ChatRow[]>([]);
  const [pinnedRows, setPinnedRows] = useState<ChatRow[]>([]);
  const [everything, setEverything] = useState<ChatRow[] | null>(null);
  // The clock the list's "Bot off" marks are read against, taken with every snapshot (render must
  // not read the clock). An old 12-hour pause therefore drops its mark at the next change in the list.
  const [listNow, setListNow] = useState(0);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string>(searchParams.get("chat") || "");
  const [draft, setDraft] = useState<ChatRow | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  // How long a staff reply keeps the bot out of a thread — the clinic's setting, default 15 min.
  const [claimMs, setClaimMs] = useState(HUMAN_CLAIM_MS);
  useEffect(() => {
    if (!user || !clinicId) return;
    getDoc(getClinicDoc("settings", "whatsapp"))
      .then((snap) => {
        const m = Number(snap.data()?.botHumanClaimMinutes);
        if (Number.isFinite(m) && m >= 0) setClaimMs(Math.min(1440, Math.round(m)) * 60 * 1000);
      })
      .catch(() => {});
  }, [user]);
  const myUid = user?.uid || "";

  // The newest chats, a page at a time. A clinic with years of WhatsApp (a few thousand chats) used
  // to read every chat it ever had just to show the twenty on screen.
  useEffect(() => {
    if (!user || !clinicId) return;
    const mine = playgroundIdFor(user.uid);
    const unsub = onSnapshot(
      // `lastAt` is stamped on every message in and out (lib/bot/thread.ts), so it is the list's order.
      query(getClinicCollection("whatsapp_conversations"), orderBy("lastAt", "desc"), limit(pageSize)),
      (snap) => {
        setListNow(Date.now());
        setRecent(chatRowsFrom(snap.docs, mine));
        setRecentEnd(snap.size < pageSize);
        setLoading(false);
        setMoreLoading(false);
      },
      (e) => {
        console.error("Chats list failed:", e);
        setLoading(false);
        setMoreLoading(false);
      }
    );
    return () => unsub();
  }, [user, clinicId, pageSize]);

  // The chips count every chat, not only the loaded page: each is its own small live query.
  useEffect(() => {
    if (!user || !clinicId) return;
    const mine = playgroundIdFor(user.uid);
    const col = getClinicCollection("whatsapp_conversations");
    const watch = (q: ReturnType<typeof query>, set: (rows: ChatRow[]) => void) =>
      onSnapshot(
        q,
        (snap) => set(chatRowsFrom(snap.docs, mine)),
        (e) => console.error("Chats count failed:", e)
      );
    const unsubs = [
      watch(query(col, where("needsHuman", "==", true)), setNeedsRows),
      // With the handed-over chats above, this holds every chat that waits (lib/chatUnread). Asking
      // for unreadCount > 0 instead also downloaded every chat the bot had already answered.
      watch(query(col, where("lastDirection", "==", "in")), setPatientLastRows),
      watch(query(col, where("assignedTo", "==", user.uid)), setMineRows),
    ];
    return () => unsubs.forEach((u) => u());
  }, [user, clinicId]);

  // Your own rehearsal and the open chat, wherever they fall in the list — a link to an old chat
  // (`?chat=`) or a patient picked from the directory still opens their real thread.
  useEffect(() => {
    if (!user || !clinicId) return;
    const mine = playgroundIdFor(user.uid);
    const ids = [mine, ...(selectedId && selectedId !== mine ? [selectedId] : [])];
    const got: Record<string, ChatRow | null> = {};
    const unsubs = ids.map((id) =>
      onSnapshot(
        getClinicDoc("whatsapp_conversations", id),
        (snap) => {
          got[id] = snap.exists() ? chatRowsFrom([snap], mine)[0] || null : null;
          setPinnedRows(Object.values(got).filter((r): r is ChatRow => !!r));
        },
        () => {}
      )
    );
    return () => unsubs.forEach((u) => u());
  }, [user, clinicId, selectedId]);

  // Search and the Archived chip look through every chat, so only they read them all — and only
  // while they are in use.
  const wantAll = search.trim() !== "" || filter === "archived";
  useEffect(() => {
    if (!wantAll || !user || !clinicId) return;
    const mine = playgroundIdFor(user.uid);
    const unsub = onSnapshot(
      getClinicCollection("whatsapp_conversations"),
      (snap) => setEverything(chatRowsFrom(snap.docs, mine)),
      (e) => {
        console.error("Chats search failed:", e);
        setEverything([]);
      }
    );
    return () => unsub();
  }, [wantAll, user, clinicId]);

  // Kept only while search or Archived is on: once they close, the read stops and goes stale.
  const allRows = wantAll ? everything : null;

  // One row per chat; the live sets win over the search read, which is listed first.
  const chats = useMemo(() => {
    const byId = new Map<string, ChatRow>();
    for (const list of [allRows || [], recent, needsRows, patientLastRows, mineRows, pinnedRows]) {
      for (const c of list) byId.set(c.id, c);
    }
    return [...byId.values()];
  }, [allRows, recent, needsRows, patientLastRows, mineRows, pinnedRows]);

  const canLoadMore = filter === "all" && !search.trim() && !recentEnd && !loading && !moreLoading;
  const loadMore = () => {
    if (!canLoadMore) return;
    setMoreLoading(true);
    setPageSize((n) => n + CHAT_PAGE);
  };

  // The rehearsal row exists even before the first message, so the entry point is always there.
  const playRow = useMemo<ChatRow>(
    () => chats.find((c) => c.isPlayground) || { id: playgroundIdFor(myUid), isPlayground: true },
    [chats, myUid]
  );

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase().replace(/\s+/g, "");
    const rows = chats
      .filter((c) => !c.isPlayground)
      .filter((c) => lastActivity(c) > 0)
      // Archived chats live behind their own chip and nowhere else.
      .filter((c) => (filter === "archived" ? c.archived === true : c.archived !== true))
      .filter((c) =>
        filter === "needs"
          ? c.needsHuman === true
          : filter === "unread"
            ? chatWaitsForReading(c)
            : filter === "mine"
              ? !!myUid && c.assignedTo === myUid
              : true
      )
      .filter((c) => {
        if (!needle) return true;
        const hay = `${c.patientName || ""}${c.phone || ""}${c.waUsername || ""}${c.waName || ""}${c.id}${(c.tags || []).join(" ")}${c.note || ""}`
          .toLowerCase()
          .replace(/\s+/g, "");
        return hay.includes(needle);
      })
      .sort((a, b) => lastActivity(b) - lastActivity(a));
    // Pinned first on the plain list; it is not a patient, so no filter or search finds it.
    return filter === "all" && !needle && myUid ? [playRow, ...rows] : rows;
  }, [chats, filter, search, myUid, playRow]);

  // The real row wins the moment it exists: the first send creates it, and the draft retires.
  const selected =
    chats.find((c) => c.id === selectedId) ||
    (playRow.id === selectedId ? playRow : null) ||
    (draft && draft.id === selectedId ? draft : null);
  const needsCount = chats.filter((c) => c.needsHuman === true).length;
  const mineCount = user?.uid ? chats.filter((c) => c.assignedTo === user.uid).length : 0;
  const unreadCount = chats.reduce((n, c) => n + waitingUnreadCount(c), 0);

  const open = (id: string) => {
    setSelectedId(id);
    router.replace(`${basePath}?chat=${encodeURIComponent(id)}`, { scroll: false });
  };
  const back = () => {
    setSelectedId("");
    router.replace(basePath, { scroll: false });
  };

  /** A patient from the directory: open their existing thread, or a draft one if there is none. */
  const startWith = (p: DirectoryPatient) => {
    const key = phoneMatchKey(p.phone) || p.phone.replace(/\D/g, "");
    if (!key) return;
    setPickerOpen(false);
    if (!chats.some((c) => c.id === key)) {
      setDraft({ id: key, phone: p.phone, patientId: p.id, patientName: p.name, isDraft: true });
    }
    open(key);
  };

  // Nothing below can read a chat until the clinic is known — and a child mounted early would
  // throw from inside its own effect, which is what took the whole page down on a hard load.
  if (!clinicId) {
    return (
      <div className={`flex items-center justify-center text-ink-muted dark:text-slate-400 ${heightClass}`}>
        <Loader2 size={22} className="animate-spin" />
      </div>
    );
  }

  return (
    <div
      // `minmax(0,1fr)`, not `1fr`: a grid track never shrinks below its content's min width, and the
      // header buttons and filter chips do not wrap — on a phone the panel grew wider than the screen
      // and the send button sat off the right edge.
      className={`rounded-2xl border border-line dark:border-slate-800 shadow-xl overflow-hidden grid grid-cols-[minmax(0,1fr)] md:grid-cols-[360px_minmax(0,1fr)] transition-colors bg-surface-subtle dark:bg-slate-900 ${
        selected && infoOpen ? "lg:grid-cols-[340px_minmax(0,1fr)_300px]" : ""
      } ${heightClass}`}
      dir={isRTL ? "rtl" : "ltr"}
    >
      {/* The list. On a phone it is the whole panel until a chat is opened. */}
      <aside
        className={`bg-surface dark:bg-slate-900 flex-col min-h-0 min-w-0 border-line dark:border-slate-800 md:border-e transition-colors ${selected ? "hidden md:flex" : "flex"}`}
      >
        <div className="px-4 pt-4 pb-2 flex items-center min-w-0 bg-surface-subtle dark:bg-slate-900">
          <h2 className="text-[22px] font-black text-ink dark:text-slate-100 truncate">
            {isAr ? "المحادثات" : "Chats"}
          </h2>
          <AutoReplySwitch className="ms-3" />
          <AlertControls isAr={isAr} showToast={showToast} />
          <button
            onClick={() => setPickerOpen((v) => !v)}
            title={isAr ? "محادثة جديدة" : "New chat"}
            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-black/5 transition-colors"
            style={{ color: pickerOpen ? WA.green : "#54656f" }}
          >
            <MessageSquarePlus size={20} />
          </button>
        </div>
        {pickerOpen && (
          <NewChatPicker
            isAr={isAr}
            onPick={startWith}
            onClose={() => setPickerOpen(false)}
          />
        )}
        <div className={`px-3 py-2 space-y-2 bg-surface dark:bg-slate-900 border-b border-line dark:border-slate-800 ${pickerOpen ? "hidden" : ""}`}>
          <div className="relative">
            <Search size={15} className="absolute top-1/2 -translate-y-1/2 start-3 text-ink-muted dark:text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isAr ? "ابحث أو ابدأ محادثة" : "Search or start a new chat"}
              className="w-full rounded-lg border-0 ps-10 pe-3 py-2 text-sm focus:outline-none focus:ring-0 bg-surface-subtle dark:bg-slate-800 text-ink dark:text-slate-100"
            />
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {(
              [
                ["all", isAr ? "الكل" : "All", 0],
                ["unread", isAr ? "غير مقروء" : "Unread", unreadCount],
                ["needs", isAr ? "محتاج رد" : "Needs reply", needsCount],
                ["mine", isAr ? "بتاعتي" : "Mine", mineCount],
                ["archived", isAr ? "الأرشيف" : "Archived", 0],
              ] as [Filter, string, number][]
            ).map(([key, label, count]) => {
              const active = filter === key;
              return (
                <button
                  key={key}
                  onClick={() => setFilter(key)}
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-bold transition-colors"
                  style={
                    active
                      ? { background: "#e7fce3", color: WA.greenDark }
                      : { background: WA.panel, color: WA.muted }
                  }
                >
                  {label}
                  {count > 0 && (
                    <span
                      className="text-[10px] font-black px-1.5 min-w-[18px] rounded-full text-white text-center"
                      style={{ background: key === "needs" ? "#f0a02a" : key === "mine" ? "#54656f" : WA.green }}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div
          className={`flex-1 overflow-y-auto bg-surface dark:bg-slate-900/60 ${pickerOpen ? "hidden" : ""}`}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (el.scrollHeight - el.scrollTop - el.clientHeight < 400) loadMore();
          }}
        >
          {loading || (wantAll && !allRows && visible.length === 0) ? (
            <div className="p-6 flex justify-center text-ink-muted dark:text-slate-400">
              <Loader2 size={18} className="animate-spin" />
            </div>
          ) : visible.length === 0 ? (
            <div className="p-8 text-center">
              <MessageSquareText size={28} className="mx-auto text-line-strong dark:text-slate-600" />
              <p className="text-sm font-bold mt-2 text-ink-muted dark:text-slate-400">
                {chats.length === 0
                  ? isAr
                    ? "لسه مفيش محادثات. أول ما مريض يبعت على واتساب العيادة هتظهر هنا."
                    : "No chats yet. The first patient to write to the clinic's WhatsApp appears here."
                  : isAr
                    ? "مفيش نتايج"
                    : "Nothing matches"}
              </p>
            </div>
          ) : (
            visible.map((c) => {
              const active = c.id === selectedId;
              // A chat the bot already answered shows no count: nothing waits there.
              const unread = chatWaitsForReading(c);
              const urgent = c.needsHuman && c.severity === "urgent";
              const botOff = !c.isPlayground && botPauseActive(c, listNow);
              const title = c.isPlayground ? (isAr ? "جرّب البوت" : "Test the bot") : c.patientName || chatAddressLabel(c, isAr);
              return (
                <button
                  key={c.id}
                  onClick={() => open(c.id)}
                  className={`w-full text-start px-3 py-3 flex items-center gap-3 transition-all group ${active ? "bg-surface-subtle dark:bg-slate-800/80 shadow-sm" : "hover:bg-surface-subtle dark:hover:bg-slate-800/50"}`}
                >
                  <span
                    className="w-12 h-12 rounded-full flex items-center justify-center shrink-0 text-sm font-black text-white"
                    style={{ background: c.isPlayground ? "#7c5cff" : urgent ? "#e35d5d" : avatarTone(c.id) }}
                  >
                    {c.isPlayground ? <FlaskConical size={20} /> : urgent ? <AlertTriangle size={18} /> : initials(c.patientName || "") || <UserRound size={20} />}
                  </span>
                  <div className="min-w-0 flex-1 border-b border-line/70 pb-2.5 -mb-2.5">
                    <div className="flex items-baseline gap-2">
                      <span className="text-[15px] truncate" style={{ color: WA.text, fontWeight: unread ? 800 : 600 }}>
                        {title}
                      </span>
                      <ChannelMark id={c.id} />
                      <span
                        className="ms-auto text-[11px] shrink-0 flex items-center gap-1"
                        style={{ color: unread ? WA.green : WA.muted, fontWeight: unread ? 700 : 500 }}
                      >
                        {c.muted && <BellOff size={12} style={{ color: "#8696a0" }} />}
                        {listTime(lastActivity(c), isAr)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      {c.lastDirection === "out" && (
                        <CheckCheck size={14} className="shrink-0 text-ink-muted dark:text-slate-400" />
                      )}
                      <span
                        className="text-[13px] truncate"
                        style={{ color: unread ? WA.text : WA.muted, fontWeight: unread ? 600 : 400 }}
                        dir="auto"
                      >
                        {c.isPlayground && !c.lastText
                          ? isAr
                            ? "اكتب زي ما المريض بيكتب وشوف البوت هيرد إزاي"
                            : "Write like a patient would and see how the bot answers"
                          : previewText(c.lastText || "", isAr)}
                      </span>
                      {/* Came from an ad: the one row a clinic paying for clicks scans for first. */}
                      {c.ad && (
                        <span
                          className="shrink-0 text-[10px] font-black px-1.5 py-0.5 rounded-full truncate max-w-[110px]"
                          style={{ background: "#fff1c2", color: "#6b4a00" }}
                          title={c.ad.headline || c.ad.body || ""}
                        >
                          📣 {c.ad.headline ? c.ad.headline : isAr ? (c.ad.sourceType === "post" ? "منشور" : "إعلان") : c.ad.sourceType === "post" ? "Post" : "Ad"}
                        </span>
                      )}
                      {/* The first tag, as a colour the eye can scan the list by. */}
                      {c.tags && c.tags.length > 0 && (
                        <span
                          className="ms-auto shrink-0 text-[10px] font-black px-1.5 py-0.5 rounded-full truncate max-w-[80px]"
                          style={{ background: tagTone(c.tags[0]), color: "#111b21" }}
                        >
                          {tagLabel(c.tags[0], isAr)}
                        </span>
                      )}
                      {/* Who has it. "You" in green; a colleague's first name in grey. */}
                      {c.assignedTo && (
                        <span
                          className="ms-auto shrink-0 text-[10px] font-black px-1.5 py-0.5 rounded-full truncate max-w-[90px]"
                          style={
                            c.assignedTo === user?.uid
                              ? { background: "#e7fce3", color: WA.greenDark }
                              : { background: WA.panel, color: "#54656f" }
                          }
                        >
                          {c.assignedTo === user?.uid ? (isAr ? "أنت" : "You") : (c.assignedName || "").split(/\s+/)[0]}
                        </span>
                      )}
                      {/* The bot is held by a person here — the same rule the bot answers by. */}
                      {botOff && (
                        <span
                          className={`${c.assignedTo || (c.tags && c.tags.length > 0) ? "" : "ms-auto"} shrink-0 text-[10px] font-black px-1.5 py-0.5 rounded-full whitespace-nowrap`}
                          style={{ background: WA.panel, color: "#54656f" }}
                        >
                          {isAr ? "البوت مقفول" : "Bot off"}
                        </span>
                      )}
                      {c.needsHuman && !unread && (
                        <span
                          className={`${c.assignedTo || (c.tags && c.tags.length > 0) || botOff ? "" : "ms-auto"} shrink-0 text-[10px] font-black px-1.5 py-0.5 rounded-full`}
                          style={{ background: "#fff4dc", color: "#9a5b00" }}
                        >
                          {isAr ? "محتاج رد" : "Needs reply"}
                        </span>
                      )}
                      {unread && (
                        <span
                          className={`bg-accent dark:bg-accent ${c.assignedTo || (c.tags && c.tags.length > 0) || botOff ? "" : "ms-auto"} shrink-0 min-w-[20px] h-5 px-1.5 rounded-full text-ink text-[11px] font-black flex items-center justify-center`}
                        >
                          {c.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
          {/* Older chats: loads by itself near the bottom; the button is for a short list. */}
          {!loading && filter === "all" && !search.trim() && !recentEnd && (
            <button
              onClick={loadMore}
              disabled={moreLoading}
              className="w-full py-3 flex items-center justify-center gap-2 text-[13px] font-bold"
              style={{ color: WA.greenDark }}
            >
              {moreLoading ? <Loader2 size={16} className="animate-spin" /> : isAr ? "محادثات أقدم" : "Older chats"}
            </button>
          )}
        </div>
      </aside>

      {/* The thread. */}
      <section className={`min-h-0 min-w-0 flex-col ${selected ? "flex" : "hidden md:flex"}`}>
        {selected ? (
          <Thread
            key={selected.id}
            chat={selected}
            onBack={back}
            isAr={isAr}
            showToast={showToast}
            infoOpen={infoOpen}
            claimMs={claimMs}
            onToggleInfo={() => setInfoOpen((v) => !v)}
          />
        ) : (
          <div
            className="flex-1 flex items-center justify-center p-8 text-center border-b-[6px] bg-surface-subtle dark:bg-slate-900 border-accent"
          >
            <div>
              <MessageSquareText size={56} strokeWidth={1.2} className="mx-auto" style={{ color: "#8696a0" }} />
              <h3 className="text-[28px] font-light mt-4 text-ink dark:text-slate-200">
                {isAr ? "واتساب العيادة" : "Clinic WhatsApp"}
              </h3>
              <p className="text-sm mt-2 max-w-sm text-ink-muted dark:text-slate-400">
                {isAr
                  ? "اختار محادثة من القائمة عشان تقراها وترد عليها من هنا."
                  : "Pick a conversation from the list to read it and reply from here."}
              </p>
            </div>
          </div>
        )}
      </section>

      {/* The patient and the desk's notes, beside the thread. Wide screens only; on a phone the
          same panel would have to cover the conversation it is about. */}
      {selected && infoOpen && (
        <div className="hidden lg:flex min-h-0 flex-col">
          <ChatInfoPanel chat={selected} isAr={isAr} onClose={() => setInfoOpen(false)} />
        </div>
      )}
    </div>
  );
}

function Thread({
  chat,
  onBack,
  isAr,
  showToast,
  infoOpen,
  onToggleInfo,
  claimMs,
}: {
  chat: ChatRow;
  onBack: () => void;
  isAr: boolean;
  showToast: (msg: string, kind: "success" | "error") => void;
  infoOpen: boolean;
  onToggleInfo: () => void;
  claimMs: number;
}) {
  const { user } = useAuth();
  const [lines, setLines] = useState<ThreadLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [templateSentAt, setTemplateSentAt] = useState(0);
  const [pending, setPending] = useState<PendingFile | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  const [matchIdx, setMatchIdx] = useState(0);
  /** Messages older than the live window, fetched on demand and kept in front of it. */
  const [older, setOlder] = useState<ThreadLine[]>([]);
  const [olderLoading, setOlderLoading] = useState(false);
  const [olderDone, setOlderDone] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [assigning, setAssigning] = useState(false);
  /** Staff verdicts on the bot's answers in this thread, by message id. */
  const [feedback, setFeedback] = useState<Record<string, "up" | "down">>({});
  const [savingCase, setSavingCase] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // A picked file's preview URL is a blob the browser holds; release it when it is replaced.
  useEffect(() => {
    return () => {
      if (pending?.previewUrl) URL.revokeObjectURL(pending.previewUrl);
    };
  }, [pending]);

  useEffect(() => {
    if (!user) return;
    // Newest 200, then reversed: the recent end of a long thread is what a person opens it for.
    const q = query(getClinicCollection(`whatsapp_conversations/${chat.id}/messages`), orderBy("at", "desc"), limit(200));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setLines(snap.docs.map((d) => ({ id: d.id, ...d.data() } as ThreadLine)).reverse());
        setLoading(false);
      },
      (e) => {
        console.error("Thread failed:", e);
        setLoading(false);
      }
    );
    return () => unsub();
  }, [user, chat.id]);

  // Opening the thread reads it. Cleared on the parent so the list badge goes with it.
  useEffect(() => {
    if ((chat.unreadCount || 0) > 0) {
      updateDoc(getClinicDoc("whatsapp_conversations", chat.id), { unreadCount: 0, lastReadAtMs: Date.now() }).catch(() => {});
    }
  }, [chat.id, chat.unreadCount]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [lines.length]);

  /**
   * Earlier messages, 200 at a time, kept in front of the live window.
   *
   * The scroll position is held where it was: prepending content would otherwise jump the view
   * to the top of what just loaded, and the person was reading the bottom of it.
   */
  const loadOlder = async () => {
    const oldest = older[0] ?? lines[0];
    if (!oldest || olderLoading || olderDone) return;
    setOlderLoading(true);
    const el = scrollRef.current;
    const before = el ? el.scrollHeight - el.scrollTop : 0;
    try {
      const snap = await getDocs(
        query(
          getClinicCollection(`whatsapp_conversations/${chat.id}/messages`),
          orderBy("at", "desc"),
          startAfter(oldest.at),
          limit(200)
        )
      );
      const more = snap.docs.map((d) => ({ id: d.id, ...d.data() } as ThreadLine)).reverse();
      if (more.length < 200) setOlderDone(true);
      setOlder((prev) => [...more, ...prev]);
      requestAnimationFrame(() => {
        if (el) el.scrollTop = el.scrollHeight - before;
      });
    } catch (e) {
      console.error("Older messages failed:", e);
    } finally {
      setOlderLoading(false);
    }
  };

  const allLines = useMemo(() => [...older, ...lines], [older, lines]);

  useEffect(() => {
    if (!user) return;
    const unsub = onSnapshot(
      query(getClinicCollection("bot_feedback"), where("chatKey", "==", chat.id)),
      (snap) => {
        const next: Record<string, "up" | "down"> = {};
        for (const d of snap.docs) {
          const x = d.data();
          if (typeof x.messageId === "string") next[x.messageId] = x.verdict === "down" ? "down" : "up";
        }
        setFeedback(next);
      },
      () => {}
    );
    return unsub;
  }, [user, chat.id]);

  /*
   * A thumb on a bot bubble. The verdict goes to `bot_feedback` with the patient's question
   * beside it, so the Bot tab can show "asked X, bot said Y, staff said wrong" without opening
   * the thread. Tapping the same thumb again withdraws it. Nothing here feeds the model: these
   * are for the person deciding which fact, keyword or coaching line to add next.
   */
  const rate = async (line: ThreadLine, verdict: "up" | "down", reason?: string) => {
    const ref = doc(getClinicCollection("bot_feedback"), `${chat.id}_${line.id}`.replace(/[^A-Za-z0-9_-]/g, ""));
    try {
      if (feedback[line.id] === verdict && !reason) {
        await deleteDoc(ref);
        return;
      }
      const idx = allLines.findIndex((l) => l.id === line.id);
      const asked = [...allLines.slice(0, Math.max(0, idx))].reverse().find((l) => l.direction === "in");
      await setDoc(ref, {
        chatKey: chat.id,
        messageId: line.id,
        verdict,
        reason: reason || null,
        text: line.text.slice(0, 600),
        kind: line.kind || null,
        question: asked ? asked.text.slice(0, 400) : null,
        uid: user?.uid || null,
        name: user?.name || user?.email || null,
        atMs: Date.now(),
      });
    } catch {
      showToast(isAr ? "حصل خطأ" : "Could not save", "error");
    }
  };

  /** The thread, minus the person, into the battery's eval set. */
  const saveTestCase = async () => {
    const turns = turnsFromLines(allLines, chat.patientName);
    if (!turns.length) {
      showToast(isAr ? "مفيش رسايل من المريض تتحفظ" : "No patient messages to save", "error");
      return;
    }
    setSavingCase(true);
    try {
      const last = allLines[allLines.length - 1];
      await setDoc(doc(getClinicCollection("bot_test_cases"), testCaseId(chat.id, last?.id || String(Date.now()))), {
        turns,
        clinical: false,
        note: "",
        sourceChat: chat.id,
        savedBy: user?.uid || null,
        savedName: user?.name || user?.email || null,
        atMs: Date.now(),
      });
      showToast(isAr ? `اتحفظت كحالة اختبار (${turns.length} دور)` : `Saved as a test case (${turns.length} turns)`, "success");
      setMenuOpen(false);
    } catch {
      showToast(isAr ? "حصل خطأ" : "Could not save", "error");
    } finally {
      setSavingCase(false);
    }
  };

  // Search: every line whose words contain the query, newest last, with one of them current.
  const matches = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    if (!q) return [] as string[];
    return allLines.filter((l) => `${l.text} ${l.transcript || ""}`.toLowerCase().includes(q)).map((l) => l.id);
  }, [allLines, searchQ]);
  const currentMatch = matches.length ? matches[Math.min(matchIdx, matches.length - 1)] : "";

  useEffect(() => {
    if (!currentMatch) return;
    document.getElementById(`msg-${currentMatch}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [currentMatch]);

  const stepMatch = (dir: 1 | -1) => {
    if (!matches.length) return;
    setMatchIdx((i) => (i + dir + matches.length) % matches.length);
  };

  /** Archive and mute, on the conversation document. Archived returns by itself when they write. */
  const setFlag = async (patch: Record<string, unknown>) => {
    setMenuOpen(false);
    if (chat.isDraft) return;
    try {
      await updateDoc(getClinicDoc("whatsapp_conversations", chat.id), patch);
    } catch (e) {
      console.error("Chat flag failed:", e);
      showToast(isAr ? "حصل خطأ" : "Could not update", "error");
    }
  };

  const isLid = chat.id.startsWith("lid_");
  // Facebook Messenger / Instagram: the same 24-hour rule, and no template to reopen a closed chat.
  const isSocial = parseSocialAddress(chat.id) !== null;
  // A conversation the clinic opened has no patient message at all, which for the window rule is
  // the same as one older than a day: only a template delivers until they write back.
  const officialChannel = chat.channel === "meta" || chat.isDraft === true || isSocial;
  const windowClosed = chat.isDraft
    ? true
    : !!chat.lastInboundAt && Date.now() - chat.lastInboundAt > REPLY_WINDOW_MS;
  // Meta drops out-of-window text silently; the unofficial gateway does not. Block only where it
  // would silently fail — a disabled box the receptionist can see beats a "sent" that never lands.
  // The gateway delivers to a lid; only the official channel has no address for it.
  const blocked = !chat.isPlayground && ((isLid && officialChannel) || (windowClosed && officialChannel) || chat.optedOut === true);
  // The same rule the server answers by: a staff reply holds the bot for the claim minutes, and a
  // staff QUESTION holds the patient's answer for the desk for 12 hours (lib/bot/staffHold).
  const claimUntil = (chat.humanActiveAtMs || 0) + claimMs;
  const askedAt = chat.isPlayground ? 0 : staffQuestionAt(lines, chat.humanActiveAtMs || 0, Date.now());
  const askHoldUntil = askedAt ? askedAt + STAFF_QUESTION_HOLD_MS : 0;
  const askHold = askHoldUntil > Date.now();
  // A person's pause, by the bot's own rule (lib/bot/botSwitch): a hand-switched Off holds until
  // switched back on; an older pause without the flag lapses after 12 hours, as the bot reads it.
  const pausedNow = botPauseActive(chat, Date.now());
  const humanHold = pausedNow || claimUntil > Date.now() || askHold;
  const handling = !chat.isPlayground && (pausedNow || chat.needsHuman === true || humanHold);

  const post = async (payload: Record<string, unknown>) => {
    const idToken = await auth.currentUser?.getIdToken();
    // A rehearsal goes to the engine directly, in dry-run: same brain, same settings, same
    // credits — and no WhatsApp send at the end of it.
    if (chat.isPlayground) {
      const r = await fetch("/api/admin/bot-playground", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}) },
        body: JSON.stringify({ clinicId: getGlobalClinicId(), ...payload }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d?.ok === false) throw new Error(d?.error || "Failed");
      return;
    }
    const res = await fetch("/api/whatsapp/reply", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}) },
      body: JSON.stringify({
        // The clinic on screen, always. Without it the server falls back to the account's
        // default clinic — which for the platform owner is a deleted one with no gateway, so
        // every reply was "sent" into a queue nobody would ever see.
        clinicId: getGlobalClinicId(),
        phone: chat.phone,
        patientId: chat.patientId || "",
        patientName: chat.patientName || "",
        ...payload,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.ok === false) throw new Error(data?.error || "Send failed");
    // Answering claims the thread, when nobody has it yet: the person who replied is the person
    // handling it, and the row should say so without a second click.
    if (!chat.assignedTo && !chat.isDraft && !chat.isPlayground && user?.uid) {
      updateDoc(getClinicDoc("whatsapp_conversations", chat.id), {
        assignedTo: user.uid,
        assignedName: user.name || "",
        assignedAtMs: Date.now(),
      }).catch(() => {});
    }
    // No gateway on this clinic: the message is waiting in the manual send list, not on a phone.
    if (data?.mode === "queued") {
      showToast(
        isAr
          ? "العيادة دي مش متوصلة بواتساب الرسمي — الرسالة اتحطت في قائمة الإرسال اليدوي."
          : "This clinic has no WhatsApp gateway — the message went to the manual send list.",
        "error"
      );
    }
  };

  const pickFile = (file: File | null | undefined) => {
    if (!file) return;
    const kind = fileKind(file.type || "");
    if (file.size > FILE_LIMITS[kind]) {
      const mb = Math.round(FILE_LIMITS[kind] / 1024 / 1024);
      showToast(isAr ? `الملف أكبر من ${mb} ميجا` : `File is larger than ${mb}MB`, "error");
      return;
    }
    setPending({ file, kind, previewUrl: URL.createObjectURL(file) });
    inputRef.current?.focus();
  };

  /**
   * Claim, release, or take over. Taking a colleague's thread is one click on purpose — the
   * common case is "she went to lunch", and a confirmation would just be in the way.
   */
  const isMine = !!user?.uid && chat.assignedTo === user.uid;
  const toggleAssign = async () => {
    if (!user?.uid || chat.isDraft) return;
    setAssigning(true);
    try {
      await updateDoc(
        getClinicDoc("whatsapp_conversations", chat.id),
        isMine
          ? { assignedTo: null, assignedName: null, assignedAtMs: Date.now() }
          : { assignedTo: user.uid, assignedName: user.name || "", assignedAtMs: Date.now() }
      );
    } catch (e) {
      console.error("Assign failed:", e);
      showToast(isAr ? "حصل خطأ" : "Could not update", "error");
    } finally {
      setAssigning(false);
    }
  };

  const insertQuickReply = (snippet: string) => {
    setText((t) => (t.trim() ? `${t.replace(/\s+$/, "")}\n${snippet}` : snippet));
    setQuickOpen(false);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
    });
  };

  const send = async () => {
    const body = text.trim();
    // The rehearsal has no phone — it has nowhere to send to, which is the point of it.
    if ((!body && !pending) || (!chat.phone && !chat.isPlayground) || sending) return;
    setSending(true);
    try {
      if (pending) {
        /*
         * The file goes to the clinic's own Storage folder first, from the browser, then the
         * server hands Meta the download URL. Uploading through the server would mean streaming
         * the bytes twice; this way they travel once, and the same URL is what the bubble shows.
         */
        const safeName = pending.file.name.replace(/[^\w.\-؀-ۿ]+/g, "_").slice(0, 80) || "file";
        const path = `clinics/${getGlobalClinicId()}/whatsapp_media/outbound/${Date.now()}_${safeName}`;
        const target = storageRef(storage, path);
        await uploadBytes(target, pending.file, { contentType: pending.file.type || "application/octet-stream" });
        const url = await getDownloadURL(target);
        await post({
          text: body,
          media: { url, mime: pending.file.type || "application/octet-stream", kind: pending.kind, filename: pending.file.name },
        });
        setPending(null);
      } else {
        await post({ text: body });
      }
      setText("");
      inputRef.current?.focus();
    } catch (e) {
      console.error("Reply failed:", e);
      const msg = e instanceof Error ? e.message : "";
      showToast(isAr ? `الرسالة متبعتتش${msg ? ` — ${msg}` : ""}` : `Message was not sent${msg ? ` — ${msg}` : ""}`, "error");
    } finally {
      setSending(false);
    }
  };

  /** The one message Meta delivers after the window closes: "we have an answer, write to us". */
  const sendTemplate = async () => {
    if (!chat.phone || sending) return;
    setSending(true);
    try {
      await post({ template: "followup" });
      setTemplateSentAt(Date.now());
      showToast(isAr ? "اتبعت قالب المتابعة ✓" : "Follow-up sent ✓", "success");
    } catch (e) {
      console.error("Template failed:", e);
      showToast(isAr ? "القالب متبعتش" : "Follow-up was not sent", "error");
    } finally {
      setSending(false);
    }
  };

  /**
   * The bot switch. Taking over pauses it with no clock; handing back clears every hold at once —
   * the pause, an open handoff, and the hour a reply claims — so "the bot is answering again"
   * means exactly that.
   */
  /**
   * One button for every reason the bot is quiet: an explicit pause, an open hand-off, the
   * minutes a staff reply claims, or a staff question waiting for its answer. "Hand back" clears
   * them all (zeroing humanActiveAtMs ends the question hold too) — a receptionist who answered
   * once and now wants the bot to carry on should not have to know which of them is in force.
   */
  const botQuiet = pausedNow || humanHold || chat.needsHuman === true;
  // Through the server (/api/whatsapp/bot-switch), so the Desk app and this screen write the same
  // fields. On is the route's "Hand back" — every hold cleared; Off is a hand-switched pause that
  // stays until someone switches it back on.
  const toggleBot = async () => {
    setToggling(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const res = await fetch("/api/whatsapp/bot-switch", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}) },
        // The clinic on screen, always — never the account's default clinic.
        body: JSON.stringify({ clinicId: getGlobalClinicId(), conversationId: chat.id, on: botQuiet }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.ok === false) {
        showToast(isAr ? "حصل خطأ" : "Could not update", "error");
      }
    } catch (e) {
      console.error("Bot toggle failed:", e);
      showToast(isAr ? "حصل خطأ" : "Could not update", "error");
    } finally {
      setToggling(false);
    }
  };

  // Day separators, like the phone draws them.
  const grouped = useMemo(() => {
    const out: Array<{ day: string; key: string; lines: ThreadLine[] }> = [];
    for (const l of allLines) {
      const key = new Date(l.at).toDateString();
      const last = out[out.length - 1];
      if (last && last.key === key) last.lines.push(l);
      else out.push({ day: dayLabel(l.at, isAr), key, lines: [l] });
    }
    return out;
  }, [allLines, isAr]);

  const title = chat.patientName || chatAddressLabel(chat, isAr);

  return (
    <>
      <header className="px-3 py-2 flex items-center gap-2 sm:gap-3 min-w-0 border-b border-line bg-surface-subtle dark:bg-slate-900">
        <button onClick={onBack} className="md:hidden p-1.5 rounded-lg hover:bg-black/5 text-ink-muted dark:text-slate-400">
          <ArrowLeft size={18} className="rtl:rotate-180" />
        </button>
        <span
          className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-sm font-black text-white"
          style={{ background: chat.isPlayground ? "#7c5cff" : avatarTone(chat.id) }}
        >
          {chat.isPlayground ? <FlaskConical size={18} /> : initials(chat.patientName || "") || <UserRound size={18} />}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-bold text-[15px] truncate leading-tight text-ink dark:text-slate-100 flex items-center gap-1.5">
            <span className="truncate">{chat.isPlayground ? (isAr ? "جرّب البوت" : "Test the bot") : title}</span>
            <ChannelMark id={chat.id} size="md" />
          </h3>
          <p className="text-[12px] truncate leading-tight mt-0.5 text-ink-muted dark:text-slate-400" dir={chat.isPlayground ? "auto" : "ltr"}>
            {chat.isPlayground
              ? isAr
                ? "بروفة خاصة بيك — مفيش حاجة بتتبعت على واتساب"
                : "Your private rehearsal — nothing here goes to WhatsApp"
              : chat.patientName ? chatAddressLabel(chat, isAr) : isAr ? "رقم غير مسجل كمريض" : "Not a registered patient"}
            {chat.isPlayground
              ? ""
              : chat.isDraft
              ? ` · ${isAr ? "محادثة جديدة" : "new conversation"}`
              : pausedNow
              ? ` · ${isAr ? "البوت واقف" : "bot paused"}`
              : chat.needsHuman
                ? ` · ${isAr ? "مستني رد" : "waiting for a reply"}`
                : humanHold
                  ? ` · ${
                      isAr ? "البوت ساكت لحد" : "bot quiet until"
                    } ${new Date(Math.max(claimUntil, askHoldUntil)).toLocaleTimeString(isAr ? "ar-EG" : "en-GB", { hour: "2-digit", minute: "2-digit" })}`
                  : ""}
          </p>
        </div>
        <button
          onClick={() => {
            setSearchOpen((v) => !v);
            setSearchQ("");
            setMatchIdx(0);
          }}
          title={isAr ? "ابحث في المحادثة" : "Search in this chat"}
          className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-black/5 transition-colors"
          style={{ color: searchOpen ? WA.green : "#54656f" }}
        >
          <Search size={18} />
        </button>
        {!chat.isPlayground && (
          <button
            onClick={onToggleInfo}
            title={isAr ? "بيانات المريض والملاحظات" : "Patient info and notes"}
            className="hidden lg:flex w-9 h-9 rounded-full items-center justify-center hover:bg-black/5 transition-colors"
            style={{ color: infoOpen ? WA.green : "#54656f" }}
          >
            <Info size={18} />
          </button>
        )}
        {!chat.isDraft && !chat.isPlayground && (
          <button
            onClick={() => void toggleAssign()}
            disabled={assigning}
            title={
              isMine
                ? isAr ? "المحادثة دي معاك — اضغط عشان تسيبها" : "This chat is yours — click to release it"
                : chat.assignedTo
                  ? isAr ? `مع ${chat.assignedName || "زميل"} — اضغط عشان تاخدها` : `With ${chat.assignedName || "a colleague"} — click to take it`
                  : isAr ? "خد المحادثة دي" : "Claim this chat"
            }
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-bold hover:bg-black/5 disabled:opacity-50 max-w-[160px]"
            style={{ color: isMine ? WA.greenDark : "#54656f" }}
          >
            {assigning ? <Loader2 size={15} className="animate-spin" /> : isMine ? <UserCheck size={15} /> : <UserPlus size={15} />}
            <span className="truncate">
              {isMine
                ? isAr ? "معاك" : "Mine"
                : chat.assignedTo
                  ? (chat.assignedName || "").split(/\s+/)[0] || (isAr ? "زميل" : "Colleague")
                  : isAr ? "خدها" : "Claim"}
            </span>
          </button>
        )}
        {chat.patientId && (
          <Link
            href={`/patients/${chat.patientId}`}
            className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-bold hover:bg-black/5 text-ink-muted dark:text-slate-400"
          >
            <UserRound size={15} />
            {isAr ? "الملف" : "Patient"}
          </Link>
        )}
        {chat.isPlayground ? (
          <button
            onClick={() => {
              setMenuOpen(false);
              void post({ reset: true }).then(() => showToast(isAr ? "البروفة اتمسحت" : "Rehearsal cleared", "success")).catch(() => showToast(isAr ? "حصل خطأ" : "Could not reset", "error"));
            }}
            title={isAr ? "امسح البروفة وابدأ من الأول" : "Clear the rehearsal and start over"}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-black transition-colors bg-[#efeaff] text-[#5b3fd6] dark:bg-[#5b3fd6]/20 dark:text-[#a78bfa]"
          >
            <RotateCcw size={14} />
            {isAr ? "ابدأ من الأول" : "Start over"}
          </button>
        ) : (
        <button
          onClick={() => void toggleBot()}
          disabled={toggling}
          title={
            botQuiet
              ? isAr
                ? "البوت ساكت في المحادثة دي — اضغط عشان يرجع يرد"
                : "The bot is quiet on this chat — click to let it answer again"
              : isAr
                ? "اضغط عشان توقف البوت وترد بنفسك"
                : "Click to pause the bot and answer yourself"
          }
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-black transition-all disabled:opacity-50 ${botQuiet ? "bg-[#fff4dc] text-[#9a5b00] dark:bg-[#9a5b00]/20 dark:text-[#fcd34d]" : "bg-accent text-ink shadow-sm"}`}
        >
          {toggling ? <Loader2 size={14} className="animate-spin" /> : botQuiet ? <Bot size={14} /> : <Hand size={14} />}
          {botQuiet ? (isAr ? "رجّع البوت" : "Hand back to bot") : isAr ? "أنا هرد" : "Take over"}
        </button>
        )}
        {!chat.isDraft && !chat.isPlayground && (
          <div className="relative">
            <button
              onClick={() => setMenuOpen((v) => !v)}
              title={isAr ? "المزيد" : "More"}
              className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-black/5 transition-colors"
              style={{ color: menuOpen ? WA.green : "#54656f" }}
            >
              <MoreVertical size={18} />
            </button>
            {menuOpen && (
              <div className="absolute top-full end-0 mt-1 w-56 rounded-xl bg-surface dark:bg-slate-900 shadow-lg border border-black/5 py-1 z-30">
                <button
                  onClick={() => void setFlag({ muted: !chat.muted })}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-[13px] font-semibold text-start hover:bg-surface-subtle dark:hover:bg-slate-800/50 text-ink dark:text-slate-100"
                >
                  {chat.muted ? <Bell size={16} /> : <BellOff size={16} />}
                  {chat.muted ? (isAr ? "شغّل التنبيهات" : "Unmute") : isAr ? "كتم التنبيهات" : "Mute"}
                </button>
                <button
                  onClick={() => void setFlag({ archived: !chat.archived })}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-[13px] font-semibold text-start hover:bg-surface-subtle dark:hover:bg-slate-800/50 text-ink dark:text-slate-100"
                >
                  {chat.archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
                  {chat.archived ? (isAr ? "رجّع من الأرشيف" : "Unarchive") : isAr ? "أرشفة" : "Archive"}
                </button>
                <p className="px-4 pb-2 pt-1 text-[11px] text-ink-muted dark:text-slate-400">
                  {isAr
                    ? "الأرشفة بتخفي المحادثة لحد ما المريض يبعت تاني. الكتم بيوقف الصوت والإشعار بس."
                    : "Archive hides the chat until the patient writes again. Mute only stops the chime and notification."}
                </p>
                <button
                  onClick={() => void saveTestCase()}
                  disabled={savingCase}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-[13px] font-semibold text-start hover:bg-surface-subtle dark:hover:bg-slate-800/50 text-ink dark:text-slate-100 border-t border-black/5 disabled:opacity-50"
                >
                  {savingCase ? <Loader2 size={16} className="animate-spin" /> : <FlaskConical size={16} />}
                  {isAr ? "احفظها كحالة اختبار" : "Save as test case"}
                </button>
                <p className="px-4 pb-2 pt-1 text-[11px] text-ink-muted dark:text-slate-400">
                  {isAr
                    ? "المحادثة دي، من غير اسم المريض ورقمه، بتتضاف لاختبارات البوت عشان أي تعديل جاي يتجرب عليها."
                    : "This conversation, with the patient's name and number removed, joins the bot's test set so every future change is tried against it."}
                </p>
              </div>
            )}
          </div>
        )}
      </header>

      {/* Search inside the conversation: type, see the count, step through the hits. */}
      {searchOpen && (
        <div className="px-3 py-2 flex items-center gap-2 border-b border-line dark:border-slate-800 bg-surface dark:bg-slate-900/90 backdrop-blur-md">
          <Search size={15} className="shrink-0 text-ink-muted dark:text-slate-400" />
          <input
            autoFocus
            value={searchQ}
            onChange={(e) => {
              setSearchQ(e.target.value);
              setMatchIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") stepMatch(e.shiftKey ? -1 : 1);
              if (e.key === "Escape") {
                setSearchOpen(false);
                setSearchQ("");
              }
            }}
            placeholder={isAr ? "ابحث في الرسايل" : "Search messages"}
            className="flex-1 min-w-0 border-0 bg-transparent text-[14px] focus:outline-none text-ink dark:text-slate-100"
            dir="auto"
          />
          <span className="text-[12px] font-bold shrink-0 tabular-nums text-ink-muted dark:text-slate-400">
            {searchQ.trim() ? (matches.length ? `${Math.min(matchIdx, matches.length - 1) + 1} / ${matches.length}` : isAr ? "مفيش" : "0") : ""}
          </span>
          <button onClick={() => stepMatch(-1)} disabled={!matches.length} className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-black/5 disabled:opacity-30 text-ink-muted dark:text-slate-400">
            <ChevronUp size={16} />
          </button>
          <button onClick={() => stepMatch(1)} disabled={!matches.length} className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-black/5 disabled:opacity-30 text-ink-muted dark:text-slate-400">
            <ChevronDown size={16} />
          </button>
          {!olderDone && lines.length >= 200 && (
            <button
              onClick={() => void loadOlder()}
              disabled={olderLoading}
              className="text-[11px] font-bold px-2 py-1 rounded-lg hover:bg-black/5 shrink-0 text-accent-strong dark:text-accent"
            >
              {olderLoading ? <Loader2 size={13} className="animate-spin" /> : isAr ? "دوّر في الأقدم" : "Search older"}
            </button>
          )}
        </div>
      )}

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-4 sm:px-8 py-3"
        style={{ background: WA.wallpaper, backgroundImage: WALLPAPER_PATTERN }}
      >
        {/* The live window holds the newest 200; anything before that is a click away. */}
        {!loading && lines.length >= 200 && !olderDone && (
          <div className="flex justify-center mb-2">
            <button
              onClick={() => void loadOlder()}
              disabled={olderLoading}
              className="text-[12px] font-bold px-3 py-1.5 rounded-lg shadow-sm bg-surface dark:bg-slate-900 hover:bg-surface-subtle dark:hover:bg-slate-800/50 disabled:opacity-60 flex items-center gap-1.5 text-accent-strong dark:text-accent"
            >
              {olderLoading ? <Loader2 size={13} className="animate-spin" /> : <ChevronUp size={13} />}
              {isAr ? "الرسايل الأقدم" : "Earlier messages"}
            </button>
          </div>
        )}
        {/* One pill of status at the top, only when it says something. */}
        {(handling || chat.optedOut) && (
          <div className="flex justify-center mb-3">
            <span
              className="text-[12px] font-semibold px-3 py-1.5 rounded-lg shadow-sm text-center max-w-md"
              style={chat.optedOut ? { background: "#fde8e8", color: "#9b1c1c" } : { background: "#fdf3d0", color: "#7a4d00" }}
            >
              {chat.optedOut
                ? isAr
                  ? "المريض طلب إيقاف الرسايل. متبعتش من هنا."
                  : "This patient asked to stop receiving messages. Do not write from here."
                : pausedNow
                  ? isAr
                    ? "🤖 البوت واقف — أنت اللي بترد على المريض ده."
                    : "🤖 Bot paused — you are the one answering this patient."
                  : chat.needsHuman
                    ? isAr
                      ? "البوت سلّم المحادثة لحد من الفريق ومستني رد."
                      : "The bot handed this chat to a person and is waiting."
                    : askHold
                      ? isAr
                        ? "حد من الفريق سأل المريض سؤال — رده هيوصلكم انتو، والبوت ساكت."
                        : "A team member asked this patient something — the answer comes to you, and the bot stays quiet."
                      : isAr
                        ? `حد من الفريق رد من شوية — البوت ساكت ${Math.round(claimMs / 60000)} دقيقة.`
                        : `A team member replied recently — the bot stays quiet for ${Math.round(claimMs / 60000)} minutes.`}
            </span>
          </div>
        )}

        {loading ? (
          <div className="flex justify-center text-ink-muted dark:text-slate-400">
            <Loader2 size={18} className="animate-spin" />
          </div>
        ) : lines.length === 0 ? (
          <div className="flex justify-center py-8">
            <span className="text-[12px] font-semibold px-3 py-1.5 rounded-lg shadow-sm bg-surface dark:bg-slate-900 text-ink-muted dark:text-slate-400">
              {chat.isPlayground
                ? isAr
                  ? "🧪 اكتب زي ما المريض بيكتب — سلام، سؤال عن سعر، طلب حجز — وشوف البوت هيرد إزاي. مفيش حاجة هنا بتتبعت لحد."
                  : "🧪 Write the way a patient would — a greeting, a price question, a booking — and see how the bot answers. Nothing here is sent to anyone."
                : isAr
                  ? "المحادثة دي أقدم من سجل الشات. الرسايل الجديدة هتظهر هنا."
                  : "This conversation predates the chat log. New messages will appear here."}
            </span>
          </div>
        ) : (
          grouped.map((g) => (
            <div key={g.key}>
              <div className="flex justify-center my-3">
                <span className="text-[12px] font-semibold px-3 py-1 rounded-lg shadow-sm bg-surface dark:bg-slate-900 text-ink-muted dark:text-slate-400">
                  {g.day}
                </span>
              </div>
              <div className="space-y-1">
                {g.lines.map((l) => (
                  <Bubble
                    key={l.id}
                    line={l}
                    isAr={isAr}
                    hit={matches.includes(l.id)}
                    current={l.id === currentMatch}
                    feedback={feedback[l.id]}
                    onRate={(v, r) => void rate(l, v, r)}
                  />
                ))}
              </div>
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      <footer className="relative px-3 py-2.5 bg-surface-subtle dark:bg-slate-900">
        {blocked ? (
          <p className="text-[12px] font-semibold px-1 py-1.5 flex items-center gap-1.5 text-ink-muted dark:text-slate-400">
            <AlertTriangle size={13} className="shrink-0" style={{ color: "#f0a02a" }} />
            {isLid
              ? isAr
                ? "واتساب مخفي رقم المرسل ده — مينفعش نرد عليه من هنا."
                : "WhatsApp hides this sender's number — it cannot be answered from here."
              : chat.optedOut
                ? isAr
                  ? "المريض طلب إيقاف الرسايل."
                  : "The patient opted out of messages."
                : chat.isDraft
                  ? isAr
                    ? "المريض ده لسه مبعتش حاجة — ابدأ برسالة المتابعة اللي تحت، ولما يرد تقدر تكتب له عادي."
                    : "This patient hasn't written yet — start with the follow-up below; once they reply you can write freely."
                  : isSocial
                    ? isAr
                      ? "عدى أكتر من ٢٤ ساعة على آخر رسالة — فيسبوك وإنستجرام مش بيسمحوا نرد. لما يبعت تاني تقدر ترد عادي."
                      : "Over 24h since their last message — Facebook and Instagram do not allow a reply. When they write again you can answer."
                    : isAr
                    ? "عدى أكتر من ٢٤ ساعة على آخر رسالة من المريض — واتساب مش هيوصّل رد حر."
                    : "Over 24h since the patient's last message — WhatsApp will not deliver a free reply."}
          </p>
        ) : (
          <div className="flex items-end gap-2">
            {/* What is about to go with the message, with a way to drop it. */}
            {pending && (
              <div className="absolute bottom-full start-3 end-3 mb-1 rounded-xl bg-surface dark:bg-slate-900 shadow-md p-2 flex items-center gap-3">
                {pending.kind === "image" ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img src={pending.previewUrl} alt="" className="h-16 w-16 rounded-lg object-cover" />
                ) : (
                  <span className="h-12 w-12 rounded-lg flex items-center justify-center bg-surface-subtle dark:bg-slate-800 text-ink-muted dark:text-slate-400">
                    <FileText size={22} />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-bold truncate text-ink dark:text-slate-100" dir="auto">
                    {pending.file.name}
                  </p>
                  <p className="text-[11px] text-ink-muted dark:text-slate-400">
                    {(pending.file.size / 1024 / 1024).toFixed(1)} MB ·{" "}
                    {isAr ? "اكتب تعليق تحت لو حابب" : "Add a caption below if you like"}
                  </p>
                </div>
                <button
                  onClick={() => setPending(null)}
                  className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-black/5 text-ink-muted dark:text-slate-400"
                  aria-label={isAr ? "إلغاء الملف" : "Remove file"}
                >
                  <X size={16} />
                </button>
              </div>
            )}
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              accept="image/*,video/mp4,audio/*,application/pdf,.doc,.docx,.xls,.xlsx"
              onChange={(e) => {
                pickFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            {quickOpen && (
              <QuickReplies
                isAr={isAr}
                patientName={chat.patientName}
                onInsert={insertQuickReply}
                onClose={() => setQuickOpen(false)}
              />
            )}
            <button
              onClick={() => setQuickOpen((v) => !v)}
              disabled={sending}
              title={isAr ? "ردود جاهزة" : "Quick replies"}
              className="h-[42px] w-[42px] rounded-full flex items-center justify-center hover:bg-black/5 transition-colors shrink-0 disabled:opacity-40"
              style={{ color: quickOpen ? WA.green : "#54656f" }}
            >
              <Zap size={20} />
            </button>
            {!chat.isPlayground && (
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={sending}
              title={isAr ? "إرفاق صورة أو ملف" : "Attach a photo or file"}
              className="h-[42px] w-[42px] rounded-full flex items-center justify-center hover:bg-black/5 transition-colors shrink-0 disabled:opacity-40"
              style={{ color: pending ? WA.green : "#54656f" }}
            >
              <Paperclip size={20} />
            </button>
            )}
            <textarea
              ref={inputRef}
              rows={1}
              dir="auto"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                // Grow with the text, up to a few lines, the way the phone's box does.
                const el = e.target;
                el.style.height = "auto";
                el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
                // "/" in an empty box opens the ready answers, as it does in most chat tools.
                if (e.key === "/" && !text.trim()) {
                  e.preventDefault();
                  setQuickOpen(true);
                }
                if (e.key === "Escape" && quickOpen) setQuickOpen(false);
              }}
              placeholder={pending ? (isAr ? "تعليق (اختياري)" : "Caption (optional)") : isAr ? "اكتب رسالة" : "Type a message"}
              className="flex-1 rounded-2xl border-0 bg-surface dark:bg-slate-800 px-4 py-2.5 text-[15px] focus:outline-none focus:ring-2 focus:ring-accent/50 resize-none leading-snug shadow-sm text-ink dark:text-slate-100 placeholder-ink-faint dark:placeholder-slate-500 transition-all"
              style={{ color: WA.text, minHeight: 42 }}
            />
            <button
              onClick={() => void send()}
              disabled={sending || (!text.trim() && !pending)}
              className="h-[42px] w-[42px] rounded-full flex items-center justify-center text-ink transition-colors disabled:opacity-40 shrink-0 bg-accent dark:bg-accent"
              aria-label={isAr ? "ابعت" : "Send"}
            >
              {sending ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} className="rtl:-scale-x-100" />}
            </button>
          </div>
        )}

        {/* The window is shut but the number is reachable: offer the template that re-opens it. */}
        {windowClosed && officialChannel && !isLid && !isSocial && !chat.optedOut && (
          <div className="mt-2 rounded-xl bg-surface dark:bg-slate-900 p-3 shadow-sm">
            <p className="text-[12px] font-bold text-ink dark:text-slate-100">
              {isAr
                ? "ابعت رسالة متابعة معتمدة من واتساب. لما المريض يرد، هتقدر تكتب له عادي لمدة ٢٤ ساعة."
                : "Send a WhatsApp-approved follow-up. When the patient replies, you can write freely for 24 hours."}
            </p>
            <p className="text-[13px] mt-1.5 whitespace-pre-wrap rounded-lg px-3 py-2" style={{ background: WA.outgoing, color: WA.text }} dir="rtl">
              {`مرحباً ${chat.patientName || "عميلنا العزيز"}، معاك [العيادة]. بخصوص رسالتك على واتساب، عندنا رد ليك — ابعتلنا أي رسالة عشان نكمل الكلام معاك.`}
            </p>
            <button
              onClick={() => void sendTemplate()}
              disabled={sending || templateSentAt > 0}
              className="mt-2 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-ink text-[12px] font-black transition-colors disabled:opacity-50 bg-accent dark:bg-accent"
            >
              {sending ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} className="rtl:-scale-x-100" />}
              {templateSentAt ? (isAr ? "اتبعت" : "Sent") : isAr ? "ابعت المتابعة" : "Send follow-up"}
            </button>
          </div>
        )}
      </footer>
    </>
  );
}

/**
 * The bell and the speaker: desktop notifications and the chime, for this browser.
 *
 * Notification permission is the browser's to grant and can only be asked for from a click, so
 * the bell asks when clicked; once granted or refused it becomes a status. The chime is a
 * per-browser preference, kept in localStorage — a front desk and a treatment room want
 * different things.
 */
const URL_RE = /https?:\/\/[^\s<>"']+/g;

/**
 * Plain text with its web links clickable. A location shared from the clinic's phone arrives as
 * words with a maps link, and a receptionist reading the chat here should be able to open it.
 */
function linkify(text: string): ReactNode {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const i = m.index ?? 0;
    const url = m[0].replace(/[.,;:!?)\]]+$/, "");
    if (i > last) parts.push(text.slice(last, i));
    parts.push(
      <a key={i} href={url} target="_blank" rel="noopener noreferrer" className="underline break-all" dir="ltr">
        {url}
      </a>
    );
    last = i + url.length;
  }
  if (last === 0) return text;
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function AlertControls({ isAr, showToast }: { isAr: boolean; showToast: (m: string, k: "success" | "error") => void }) {
  const [sound, setSound] = useState(true);
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">("default");

  // Read after mount, never during render: neither localStorage nor Notification exists on the
  // server, and seeding state from them would make the first client render disagree with the
  // HTML it hydrates.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser-only state, read once after mount
    setSound(chatSoundEnabled());
    setPerm(typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported");
  }, []);

  const toggleSound = () => {
    const next = !sound;
    setSound(next);
    setChatSoundEnabled(next);
    if (next) playChatChime();
  };

  const askPermission = async () => {
    const result = await requestChatNotifications();
    setPerm(result);
    if (result === "granted") showToast(isAr ? "هتوصلك إشعارات لما مريض يبعت ✓" : "You'll be notified when a patient writes ✓", "success");
    else if (result === "denied") showToast(isAr ? "المتصفح رافض الإشعارات — فعّلها من إعدادات الموقع" : "Notifications are blocked — enable them in the site settings", "error");
  };

  return (
    <div className="ms-auto flex items-center gap-1">
      <button
        onClick={toggleSound}
        title={sound ? (isAr ? "كتم صوت التنبيه" : "Mute the chime") : isAr ? "تشغيل صوت التنبيه" : "Turn the chime on"}
        className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-black/5 transition-colors"
        style={{ color: sound ? "#54656f" : "#b0b8be" }}
      >
        {sound ? <Volume2 size={19} /> : <VolumeX size={19} />}
      </button>
      {perm !== "unsupported" && (
        <button
          onClick={() => void askPermission()}
          disabled={perm !== "default"}
          title={
            perm === "granted"
              ? isAr ? "إشعارات سطح المكتب شغالة" : "Desktop notifications are on"
              : perm === "denied"
                ? isAr ? "الإشعارات مقفولة من المتصفح" : "Notifications blocked by the browser"
                : isAr ? "فعّل إشعارات سطح المكتب" : "Enable desktop notifications"
          }
          className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-black/5 transition-colors disabled:cursor-default"
          style={{ color: perm === "granted" ? WA.green : perm === "denied" ? "#b0b8be" : "#e0a02a" }}
        >
          {perm === "denied" ? <BellOff size={19} /> : <Bell size={19} />}
        </button>
      )}
    </div>
  );
}

/**
 * The patient directory, for opening a conversation the patient did not start.
 *
 * Loads the directory once when opened — the same ceiling the Patients page uses — and filters
 * with the same tolerant matcher, so a name typed the way reception types it, or three digits of
 * a phone, finds the person. Patients with no phone are listed but cannot be picked: there is
 * nowhere to send.
 */
function NewChatPicker({
  isAr,
  onPick,
  onClose,
}: {
  isAr: boolean;
  onPick: (p: DirectoryPatient) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [all, setAll] = useState<DirectoryPatient[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadPatients()
      .then((list) => {
        if (cancelled) return;
        const rows = list
          .map((x) => ({ id: x.id, name: String(x.name || "").trim(), phone: String(x.phone || "").trim() }))
          .filter((p) => p.name)
          .sort((a, b) => a.name.localeCompare(b.name, "ar"));
        setAll(rows);
      })
      .catch((e) => {
        console.error("Patient directory failed:", e);
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const results = useMemo(() => {
    if (!all) return [];
    const trimmed = q.trim();
    // Untyped, the list is the whole directory; capped so a 2,000-row clinic does not paint it all.
    const matched = trimmed ? all.filter((p) => patientMatchesSearch(trimmed, p.name, p.phone)) : all;
    return matched.slice(0, 80);
  }, [all, q]);

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-surface dark:bg-slate-900">
      <div className="px-3 py-2 border-b border-line flex items-center gap-2">
        <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-black/5 text-ink-muted dark:text-slate-400">
          <ArrowLeft size={18} className="rtl:rotate-180" />
        </button>
        <div className="relative flex-1">
          <Search size={15} className="absolute top-1/2 -translate-y-1/2 start-3 text-ink-muted dark:text-slate-400" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={isAr ? "اسم المريض أو رقمه" : "Patient name or number"}
            className="w-full rounded-lg border-0 ps-10 pe-3 py-2 text-sm focus:outline-none focus:ring-0 bg-surface-subtle dark:bg-slate-800 text-ink dark:text-slate-100"
          />
        </div>
      </div>
      <div className="flex-1 overflow-y-auto">
        {failed ? (
          <p className="p-6 text-center text-sm font-bold text-ink-muted dark:text-slate-400">
            {isAr ? "مقدرناش نجيب قائمة المرضى" : "Could not load the patient list"}
          </p>
        ) : !all ? (
          <div className="p-6 flex justify-center text-ink-muted dark:text-slate-400">
            <Loader2 size={18} className="animate-spin" />
          </div>
        ) : results.length === 0 ? (
          <p className="p-6 text-center text-sm font-bold text-ink-muted dark:text-slate-400">
            {isAr ? "مفيش مريض بالاسم ده" : "No patient matches"}
          </p>
        ) : (
          results.map((p) => {
            const sendable = p.phone.replace(/\D/g, "").length >= 7;
            return (
              <button
                key={p.id}
                onClick={() => sendable && onPick(p)}
                disabled={!sendable}
                className="w-full text-start px-3 py-2.5 flex items-center gap-3 transition-colors hover:bg-surface-subtle dark:hover:bg-slate-800/50 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <span
                  className="w-11 h-11 rounded-full flex items-center justify-center shrink-0 text-sm font-black text-white"
                  style={{ background: avatarTone(p.id) }}
                >
                  {initials(p.name)}
                </span>
                <div className="min-w-0 flex-1 border-b border-line/70 pb-2.5 -mb-2.5">
                  <p className="text-[15px] font-semibold truncate text-ink dark:text-slate-100">
                    {p.name}
                  </p>
                  <p className="text-[13px] truncate text-ink-muted dark:text-slate-400" dir="ltr">
                    {sendable ? p.phone : isAr ? "مفيش رقم تليفون" : "No phone number"}
                  </p>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

/** The ticks. Real ones — drawn from Meta's status webhooks, not from "the API said ok". */
function Ticks({ status }: { status?: DeliveryStatus }) {
  if (!status) return null;
  if (status === "failed") return <AlertCircle size={14} style={{ color: "#e35d5d" }} />;
  if (status === "sent") return <Check size={15} className="text-ink-muted dark:text-slate-400" />;
  return <CheckCheck size={15} style={{ color: status === "read" ? WA.readTick : WA.muted }} />;
}

/**
 * The file a patient sent, rendered as what it is.
 *
 * Decided by MIME rather than WhatsApp's type: a "document" that is a PDF of a scan and a
 * "document" that is a JPEG should not look the same. Anything unknown becomes a download link —
 * a link that works beats a player that does not.
 */
function MediaView({ line, isAr }: { line: ThreadLine; isAr: boolean }) {
  const url = line.mediaUrl || "";
  const mime = (line.mime || "").split(";")[0].trim().toLowerCase();
  if (mime.startsWith("image/")) {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" className="block mb-1 -mx-1 -mt-0.5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt={mediaLabel("image", isAr)} className="rounded-lg max-h-80 w-auto max-w-full object-contain" loading="lazy" />
      </a>
    );
  }
  if (mime.startsWith("audio/")) {
    return (
      <div className="mb-1">
        <audio controls preload="none" src={url} className="max-w-full h-10 min-w-[240px]" />
        {/* The words, under the recording they came from — one bubble, not two. */}
        {line.transcript && (
          <p className="text-[13px] italic mt-1.5 whitespace-pre-wrap" style={{ color: "#3b4a54" }} dir="auto">
            🎤 {line.transcript}
          </p>
        )}
      </div>
    );
  }
  if (mime.startsWith("video/")) {
    return <video controls preload="metadata" src={url} className="rounded-lg max-h-80 max-w-full mb-1" />;
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 text-[13px] font-bold underline underline-offset-2 mb-1 text-accent-strong dark:text-accent"
    >
      {mediaLabel(line.media || "document", isAr)}
      {mime === "application/pdf" ? " · PDF" : ""}
    </a>
  );
}

/** Why a bot answer was wrong. Short, because a receptionist taps one between two patients. */
const DOWN_REASONS: Array<{ key: string; en: string; ar: string }> = [
  { key: "wrong", en: "Wrong", ar: "غلط" },
  { key: "invented", en: "Made it up", ar: "اخترع" },
  { key: "tone", en: "Tone", ar: "الأسلوب" },
  { key: "should_handoff", en: "Should have handed off", ar: "كان لازم يحوّل" },
  { key: "other", en: "Other", ar: "حاجة تانية" },
];

function Bubble({
  line,
  isAr,
  hit = false,
  current = false,
  feedback,
  onRate,
}: {
  line: ThreadLine;
  isAr: boolean;
  /** Matches the open search: a soft ring. */
  hit?: boolean;
  /** The match the arrows are on: a strong ring, and where the view scrolls to. */
  current?: boolean;
  /** Staff's verdict on this bot answer, if any. */
  feedback?: "up" | "down";
  onRate?: (verdict: "up" | "down", reason?: string) => void;
}) {
  const mine = line.direction === "out";
  const [askReason, setAskReason] = useState(false);
  const ratable = line.author === "bot" && !!onRate;
  const who =
    line.author === "bot"
      ? isAr
        ? "🤖 البوت"
        : "🤖 Bot"
      : line.author === "staff"
        ? line.name || (line.kind === "from_phone" ? (isAr ? "📱 من موبايل العيادة" : "📱 Clinic phone") : isAr ? "الفريق" : "Team")
        : line.author === "system"
          ? kindLabel(line.kind || "", isAr)
          : "";
  const placeholderOnly = !!line.media && /^\[\w+\]$/.test(line.text.trim());
  const failed = line.status === "failed";
  return (
    <div id={`msg-${line.id}`} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div
        className={`relative max-w-[85%] sm:max-w-[70%] rounded-2xl px-3.5 pt-2 pb-1.5 shadow-sm transition-all ${
          mine ? "rounded-be-sm bg-accent-tint dark:bg-[#005c4b] text-ink dark:text-[#e9edef]" : "rounded-bs-sm bg-surface dark:bg-[#202c33] text-ink dark:text-[#e9edef]"
        } ${current ? "ring-2 ring-[#00a884]" : hit ? "ring-2 ring-[#00a884]/35" : ""}`}
        /* styled via classes */
      >
        {who && (
          <p className="text-[11px] font-bold mb-0.5" style={{ color: line.author === "staff" ? WA.greenDark : "#8a6d00" }}>
            {who}
          </p>
        )}
        {line.media && !line.mediaUrl && (
          <p className="text-[13px] font-semibold mb-0.5 text-ink-muted dark:text-slate-400">
            {mediaLabel(line.media, isAr)}
          </p>
        )}
        {line.mediaUrl && <MediaView line={line} isAr={isAr} />}
        {/*
          The time floats at the end of the last line, WhatsApp's own trick: when the line has
          room it sits beside the words, and when it does not it drops beneath them. It was
          pinned to the corner before, and pinned means it sat on top of whatever the last line
          held — Arabic text ends on the other side from where the pin was.
        */}
        {!placeholderOnly ? (
          <p className="text-[14.5px] whitespace-pre-wrap break-words leading-[1.35] flow-root" dir="auto">
            {linkify(line.text)}
            <span className="float-end ms-2 mt-1.5 inline-flex items-center gap-1 text-[11px] leading-none text-ink-muted dark:text-slate-400">
              {bubbleTime(line.at, isAr)}
              {mine && <Ticks status={line.status} />}
            </span>
          </p>
        ) : (
          <div className="flex justify-end items-center gap-1 text-[11px] mt-0.5 text-ink-muted dark:text-slate-400">
            {bubbleTime(line.at, isAr)}
            {mine && <Ticks status={line.status} />}
          </div>
        )}
        {failed && (
          <p className="text-[11px] font-bold mt-1 pt-1 border-t border-black/10" style={{ color: "#c0392b" }}>
            {isAr ? "موصلتش: " : "Not delivered: "}
            {line.errorMessage || (isAr ? "واتساب رفض الرسالة" : "WhatsApp refused the message")}
          </p>
        )}
        {ratable && (
          <div className="flex items-center gap-1 mt-1 pt-1 border-t border-black/5">
            <button
              type="button"
              title={isAr ? "رد كويس" : "Good answer"}
              onClick={() => {
                setAskReason(false);
                onRate!("up");
              }}
              className={`w-6 h-6 rounded-full flex items-center justify-center transition-colors ${feedback === "up" ? "bg-[#1f7a4d] text-white" : "text-ink-muted hover:bg-black/5"}`}
            >
              <ThumbsUp size={12} />
            </button>
            <button
              type="button"
              title={isAr ? "رد غلط" : "Bad answer"}
              onClick={() => {
                if (feedback === "down") {
                  setAskReason(false);
                  onRate!("down");
                } else setAskReason((v) => !v);
              }}
              className={`w-6 h-6 rounded-full flex items-center justify-center transition-colors ${feedback === "down" ? "bg-[#b3261e] text-white" : "text-ink-muted hover:bg-black/5"}`}
            >
              <ThumbsDown size={12} />
            </button>
            {askReason && (
              <div className="flex flex-wrap gap-1 ms-1">
                {DOWN_REASONS.map((r) => (
                  <button
                    key={r.key}
                    type="button"
                    onClick={() => {
                      setAskReason(false);
                      onRate!("down", r.key);
                    }}
                    className="text-[10px] font-bold px-2 py-0.5 rounded-full border border-black/10 hover:bg-black/5 text-ink"
                  >
                    {isAr ? r.ar : r.en}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
