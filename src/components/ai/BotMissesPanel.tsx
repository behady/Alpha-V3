"use client";
import { missAudience } from "@/lib/bot/learn/notPatient";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Bot, BookOpen, Check, FlaskConical, GraduationCap, Settings2, Sparkles, ThumbsDown, Trash2 } from "lucide-react";
import { deleteDoc, doc, getDoc, onSnapshot, query, setDoc, updateDoc, where } from "firebase/firestore";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { useLanguage } from "@/context/LanguageContext";
import { useAuth } from "@/context/AuthContext";
import BotFunnelCard from "./BotFunnelCard";
import BotWeekCard from "./BotWeekCard";

/**
 * How the WhatsApp assistant gets better: what it missed, what staff taught it, what worked.
 *
 * Three lists on one tab, in the order a clinic acts on them. The misses are the questions the
 * bot handed to a person or gave up on — a repeat here is a fact worth writing. The learned
 * answers are what a staff member typed back on a handed-off thread, waiting for one tap of
 * approval before the model may reuse them. The playbook is what the weekly review distilled
 * from real conversations that booked versus went quiet — editable, because the owner knows
 * things thirty chats cannot.
 */

interface Miss {
  id: string;
  text: string;
  reason: string;
  atMs: number;
  patientName?: string;
  /** "not_patient": a sales call, a job seeker, an ad greeting — kept apart so the bot's real gaps stand out. */
  audience?: string;
}

interface Knowledge {
  id: string;
  question: string;
  answer: string;
  status: "pending" | "approved";
  staffName?: string;
  atMs: number;
}

interface CoachSuggestion {
  id: string;
  line: string;
  why: string;
  status: "pending" | "applied" | "dismissed";
  atMs: number;
}

/** A staff thumb on one bot answer — see the Chats page. */
interface Feedback {
  id: string;
  verdict: "up" | "down";
  reason?: string | null;
  text: string;
  question?: string | null;
  kind?: string | null;
  name?: string | null;
  chatKey: string;
  atMs: number;
}

/** A real conversation saved into the battery's eval set — see lib/bot/testCases. */
interface SavedCase {
  id: string;
  turns: Array<{ q: string; a: string; kind: string }>;
  note?: string;
  savedName?: string | null;
  atMs: number;
  sourceChat?: string;
}

const DOWN_LABEL: Record<string, { en: string; ar: string }> = {
  wrong: { en: "wrong", ar: "غلط" },
  invented: { en: "made it up", ar: "اخترع" },
  tone: { en: "tone", ar: "الأسلوب" },
  should_handoff: { en: "should have handed off", ar: "كان لازم يحوّل" },
  other: { en: "other", ar: "حاجة تانية" },
};

interface Playbook {
  text?: string;
  editedText?: string;
  generatedAt?: { seconds: number } | null;
  stats?: { conversations: number; booked: number; handoff: number; quiet: number };
  threshold?: number;
}

const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/** The reasons, in the order a clinic can act on them. */
const GROUPS: Array<{ keys: string[]; en: string; ar: string; hint: { en: string; ar: string } }> = [
  {
    keys: ["walk_in_unknown", "installments_unknown", "offers_unknown", "parking_unknown", "insurance_unknown", "duration_unknown", "aftercare_unknown", "objection_price_unknown", "objection_competitor_unknown"],
    en: "Needs an answer in Settings",
    ar: "محتاج إجابة في الإعدادات",
    hint: { en: "Fill the matching box in Settings → WhatsApp and these answer themselves, free.", ar: "املا الخانة المناسبة في الإعدادات ← واتساب وهيتردوا لوحدهم ببلاش." },
  },
  {
    keys: ["ai_handoff_other", "gave_up", "reprompt"],
    en: "Bot didn't understand",
    ar: "البوت مفهمش",
    hint: { en: "Questions with no route yet. If one repeats, it's worth a keyword or a fact.", ar: "أسئلة ملهاش طريق لسه. لو سؤال بيتكرر يبقى يستاهل كلمة أو إجابة جاهزة." },
  },
  {
    keys: ["ai_handoff_staff"],
    en: "Asked about a specific dentist",
    ar: "سأل عن دكتور معين",
    hint: { en: "Always goes to a person — by your rule.", ar: "دايماً بيروح لموظف — القاعدة بتاعتك." },
  },
  {
    keys: ["asked_for_human", "booking_abandoned"],
    en: "Wanted a person",
    ar: "طلب يكلم حد",
    hint: { en: "Fine as it is. Worth a look if it's high — the bot may be getting in the way.", ar: "تمام كده. بس لو الرقم عالي، يمكن البوت بيقف في الطريق." },
  },
];

function ago(ms: number, isAr: boolean): string {
  const days = Math.floor((Date.now() - ms) / 86400000);
  if (days < 1) return isAr ? "النهارده" : "today";
  if (days === 1) return isAr ? "امبارح" : "yesterday";
  return isAr ? `من ${days} يوم` : `${days}d ago`;
}

export default function BotMissesPanel() {
  const { language } = useLanguage();
  const isAr = language === "ar";
  const { user } = useAuth();
  const [rows, setRows] = useState<Miss[]>([]);
  const [loading, setLoading] = useState(true);
  const [knowledge, setKnowledge] = useState<Knowledge[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [playbook, setPlaybook] = useState<Playbook | null>(null);
  const [coach, setCoach] = useState<CoachSuggestion[]>([]);
  const [playbookDraft, setPlaybookDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [flagged, setFlagged] = useState<Feedback[]>([]);
  const [cases, setCases] = useState<SavedCase[]>([]);

  useEffect(() => {
    if (!user) return;
    const q = query(getClinicCollection("bot_misses"), where("atMs", ">=", Date.now() - WINDOW_MS));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setRows(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Miss)).sort((a, b) => b.atMs - a.atMs));
        setLoading(false);
      },
      () => setLoading(false)
    );
    const unsubK = onSnapshot(
      getClinicCollection("bot_knowledge"),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Knowledge));
        // Pending first, newest first inside each group.
        list.sort((a, b) => (a.status === b.status ? b.atMs - a.atMs : a.status === "pending" ? -1 : 1));
        setKnowledge(list);
      },
      () => {}
    );
    const unsubP = onSnapshot(getClinicDoc("settings", "bot_playbook"), (snap) => setPlaybook((snap.data() as Playbook) || {}), () => {});
    const unsubC = onSnapshot(
      query(getClinicCollection("bot_coach_suggestions"), where("status", "==", "pending")),
      (snap) => setCoach(snap.docs.map((d) => ({ id: d.id, ...d.data() } as CoachSuggestion)).sort((a, b) => b.atMs - a.atMs)),
      () => {}
    );
    const unsubF = onSnapshot(
      query(getClinicCollection("bot_feedback"), where("atMs", ">=", Date.now() - WINDOW_MS)),
      (snap) =>
        setFlagged(
          snap.docs
            .map((d) => ({ id: d.id, ...d.data() } as Feedback))
            .filter((f) => f.verdict === "down")
            .sort((a, b) => b.atMs - a.atMs)
        ),
      () => {}
    );
    const unsubT = onSnapshot(
      getClinicCollection("bot_test_cases"),
      (snap) => setCases(snap.docs.map((d) => ({ id: d.id, ...d.data() } as SavedCase)).sort((a, b) => b.atMs - a.atMs)),
      () => {}
    );
    return () => {
      unsub();
      unsubK();
      unsubP();
      unsubC();
      unsubF();
      unsubT();
    };
  }, [user]);

  const removeCase = async (id: string) => {
    setBusy(id);
    try {
      await deleteDoc(doc(getClinicCollection("bot_test_cases"), id));
    } catch (e) {
      setWriteError(e instanceof Error ? e.message : "failed");
    } finally {
      setBusy(null);
    }
  };

  // Rows written before the audience tag existed are sorted here with the same word list.
  const isNotPatient = (r: Miss) => (r.audience ?? missAudience(r.text)) === "not_patient";
  const patientRows = useMemo(() => rows.filter((r) => !isNotPatient(r)), [rows]);
  const notPatientRows = useMemo(() => rows.filter(isNotPatient), [rows]);

  const grouped = useMemo(
    () =>
      GROUPS.map((g) => ({ ...g, items: patientRows.filter((r) => g.keys.includes(r.reason)) })).filter((g) => g.items.length > 0),
    [patientRows]
  );

  const approve = async (k: Knowledge) => {
    setBusy(k.id);
    try {
      const answer = (drafts[k.id] ?? k.answer).trim();
      await updateDoc(doc(getClinicCollection("bot_knowledge"), k.id), { answer, status: "approved", approvedAt: Date.now(), approvedBy: user?.uid || null });
    } catch (e) {
      setWriteError(e instanceof Error ? e.message : "failed");
    } finally {
      setBusy(null);
    }
  };
  const remove = async (k: Knowledge) => {
    setBusy(k.id);
    try {
      await deleteDoc(doc(getClinicCollection("bot_knowledge"), k.id));
    } catch (e) {
      setWriteError(e instanceof Error ? e.message : "failed");
    } finally {
      setBusy(null);
    }
  };
  // One tap: the line joins the coaching notes the model reads on every turn.
  const applyCoach = async (c: CoachSuggestion) => {
    setBusy(c.id);
    try {
      const ref = getClinicDoc("settings", "whatsapp");
      const cur = (await getDoc(ref)).data() || {};
      const existing = String(cur.botCoaching || "").trim();
      const line = c.line.startsWith("-") ? c.line : `- ${c.line}`;
      await setDoc(ref, { botCoaching: existing ? `${existing}\n${line}` : line, updatedAt: new Date().toISOString() }, { merge: true });
      await updateDoc(doc(getClinicCollection("bot_coach_suggestions"), c.id), { status: "applied", appliedAt: Date.now() });
    } catch (e) {
      setWriteError(e instanceof Error ? e.message : "failed");
    } finally {
      setBusy(null);
    }
  };
  const dismissCoach = async (c: CoachSuggestion) => {
    setBusy(c.id);
    try {
      await updateDoc(doc(getClinicCollection("bot_coach_suggestions"), c.id), { status: "dismissed", dismissedAt: Date.now() });
    } catch (e) {
      setWriteError(e instanceof Error ? e.message : "failed");
    } finally {
      setBusy(null);
    }
  };

  const savePlaybook = async () => {
    if (playbookDraft === null) return;
    setBusy("playbook");
    setWriteError(null);
    try {
      await setDoc(getClinicDoc("settings", "bot_playbook"), { editedText: playbookDraft.trim(), editedAt: Date.now() }, { merge: true });
      setPlaybookDraft(null);
    } catch (e) {
      setWriteError(e instanceof Error ? e.message : "failed");
    } finally {
      setBusy(null);
    }
  };

  /*
   * Two of the controls on this tab write to `settings/*`, which firestore.rules lets only a
   * clinic Admin write. A receptionist could see them, press them, and watch nothing happen —
   * the rejection was swallowed. They are hidden from anyone who cannot use them, and any
   * refusal that does occur is now shown rather than discarded.
   */
  const canEditSettings = user?.role === "Admin";
  const pending = knowledge.filter((k) => k.status === "pending");
  const approved = knowledge.filter((k) => k.status === "approved");
  const stats = playbook?.stats;
  const threshold = playbook?.threshold || 50;
  const playbookText = playbook?.editedText || playbook?.text || "";

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <p className="text-xs text-ink-muted font-bold max-w-2xl leading-relaxed">
          {isAr
            ? "هنا البوت بيتعلم: اللي معرفش يرد عليه، الإجابات اللي فريقك كتبها، وخلاصة اللي بينجح مع مرضاك."
            : "This is where the bot learns: what it couldn't answer, the answers your team wrote, and what works with your patients."}
        </p>
        <Link
          href="/chats/bot"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-surface border border-line text-xs font-black uppercase tracking-wide text-ink-body hover:bg-surface-subtle transition-colors"
        >
          <Settings2 size={14} />
          {isAr ? "الرد الآلي" : "Auto-reply"}
        </Link>
      </div>

      {writeError && (
        <p role="alert" className="text-xs font-bold border border-danger/25 bg-danger-tint text-danger rounded-xl px-3 py-2.5 leading-relaxed">
          {isAr ? "التغيير ده مااتحفظش: " : "That change was not saved: "}
          {writeError}
        </p>
      )}
      {!canEditSettings && (coach.length > 0 || playbookText) && (
        <p className="text-xs font-bold text-ink-muted">
          {isAr
            ? "تعديل تعليمات البوت وكتيب المبيعات لمدير العيادة فقط."
            : "Editing the bot's coaching and the sales playbook is limited to a clinic Admin."}
        </p>
      )}

      <BotWeekCard />
      <BotFunnelCard />

      {/* Answers a staff member marked wrong on the Chats page: the question, the answer, why. */}
      {flagged.length > 0 && (
        <section className="bg-surface rounded-2xl border border-line shadow-sm p-4 sm:p-5">
          <div className="flex items-center gap-2 mb-1">
            <ThumbsDown size={16} className="text-ink-body" />
            <h2 className="text-sm font-black text-ink">{isAr ? "ردود الفريق قال عليها غلط" : "Answers staff marked wrong"}</h2>
            <span className="text-[11px] font-black px-2 py-0.5 rounded-full bg-surface-muted text-ink-body">{flagged.length}</span>
          </div>
          <p className="text-xs text-ink-muted font-bold mb-3">
            {isAr
              ? "من زر 👎 تحت رد البوت في صفحة الشات. الرد اللي بيتكرر هنا هو اللي يستاهل حقيقة جاهزة أو تعليمة."
              : "From the 👎 under a bot reply on the Chats page. Whatever repeats here is worth a ready answer or a coaching line."}
          </p>
          <ul className="space-y-2">
            {flagged.slice(0, 12).map((f) => (
              <li key={f.id} className="rounded-xl bg-surface-subtle px-3 py-2 text-sm">
                <div className="flex items-baseline gap-2 text-[10px] font-bold text-slate-400 mb-1">
                  <span>{ago(f.atMs, isAr)}</span>
                  {f.reason && DOWN_LABEL[f.reason] && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#b3261e]/10 text-[#b3261e]">{isAr ? DOWN_LABEL[f.reason].ar : DOWN_LABEL[f.reason].en}</span>
                  )}
                  {f.name && <span>· {f.name}</span>}
                  <Link href={`/chats?chat=${encodeURIComponent(f.chatKey)}`} className="ms-auto underline text-ink-body">
                    {isAr ? "افتح الشات" : "Open chat"}
                  </Link>
                </div>
                {f.question && (
                  <p className="text-ink-body font-semibold" dir="auto">
                    <span className="text-slate-400">{isAr ? "المريض: " : "Patient: "}</span>
                    {f.question}
                  </p>
                )}
                <p className="text-ink font-medium" dir="auto">
                  <span className="text-slate-400">{isAr ? "البوت: " : "Bot: "}</span>
                  {f.text}
                </p>
              </li>
            ))}
            {flagged.length > 12 && (
              <li className="text-[11px] font-bold text-ink-muted">{isAr ? `و ${flagged.length - 12} كمان` : `and ${flagged.length - 12} more`}</li>
            )}
          </ul>
        </section>
      )}

      {/* Real conversations kept as regression cases. Replayed by scripts/probe-model-battery.mts. */}
      {cases.length > 0 && (
        <section className="bg-surface rounded-2xl border border-line shadow-sm p-4 sm:p-5">
          <div className="flex items-center gap-2 mb-1">
            <FlaskConical size={16} className="text-ink-body" />
            <h2 className="text-sm font-black text-ink">{isAr ? "حالات اختبار من محادثات حقيقية" : "Test cases from real chats"}</h2>
            <span className="text-[11px] font-black px-2 py-0.5 rounded-full bg-surface-muted text-ink-body">{cases.length}</span>
          </div>
          <p className="text-xs text-ink-muted font-bold mb-3">
            {isAr
              ? "اتحفظت من قايمة الشات، من غير أسماء ولا أرقام. أي تعديل على البوت بيتجرب عليها قبل ما يطلع."
              : "Saved from a chat's menu, names and numbers removed. Every change to the bot is tried against these before it ships."}
          </p>
          <ul className="space-y-1.5">
            {cases.slice(0, 12).map((c) => (
              <li key={c.id} className="flex items-center gap-3 text-sm">
                <span className="text-[10px] font-bold text-slate-400 shrink-0 w-16">{ago(c.atMs, isAr)}</span>
                <span className="text-ink font-medium bg-surface-subtle rounded-lg px-3 py-1.5 flex-1 truncate" dir="auto" title={c.turns.map((t) => t.q).join(" / ")}>
                  {c.turns[0]?.q || "—"}
                  <span className="text-slate-400 font-bold text-[11px]"> · {c.turns.length} {isAr ? "دور" : "turns"}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void removeCase(c.id)}
                  disabled={busy === c.id}
                  className="w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:text-[#b3261e] hover:bg-black/5 disabled:opacity-40"
                  title={isAr ? "احذف" : "Remove"}
                >
                  <Trash2 size={14} />
                </button>
              </li>
            ))}
            {cases.length > 12 && <li className="text-[11px] font-bold text-ink-muted pl-[4.75rem]">{isAr ? `و ${cases.length - 12} كمان` : `and ${cases.length - 12} more`}</li>}
          </ul>
        </section>
      )}

      {/* This morning's coaching suggestions from yesterday's chats. */}
      {coach.length > 0 && (
        <section className="bg-surface rounded-2xl border border-line shadow-sm p-4 sm:p-5">
          <div className="flex items-center gap-2 mb-1">
            <Sparkles size={16} className="text-ink-body" />
            <h2 className="text-sm font-black text-ink">{isAr ? "اقتراحات تدريب من محادثات امبارح" : "Coaching suggestions from yesterday's chats"}</h2>
          </div>
          <p className="text-xs text-ink-muted font-bold mb-3">
            {isAr ? "كل اقتراح مبني على حاجة حصلت فعلاً. اضغط «أضف» وهيتحط في تعليماتك للبوت فوراً." : "Each one is based on something that actually happened. Tap Add and it joins your coaching notes immediately."}
          </p>
          <ul className="space-y-2">
            {coach.slice(0, 6).map((c) => (
              <li key={c.id} className="rounded-xl border border-line bg-surface-subtle p-3">
                <p className="text-sm font-bold text-ink" dir="auto">{c.line}</p>
                <p className="mt-1 text-xs text-ink-muted" dir="auto">{c.why}</p>
                <div className="mt-2 flex items-center gap-2">
                  <button type="button" hidden={!canEditSettings} disabled={busy === c.id} onClick={() => void applyCoach(c)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-ink text-surface text-xs font-black disabled:opacity-50">
                    <Check size={13} /> {isAr ? "أضف للتعليمات" : "Add to coaching"}
                  </button>
                  <button type="button" disabled={busy === c.id} onClick={() => void dismissCoach(c)} className="px-3 py-1.5 rounded-lg border border-line text-xs font-bold text-ink-muted disabled:opacity-50">
                    {isAr ? "تجاهل" : "Dismiss"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Learned answers: what staff typed on a handed-off thread, awaiting one tap. */}
      <section className="bg-surface rounded-2xl border border-line shadow-sm p-4 sm:p-5">
        <div className="flex items-center gap-2 mb-1">
          <GraduationCap size={16} className="text-ink-body" />
          <h2 className="text-sm font-black text-ink">{isAr ? "إجابات اتعلمها من فريقك" : "Answers learned from your team"}</h2>
          {pending.length > 0 && (
            <span className="text-[11px] font-black px-2 py-0.5 rounded-full bg-warning-tint text-warning">{pending.length} {isAr ? "مستنية اعتماد" : "pending"}</span>
          )}
        </div>
        <p className="text-xs text-ink-muted font-bold mb-3">
          {isAr
            ? "لما موظف يرد على سؤال البوت حوّله، الرد بيظهر هنا. اعتمده (أو عدّله الأول) والبوت هيستخدمه المرة الجاية لوحده."
            : "When a staff member answers a question the bot handed over, the reply lands here. Approve it (edit first if you like) and the bot uses it next time by itself."}
        </p>
        {knowledge.length === 0 ? (
          <p className="text-xs text-slate-400 font-bold py-3">{isAr ? "لسه مفيش إجابات من الفريق." : "No staff answers yet."}</p>
        ) : (
          <ul className="space-y-3">
            {[...pending, ...approved].slice(0, 30).map((k) => (
              <li key={k.id} className={`rounded-xl border p-3 ${k.status === "pending" ? "border-warning/30 bg-warning-tint/30" : "border-line bg-surface-subtle"}`}>
                <div className="flex items-baseline justify-between gap-2 flex-wrap">
                  <p className="text-sm font-bold text-ink" dir="auto">س: {k.question}</p>
                  <span className="text-[10px] font-bold text-slate-400">{k.staffName ? `${k.staffName} · ` : ""}{ago(k.atMs, isAr)}</span>
                </div>
                {k.status === "pending" ? (
                  <textarea
                    dir="auto"
                    rows={2}
                    className="mt-2 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink resize-y"
                    value={drafts[k.id] ?? k.answer}
                    onChange={(e) => setDrafts((d) => ({ ...d, [k.id]: e.target.value }))}
                  />
                ) : (
                  <p className="mt-1 text-sm text-ink-body" dir="auto">ج: {k.answer}</p>
                )}
                <div className="mt-2 flex items-center gap-2">
                  {k.status === "pending" && (
                    <button
                      type="button"
                      disabled={busy === k.id}
                      onClick={() => void approve(k)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-ink text-surface text-xs font-black disabled:opacity-50"
                    >
                      <Check size={13} /> {isAr ? "اعتمد" : "Approve"}
                    </button>
                  )}
                  {k.status === "approved" && <span className="text-[11px] font-black text-success">{isAr ? "معتمد ✓" : "Approved ✓"}</span>}
                  <button
                    type="button"
                    disabled={busy === k.id}
                    onClick={() => void remove(k)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-line text-xs font-bold text-ink-muted hover:text-danger disabled:opacity-50"
                  >
                    <Trash2 size={13} /> {isAr ? "حذف" : "Delete"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* The playbook: distilled weekly from real outcomes, editable by the owner. */}
      <section className="bg-surface rounded-2xl border border-line shadow-sm p-4 sm:p-5">
        <div className="flex items-center gap-2 mb-1">
          <BookOpen size={16} className="text-ink-body" />
          <h2 className="text-sm font-black text-ink">{isAr ? "كتيب المبيعات (بيتعلم من النتايج)" : "Sales playbook (learned from outcomes)"}</h2>
        </div>
        <p className="text-xs text-ink-muted font-bold mb-3">
          {stats
            ? isAr
              ? `آخر ٣٠ يوم: ${stats.conversations} محادثة بالذكاء الاصطناعي — ${stats.booked} اتحجزت، ${stats.quiet} سكتت، ${stats.handoff} اتحوّلت لموظف.`
              : `Last 30 days: ${stats.conversations} AI conversations — ${stats.booked} booked, ${stats.quiet} went quiet, ${stats.handoff} handed to a person.`
            : isAr
              ? "بيتجمع كل أسبوع من المحادثات الحقيقية. لسه مفيش إحصائيات."
              : "Compiled weekly from real conversations. No statistics yet."}
          {stats && stats.conversations < threshold
            ? isAr
              ? ` بيتكتب أول ما يوصل ${threshold} محادثة (${stats.conversations}/${threshold}).`
              : ` Written once there are ${threshold} conversations (${stats.conversations}/${threshold}).`
            : ""}
        </p>
        {playbookText || playbookDraft !== null ? (
          <>
            <textarea
              dir="auto"
              rows={8}
              className="w-full rounded-lg border border-line bg-surface-subtle px-3 py-2 text-sm text-ink resize-y leading-relaxed"
              value={playbookDraft ?? playbookText}
              onChange={(e) => setPlaybookDraft(e.target.value)}
            />
            <div className="mt-2 flex items-center gap-3">
              <button
                type="button"
                hidden={!canEditSettings}
                disabled={playbookDraft === null || busy === "playbook"}
                onClick={() => void savePlaybook()}
                className="px-3 py-1.5 rounded-lg bg-ink text-surface text-xs font-black disabled:opacity-40"
              >
                {isAr ? "حفظ تعديلي" : "Save my edit"}
              </button>
              {playbook?.generatedAt && (
                <span className="text-[11px] text-slate-400 font-bold">
                  {isAr ? "اتكتب تلقائياً " : "Generated "}{ago(playbook.generatedAt.seconds * 1000, isAr)}
                  {playbook?.editedText ? (isAr ? " · معدّل بواسطتك" : " · edited by you") : ""}
                </span>
              )}
            </div>
          </>
        ) : (
          <button type="button" onClick={() => setPlaybookDraft("")} className="text-xs font-bold text-ink-body underline">
            {isAr ? "اكتب كتيب مبيعات بنفسك دلوقتي" : "Write a playbook yourself now"}
          </button>
        )}
      </section>

      {loading ? null : rows.length === 0 ? (
        <div className="text-center py-16 bg-surface rounded-2xl border border-dashed border-line">
          <Bot className="mx-auto mb-2 text-slate-300" size={28} />
          <p className="text-slate-400 font-bold text-sm">
            {isAr ? "مفيش أسئلة البوت وقع فيها لسه 👌" : "Nothing the bot has stumbled on yet 👌"}
          </p>
        </div>
      ) : (
        grouped.map((g) => (
          <section key={g.en} className="bg-surface rounded-2xl border border-line shadow-sm p-4 sm:p-5">
            <div className="flex items-center gap-2 mb-1">
              <h2 className="text-sm font-black text-ink">{isAr ? g.ar : g.en}</h2>
              <span className="text-[11px] font-black px-2 py-0.5 rounded-full bg-surface-muted text-ink-body">{g.items.length}</span>
            </div>
            <p className="text-xs text-ink-muted font-bold mb-3">{isAr ? g.hint.ar : g.hint.en}</p>
            <ul className="space-y-1.5">
              {g.items.slice(0, 12).map((m) => (
                <li key={m.id} className="flex items-baseline gap-3 text-sm">
                  <span className="text-[10px] font-bold text-slate-400 shrink-0 w-16">{ago(m.atMs, isAr)}</span>
                  <span className="text-ink font-medium bg-surface-subtle rounded-lg px-3 py-1.5 flex-1" dir="auto">
                    {m.text}
                  </span>
                </li>
              ))}
              {g.items.length > 12 && (
                <li className="text-[11px] font-bold text-ink-muted pl-[4.75rem]">
                  {isAr ? `و ${g.items.length - 12} كمان` : `and ${g.items.length - 12} more`}
                </li>
              )}
            </ul>
          </section>
        ))
      )}
      {!loading && notPatientRows.length > 0 && (
        <details className="bg-surface rounded-2xl border border-line p-4 sm:p-5">
          <summary className="cursor-pointer text-sm font-black text-ink">
            {isAr ? "مش مرضى" : "Not patients"}{" "}
            <span className="text-[11px] font-black px-2 py-0.5 rounded-full bg-surface-muted text-ink-body">{notPatientRows.length}</span>
          </summary>
          <p className="text-xs text-ink-muted font-bold mt-2 mb-3">
            {isAr ? "شركات، طلبات شغل وتحيات الإعلانات — البوت مش مطلوب يتعلم منهم." : "Sales calls, job requests and ad greetings — the bot does not learn from these."}
          </p>
          <ul className="space-y-1.5">
            {notPatientRows.slice(0, 12).map((m) => (
              <li key={m.id} className="flex items-baseline gap-3 text-sm">
                <span className="text-[10px] font-bold text-slate-400 shrink-0 w-16">{ago(m.atMs, isAr)}</span>
                <span className="text-ink-body bg-surface-subtle rounded-lg px-3 py-1.5 flex-1" dir="auto">{m.text}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
