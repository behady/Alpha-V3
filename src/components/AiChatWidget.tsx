"use client";

import { creditPeriodKey, isFreePlan } from "@/lib/freePlan";
import { screenPatientId } from "@/lib/screenPatient";
import React, { Suspense, useState, useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { X, Send, Loader2, Trash2, Zap, GraduationCap, Sparkles, MessageCircle, LifeBuoy, Bug, Lightbulb, Camera, ImagePlus, FileText, PlayCircle } from "lucide-react";
import { useClinic } from "@/context/ClinicContext";
import { useAuth } from "@/context/AuthContext";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import { useTutorial } from "@/context/TutorialContext";
import { hasFeature, getAiCreditLimit } from "@/lib/subscriptions";
import { getClinicDoc } from "@/lib/db-utils";
import { auth } from "@/lib/firebase";
import { currentBranchId, withBranch } from "@/lib/branchScope";
import { handleManualWhatsApp } from "@/lib/whatsappManual";
import { printAssistantDocument } from "@/lib/assistantDocumentPdf";
import { printAssistantReport, type PrintableReport } from "@/lib/sara/printTables";
import { reminderSummary, sendReminders, type ReminderOffer } from "@/lib/sara/sendReminders";
import PendingActionCard, { type PendingAction } from "@/components/appointments/PendingActionCard";
import { installErrorBreadcrumbs, getErrorBreadcrumbs } from "@/lib/errorBreadcrumbs";
import { TUTORIALS } from "@/lib/tutorials";
import { howToCard, howToIntro, howToMenu, howToTopicsFor, type HowToCard, type HowToTopic } from "@/lib/sara/howTo";
import { quickQuestions } from "@/lib/sara/quickQuestions";
import HowToCardView from "@/components/ai/HowToCardView";
import { RECEPTIONIST_NAME } from "@/lib/receptionist";
import AvatarFace from "@/components/appointments/AvatarFace";
import AssistantMarkdown from "@/components/ai/AssistantMarkdown";
import TreatmentDraftCard from "@/components/ai/TreatmentDraftCard";
import TreatmentSummary from "@/components/ai/TreatmentSummary";
import PlanSummary from "@/components/ai/PlanSummary";
import { compactPlan, planSummaryText, type PlanDraft } from "@/lib/sara/planDraft";
import { compactDraft, draftSummaryText, remainingDraft, type TreatmentDraft } from "@/lib/sara/treatmentDraft";
import { historyToSend } from "@/lib/sara/turnOutcome";
import { onSnapshot } from "firebase/firestore";

/**
 * Reports whether a WhatsApp conversation is open (`?chat=` on /chats). Its own component inside
 * a Suspense boundary, because useSearchParams needs one above it to prerender — and this widget
 * sits in the layout, above every page.
 */
function ChatOpenProbe({ onChange }: { onChange: (open: boolean) => void }) {
  const open = !!useSearchParams().get("chat");
  useEffect(() => onChange(open), [open, onChange]);
  return null;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: Date;
  /** Data-URL of an image the user attached to this message — rendered as a thumbnail. */
  image?: string;
  /** The assistant could not answer. Shown, but never sent back as history (and never charged). */
  noAnswer?: boolean;
  /** Written by the app, not Sara ("✅ saved", "cancelled"): shown, never sent back as her words. */
  appNote?: boolean;
  /** Sent back as history instead of `content`: a work summary's whole text, not just its head. */
  historyText?: string;
  /** The full tables behind a ready-made answer, for the "Open PDF" button. */
  pdf?: PrintableReport;
  /** A deeper search the server offered for this question (Owner/Admin only). */
  deepOffer?: { credits: number; question: string };
  /** Reminders the assistant prepared for patients who have not confirmed. Nothing is sent until the tap. */
  remind?: ReminderOffer;
  /** A "how do I…" answer: the lesson film, the steps, the article and the on-screen lesson. */
  howTo?: HowToCard;
  /** "Which company?" under an insurance-approval question: a tap shows that card, with no model. */
  howToChoices?: { id: string; label: string }[];
}

/**
 * A support ticket the assistant has composed but NOT sent. It renders as a card the user reads,
 * and only their Send button reaches /api/support/ticket — where the screenshot and recent error
 * logs are attached, because only this browser has them.
 */
interface TicketDraft {
  kind: "bug" | "feature";
  title: string;
  description: string;
  steps?: string;
  contactNumber: string;
}

type AssistantMode = "normal" | "trainer" | "support";

/**
 * "Cancel the tutorial", as typed at the chat in either language.
 *
 * Matched locally, before any request: cancelling a lesson must be instant and free, not a model
 * round-trip that spends a credit deciding what "خلاص" means. Word-boundary-ish on purpose — the
 * words appear alone or in short phrases ("cancel it", "وقف الشرح"), and a longer sentence that
 * merely contains one ("how do I cancel an appointment?") only matches while a tutorial is
 * actually running, where reading it as "stop the lesson" is the safer of the two readings.
 */
const CANCEL_TUTORIAL_RE = /(cancel|stop|end|quit|إلغاء|الغاء|الغيه|إلغيه|وقف|أوقف|اوقف|خلاص|كفاية)/i;

export default function AiChatWidget() {
  const { clinic, clinicId, isAdmin } = useClinic();
  const { user } = useAuth();
  const { language, isRTL } = useLanguage();
  const { receptionPanelActive } = useUI();
  const { activeTutorial, startTutorial, cancelTutorial } = useTutorial();
  const isAr = language === "ar";
  const router = useRouter();
  const alphaName = isAr ? RECEPTIONIST_NAME.ar : RECEPTIONIST_NAME.en; // "Sara"

  /**
   * Which corner this widget lives in.
   *
   * It normally sits opposite the reading direction (bottom-right in LTR). The reception assistant
   * fills that same corner with its composer, so while that panel is open this moves to the other
   * side — hiding it would take away the clinic-wide assistant on the one screen people use most.
   * The WhatsApp page puts its send button in that corner too, but the other corner is under
   * the rail there — so on that page the launcher stays on its side and lifts above the
   * composer instead.
   */
  const pathname = usePathname();
  const onFarSide = receptionPanelActive ? !isRTL : isRTL;
  const lifted = pathname === "/chats";
  const launcherCornerClass = onFarSide ? "left-5" : "right-5";
  /**
   * A phone with a conversation open: the composer's Send button sits in this exact corner, just
   * above the bottom bar, and no height for the orb clears it without covering the newest
   * messages. So below lg the launcher steps aside until the conversation is closed.
   */
  const [chatOpen, setChatOpen] = useState(false);
  // Also off during the setup wizard on a phone: there the orb sat on the Save button.
  const hideLauncherOnPhone = (lifted && chatOpen) || pathname === "/setup";

  const [isOpen, setIsOpen] = useState(false);
  const [inputMessage, setInputMessage] = useState("");
  const [resolvingAction, setResolvingAction] = useState(false);
  const [sendingReminders, setSendingReminders] = useState(false);

  const [assistantMode, setAssistantMode] = useState<AssistantMode>("normal");
  const [attachScreenshot, setAttachScreenshot] = useState(true);
  const [sendingTicket, setSendingTicket] = useState(false);

  /**
   * Three hats, three conversations.
   *
   * Each mode keeps its own thread and its own staged cards. Switching hats mid-thought must not
   * bleed a support triage into the trainer's lesson chat, and a delete-confirmation staged in
   * normal mode has to still be there when the user comes back to normal mode. Every async
   * handler captures the mode it STARTED in, so a reply that arrives after the user switched
   * hats lands in the thread that asked for it, not the one on screen.
   */
  const [threads, setThreads] = useState<Record<AssistantMode, ChatMessage[]>>({
    normal: [], trainer: [], support: [],
  });
  const [pendingActions, setPendingActions] = useState<Record<AssistantMode, PendingAction | null>>({
    normal: null, trainer: null, support: null,
  });
  /**
   * "Log my work": Sara's summary of the work, or (after تعديل) the card of editable boxes. One per
   * conversation: a correction said in the chat replaces it. Nothing is saved until سجّل / حفظ.
   */
  const [treatmentDrafts, setTreatmentDrafts] = useState<Record<AssistantMode, { id: string; draft: TreatmentDraft; editing: boolean } | null>>({
    normal: null, trainer: null, support: null,
  });
  /** Sara's treatment-plan summary (owner 2026-12-16). One open summary at a time: work OR plan. */
  const [planDrafts, setPlanDrafts] = useState<Record<AssistantMode, { id: string; draft: PlanDraft } | null>>({
    normal: null, trainer: null, support: null,
  });
  const [ticketDrafts, setTicketDrafts] = useState<Record<AssistantMode, TicketDraft | null>>({
    normal: null, trainer: null, support: null,
  });
  /** Which mode's request is in flight — the spinner shows only in that mode's thread. */
  const [loadingMode, setLoadingMode] = useState<AssistantMode | null>(null);

  const messages = threads[assistantMode];
  const pendingAction = pendingActions[assistantMode];
  const ticketDraft = ticketDrafts[assistantMode];
  const treatmentDraft = treatmentDrafts[assistantMode];
  const planDraft = planDrafts[assistantMode];
  /** The newest work-summary head line: the one the open summary box sits under. */
  const lastSummaryHeadId = [...messages].reverse().find((m) => m.historyText)?.id ?? "";
  const isLoading = loadingMode !== null;

  const pushMessage = (mode: AssistantMode, msg: ChatMessage) =>
    setThreads((prev) => ({ ...prev, [mode]: [...prev[mode], msg] }));
  const setPendingFor = (mode: AssistantMode, v: PendingAction | null) =>
    setPendingActions((prev) => ({ ...prev, [mode]: v }));
  const setDraftFor = (mode: AssistantMode, v: TicketDraft | null) =>
    setTicketDrafts((prev) => ({ ...prev, [mode]: v }));
  const setTreatmentFor = (mode: AssistantMode, v: TreatmentDraft | null, editing = false) =>
    setTreatmentDrafts((prev) => ({ ...prev, [mode]: v ? { id: Date.now().toString(), draft: v, editing } : null }));
  const setPlanFor = (mode: AssistantMode, v: PlanDraft | null) =>
    setPlanDrafts((prev) => ({ ...prev, [mode]: v ? { id: Date.now().toString(), draft: v } : null }));
  /**
   * A line saved: gone from the draft at once (the same id, so nothing on screen restarts). The open
   * draft sent with the next message is this one, so a correction after a Save that stopped half
   * way can never bring a saved line back and charge it again.
   */
  const dropSavedLine = (mode: AssistantMode, lineId: string) =>
    setTreatmentDrafts((prev) => {
      const cur = prev[mode];
      return cur ? { ...prev, [mode]: { ...cur, draft: remainingDraft(cur.draft, new Set([lineId])) } } : prev;
    });

  /**
   * An image staged in the composer, as a data-URL — an X-ray, a photo, a screenshot. Sent with
   * the next message; the server prices an image turn at 3 credits, which the preview chip says
   * out loud. Composer-level, not per-mode: it belongs to the message being typed, not a thread.
   */
  const [pendingImage, setPendingImage] = useState<string | null>(null);
  /** The how-to list on the opening screen shows the everyday six until asked for all. */
  const [showAllHowTo, setShowAllHowTo] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [creditsUsed, setCreditsUsed] = useState<number>(0);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesAreaRef = useRef<HTMLDivElement>(null);

  // Error breadcrumbs start collecting the moment the dashboard loads — a bug report filed an
  // hour later carries whatever fired in between. The chosen mode survives reloads.
  useEffect(() => {
    installErrorBreadcrumbs();
    try {
      const saved = localStorage.getItem("alphaAssistantMode");
      if (saved === "trainer" || saved === "support") setAssistantMode(saved);
    } catch { /* default stands */ }
  }, []);

  const switchMode = (m: AssistantMode) => {
    setAssistantMode(m);
    try { localStorage.setItem("alphaAssistantMode", m); } catch { /* fine */ }
  };

  const canUseAi = hasFeature(clinic, "aiChat");
  const totalLimit = getAiCreditLimit(clinic);
  const monthKey = creditPeriodKey(clinic);

  // Listen to live monthly credit usage for this clinic
  useEffect(() => {
    if (!clinicId || !canUseAi) return;

    const unsub = onSnapshot(getClinicDoc("ai_usage", monthKey), (snap) => {
      if (snap.exists()) {
        setCreditsUsed(Number(snap.data()?.creditsUsed) || 0);
      } else {
        setCreditsUsed(0);
      }
    });

    return () => unsub();
  }, [clinicId, monthKey, canUseAi]);

  const remainingCredits = Math.max(0, totalLimit - creditsUsed);
  const lowCredits = remainingCredits < totalLimit * 0.1;

  // Auto-scroll chat to bottom — once there is a conversation. With none, the panel shows its
  // introduction and suggestions, and scrolling that to the bottom on open cut off its top
  // (most visibly on a phone, where the panel is short): it opens at the top instead.
  useEffect(() => {
    if (!isOpen) return;
    if (messages.length === 0 && !isLoading) {
      if (messagesAreaRef.current) messagesAreaRef.current.scrollTop = 0;
      return;
    }
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isOpen, isLoading]);

  if (!canUseAi) return null;

  /**
   * A lesson owns the screen. The launcher orb sits exactly where the tutorial's instruction card
   * needs to be on a phone, and a chat panel over a walkthrough would cover the thing the ring is
   * pointing at. Cancelling is the overlay's job (its button, or Escape) while this is hidden.
   */
  if (activeTutorial) return null;

  const handleResolveAction = async (decision: "approve" | "reject") => {
    if (!pendingAction || resolvingAction) return;
    // Everything below lands in the thread whose card was tapped, even if the user switches
    // hats while the request runs.
    const mode = assistantMode;
    setResolvingAction(true);

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error(isAr ? "انتهت الجلسة. سجّل الدخول مرة أخرى." : "Session expired. Please sign in again.");

      const response = await fetch("/api/gemini/confirm-action", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ clinicId, actionId: pendingAction.id, decision, userName: user?.name }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || "Could not complete that action.");

      // A staged WhatsApp message on a clinic with no gateway comes back approved but unsent,
      // carrying the composed text. Offer to open WhatsApp instead of claiming it went out.
      if (data.manual?.phone && data.manual?.text) {
        handleManualWhatsApp({ phone: data.manual.phone, text: data.manual.text });
      }

      pushMessage(mode, {
        id: (Date.now() + 1).toString(),
        role: "assistant",
        content:
          decision !== "approve"
            ? (isAr ? "تم الإلغاء. لم يتغير أي شيء." : "Cancelled. Nothing was changed.")
            : data.manual
              ? (isAr
                  ? "✅ الرسالة جاهزة — افتح واتساب من التنبيه عشان تبعتها."
                  : "✅ Message ready — open WhatsApp from the prompt to send it.")
              // The server says what it did and whether the patient was told; that sentence is the truth.
              : `✅ ${typeof data.message === "string" && data.message.trim() ? data.message.trim() : isAr ? "تم تنفيذ الطلب." : "Done."}`,
        timestamp: new Date(),
      });
      setPendingFor(mode, null);
    } catch (err: any) {
      pushMessage(mode, {
        id: (Date.now() + 1).toString(),
        role: "assistant",
        content: `⚠️ ${err.message || (isAr ? "حدث خطأ غير متوقع" : "An unexpected error occurred")}`,
        timestamp: new Date(),
      });
      // Clear either way: a failed confirmation must not leave a button that looks actionable.
      setPendingFor(mode, null);
    } finally {
      setResolvingAction(false);
    }
  };

  /**
   * The reminder card's two buttons. Sending goes through the clinic's own reminder sender, one
   * appointment at a time; the result is said in plain words, never "sent" for what was not.
   */
  const handleReminders = async (offer: ReminderOffer, decision: "send" | "cancel") => {
    if (sendingReminders) return;
    const mode = assistantMode;
    const say = (content: string) => pushMessage(mode, { id: (Date.now() + 1).toString(), role: "assistant", content, timestamp: new Date() });
    if (decision === "cancel") {
      say(isAr ? "تم الإلغاء. ماتبعتش أي تذكير." : "Cancelled. No reminder was sent.");
      return;
    }
    setSendingReminders(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error(isAr ? "انتهت الجلسة. سجّل الدخول مرة أخرى." : "Session expired. Please sign in again.");
      const tally = await sendReminders({ clinicId: clinicId || "", appointmentIds: offer.appointmentIds, idToken });
      say(reminderSummary(tally, isAr));
    } catch (err: any) {
      say(`⚠️ ${err.message || (isAr ? "حدث خطأ غير متوقع" : "An unexpected error occurred")}`);
    } finally {
      setSendingReminders(false);
    }
  };

  /**
   * Stages a picked image, downscaled in the browser before it goes anywhere.
   *
   * A phone photo is 5–15 MB, and both the model API and the request body have limits an
   * unscaled upload would trip; ~1600px JPEG keeps an X-ray or a screenshot perfectly readable
   * at a fraction of the size. The input's value is cleared so picking the same file twice in a
   * row still fires the change event.
   */
  const handlePickImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        setPendingImage(canvas.toDataURL("image/jpeg", 0.85));
      };
      img.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  };

  /**
   * A JPEG of what the user is looking at, for the bug ticket.
   *
   * html2canvas is imported on demand — it is a heavy library and this is its only use in the
   * widget. Scaled to ~1280px wide and compressed: the shot rides inside a Firestore document
   * and an email, not an art gallery. Any failure returns "" — a ticket must never die on its
   * attachment.
   */
  const captureScreenshot = async (): Promise<string> => {
    try {
      const { default: html2canvas } = await import("html2canvas");
      const canvas = await html2canvas(document.body, {
        useCORS: true,
        logging: false,
        scale: Math.min(1, 1280 / Math.max(1, window.innerWidth)),
      });
      return canvas.toDataURL("image/jpeg", 0.65);
    } catch {
      return "";
    }
  };

  const handleSendTicket = async () => {
    if (!ticketDraft || sendingTicket) return;
    const mode = assistantMode;
    const draft = ticketDraft;
    setSendingTicket(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error(isAr ? "انتهت الجلسة. سجّل الدخول مرة أخرى." : "Session expired. Please sign in again.");

      let screenshot = "";
      if (attachScreenshot) {
        // The panel would sit in its own screenshot, covering the very screen being reported —
        // so it steps aside for the shot and comes straight back.
        setIsOpen(false);
        await new Promise((r) => setTimeout(r, 400));
        screenshot = await captureScreenshot();
        setIsOpen(true);
      }

      const response = await fetch("/api/support/ticket", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({
          clinicId,
          kind: draft.kind,
          title: draft.title,
          description: draft.description,
          steps: draft.steps || "",
          contactNumber: draft.contactNumber,
          screenshot,
          errors: getErrorBreadcrumbs(),
          route: window.location.pathname,
          userAgent: navigator.userAgent,
          userName: user?.name,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || "Could not send the ticket.");

      const sentLine = data.emailSent
        ? (isAr
            ? `✅ اتبعت للدعم الفني — التذكرة رقم ${data.ticketId}. هيتواصلوا معاك على ${draft.contactNumber}.`
            : `✅ Sent to the support team — ticket ${data.ticketId}. They'll reach you on ${draft.contactNumber}.`)
        : (isAr
            ? `✅ اتسجلت للدعم الفني — التذكرة رقم ${data.ticketId}. هيشوفوها في النظام وهيتواصلوا معاك على ${draft.contactNumber}.`
            : `✅ Logged for the support team — ticket ${data.ticketId}. They'll see it in the system and reach you on ${draft.contactNumber}.`);
      pushMessage(mode, {
        id: (Date.now() + 1).toString(),
        role: "assistant",
        content: sentLine,
        timestamp: new Date(),
      });
      setDraftFor(mode, null);
    } catch (err: any) {
      // The draft stays on screen: unlike a destructive action, retrying a ticket is safe, and
      // losing a composed report to a network blip would mean dictating it all over again.
      pushMessage(mode, {
        id: (Date.now() + 1).toString(),
        role: "assistant",
        content: `⚠️ ${err.message || (isAr ? "تعذر الإرسال — جرب تاني." : "Could not send — try again.")}`,
        timestamp: new Date(),
      });
    } finally {
      setSendingTicket(false);
    }
  };

  /** Starts a lesson from the menu — no model, no credit, the ring appears immediately. */
  const handleStartLesson = (id: string) => {
    const mode = assistantMode;
    const tutorial = TUTORIALS.find((t) => t.id === id);
    if (!startTutorial(id) || !tutorial) return;
    pushMessage(mode, {
      id: Date.now().toString(),
      role: "assistant",
      content: isAr
        ? `يلا بينا — درس "${tutorial.title.ar}". امشي ورا الدايرة النابضة، ولو حبيت توقف اضغط إلغاء أو Esc.`
        : `Let's go — "${tutorial.title.en}". Follow the pulsing ring; press Cancel or Esc any time to stop.`,
      timestamp: new Date(),
    });
    setIsOpen(false);
  };

  /** A how-to picked from the list: the same card the assistant would show, with no model and no credit. */
  const handleShowHowTo = (topic: HowToTopic) => {
    const lang = isAr ? "ar" : "en";
    const card = howToCard(topic, lang);
    const at = Date.now();
    pushMessage(assistantMode, { id: at.toString(), role: "user", content: topic.title[lang], timestamp: new Date() });
    pushMessage(assistantMode, { id: (at + 1).toString(), role: "assistant", content: howToIntro(card, lang), timestamp: new Date(), howTo: card });
  };

  const handleSendMessage = async (e?: React.FormEvent, customText?: string, opts?: { deep?: boolean }) => {
    if (e) e.preventDefault();
    const textToSend = customText || inputMessage;
    // An attached image alone is a legitimate message; the question is implied.
    const image = customText ? null : pendingImage;
    if ((!textToSend.trim() && !image) || isLoading) return;

    // The mode this message belongs to — the reply lands here even if the user switches hats
    // while it is in flight, and the history sent is this thread's, not whichever is on screen.
    const mode = assistantMode;
    // A turn that got no answer is left out together with its question (sent back, the model
    // reads its own failure as the way to reply), and so are the app's own notes.
    const outgoingHistory = historyToSend(threads[mode]);
    // The work summary still open, so "make the crown 2500" corrects it instead of starting another.
    const openDraft = treatmentDrafts[mode] ? compactDraft(treatmentDrafts[mode]!.draft) : null;
    const openPlanDraft = planDrafts[mode] ? compactPlan(planDrafts[mode]!.draft) : null;

    setInputMessage("");
    setPendingImage(null);
    setLoadingMode(mode);

    const prompt = textToSend.trim()
      || (isAr ? "اشرحلي الصورة دي." : "Analyze this image for me.");

    const userMsg: ChatMessage = {
      id: Date.now().toString(),
      role: "user",
      content: prompt,
      timestamp: new Date(),
      ...(image ? { image } : {}),
    };
    pushMessage(mode, userMsg);

    try {
      // The API verifies this token and derives the caller's identity from it, so userId is no
      // longer sent in the body — the server would ignore it anyway.
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error(isAr ? "انتهت الجلسة. سجّل الدخول مرة أخرى." : "Session expired. Please sign in again.");

      const response = await fetch("/api/gemini", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          prompt,
          ...(image ? { image } : {}),
          clinicId,
          userName: user?.name,
          // The branch on screen, so a ledger row the assistant writes lands in it. Absent when
          // there is none to name (withBranch never sends an empty one).
          ...withBranch({}, currentBranchId()),
          // Tells the route which surface is asking, so it only offers the model tools this
          // client can actually carry out. Without it the floating widget is offered
          // 'open_appointment', whose whole job is to fill an appointment panel this widget
          // does not have — the model calls it, the server answers "Opened Khaled's 4 PM",
          // and nothing appears.
          client: "web-widget",
          // The patient whose file is open, so "I did a crown" needs no name.
          ...(screenPatientId(pathname) ? { screenPatientId: screenPatientId(pathname) } : {}),
          ...(openDraft ? { openDraft } : {}),
          ...(openPlanDraft ? { openPlanDraft } : {}),
          // The person said yes to the deeper search card. The server checks the role itself.
          ...(opts?.deep ? { deepSearch: true } : {}),
          // Which hat the assistant wears this turn — normal chat, patient trainer, or support
          // triage. Same brain and tools; the mode shifts emphasis server-side.
          assistantMode: mode,
          history: outgoingHistory
        })
      });

      if (!response.ok) {
         if (response.status === 429) {
           if (isFreePlan(clinic)) {
             throw new Error(isAr ? "رصيد سارة المجاني خلص. كلّمنا للترقية وترجع تساعدك." : "Sara's free credits are used. Contact us to upgrade and she is back.");
           }
           throw new Error(isAr ? "لقد استنفدت رصيد الذكاء الاصطناعي لهذا الشهر. يرجى الترقية." : "Monthly AI credit limit reached. Please upgrade.");
         } else if (response.status === 403) {
           throw new Error(isAr ? "ميزة الذكاء الاصطناعي غير متوفرة في باقتك الحالية." : "AI feature requires Pro or Premium tier.");
         }
         throw new Error("Failed to process with Gemini AI");
      }

      const data = await response.json();
      const workDraft =
        typeof data.treatmentDraft?.patientId === "string" && Array.isArray(data.treatmentDraft.items) ? (data.treatmentDraft as TreatmentDraft) : null;
      const newPlan =
        data.planDraft?.kind === "plan" && typeof data.planDraft.patientId === "string" && Array.isArray(data.planDraft.options) ? (data.planDraft as PlanDraft) : null;

      const assistantMsg: ChatMessage = {
        id: (Date.now() + 1).toString(),
        role: "assistant",
        // The server never sends an empty reply now; this only covers an older deployment.
        content: data.reply || (isAr ? "معرفتش أطلع الإجابة دي دلوقتي." : "I couldn't work that out this time."),
        timestamp: new Date(),
        ...(data.noAnswer || !data.reply ? { noAnswer: true } : {}),
        // The summary's bullets go back as her words, so the next turn knows what she proposed.
        ...(workDraft ? { historyText: draftSummaryText(workDraft, workDraft.isAr) } : {}),
        ...(newPlan ? { historyText: planSummaryText(newPlan, newPlan.isAr) } : {}),
        ...(data.reportPdf?.title && Array.isArray(data.reportPdf.sections) ? { pdf: data.reportPdf as PrintableReport } : {}),
        ...(Number(data.deepSearchOffer?.credits) > 0 ? { deepOffer: { credits: Number(data.deepSearchOffer.credits), question: prompt } } : {}),
        ...(Array.isArray(data.remindOffer?.appointmentIds) && data.remindOffer.appointmentIds.length > 0 ? { remind: data.remindOffer as ReminderOffer } : {}),
        ...(typeof data.howTo?.id === "string" && Array.isArray(data.howTo.steps) ? { howTo: data.howTo as HowToCard } : {}),
        ...(Array.isArray(data.howToChoices) && data.howToChoices.length > 0
          ? { howToChoices: (data.howToChoices as { id?: unknown; label?: unknown }[]).filter((c) => typeof c?.id === "string" && typeof c?.label === "string") as { id: string; label: string }[] }
          : {}),
      };

      pushMessage(mode, assistantMsg);

      // The server stages deletions rather than performing them; nothing is removed until this
      // prompt is answered.
      if (data.pendingAction) setPendingFor(mode, data.pendingAction as PendingAction);

      /**
       * Everything below is the assistant asking THIS client to do something.
       *
       * The route can end a turn with `navigateTo`, `triggerPdf` or `startTutorial` instead of a
       * plain answer, and this widget used to read only `reply` and `pendingAction` — so "Opening
       * Ahmed's file…" printed in the bubble and the screen never changed. Every key the server
       * can return has to be honoured here, or honestly refused; silently dropping one is the
       * worst of the three.
       */
      if (typeof data.navigateTo === "string" && data.navigateTo) {
        // Closed on purpose: the panel is a large overlay, and leaving it up means "open the
        // patient's file" ends with the file hidden behind the thing that opened it. The
        // conversation is kept in state, so reopening resumes it.
        setIsOpen(false);
        router.push(data.navigateTo);
      }

      if (data.triggerPdf?.title && data.triggerPdf?.content) {
        printAssistantDocument({
          title: String(data.triggerPdf.title),
          content: String(data.triggerPdf.content),
          ar: isAr,
          clinicName: clinic?.name,
        });
      }

      // The model chose a lesson. Close the panel so the ring owns the screen.
      if (typeof data.startTutorial?.id === "string") {
        if (startTutorial(data.startTutorial.id)) setIsOpen(false);
      }

      // A composed support ticket. Rendered as a card; nothing leaves until the user hits Send.
      if (data.ticketDraft?.title && (data.ticketDraft.kind === "bug" || data.ticketDraft.kind === "feature")) {
        setDraftFor(mode, data.ticketDraft as TicketDraft);
        // A screenshot usually helps a bug and rarely helps a wish.
        setAttachScreenshot(data.ticketDraft.kind === "bug");
      }

      // Work a dentist reported, as a summary with سجّل / تعديل. A correction replaces the open one.
      // One summary open at a time: a new one of either kind closes the other.
      if (workDraft) {
        setTreatmentFor(mode, workDraft);
        setPlanFor(mode, null);
      }
      if (newPlan) {
        setPlanFor(mode, newPlan);
        setTreatmentFor(mode, null);
      }
    } catch (err: any) {
      const errorMsg: ChatMessage = {
        id: (Date.now() + 1).toString(),
        role: "assistant",
        content: `⚠️ ${err.message || (isAr ? "حدث خطأ غير متوقع" : "An unexpected error occurred")}`,
        timestamp: new Date(),
      };
      pushMessage(mode, errorMsg);
    } finally {
      setLoadingMode(null);
    }
  };

  /**
   * Intercepts a typed "cancel" while a lesson runs — locally, instantly, and without a credit.
   * (Unreachable while the widget is hidden during a tutorial, but kept for the moment the panel
   * returns before state settles, and it documents the contract: cancelling is never billable.)
   */
  const submitMessage = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (activeTutorial && CANCEL_TUTORIAL_RE.test(inputMessage)) {
      cancelTutorial();
      setInputMessage("");
      pushMessage(assistantMode, {
        id: Date.now().toString(),
        role: "assistant",
        content: isAr ? "تم إيقاف الدرس." : "Tutorial cancelled.",
        timestamp: new Date(),
      });
      return;
    }
    void handleSendMessage(e);
  };

  // Asked as typed. Each person is offered the questions their own screens can answer.
  const viewer = { isAdmin, permissions: user?.permissions, hasFeature: (key: Parameters<typeof hasFeature>[1]) => hasFeature(clinic, key) };
  const suggestionPrompts = quickQuestions({ ...viewer, lang: isAr ? "ar" : "en" });
  const howToTopics = howToMenu(howToTopicsFor(viewer));

  return (
    <>
      {/* Floating launcher — the same orb as the reception assistant, at coat-pocket size.
          Below lg the mobile bottom nav bar (fixed bottom-4, h-16, z-[80], opaque) owns the
          bottom 80px of the screen; bottom-5 sat entirely behind it, which is why the
          assistant never appeared on phones or tablets.

          Below lg it is a 44px orb docked on the bar's end edge (bottom 72px: it overlaps the bar
          by 8px and stands 36px above it) rather than a 56px orb floating 96–152px up, where it
          sat on list rows' call buttons and the calendar's Today button. Docked, it belongs to the
          bar, so it stacks with the bar (z-[81], one above it): whatever covers the bar covers it
          too. The WhatsApp page keeps the old spot — its composer lives right above the bar. */}
      {lifted && (
        <Suspense fallback={null}>
          <ChatOpenProbe onChange={setChatOpen} />
        </Suspense>
      )}
      <div className={`fixed ${lifted ? "bottom-24 lg:bottom-28" : "bottom-[4.5rem] lg:bottom-5"} ${launcherCornerClass} z-[81] lg:z-50 transition-all duration-300 ${hideLauncherOnPhone ? "max-lg:hidden" : ""}`}>
        <button
          onClick={() => setIsOpen((prev) => !prev)}
          title={alphaName}
          aria-label={alphaName}
          className="relative w-11 h-11 lg:w-14 lg:h-14 rounded-full bg-white/90 lg:bg-white/80 backdrop-blur-3xl border border-white/60 shadow-[0_8px_30px_rgba(0,0,0,0.12)] flex items-center justify-center transition-all duration-300 hover:scale-105 active:scale-95"
        >
          <span className="flex max-lg:scale-[0.77]">
            <AvatarFace state={isLoading ? "thinking" : "idle"} size={44} />
          </span>
          {lowCredits && (
            <span className="absolute -top-0.5 -end-0.5 w-3.5 h-3.5 rounded-full bg-rose-500 border-2 border-white animate-pulse" />
          )}
        </button>
      </div>

      {/* The assistant panel — same glass shell as the reception panel beside the schedule. */}
      {isOpen && (
        <div
          className={`fixed bottom-44 ${lifted ? "lg:bottom-[11.5rem]" : "lg:bottom-24"} inset-x-4 sm:inset-x-6 ${onFarSide ? "sm:end-auto" : "sm:start-auto"} z-50 sm:w-[400px] sm:max-w-[calc(100vw-3rem)] h-[560px] max-h-[calc(100dvh-13rem)] lg:max-h-[75vh] bg-white/80 backdrop-blur-3xl border border-white/60 shadow-[0_8px_40px_rgba(0,0,0,0.12)] rounded-[2rem] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200`}
          dir={isRTL ? "rtl" : "ltr"}
        >
          {/* Header */}
          <div className="shrink-0 flex items-center gap-3 px-5 py-3.5 border-b border-slate-200/60">
            <div className="shrink-0">
              <AvatarFace state={isLoading ? "thinking" : "idle"} size={36} />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="font-black text-sm text-slate-800 tracking-tight truncate">{alphaName}</h3>
              <p className="text-[10px] font-bold text-teal-600">
                {isAr ? "مساعدة العيادة" : "Clinic assistant"}
              </p>
            </div>
            <span
              title={isFreePlan(clinic) ? (isAr ? "المتبقي من رصيد سارة المجاني" : "Sara's free credits left") : isAr ? "رصيد الذكاء الاصطناعي المتبقي هذا الشهر" : "AI credits left this month"}
              className={`text-[10px] font-black px-2 py-1 rounded-full flex items-center gap-1 tabular-nums shrink-0 ${
                lowCredits ? "bg-rose-50 text-rose-600 border border-rose-200" : "bg-teal-50 text-teal-700 border border-teal-100"
              }`}
            >
              <Zap size={10} />
              {remainingCredits}
            </span>
            <button
              onClick={() => {
                setThreads((prev) => ({ ...prev, [assistantMode]: [] }));
                setPendingFor(assistantMode, null);
                setDraftFor(assistantMode, null);
                setTreatmentFor(assistantMode, null);
                setPlanFor(assistantMode, null);
                setPendingImage(null);
              }}
              title={isAr ? "مسح المحادثة" : "Clear chat"}
              className="p-2 text-slate-400 hover:text-rose-500 hover:bg-rose-50 rounded-full transition-colors shrink-0"
            >
              <Trash2 size={15} />
            </button>
            <button
              onClick={() => setIsOpen(false)}
              className="p-2 text-slate-400 hover:text-slate-700 hover:bg-surface-muted rounded-full transition-colors shrink-0"
            >
              <X size={16} />
            </button>
          </div>

          {/* Mode switcher — one assistant, three hats. The mode shifts the persona server-side. */}
          <div className="shrink-0 px-4 pt-2.5 pb-1.5 flex gap-1.5 border-b border-slate-200/40">
            {([
              { id: "normal" as const, label: isAr ? "مساعدة" : "Assist", icon: MessageCircle },
              { id: "trainer" as const, label: isAr ? "تدريب" : "Trainer", icon: GraduationCap },
              { id: "support" as const, label: isAr ? "الدعم" : "Support", icon: LifeBuoy },
            ]).map((m) => (
              <button
                key={m.id}
                onClick={() => switchMode(m.id)}
                className={`flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-full text-[11px] font-black transition-colors ${
                  assistantMode === m.id
                    ? "bg-teal-600 text-white shadow-sm shadow-teal-600/20"
                    : "bg-white/70 text-slate-500 border border-slate-200 hover:text-teal-700 hover:border-teal-300"
                }`}
              >
                <m.icon size={12} />
                {m.label}
              </button>
            ))}
          </div>

          {/* Messages Area */}
          <div ref={messagesAreaRef} className="flex-1 overflow-y-auto custom-scrollbar px-5 py-4 space-y-3">
            {messages.length === 0 && (
              <div className="py-4 px-1 space-y-4">
                <div className="text-center space-y-2">
                  <div className="flex justify-center">
                    <AvatarFace state="idle" size={72} />
                  </div>
                  <h4 className="font-black text-slate-800 text-sm tracking-tight">
                    {isAr ? `أنا ${alphaName} — تحت أمرك.` : `I'm ${alphaName} — at your service.`}
                  </h4>
                  <p className="text-[11px] font-medium text-ink-muted leading-relaxed">
                    {assistantMode === "trainer"
                      ? (isAr
                          ? "وضع التدريب — اختار درس من تحت، أو اسألني «ازاي أعمل...» وأنا أوريك على الشاشة نفسها."
                          : "Trainer mode — pick a lesson below, or ask me \"how do I…\" and I'll show you on the real screen.")
                      : assistantMode === "support"
                        ? (isAr
                            ? "وضع الدعم — احكيلي المشكلة. هشوف الأول هي غلطة بيانات ولا عطل حقيقي، ولو عطل هجهزلك بلاغ للدعم الفني."
                            : "Support mode — tell me what's wrong. I'll check whether it's a data slip or a real fault, and if it's a fault I'll prepare a ticket for the support team.")
                        : (isAr
                            ? "اسألني عن المرضى والمواعيد والفلوس، أو خليني أعلّمك النظام خطوة بخطوة."
                            : "Ask me about patients, appointments and money — or let me teach you the system, step by step.")}
                  </p>
                </div>

                {/* Support mode: the two doors straight into a ticket. Real prompts, sent as typed. */}
                {assistantMode === "support" && (
                  <div className="flex flex-col gap-1.5">
                    <button
                      onClick={() => void handleSendMessage(undefined, isAr ? "عايز أبلغ عن مشكلة في النظام" : "I want to report a bug in the system")}
                      className="text-start text-[11px] font-bold text-ink-body bg-surface border border-line hover:border-rose-300 hover:text-rose-700 hover:bg-rose-50/50 px-3 py-2 rounded-xl transition-colors flex items-center gap-2"
                    >
                      <span className="w-5 h-5 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center shrink-0"><Bug size={11} /></span>
                      {isAr ? "أبلغ عن مشكلة" : "Report a bug"}
                    </button>
                    <button
                      onClick={() => void handleSendMessage(undefined, isAr ? "عندي اقتراح لميزة جديدة في النظام" : "I have an idea for a new feature")}
                      className="text-start text-[11px] font-bold text-ink-body bg-surface border border-line hover:border-indigo-300 hover:text-indigo-700 hover:bg-indigo-50/50 px-3 py-2 rounded-xl transition-colors flex items-center gap-2"
                    >
                      <span className="w-5 h-5 rounded-full bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0"><Lightbulb size={11} /></span>
                      {isAr ? "اقترح ميزة جديدة" : "Request a feature"}
                    </button>
                  </div>
                )}

                {/* Try-asking chips: each one is a real prompt, sent as typed. */}
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1.5 flex items-center gap-1">
                    <Sparkles size={10} /> {isAr ? "جرّب تسأل" : "Try asking"}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {suggestionPrompts.map((s) => (
                      <button
                        key={s.id}
                        onClick={() => {
                          // The open-a-patient prompt needs a name typed after it, so it fills
                          // the composer instead of firing incomplete.
                          if (s.prompt.endsWith(" ")) setInputMessage(s.prompt);
                          else void handleSendMessage(undefined, s.prompt);
                        }}
                        className="text-[11px] font-bold text-ink-body bg-surface border border-line hover:border-teal-300 hover:text-teal-700 hover:bg-teal-50/50 px-3 py-1.5 rounded-full transition-colors"
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* How do I…: answered on the spot, with no credit. Films first, guided lessons after. */}
                {howToTopics.length > 0 && (
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1.5 flex items-center gap-1">
                    <GraduationCap size={11} /> {isAr ? "أعمل إيه إزاي" : "How do I…"}
                  </p>
                  <div className="flex flex-col gap-1.5">
                    {/* Only what this person can do: a lesson for a screen they cannot open is never listed. */}
                    {(showAllHowTo ? howToTopics : howToTopics.slice(0, 6)).map((t) => (
                      <button
                        key={t.id}
                        onClick={() => handleShowHowTo(t)}
                        className="text-start text-[11px] font-bold text-ink-body bg-surface border border-line hover:border-teal-300 hover:text-teal-700 hover:bg-teal-50/50 px-3 py-2 rounded-xl transition-colors flex items-center gap-2"
                      >
                        <span className="w-5 h-5 rounded-full bg-teal-50 text-teal-600 flex items-center justify-center shrink-0">
                          {t.article ? <PlayCircle size={12} /> : <GraduationCap size={11} />}
                        </span>
                        {isAr ? t.title.ar : t.title.en}
                      </button>
                    ))}
                    {howToTopics.length > 6 && (
                      <button
                        type="button"
                        onClick={() => setShowAllHowTo((v) => !v)}
                        className="self-start text-[11px] font-bold text-ink-muted hover:text-ink-body px-1 py-1"
                      >
                        {showAllHowTo ? (isAr ? "أقل" : "Show fewer") : isAr ? `كل الشروحات (${howToTopics.length})` : `All lessons (${howToTopics.length})`}
                      </button>
                    )}
                  </div>
                </div>
                )}
              </div>
            )}

            {messages.map((msg) => {
              // A work summary's head line ("تمام، هسجّل لفاطمة:") belongs to the summary box under it.
              // Once that summary is replaced, saved or cancelled, the bare line would dangle: hide it.
              if (msg.historyText && !((treatmentDraft || planDraft) && msg.id === lastSummaryHeadId)) return null;
              return (
              <div key={msg.id} className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}>
                <div className={`${msg.howTo ? "w-full" : "max-w-[85%]"} px-4 py-2.5 rounded-2xl text-[13px] leading-relaxed shadow-sm ${
                  msg.role === "user"
                    ? "bg-ink-slab text-white rounded-tr-sm whitespace-pre-wrap"
                    : "bg-white text-slate-700 border border-slate-200/60 rounded-tl-sm"
                }`}>
                  {/* An attached image renders above its caption, like any messenger. */}
                  {msg.image && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={msg.image} alt="" className="rounded-lg mb-2 max-h-44 w-auto" />
                  )}
                  {/* Same split as the appointment panel: typed text literal, model reply parsed. */}
                  {msg.role === "user" ? msg.content : <AssistantMarkdown content={msg.content} isRTL={isRTL} />}
                  {/* The full list behind a ready-made answer. Built by the system, not the model. */}
                  {msg.pdf && (
                    <button
                      type="button"
                      onClick={() => void printAssistantReport(msg.pdf!, clinic?.name)}
                      className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface-subtle px-3 py-1.5 text-[12px] font-bold text-slate-700 hover:bg-surface transition-colors"
                    >
                      <FileText size={13} className="shrink-0" />
                      {isAr ? "افتح التقرير PDF" : "Open the PDF report"}
                    </button>
                  )}
                  {/* Offered by the server to an Owner or Admin when the reading limit stopped the answer. */}
                  {msg.deepOffer && msg.id === messages[messages.length - 1]?.id && (
                    <div className="mt-2 rounded-xl border border-line bg-surface-subtle px-3 py-2">
                      <p className="text-[12px] text-ink-body leading-relaxed">
                        {isAr
                          ? `السؤال ده محتاج بحث أعمق في السجلات. هيتحسب ${msg.deepOffer.credits} رصيد.`
                          : `This question needs a deeper search through the records. It uses ${msg.deepOffer.credits} credits.`}
                      </p>
                      <button
                        type="button"
                        disabled={isLoading}
                        onClick={() => void handleSendMessage(undefined, msg.deepOffer!.question, { deep: true })}
                        className="mt-2 rounded-lg bg-ink-slab px-3 py-1.5 text-[12px] font-bold text-white disabled:opacity-50 active:scale-[0.98] transition-transform"
                      >
                        {isAr ? `ابحث أعمق (${msg.deepOffer.credits} رصيد)` : `Search deeper (${msg.deepOffer.credits} credits)`}
                      </button>
                    </div>
                  )}
                  {msg.howTo && <HowToCardView card={msg.howTo} isAr={isAr} onShowOnScreen={handleStartLesson} />}
                  {/* Which company: the same card as the list below the chat, from this browser, free. Only
                      a topic this person's own list holds is shown, so a stale or foreign id does nothing. */}
                  {msg.howToChoices && msg.id === messages[messages.length - 1]?.id && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {msg.howToChoices.map((c) => {
                        const topic = howToTopics.find((t) => t.id === c.id);
                        return topic ? (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => handleShowHowTo(topic)}
                            className="rounded-lg bg-ink-slab px-3 py-1.5 text-[12px] font-bold text-white active:scale-[0.98] transition-transform"
                          >
                            {c.label}
                          </button>
                        ) : null;
                      })}
                    </div>
                  )}
                  {/* Prepared, not sent: the tap is what sends. Gone once anything follows it. */}
                  {msg.remind && msg.id === messages[messages.length - 1]?.id && (
                    <div className="mt-2 rounded-xl border border-line bg-surface-subtle px-3 py-2">
                      <p className="text-[12px] font-bold text-ink-body">
                        {isAr
                          ? `تذكير لـ ${msg.remind.count} مريض لم يؤكدوا · ${msg.remind.date}`
                          : `Reminder to ${msg.remind.count} patients who have not confirmed · ${msg.remind.date}`}
                      </p>
                      <p className="mt-0.5 text-[12px] text-ink-muted leading-relaxed">
                        {msg.remind.names.join(isAr ? "، " : ", ")}
                        {msg.remind.count > msg.remind.names.length ? (isAr ? ` و${msg.remind.count - msg.remind.names.length} غيرهم` : ` and ${msg.remind.count - msg.remind.names.length} more`) : ""}
                      </p>
                      <p className="mt-1 text-[11px] text-ink-muted leading-relaxed">
                        {isAr
                          ? `هتتبعت ${msg.remind.count} رسالة. اللي اتبعت له تذكير قبل كده مش هيتبعت له تاني.`
                          : `${msg.remind.count} messages will go out. Anyone already reminded for this visit is skipped.`}
                      </p>
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          disabled={sendingReminders}
                          onClick={() => void handleReminders(msg.remind!, "send")}
                          className="rounded-lg bg-ink-slab px-3 py-1.5 text-[12px] font-bold text-white disabled:opacity-50 active:scale-[0.98] transition-transform"
                        >
                          {sendingReminders ? (isAr ? "جاري الإرسال…" : "Sending…") : isAr ? `ابعت ${msg.remind.count} تذكير` : `Send ${msg.remind.count} reminders`}
                        </button>
                        <button
                          type="button"
                          disabled={sendingReminders}
                          onClick={() => void handleReminders(msg.remind!, "cancel")}
                          className="rounded-lg border border-line bg-surface px-3 py-1.5 text-[12px] font-bold text-ink-body disabled:opacity-50"
                        >
                          {isAr ? "إلغاء" : "Cancel"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
              );
            })}
            {/* Prepared, not done: a delete, a booking, a move, a status change or a payment. */}
            {pendingAction && (
              <div className="flex justify-start">
                <div className="w-full max-w-[90%]">
                  <PendingActionCard action={pendingAction} isAr={isAr} resolving={resolvingAction} onResolve={(decision) => void handleResolveAction(decision)} />
                </div>
              </div>
            )}
            {/* A composed support ticket. Everything on this card is what actually gets sent. */}
            {ticketDraft && (
              <div className="flex justify-start">
                <div className={`max-w-[92%] bg-surface border rounded-2xl rounded-tl-sm shadow-sm overflow-hidden ${ticketDraft.kind === "bug" ? "border-rose-200" : "border-indigo-200"}`}>
                  <div className={`px-4 py-2.5 border-b flex items-center gap-2 ${ticketDraft.kind === "bug" ? "bg-rose-50 border-rose-100" : "bg-indigo-50 border-indigo-100"}`}>
                    {ticketDraft.kind === "bug"
                      ? <Bug size={13} className="text-rose-600 shrink-0" />
                      : <Lightbulb size={13} className="text-indigo-600 shrink-0" />}
                    <p className={`text-[11px] font-black uppercase tracking-widest ${ticketDraft.kind === "bug" ? "text-rose-600" : "text-indigo-600"}`}>
                      {ticketDraft.kind === "bug"
                        ? (isAr ? "بلاغ عن مشكلة — للمراجعة" : "Bug report — review before sending")
                        : (isAr ? "طلب ميزة — للمراجعة" : "Feature request — review before sending")}
                    </p>
                  </div>
                  <div className="px-4 py-3 space-y-2">
                    <p className="text-[13px] font-black text-slate-800 leading-snug">{ticketDraft.title}</p>
                    <p className="text-[12px] text-ink-body leading-relaxed whitespace-pre-wrap">{ticketDraft.description}</p>
                    {ticketDraft.steps && (
                      <div className="rounded-xl bg-surface-subtle border border-slate-200/60 px-3 py-2">
                        <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">
                          {isAr ? "خطوات تكرار المشكلة" : "Steps to reproduce"}
                        </p>
                        <p className="text-[12px] text-ink-body whitespace-pre-wrap leading-relaxed">{ticketDraft.steps}</p>
                      </div>
                    )}
                    <div className="text-[11px] text-ink-muted space-y-0.5">
                      <p><span className="font-bold text-ink-body">{isAr ? "العيادة:" : "Clinic:"}</span> {clinic?.name || clinicId} <span className="font-mono text-[10px] text-slate-400">({clinicId})</span></p>
                      <p><span className="font-bold text-ink-body">{isAr ? "رقم التواصل:" : "Contact:"}</span> {ticketDraft.contactNumber}</p>
                    </div>
                    <label className="flex items-center gap-2 text-[11px] font-bold text-ink-body cursor-pointer select-none pt-1">
                      <input
                        type="checkbox"
                        checked={attachScreenshot}
                        onChange={(e) => setAttachScreenshot(e.target.checked)}
                        className="accent-teal-600 w-3.5 h-3.5"
                      />
                      <Camera size={12} className="text-slate-400" />
                      {isAr ? "إرفاق لقطة من الشاشة الحالية وسجل الأخطاء" : "Attach a screenshot of the current screen + error log"}
                    </label>
                    <div className="flex gap-2 pt-1">
                      <button
                        onClick={() => void handleSendTicket()}
                        disabled={sendingTicket}
                        className={`flex-1 disabled:opacity-50 text-white px-3 py-2 rounded-xl font-black text-[11px] uppercase tracking-widest transition-all active:scale-[0.98] ${ticketDraft.kind === "bug" ? "bg-rose-600 hover:bg-rose-700" : "bg-indigo-600 hover:bg-indigo-700"}`}
                      >
                        {sendingTicket ? (isAr ? "جارٍ الإرسال..." : "Sending...") : (isAr ? "إرسال للدعم" : "Send to support")}
                      </button>
                      <button
                        onClick={() => setDraftFor(assistantMode, null)}
                        disabled={sendingTicket}
                        className="flex-1 bg-surface hover:bg-surface-subtle disabled:opacity-50 text-slate-700 border border-line px-3 py-2 rounded-xl font-black text-[11px] uppercase tracking-widest transition-all active:scale-[0.98]"
                      >
                        {isAr ? "تجاهل" : "Discard"}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
            {/* Work a dentist reported: the summary, or the card after تعديل. Only سجّل / حفظ writes anything. */}
            {treatmentDraft && (() => {
              // The app's own lines: shown, never sent back as Sara's words (appNote).
              const done = (message: string) => {
                const mode = assistantMode;
                pushMessage(mode, { id: (Date.now() + 1).toString(), role: "assistant", content: message, timestamp: new Date(), appNote: true });
                setTreatmentFor(mode, null);
              };
              const cancelled = () => done(isAr ? "تم الإلغاء. ماتسجلش حاجة." : "Cancelled. Nothing was saved.");
              // The mode on screen when the save started: its lines leave that mode's draft.
              const mode = assistantMode;
              return (
                <div className="flex justify-start">
                  {treatmentDraft.editing ? (
                    <TreatmentDraftCard
                      key={treatmentDraft.id}
                      draft={treatmentDraft.draft}
                      isAr={isAr}
                      onDone={done}
                      onLineSaved={(lineId) => dropSavedLine(mode, lineId)}
                      onCancel={cancelled}
                    />
                  ) : (
                    <TreatmentSummary
                      key={treatmentDraft.id}
                      draft={treatmentDraft.draft}
                      isAr={treatmentDraft.draft.isAr}
                      onDone={done}
                      onLineSaved={(lineId) => dropSavedLine(mode, lineId)}
                      onEdit={(left) => setTreatmentFor(assistantMode, left, true)}
                      onCancel={cancelled}
                      onChoose={(say) => void handleSendMessage(undefined, say)}
                      busy={isLoading}
                    />
                  )}
                </div>
              );
            })()}
            {/* A treatment plan Sara put together: only its own buttons write it (one plan, no charge). */}
            {planDraft && (() => {
              const mode = assistantMode;
              const done = (message: string) => {
                pushMessage(mode, { id: (Date.now() + 1).toString(), role: "assistant", content: message, timestamp: new Date(), appNote: true });
                setPlanFor(mode, null);
              };
              return (
                <div className="flex justify-start">
                  <PlanSummary
                    key={planDraft.id}
                    draft={planDraft.draft}
                    onDone={done}
                    onCancel={() => done(isAr ? "تم الإلغاء. الخطة ماتحفظتش." : "Cancelled. The plan was not saved.")}
                    onChoose={(say) => void handleSendMessage(undefined, say)}
                    onOpenPlanTab={(url) => {
                      // Closed, as for any page Sara opens: the plan must not sit behind the panel.
                      setIsOpen(false);
                      router.push(url);
                    }}
                    busy={isLoading}
                  />
                </div>
              );
            })()}
            {loadingMode === assistantMode && (
              <div className="flex justify-start">
                <div className="bg-surface border border-slate-200/60 rounded-2xl rounded-tl-sm px-4 py-3 shadow-sm">
                  <Loader2 className="animate-spin text-teal-500" size={16} />
                </div>
              </div>
            )}
            <div ref={messagesEndRef} className="h-2" />
          </div>

          {/* Input Area */}
          <div className="shrink-0 px-4 pb-4 pt-2 border-t border-slate-100">
            {/* A staged image, shown before it costs anything — an image turn draws 3 credits. */}
            {pendingImage && (
              <div className="flex items-center gap-2.5 mb-2 bg-surface border border-line rounded-xl px-2.5 py-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={pendingImage} alt="" className="w-10 h-10 rounded-lg object-cover shrink-0 border border-slate-100" />
                <span className="text-[11px] font-bold text-ink-body flex-1 min-w-0 truncate">
                  {isAr ? "الصورة هتتبعت مع رسالتك الجاية" : "Image will be sent with your next message"}
                </span>
                <span className="text-[10px] font-black text-amber-600 bg-amber-50 border border-amber-100 px-2 py-0.5 rounded-full shrink-0 flex items-center gap-1">
                  <Zap size={9} /> 3
                </span>
                <button
                  onClick={() => setPendingImage(null)}
                  className="w-6 h-6 rounded-full text-slate-400 hover:text-rose-500 hover:bg-rose-50 flex items-center justify-center transition-colors shrink-0"
                  aria-label={isAr ? "إزالة الصورة" : "Remove image"}
                >
                  <X size={13} />
                </button>
              </div>
            )}
            <form onSubmit={submitMessage} className="relative flex items-center bg-surface-subtle border border-line rounded-xl focus-within:border-teal-400 focus-within:ring-4 focus-within:ring-teal-500/10 transition-all">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handlePickImage}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isLoading}
                title={isAr ? "إرفاق صورة — أشعة، صورة، لقطة شاشة" : "Attach an image — X-ray, photo, screenshot"}
                className={`absolute start-2 shrink-0 p-2 rounded-lg transition-colors ${pendingImage ? "text-teal-600 bg-teal-50" : "text-slate-400 hover:text-teal-600 hover:bg-teal-50"} disabled:opacity-50`}
              >
                <ImagePlus size={16} />
              </button>
              <input
                type="text"
                value={inputMessage}
                onChange={(e) => setInputMessage(e.target.value)}
                placeholder={isAr ? `اسأل ${alphaName}...` : `Ask ${alphaName}...`}
                className="w-full bg-transparent border-none text-sm ps-12 pe-12 py-3.5 focus:outline-none text-slate-700 placeholder:text-slate-400"
                dir={isRTL ? "rtl" : "ltr"}
                disabled={isLoading}
              />
              <button
                type="submit"
                disabled={(!inputMessage.trim() && !pendingImage) || isLoading}
                className="absolute end-2 shrink-0 text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 disabled:hover:bg-teal-600 p-2 rounded-lg transition-all"
              >
                {isLoading ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} className={isRTL ? "rotate-180" : ""} />}
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
