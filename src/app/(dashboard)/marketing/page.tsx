"use client";

import { useClinic } from "@/context/ClinicContext";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  Loader2, Copy, Check, X, Sparkles, AlertTriangle, Star,
  Send, UserX, ClipboardList, Cake, Armchair, ThumbsDown,
  QrCode, Printer, Link2, Search, Megaphone, BarChart3, type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import QRCode from "qrcode";
import AnalysisTab from "@/components/marketing/analysis/AnalysisTab";
import AdsTab from "@/components/marketing/ads/AdsTab";
import BranchSelector from "@/components/shared/BranchSelector";
import BranchTabs from "@/components/finance/BranchTabs";
import { useActiveBranch } from "@/lib/useActiveBranch";
import { holdsPermission } from "@/lib/permissions";
import { getDocs, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc, where } from "firebase/firestore";
import { auth } from "@/lib/firebase";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { useLanguage } from "@/context/LanguageContext";
import { useAuth } from "@/context/AuthContext";
import { useUI } from "@/context/UIContext";
import PermissionGuard from "@/components/PermissionGuard";
import PageHeader from "@/components/dashboard/PageHeader";
import { FeatureLocked } from "@/components/FeatureGate";
import { hasFeature } from "@/lib/subscriptions";
import { logActivity } from "@/lib/logger";
import {
  CAMPAIGN_SEGMENTS,
  type CampaignSegment, type CampaignRecipient, type MarketingCampaign,
} from "@/types/marketing";
import { handleWhatsAppApiResult } from "@/lib/whatsappManual";

/* ---------------------------------- date helpers ---------------------------------- */

const pad = (n: number) => String(n).padStart(2, "0");
const toYmd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayYmd = () => toYmd(new Date());
const addDaysYmd = (base: string, days: number) => {
  const [y, m, d] = base.split("-").map(Number);
  return toYmd(new Date(y, (m || 1) - 1, (d || 1) + days));
};

/* ------------------------------------ the page ------------------------------------ */

type Tab = "analysis" | "ads" | "campaigns" | "birthdays" | "reviews" | "referrals";

/** One row of clinics/{id}/review_requests — written by the nightly robot and the public page. */
type ReviewRequest = {
  id: string;
  patientId: string;
  patientName: string;
  phone: string;
  appointmentDate?: string;
  status: "queued" | "rated";
  rating?: number;
  feedback?: string;
  handled?: boolean;
  createdAt?: unknown;
  ratedAt?: unknown;
};

type CampaignDraft = {
  id: string;
  patientId: string;
  patientName: string;
  phone: string;
  body: string;
  status: string;
  context?: { campaignId?: string; campaignName?: string } | null;
};

export default function MarketingPage() {
  const { language } = useLanguage();
  const isAr = language === "ar";
  const { user } = useAuth();
  const { clinic, clinicId, isAdmin, role } = useClinic();
  const { showToast } = useUI();
  // The Analysis tab's branch switch, Finance's way: the same remembered branch as the dashboard.
  const { branches, allowedBranches, activeBranchId, setActiveBranchId, canChooseAll } = useActiveBranch();

  const unlocked = hasFeature(clinic, "marketingText");
  /** Money and patient names per ad: the Owner and Admins always, anyone else by `marketing.analysis`. */
  const canSeeAnalysis = isAdmin || holdsPermission(role, user?.permissions, "marketing.analysis");
  /**
   * Media buying (the Ads tab: report, Advisor, Autopilot) is switched off for everyone: the owner
   * removed it 2026-12-21, and its morning and every-30-minutes jobs are gone from vercel.json.
   * The code stays; to bring it back, restore `isAdmin || holdsPermission(role, user?.permissions, "marketing.ads")`.
   */
  const canSeeAds: boolean = false;

  // The tab someone picked; until they pick one, Analysis for whoever may see it, else Follow-ups.
  // Derived rather than set once: the role can arrive after the first render, and an Owner must
  // still land on Analysis rather than stay on the tab chosen before it was known.
  const [pickedTab, setTab] = useState<Tab | null>(null);
  const tab: Tab =
    pickedTab && (pickedTab !== "analysis" || canSeeAnalysis) && (pickedTab !== "ads" || canSeeAds) ? pickedTab : canSeeAnalysis ? "analysis" : "campaigns";
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const [copiedKey, setCopiedKey] = useState("");

  useEffect(() => setPortalTarget(document.body), []);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(""), 1500);
      showToast(isAr ? "تم النسخ" : "Copied", "success");
    } catch {
      showToast(isAr ? "تعذر النسخ" : "Could not copy", "error");
    }
  };

  /* ------- campaigns state ------- */

  const [campaigns, setCampaigns] = useState<MarketingCampaign[]>([]);
  const [campaignDrafts, setCampaignDrafts] = useState<CampaignDraft[]>([]);
  const [campSegment, setCampSegment] = useState<CampaignSegment | null>(null);
  const [campScanning, setCampScanning] = useState(false);
  const [campRecipients, setCampRecipients] = useState<CampaignRecipient[] | null>(null);
  const [campSelected, setCampSelected] = useState<Record<string, boolean>>({});
  const [campName, setCampName] = useState("");
  const [campBody, setCampBody] = useState("");
  const [campLaunching, setCampLaunching] = useState(false);
  const [busyDraft, setBusyDraft] = useState<string | null>(null);
  const [campDraftEdits, setCampDraftEdits] = useState<Record<string, string>>({});
  const [emptyChair, setEmptyChair] = useState<{ date: string; count: number; avg: number } | null>(null);

  useEffect(() => {
    if (!user || !unlocked) return;
    const q1 = query(getClinicCollection("marketing_campaigns"), orderBy("createdAt", "desc"));
    const unsub1 = onSnapshot(q1, (snap) =>
      setCampaigns(snap.docs.map((d) => ({ id: d.id, ...d.data() } as MarketingCampaign)))
    );
    // The clinic's campaign drafts, live: powers both the review queue and per-campaign progress.
    const q2 = query(getClinicCollection("message_drafts"), where("reason", "==", "marketing_campaign"));
    const unsub2 = onSnapshot(q2, (snap) =>
      setCampaignDrafts(snap.docs.map((d) => ({ id: d.id, ...d.data() } as CampaignDraft)))
    );
    return () => {
      unsub1();
      unsub2();
    };
  }, [user, unlocked]);

  /** Occupancy check: is one of the next 7 days clearly emptier than that weekday usually is? */
  useEffect(() => {
    if (!user || !unlocked) return;
    const today = todayYmd();
    (async () => {
      try {
        const [upSnap, pastSnap] = await Promise.all([
          getDocs(query(getClinicCollection("appointments"), where("date", ">=", today), where("date", "<=", addDaysYmd(today, 6)))),
          getDocs(query(getClinicCollection("appointments"), where("date", ">=", addDaysYmd(today, -28)), where("date", "<", today))),
        ]);
        const countReal = (snap: typeof upSnap) => {
          const perDate = new Map<string, number>();
          snap.forEach((doc) => {
            const d = doc.data() as { date?: string; status?: string };
            if (!d.date || d.status === "Cancelled" || d.status === "No Show") return;
            perDate.set(d.date, (perDate.get(d.date) || 0) + 1);
          });
          return perDate;
        };
        const upcoming = countReal(upSnap);
        const past = countReal(pastSnap);

        const weekdayAvg = new Map<number, number>();
        for (let w = 0; w < 7; w++) {
          let sum = 0;
          for (let i = 1; i <= 28; i++) {
            const d = addDaysYmd(today, -i);
            if (new Date(d + "T00:00:00").getDay() === w) sum += past.get(d) || 0;
          }
          weekdayAvg.set(w, sum / 4);
        }

        for (let i = 1; i <= 6; i++) {
          const d = addDaysYmd(today, i);
          const w = new Date(d + "T00:00:00").getDay();
          const avg = weekdayAvg.get(w) || 0;
          if (avg < 2) continue; // closed or barely-used day — nothing to fill
          const count = upcoming.get(d) || 0;
          if (count <= avg * 0.5) {
            setEmptyChair({ date: d, count, avg: Math.round(avg * 10) / 10 });
            return;
          }
        }
        setEmptyChair(null);
      } catch {
        setEmptyChair(null);
      }
    })();
  }, [user, unlocked]);

  const scanSegment = async (segment: CampaignSegment) => {
    setCampSegment(segment);
    setCampRecipients(null);
    setCampScanning(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch("/api/marketing/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ clinicId, action: "scan", segment }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || (isAr ? "فشل الفحص." : "Scan failed."));
      const recipients: CampaignRecipient[] = data.recipients || [];
      setCampRecipients(recipients);
      setCampSelected(Object.fromEntries(recipients.map((r) => [r.patientId, true])));
      const seg = CAMPAIGN_SEGMENTS.find((s) => s.id === segment);
      setCampName(`${seg ? (isAr ? seg.ar : seg.en) : segment} — ${todayYmd()}`);
      setCampBody("");
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), "error");
      setCampSegment(null);
    } finally {
      setCampScanning(false);
    }
  };

  const launchCampaign = async () => {
    if (!campSegment || !campRecipients) return;
    const chosen = campRecipients.filter((r) => campSelected[r.patientId]);
    if (!campName.trim() || !campBody.trim() || chosen.length === 0) return;
    setCampLaunching(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch("/api/marketing/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          clinicId,
          action: "launch",
          segment: campSegment,
          name: campName.trim(),
          body: campBody,
          recipients: chosen,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || (isAr ? "فشل الإطلاق." : "Launch failed."));
      void logActivity(
        { uid: user?.uid, name: user?.name, role: user?.role },
        "Marketing campaign launched",
        `${campName.trim()} → ${data.created} drafts`
      );
      // Two kinds of "left out", named separately: a duplicate is a bookkeeping detail, a patient
      // who asked not to be messaged is a promise the clinic kept.
      const optedOut = Number(data.skippedOptedOut) || 0;
      showToast(
        isAr
          ? `تم تجهيز ${data.created} رسالة للمراجعة${data.skipped ? ` (${data.skipped} مكررة تم تخطيها)` : ""}${optedOut ? ` · ${optedOut} طلبوا عدم المراسلة وتم استبعادهم` : ""}`
          : `${data.created} messages queued for review${data.skipped ? ` (${data.skipped} duplicates skipped)` : ""}${optedOut ? ` · ${optedOut} asked not to be messaged and were left out` : ""}`,
        "success"
      );
      setCampSegment(null);
      setCampRecipients(null);
      setCampBody("");
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setCampLaunching(false);
    }
  };

  /** Same approve/reject flow as Reactivation — one draft, one human decision. */
  const resolveCampaignDraft = async (draft: CampaignDraft, decision: "approve" | "reject", editedBody?: string) => {
    if (busyDraft) return;
    setBusyDraft(draft.id);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch("/api/message-drafts", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ clinicId, draftId: draft.id, decision, editedBody, userName: user?.name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || "Could not update that draft");
      if (data.status === "manual") {
        handleWhatsAppApiResult({ manual: true, phone: data.phone, text: data.body }, draft.patientName);
        showToast(isAr ? "افتح واتساب من الرسالة عشان تبعت" : "Open WhatsApp from the prompt to send it", "info");
        return;
      }
      showToast(
        decision === "approve" ? (isAr ? "تم الإرسال" : "Sent") : isAr ? "تم الاستبعاد" : "Dismissed",
        "success"
      );
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusyDraft(null);
    }
  };

  /* ------- automations (the scheduled robots; toggles live in marketing_settings/automations) ------- */

  type Automations = {
    reviewEnabled?: boolean;
    birthdayEnabled?: boolean;
    birthdayTemplate?: string;
    leadAlerts?: boolean;
  };
  const [automations, setAutomations] = useState<Automations>({});

  useEffect(() => {
    if (!user || !unlocked) return;
    const unsub = onSnapshot(getClinicDoc("marketing_settings", "automations"), (snap) => {
      setAutomations(snap.exists() ? (snap.data() as Automations) : {});
    });
    return () => unsub();
  }, [user, unlocked]);

  const saveAutomation = async (patch: Automations) => {
    try {
      await setDoc(
        getClinicDoc("marketing_settings", "automations"),
        { ...patch, updatedAt: serverTimestamp(), updatedBy: user?.uid || "" },
        { merge: true }
      );
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), "error");
    }
  };

  /* ------- reviews history ------- */

  const [reviews, setReviews] = useState<ReviewRequest[]>([]);
  /** The on-camera interview modal for 5-star patients — static questions, zero AI cost. */
  const [interviewFor, setInterviewFor] = useState<ReviewRequest | null>(null);

  const INTERVIEW_QUESTIONS = isAr
    ? [
        "إيه اللي خلاك تختار عيادتنا في الأول؟",
        "إيه اللي كنت خايف منه قبل ما تيجي؟ وحصل إيه فعلاً؟",
        "احكيلنا إحساسك لما شفت النتيجة.",
        "لو حد متردد يعالج أسنانه، تقوله إيه؟",
      ]
    : [
        "What made you choose our clinic in the first place?",
        "What were you worried about before coming — and what actually happened?",
        "Tell us how it felt when you saw the result.",
        "What would you say to someone hesitating about treatment?",
      ];

  useEffect(() => {
    if (!user || !unlocked) return;
    const q = query(getClinicCollection("review_requests"), orderBy("createdAt", "desc"));
    const unsub = onSnapshot(q, (snap) =>
      setReviews(snap.docs.map((d) => ({ id: d.id, ...d.data() } as ReviewRequest)))
    );
    return () => unsub();
  }, [user, unlocked]);

  const reviewStats = useMemo(() => {
    const rated = reviews.filter((r) => r.status === "rated" && typeof r.rating === "number");
    const happy = rated.filter((r) => (r.rating || 0) >= 4);
    const unhappy = rated.filter((r) => (r.rating || 0) <= 3);
    const unhandled = unhappy.filter((r) => !r.handled);
    const avg = rated.length ? rated.reduce((s, r) => s + (r.rating || 0), 0) / rated.length : 0;
    return {
      asked: reviews.length,
      rated: rated.length,
      happy: happy.length,
      unhappy: unhappy.length,
      unhandled: unhandled.length,
      avg: Math.round(avg * 10) / 10,
    };
  }, [reviews]);

  /* ------- referral cards ------- */

  // Read the first time the Referrals tab opens. The patients back the search box, capped the same
  // way the patients screen caps its own name search. The leads are only the ones a referral link
  // brought: the public referral page is the one writer of `referredByPatientId`, so a range on it
  // reads those and nothing else, for every month — the champions are an all-time list.
  const [refData, setRefData] = useState<{
    patients: { id: string; name: string; phone: string }[];
    leads: Record<string, unknown>[];
  } | null>(null);
  const [refLoading, setRefLoading] = useState(false);
  /** A failed read stays failed until someone taps "Try again" — never an automatic re-read loop. */
  const [refFailed, setRefFailed] = useState(false);

  useEffect(() => {
    if (tab !== "referrals" || refData || refLoading || refFailed || !user || !unlocked) return;
    setRefLoading(true);
    Promise.all([
      getDocs(query(getClinicCollection("patients"), orderBy("name"))),
      getDocs(query(getClinicCollection("leads"), where("referredByPatientId", ">", ""))),
    ])
      .then(([patientsSnap, leadsSnap]) => {
        setRefData({
          patients: patientsSnap.docs.map((d) => {
            const p = d.data() as { name?: unknown; phone?: unknown; phoneNumber?: unknown };
            return { id: d.id, name: String(p.name || ""), phone: String(p.phone || p.phoneNumber || "") };
          }),
          leads: leadsSnap.docs.map((d) => d.data() as Record<string, unknown>),
        });
      })
      .catch(() => {
        setRefFailed(true);
        showToast(isAr ? "تعذر تحميل البيانات" : "Could not load the data", "error");
      })
      .finally(() => setRefLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, refData, refLoading, refFailed, user, unlocked]);

  const [refSearch, setRefSearch] = useState("");
  const [refSelected, setRefSelected] = useState<{ id: string; name: string } | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState("");

  const referralLink = refSelected
    ? `${typeof window !== "undefined" ? window.location.origin : ""}/refer/${clinicId}/${refSelected.id}`
    : "";

  useEffect(() => {
    if (!referralLink) {
      setQrDataUrl("");
      return;
    }
    QRCode.toDataURL(referralLink, { width: 480, margin: 1, color: { dark: "#0f172a" } })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(""));
  }, [referralLink]);

  const refMatches = useMemo(() => {
    const q = refSearch.trim().toLowerCase();
    if (!refData || q.length < 2) return [];
    return refData.patients
      .filter((p) => p.name.toLowerCase().includes(q) || p.phone.includes(q))
      .slice(0, 6);
  }, [refSearch, refData]);

  const topReferrers = useMemo(() => {
    if (!refData) return [];
    const byRef = new Map<string, { name: string; total: number; won: number }>();
    refData.leads.forEach((l) => {
      const rid = String(l.referredByPatientId || "");
      if (!rid) return;
      const row = byRef.get(rid) || { name: String(l.referredByName || "Unknown"), total: 0, won: 0 };
      row.total++;
      if (l.stage === "won") row.won++;
      byRef.set(rid, row);
    });
    return Array.from(byRef.values()).sort((a, b) => b.won - a.won || b.total - a.total).slice(0, 8);
  }, [refData]);

  const printReferralCard = () => {
    if (!refSelected || !qrDataUrl) return;
    const clinicName = clinic?.name || "";
    const w = window.open("", "_blank", "width=480,height=640");
    if (!w) return;
    w.document.write(`<!doctype html><html dir="rtl"><head><title>Referral card</title><style>
      body{font-family:'Segoe UI',Tahoma,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#fff}
      .card{width:340px;border:2px solid #0f172a;border-radius:20px;padding:28px;text-align:center}
      .clinic{font-size:15px;font-weight:800;color:#059669;letter-spacing:.5px;margin-bottom:6px}
      h1{font-size:19px;color:#0f172a;margin:0 0 4px}
      .sub{font-size:12px;color:#64748b;font-weight:700;margin-bottom:16px}
      img{width:220px;height:220px}
      .from{font-size:12px;color:#334155;font-weight:800;margin-top:12px}
      .link{font-size:9px;color:#94a3b8;margin-top:8px;word-break:break-all;direction:ltr}
    </style></head><body><div class="card">
      <div class="clinic">${clinicName}</div>
      <h1>امسح الكود واحجز كشفك 🦷</h1>
      <div class="sub">Scan to book your visit</div>
      <img src="${qrDataUrl}" alt="QR"/>
      <div class="from">ترشيح من: ${refSelected.name}</div>
      <div class="link">${referralLink}</div>
    </div><script>window.onload=function(){window.print()}</script></body></html>`);
    w.document.close();
  };

  const pendingCampaignDrafts = useMemo(
    () => campaignDrafts.filter((d) => d.status === "pending_review"),
    [campaignDrafts]
  );

  const campaignProgress = useMemo(() => {
    const map = new Map<string, { sent: number; pending: number; rejected: number }>();
    for (const d of campaignDrafts) {
      const cid = d.context?.campaignId;
      if (!cid) continue;
      const row = map.get(cid) || { sent: 0, pending: 0, rejected: 0 };
      if (d.status === "sent") row.sent++;
      else if (d.status === "pending_review" || d.status === "approved") row.pending++;
      else if (d.status === "rejected" || d.status === "failed") row.rejected++;
      map.set(cid, row);
    }
    return map;
  }, [campaignDrafts]);

  /* ---------------------------------- rendering ---------------------------------- */

  if (clinic && !unlocked) {
    return (
      <FeatureLocked feature="marketingText" />
    );
  }

  const tabs: { id: Tab; icon: LucideIcon; en: string; ar: string }[] = [
    ...(canSeeAnalysis ? [{ id: "analysis" as const, icon: BarChart3, en: "Analysis", ar: "التحليل" }] : []),
    ...(canSeeAds ? [{ id: "ads" as const, icon: Megaphone, en: "Ads", ar: "الإعلانات" }] : []),
    { id: "campaigns", icon: Send, en: "Follow-ups", ar: "متابعة المرضى" },
    { id: "birthdays", icon: Cake, en: "Birthdays", ar: "أعياد الميلاد" },
    { id: "reviews", icon: Star, en: "Reviews", ar: "التقييمات" },
    { id: "referrals", icon: QrCode, en: "Referrals", ar: "الترشيحات" },
  ];

  const SEGMENT_ICONS: Record<CampaignSegment, LucideIcon> = {
    dormant: UserX,
    unfinished_treatment: ClipboardList,
    birthdays: Cake,
  };

  const selectCls =
    "w-full bg-surface border border-line rounded-xl px-3 py-2.5 text-sm font-bold text-slate-700 outline-none focus:border-emerald-400";
  const labelCls = "block text-xs font-black text-ink-muted mb-1.5";

  return (
    <PermissionGuard permission="access.marketing">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 xl:px-10 py-5 sm:py-8">
        <PageHeader
          title={isAr ? "التسويق" : "Marketing"}
          subtitle={
            canSeeAnalysis
              ? isAr
                ? "إعلاناتك ومصادرك جابت كام مريض وكام فلوس، ومعاها متابعة المرضى وأعياد الميلاد والتقييمات والترشيحات"
                : "Which ads and sources bring patients and money, plus follow-ups, birthdays, reviews and referrals"
              : isAr
                ? "متابعة المرضى وأعياد الميلاد والتقييمات والترشيحات"
                : "Follow-ups, birthdays, reviews and referrals"
          }
        >
          {/* Which branch the analysis is for, as on Finance: tabs for the owner, the fixed pill for
              everyone else, nothing for a single-site clinic. Only the Analysis tab reads it. */}
          {tab === "analysis" &&
            (canChooseAll ? (
              <BranchTabs branches={allowedBranches} value={activeBranchId} onChange={setActiveBranchId} />
            ) : (
              <BranchSelector branches={branches} allowed={allowedBranches} value={activeBranchId} onChange={setActiveBranchId} allowAll={canChooseAll} compact />
            ))}
        </PageHeader>

        {/* Tabs */}
        <div className="flex items-center gap-1.5 mb-6 bg-surface border border-line rounded-2xl p-1.5 w-fit max-w-full overflow-x-auto">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-black whitespace-nowrap transition-colors ${
                tab === t.id ? "bg-slate-900 text-white" : "text-slate-500 hover:bg-slate-50"
              }`}
            >
              <t.icon size={14} /> {isAr ? t.ar : t.en}
            </button>
          ))}
        </div>

        {/* ============================== ANALYSIS ============================== */}
        {tab === "analysis" && clinicId && <AnalysisTab clinicId={clinicId} isAr={isAr} canEditSpend={isAdmin} />}

        {/* ============================== ADS (media buying) ============================== */}
        {tab === "ads" && clinicId && canSeeAds && <AdsTab clinicId={clinicId} isAr={isAr} />}

        {/* ======================= FOLLOW-UPS (tab id "campaigns") ======================= */}
        {tab === "campaigns" && (
          <div className="space-y-5">
            {/* Empty-chair alert */}
            {emptyChair && !campSegment && (
              <div className="flex items-center gap-3 bg-surface border border-amber-200 rounded-2xl px-4 py-3.5">
                <div className="w-10 h-10 bg-amber-50 text-amber-600 rounded-2xl flex items-center justify-center shrink-0">
                  <Armchair size={18} />
                </div>
                <p className="text-sm font-bold text-slate-700 flex-1">
                  {isAr
                    ? `يوم ${new Date(emptyChair.date + "T00:00:00").toLocaleDateString("ar-EG", { weekday: "long", day: "numeric", month: "long" })} شكله هادي — ${emptyChair.count} حجز مقابل ${emptyChair.avg} في المعتاد. نبعت عرض يملأ الكراسي؟`
                    : `${new Date(emptyChair.date + "T00:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })} looks slow — ${emptyChair.count} booked vs the usual ${emptyChair.avg}. Send an offer to fill the chairs?`}
                </p>
                <button
                  onClick={() => void scanSegment("dormant")}
                  className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-black transition-colors shrink-0"
                >
                  {isAr ? "ابدأ حملة" : "Start a campaign"}
                </button>
              </div>
            )}

            {/* Everyone, not a segment: the broadcast lives on the WhatsApp page, where it is paced. */}
            {!campSegment && isAdmin && (
              <Link
                href="/chats/broadcast"
                className="flex items-center gap-3 rounded-2xl bg-ink-slab px-5 py-4 text-white transition hover:bg-ink-strong"
              >
                <Megaphone size={18} className="shrink-0" />
                <span className="flex-1">
                  <span className="block text-sm font-black">{isAr ? "رسالة لكل المرضى" : "Message all patients"}</span>
                  <span className="block text-xs text-white/60">
                    {isAr
                      ? "اكتب رسالة واحدة والسيستم يبعتها لكل مرضاك على مهل من رقم العيادة — بأمان."
                      : "Write one message; the system sends it to every patient slowly, from the clinic's number — safely."}
                  </span>
                </span>
              </Link>
            )}

            {/* Segment picker */}
            {!campSegment && (
              <div className="grid sm:grid-cols-3 gap-4">
                {CAMPAIGN_SEGMENTS.map((seg) => {
                  const Icon = SEGMENT_ICONS[seg.id];
                  return (
                    <button
                      key={seg.id}
                      onClick={() => void scanSegment(seg.id)}
                      className="bg-white rounded-3xl border border-slate-200 hover:border-emerald-300 p-5 text-start transition-colors group"
                    >
                      <div className="w-10 h-10 bg-slate-100 text-slate-600 rounded-2xl flex items-center justify-center mb-3 group-hover:bg-emerald-500 group-hover:text-white transition-colors">
                        <Icon size={18} />
                      </div>
                      <h3 className="text-sm font-black text-slate-900 mb-1">{isAr ? seg.ar : seg.en}</h3>
                      <p className="text-xs font-bold text-slate-400 leading-relaxed">{isAr ? seg.descAr : seg.descEn}</p>
                      <p className="text-[11px] font-black text-emerald-600 mt-3">
                        {isAr ? "افحص من ينطبق عليهم ←" : "Scan who qualifies →"}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}

            {campScanning && (
              <div className="bg-surface rounded-3xl border border-line p-10 text-center">
                <Loader2 size={28} className="mx-auto text-emerald-500 animate-spin mb-3" />
                <p className="text-sm font-black text-ink-body">
                  {isAr ? "جارٍ فحص سجلات المرضى…" : "Scanning patient records…"}
                </p>
              </div>
            )}

            {/* Compose + recipients */}
            {campSegment && campRecipients && (
              <div className="grid lg:grid-cols-[1fr_340px] gap-5 items-start">
                <div className="bg-surface rounded-3xl border border-line p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-black text-ink">
                      {isAr ? "رسالة الحملة" : "Campaign message"}
                    </h3>
                    <button
                      onClick={() => { setCampSegment(null); setCampRecipients(null); }}
                      className="text-xs font-black text-slate-400 hover:text-ink-body"
                    >
                      {isAr ? "← رجوع للقوائم" : "← back to audiences"}
                    </button>
                  </div>

                  <div>
                    <label className={labelCls}>{isAr ? "اسم الحملة (داخلي)" : "Campaign name (internal)"}</label>
                    <input value={campName} onChange={(e) => setCampName(e.target.value)} dir="auto" className={selectCls} maxLength={120} />
                  </div>

                  <div>
                    <label className={labelCls}>
                      {isAr ? "نص الرسالة — {{patient_name}} يتبدل باسم كل مريض تلقائياً" : "Message text — {{patient_name}} becomes each patient's real name"}
                    </label>
                    <textarea
                      value={campBody}
                      onChange={(e) => setCampBody(e.target.value)}
                      rows={6}
                      dir="auto"
                      className="w-full bg-surface-subtle border border-line rounded-xl p-3 text-sm text-slate-800 leading-relaxed outline-none focus:border-emerald-400 resize-y"
                    />
                  </div>

                  <button
                    onClick={launchCampaign}
                    disabled={campLaunching || !campBody.trim() || !campName.trim() || campRecipients.filter((r) => campSelected[r.patientId]).length === 0}
                    className="w-full flex items-center justify-center gap-2 py-3.5 rounded-2xl bg-emerald-500 hover:bg-emerald-600 text-white font-black text-sm transition-colors disabled:opacity-50"
                  >
                    {campLaunching ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                    {isAr
                      ? `تجهيز ${campRecipients.filter((r) => campSelected[r.patientId]).length} رسالة للمراجعة`
                      : `Queue ${campRecipients.filter((r) => campSelected[r.patientId]).length} messages for review`}
                  </button>
                  <p className="text-[11px] font-bold text-slate-400 leading-relaxed">
                    {isAr
                      ? "لا يُرسل شيء تلقائياً: كل رسالة تظهر في قائمة المراجعة بالأسفل، وتُبعت واحدة واحدة. الإرسال بإيقاع بشري يحمي رقم الواتساب من الحظر."
                      : "Nothing sends automatically: every message lands in the review queue below and goes out one by one. A human pace protects the clinic's WhatsApp number from being flagged."}
                  </p>
                </div>

                {/* Recipients */}
                <div className="bg-surface rounded-3xl border border-line p-5">
                  <h3 className="text-sm font-black text-ink mb-3">
                    {isAr ? `المستلمون (${campRecipients.length})` : `Recipients (${campRecipients.length})`}
                  </h3>
                  {campRecipients.length === 0 ? (
                    <p className="text-xs font-bold text-slate-400">
                      {isAr ? "لا يوجد أحد ينطبق عليه هذا التصنيف حالياً 🎉" : "Nobody currently matches this audience 🎉"}
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-[420px] overflow-y-auto">
                      {campRecipients.map((r) => (
                        <label key={r.patientId} className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-surface-subtle cursor-pointer">
                          <input
                            type="checkbox"
                            checked={!!campSelected[r.patientId]}
                            onChange={(e) => setCampSelected((p) => ({ ...p, [r.patientId]: e.target.checked }))}
                            className="w-4 h-4 accent-emerald-500 shrink-0"
                          />
                          <div className="min-w-0">
                            <p dir="auto" className="text-xs font-black text-slate-800 truncate">{r.name}</p>
                            <p className="text-[10px] font-bold text-slate-400 truncate" dir="ltr">
                              {r.phone}{r.detail ? ` · ${r.detail}` : ""}
                            </p>
                          </div>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Review queue */}
            {pendingCampaignDrafts.length > 0 && (
              <div className="bg-surface rounded-3xl border border-line p-5">
                <div className="flex items-center gap-2 mb-4">
                  <div className="w-8 h-8 bg-emerald-50 text-emerald-600 rounded-xl flex items-center justify-center">
                    <Send size={15} />
                  </div>
                  <h3 className="text-sm font-black text-ink">
                    {isAr ? `رسائل تنتظر الإرسال (${pendingCampaignDrafts.length})` : `Messages waiting to send (${pendingCampaignDrafts.length})`}
                  </h3>
                </div>
                <div className="space-y-3">
                  {pendingCampaignDrafts.map((d) => (
                    <div key={d.id} className="border border-line rounded-2xl p-3.5">
                      <div className="flex items-center gap-2 flex-wrap mb-2">
                        <span dir="auto" className="text-xs font-black text-slate-800">{d.patientName}</span>
                        <span className="text-[10px] font-bold text-slate-400" dir="ltr">{d.phone}</span>
                        {d.context?.campaignName && (
                          <span className="text-[10px] font-black text-slate-400 bg-surface-subtle border border-slate-100 rounded px-1.5 py-0.5">
                            {d.context.campaignName}
                          </span>
                        )}
                      </div>
                      <textarea
                        value={campDraftEdits[d.id] ?? d.body}
                        onChange={(e) => setCampDraftEdits((p) => ({ ...p, [d.id]: e.target.value }))}
                        rows={3}
                        dir="auto"
                        className="w-full bg-surface-subtle border border-line rounded-xl p-2.5 text-xs text-slate-800 leading-relaxed outline-none focus:border-emerald-400 resize-y mb-2"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => void resolveCampaignDraft(d, "approve", campDraftEdits[d.id])}
                          disabled={busyDraft === d.id}
                          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-black transition-colors disabled:opacity-50"
                        >
                          {busyDraft === d.id ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                          {isAr ? "إرسال" : "Send"}
                        </button>
                        <button
                          onClick={() => void resolveCampaignDraft(d, "reject")}
                          disabled={busyDraft === d.id}
                          className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surface border border-line hover:border-rose-200 hover:text-rose-500 text-ink-muted text-xs font-black transition-colors disabled:opacity-50"
                        >
                          <ThumbsDown size={13} /> {isAr ? "استبعاد" : "Dismiss"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Past campaigns */}
            {campaigns.length > 0 && (
              <div className="bg-surface rounded-3xl border border-line p-5">
                <h3 className="text-sm font-black text-ink mb-3">{isAr ? "الحملات" : "Campaigns"}</h3>
                <div className="space-y-2">
                  {campaigns.map((c) => {
                    const prog = campaignProgress.get(c.id) || { sent: 0, pending: 0, rejected: 0 };
                    const seg = CAMPAIGN_SEGMENTS.find((s) => s.id === c.segment);
                    return (
                      <div key={c.id} className="flex items-center justify-between gap-3 border border-slate-100 rounded-2xl px-4 py-3 flex-wrap">
                        <div className="min-w-0">
                          <p dir="auto" className="text-sm font-black text-slate-800 truncate">{c.name}</p>
                          <p className="text-[11px] font-bold text-slate-400">
                            {seg
                              ? isAr ? seg.ar : seg.en
                              : c.segment === "reviews"
                                ? isAr ? "طلبات تقييم" : "Review requests"
                                : c.segment}{" "}
                            · {c.recipientCount} {isAr ? "مستلم" : "recipients"}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] font-black">
                          <span className="px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700">{prog.sent} {isAr ? "أُرسلت" : "sent"}</span>
                          <span className="px-2 py-1 rounded-lg bg-amber-50 text-amber-700">{prog.pending} {isAr ? "بالانتظار" : "waiting"}</span>
                          {prog.rejected > 0 && (
                            <span className="px-2 py-1 rounded-lg bg-surface-muted text-ink-muted">{prog.rejected} {isAr ? "مستبعدة" : "dismissed"}</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Automations — the waiting-lead alert stays with the follow-ups */}
            {isAdmin && !campSegment && (
              <div className="bg-surface rounded-3xl border border-line p-5">
                <div className="flex items-center gap-2 mb-4">
                  <div className="w-8 h-8 bg-surface-muted text-ink-body rounded-xl flex items-center justify-center">
                    <Sparkles size={15} />
                  </div>
                  <h3 className="text-sm font-black text-ink">{isAr ? "التشغيل التلقائي" : "Automations"}</h3>
                </div>

                {/* Lead alerts */}
                <div className="flex items-start justify-between gap-3 p-3.5 border border-slate-100 rounded-2xl">
                  <div className="min-w-0">
                    <p className="text-xs font-black text-slate-800">{isAr ? "تنبيه العملاء المنتظرين ⏱" : "Waiting-lead alerts ⏱"}</p>
                    <p className="text-[11px] font-bold text-slate-400 leading-relaxed mt-0.5">
                      {isAr
                        ? "إشعار للإدارة والاستقبال عندما ينتظر عميل محتمل أكثر من ١٥ دقيقة بدون رد (من ٩ صباحاً لـ ١١ مساءً)."
                        : "A push to admins and reception when a lead waits 15+ minutes unanswered (9am–11pm)."}
                    </p>
                  </div>
                  <button
                    onClick={() => void saveAutomation({ leadAlerts: automations.leadAlerts === false })}
                    className={`w-11 h-6 rounded-full transition-colors relative shrink-0 mt-0.5 ${
                      automations.leadAlerts !== false ? "bg-emerald-500" : "bg-slate-200"
                    }`}
                  >
                    <div
                      className={`w-5 h-5 bg-surface rounded-full absolute top-0.5 shadow transition-transform ${
                        automations.leadAlerts !== false ? "translate-x-5 rtl:-translate-x-5" : "translate-x-0.5 rtl:-translate-x-0.5"
                      }`}
                    />
                  </button>
                </div>
              </div>
            )}

            {!campSegment && !campScanning && campaigns.length === 0 && pendingCampaignDrafts.length === 0 && (
              <p className="text-[11px] font-bold text-slate-400 text-center">
                {isAr
                  ? "اختر جمهوراً بالأعلى — النظام يفحص سجلاتك الحقيقية ويجهز رسالة لكل شخص، وأنت تراجع وترسل."
                  : "Pick an audience above — the system scans your real records and prepares one message per person; you review and send."}
              </p>
            )}
          </div>
        )}

        {/* ============================== BIRTHDAYS ============================== */}
        {tab === "birthdays" && (
          <div className="bg-surface rounded-3xl border border-line p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-black text-ink">{isAr ? "تهنئة أعياد الميلاد 🎂" : "Birthday wishes 🎂"}</p>
                <p className="text-[11px] font-bold text-slate-400 leading-relaxed mt-0.5">
                  {isAr
                    ? "كل صباح: رسالة تهنئة جاهزة لكل مريض عيد ميلاده اليوم. بتستنى في «متابعة المرضى» تحت «رسائل تنتظر الإرسال»، والإرسال بإيد فريقك."
                    : "Each morning: a ready wish for every patient whose birthday is today. It waits in Follow-ups under “Messages waiting to send” — sending stays in your team's hands."}
                </p>
              </div>
              {isAdmin ? (
                <button
                  onClick={() => void saveAutomation({ birthdayEnabled: automations.birthdayEnabled !== true })}
                  className={`w-11 h-6 rounded-full transition-colors relative shrink-0 mt-0.5 ${
                    automations.birthdayEnabled === true ? "bg-emerald-500" : "bg-slate-200"
                  }`}
                >
                  <div
                    className={`w-5 h-5 bg-surface rounded-full absolute top-0.5 shadow transition-transform ${
                      automations.birthdayEnabled === true ? "translate-x-5 rtl:-translate-x-5" : "translate-x-0.5 rtl:-translate-x-0.5"
                    }`}
                  />
                </button>
              ) : (
                <span className="text-[11px] font-black px-2.5 py-1 rounded-full bg-surface-muted text-ink-muted shrink-0">
                  {automations.birthdayEnabled === true ? (isAr ? "شغّالة" : "On") : isAr ? "متوقفة" : "Off"}
                </span>
              )}
            </div>
            {isAdmin && automations.birthdayEnabled === true && (
              <textarea
                value={automations.birthdayTemplate ?? ""}
                onChange={(e) => setAutomations((p) => ({ ...p, birthdayTemplate: e.target.value }))}
                onBlur={() => void saveAutomation({ birthdayTemplate: automations.birthdayTemplate || "" })}
                rows={3}
                dir="auto"
                placeholder={
                  isAr
                    ? "اتركه فارغاً للرسالة الافتراضية — {{patient_name}} و {{clinic_name}} يتبدلان تلقائياً"
                    : "Leave empty for the default message — {{patient_name}} and {{clinic_name}} are filled automatically"
                }
                className="w-full mt-3 bg-surface-subtle border border-line rounded-xl p-2.5 text-xs text-slate-800 leading-relaxed outline-none focus:border-emerald-400 resize-y"
              />
            )}
            {!isAdmin && (
              <p className="text-[11px] font-bold text-slate-400 mt-3">
                {isAr ? "تشغيلها وإيقافها من المدير." : "Only an Admin can switch this on or off."}
              </p>
            )}
          </div>
        )}

        {/* ============================== REVIEWS ============================== */}
        {tab === "reviews" && (
          <div className="space-y-5">
            {/* Automations — the review-request robot; its messages land in the Follow-ups queue */}
            {isAdmin && (
              <div className="bg-surface rounded-3xl border border-line p-5">
                <div className="flex items-center gap-2 mb-1">
                  <div className="w-8 h-8 bg-surface-muted text-ink-body rounded-xl flex items-center justify-center">
                    <Sparkles size={15} />
                  </div>
                  <h3 className="text-sm font-black text-ink">{isAr ? "التشغيل التلقائي" : "Automations"}</h3>
                </div>
                <p className="text-[11px] font-bold text-slate-400 mb-4">
                  {isAr
                    ? "النظام يجهز رسائل التقييم بنفسه كل مساء ويحطها في «متابعة المرضى» تحت «رسائل تنتظر الإرسال» — والإرسال يظل بيد فريقك."
                    : "The system prepares the rating messages by itself each evening and puts them in Follow-ups under “Messages waiting to send” — sending stays in your team's hands."}
                </p>

                <div className="space-y-3">
                  {/* Review requests */}
                  <div className="flex items-start justify-between gap-3 p-3.5 border border-slate-100 rounded-2xl">
                    <div className="min-w-0">
                      <p className="text-xs font-black text-slate-800">
                        {isAr ? "طلبات التقييم بعد الزيارة ⭐" : "Post-visit review requests ⭐"}
                      </p>
                      <p className="text-[11px] font-bold text-slate-400 leading-relaxed mt-0.5">
                        {isAr
                          ? "كل مساء: مرضى اليوم المكتملين يصلهم رابط تقييم — الراضي (٤-٥ نجوم) يتحول لتقييم جوجل، وغير الراضي تصل شكواه للإدارة فقط بدون نشر. يتطلب رابط جوجل في إعدادات العيادة."
                          : "Each evening: today's completed patients get a rating link — happy (4–5★) continues to Google, unhappy goes privately to management only. Needs the Google review link in clinic settings."}
                      </p>
                    </div>
                    <button
                      onClick={() => void saveAutomation({ reviewEnabled: automations.reviewEnabled !== true })}
                      className={`w-11 h-6 rounded-full transition-colors relative shrink-0 mt-0.5 ${
                        automations.reviewEnabled === true ? "bg-emerald-500" : "bg-slate-200"
                      }`}
                    >
                      <div
                        className={`w-5 h-5 bg-surface rounded-full absolute top-0.5 shadow transition-transform ${
                          automations.reviewEnabled === true ? "translate-x-5 rtl:-translate-x-5" : "translate-x-0.5 rtl:-translate-x-0.5"
                        }`}
                      />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Stats strip */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {[
                { label: isAr ? "طلبات مُرسلة" : "Requests", value: reviewStats.asked, cls: "text-slate-800" },
                { label: isAr ? "ردود" : "Answered", value: reviewStats.rated, cls: "text-slate-800" },
                { label: isAr ? "متوسط النجوم" : "Avg stars", value: reviewStats.rated ? `${reviewStats.avg} ⭐` : "—", cls: "text-amber-600" },
                { label: isAr ? "راضون → جوجل" : "Happy → Google", value: reviewStats.happy, cls: "text-emerald-600" },
                { label: isAr ? "غير راضين" : "Unhappy", value: reviewStats.unhappy, cls: reviewStats.unhandled > 0 ? "text-rose-600" : "text-slate-800" },
              ].map((s) => (
                <div key={s.label} className="bg-surface rounded-2xl border border-line px-4 py-3.5">
                  <p className={`text-xl font-black tabular-nums ${s.cls}`}>{s.value}</p>
                  <p className="text-[11px] font-black text-slate-400">{s.label}</p>
                </div>
              ))}
            </div>

            {reviewStats.unhandled > 0 && (
              <div className="flex items-center gap-2 bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3 text-sm font-bold text-rose-700">
                <AlertTriangle size={16} className="shrink-0" />
                {isAr
                  ? `${reviewStats.unhandled} شكوى تحتاج مكالمة — اتصل بالمريض ثم علّمها "تمت المعالجة"`
                  : `${reviewStats.unhandled} complaint${reviewStats.unhandled === 1 ? "" : "s"} need${reviewStats.unhandled === 1 ? "s" : ""} a call — phone the patient, then mark it handled`}
              </div>
            )}

            {/* History list */}
            {reviews.length === 0 ? (
              <div className="bg-white/60 border border-dashed border-line-strong rounded-3xl p-10 text-center">
                <Star size={28} className="mx-auto text-slate-300 mb-3" />
                <p className="text-sm font-black text-ink-muted">
                  {isAdmin
                    ? isAr
                      ? "لا توجد طلبات تقييم بعد — فعّل «طلبات التقييم بعد الزيارة» بالأعلى، وستظهر هنا تلقائياً"
                      : "No review requests yet — switch on post-visit review requests above and they'll appear here automatically"
                    : isAr
                      ? "لا توجد طلبات تقييم بعد — لما المدير يفعّل «طلبات التقييم بعد الزيارة» هتظهر هنا تلقائياً"
                      : "No review requests yet — once an Admin switches on post-visit review requests, they'll appear here automatically"}
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {reviews.map((r) => {
                  const isUnhappy = r.status === "rated" && (r.rating || 0) <= 3;
                  return (
                    <div
                      key={r.id}
                      className={`bg-surface rounded-2xl border p-4 ${
                        isUnhappy && !r.handled ? "border-rose-200 ring-1 ring-rose-100" : "border-line"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p dir="auto" className="text-sm font-black text-slate-800">{r.patientName}</p>
                            {r.status === "rated" ? (
                              <span className="flex items-center gap-0.5" dir="ltr">
                                {[1, 2, 3, 4, 5].map((s) => (
                                  <Star
                                    key={s}
                                    size={13}
                                    className={s <= (r.rating || 0) ? "text-amber-400 fill-amber-400" : "text-slate-200"}
                                  />
                                ))}
                              </span>
                            ) : (
                              <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-surface-muted text-ink-muted">
                                {isAr ? "في انتظار الرد" : "awaiting answer"}
                              </span>
                            )}
                            {r.status === "rated" && (r.rating || 0) >= 4 && (
                              <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                                {isAr ? "تحوّل لتقييم جوجل" : "sent to Google"}
                              </span>
                            )}
                            {r.status === "rated" && r.rating === 5 && (
                              <button
                                onClick={() => setInterviewFor(r)}
                                className="text-[10px] font-black px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 hover:bg-violet-100 transition-colors"
                                title={isAr ? "مرشح مثالي لريل تقييم بالفيديو" : "Perfect candidate for a video review reel"}
                              >
                                🎥 {isAr ? "اطلب فيديو تقييم" : "ask for video review"}
                              </button>
                            )}
                            {isUnhappy && r.handled && (
                              <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-surface-muted text-ink-muted flex items-center gap-1">
                                <Check size={10} /> {isAr ? "تمت المعالجة" : "handled"}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] font-bold text-slate-400 mt-0.5">
                            {isAr ? "زيارة" : "Visit"} {r.appointmentDate || "—"}
                            <span dir="ltr" className="ms-2">{r.phone}</span>
                          </p>
                          {r.feedback && (
                            <p dir="auto" className={`mt-2 text-xs leading-relaxed rounded-xl px-3 py-2.5 ${
                              isUnhappy ? "bg-rose-50 text-rose-800 font-bold" : "bg-surface-subtle text-ink-body"
                            }`}>
                              &ldquo;{r.feedback}&rdquo;
                            </p>
                          )}
                        </div>

                        {isUnhappy && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <a
                              href={`tel:${r.phone}`}
                              className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-700 text-white text-[11px] font-black transition-colors"
                            >
                              {isAr ? "اتصال" : "Call"}
                            </a>
                            {!r.handled && (
                              <button
                                onClick={async () => {
                                  await updateDoc(getClinicDoc("review_requests", r.id), {
                                    handled: true,
                                    handledBy: user?.uid || "",
                                    handledAt: serverTimestamp(),
                                  });
                                  showToast(isAr ? "تم — أحسنت 👏" : "Marked handled 👏", "success");
                                }}
                                className="px-3 py-2 rounded-xl bg-surface border border-line hover:border-emerald-300 text-ink-body text-[11px] font-black transition-colors"
                              >
                                {isAr ? "تمت المعالجة" : "Mark handled"}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ============================== REFERRALS ============================== */}
        {tab === "referrals" && (
          <div className="space-y-5">
            {refLoading && (
              <div className="bg-surface rounded-3xl border border-line p-10 text-center">
                <Loader2 size={24} className="mx-auto text-emerald-500 animate-spin" />
              </div>
            )}

            {refFailed && !refLoading && (
              <div className="bg-surface rounded-3xl border border-line p-8 text-center">
                <p className="text-sm font-black text-ink-muted mb-3">
                  {isAr ? "تعذر تحميل قائمة الترشيحات." : "Could not load the referral list."}
                </p>
                <button
                  onClick={() => setRefFailed(false)}
                  className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-700 text-white text-xs font-black transition-colors"
                >
                  {isAr ? "حاول تاني" : "Try again"}
                </button>
              </div>
            )}

            {refData && (
              <>
                {/* Referral cards */}
                <div className="grid lg:grid-cols-2 gap-5 items-start">
                  <div className="bg-surface rounded-3xl border border-line p-5">
                    <div className="flex items-center gap-2 mb-1">
                      <div className="w-8 h-8 bg-violet-50 text-violet-600 rounded-xl flex items-center justify-center">
                        <QrCode size={15} />
                      </div>
                      <h3 className="text-sm font-black text-ink">{isAr ? "كروت الترشيح" : "Referral cards"}</h3>
                    </div>
                    <p className="text-[11px] font-bold text-slate-400 mb-3">
                      {isAr
                        ? "اختر مريضاً سعيداً — يحصل على كارت QR ورابط شخصي. صديقه يمسح، يسيب رقمه، ويظهر في صندوق العملاء باسم من رشّحه."
                        : "Pick a happy patient — they get a personal QR card and link. Their friend scans, leaves a number, and lands in your Leads inbox tagged with who referred them."}
                    </p>

                    <div className="relative mb-3">
                      <Search size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        value={refSearch}
                        onChange={(e) => { setRefSearch(e.target.value); setRefSelected(null); }}
                        dir="auto"
                        placeholder={isAr ? "ابحث باسم المريض أو رقمه…" : "Search patient name or phone…"}
                        className="w-full ps-9 pe-3 py-2.5 bg-surface-subtle border border-line rounded-xl text-sm font-bold text-slate-700 outline-none focus:border-emerald-400"
                      />
                    </div>
                    {!refSelected && refMatches.length > 0 && (
                      <div className="border border-slate-100 rounded-xl overflow-hidden mb-3">
                        {refMatches.map((p) => (
                          <button
                            key={p.id}
                            onClick={() => { setRefSelected({ id: p.id, name: p.name }); setRefSearch(p.name); }}
                            className="w-full text-start px-3.5 py-2.5 text-xs font-bold text-slate-700 hover:bg-emerald-50 border-b border-slate-50 last:border-0"
                          >
                            {p.name} <span className="text-slate-400" dir="ltr">{p.phone}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    {refSelected && qrDataUrl && (
                      <div className="text-center border border-slate-100 rounded-2xl p-4">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={qrDataUrl} alt="QR" className="w-40 h-40 mx-auto mb-2" />
                        <p className="text-xs font-black text-slate-800 mb-3">
                          {isAr ? `كارت ترشيح — ${refSelected.name}` : `Referral card — ${refSelected.name}`}
                        </p>
                        <div className="flex items-center justify-center gap-2 flex-wrap">
                          <button
                            onClick={() => copyText("reflink", referralLink)}
                            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surface-muted hover:bg-slate-200 text-slate-700 text-xs font-black transition-colors"
                          >
                            {copiedKey === "reflink" ? <Check size={13} className="text-emerald-600" /> : <Link2 size={13} />}
                            {isAr ? "نسخ الرابط (للواتساب)" : "Copy link (for WhatsApp)"}
                          </button>
                          <button
                            onClick={printReferralCard}
                            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-accent hover:bg-accent-strong text-ink-on-accent text-xs font-black transition-colors"
                          >
                            <Printer size={13} /> {isAr ? "طباعة الكارت" : "Print card"}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Top referrers */}
                  <div className="bg-surface rounded-3xl border border-line p-5">
                    <h3 className="text-sm font-black text-ink mb-3">
                      {isAr ? "أبطال الترشيح 🏆" : "Referral champions 🏆"}
                    </h3>
                    {topReferrers.length === 0 ? (
                      <p className="text-xs font-bold text-slate-400">
                        {isAr
                          ? "لا ترشيحات مسجلة بعد — أول كارت QR يبدأ العد."
                          : "No tracked referrals yet — the first QR card starts the count."}
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {topReferrers.map((r, i) => (
                          <div key={r.name + i} className="flex items-center justify-between gap-3 border border-slate-100 rounded-xl px-3.5 py-2.5">
                            <p dir="auto" className="text-xs font-black text-slate-800 truncate">
                              {i === 0 ? "🥇 " : i === 1 ? "🥈 " : i === 2 ? "🥉 " : ""}{r.name}
                            </p>
                            <p className="text-[11px] font-bold text-ink-muted shrink-0">
                              {isAr
                                ? `${r.total} ترشيح · ${r.won} وصلوا`
                                : `${r.total} referred · ${r.won} in the chair`}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                    <p className="text-[11px] font-bold text-slate-400 mt-3">
                      {isAr
                        ? "هؤلاء سفراء عيادتك — كافئهم (خصم على جلسة، تنظيف مجاني) وسيجلبون المزيد."
                        : "These are your clinic's ambassadors — reward them (a session discount, a free cleaning) and they'll bring more."}
                    </p>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* ============================== MODALS ============================== */}

      {/* Video-review interview questions */}
      {interviewFor && portalTarget &&
        createPortal(
          <div className="fixed inset-0 z-[320] bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4" dir={isAr ? "rtl" : "ltr"}>
            <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-black text-slate-900">
                  {isAr ? `🎥 فيديو تقييم — ${interviewFor.patientName}` : `🎥 Video review — ${interviewFor.patientName}`}
                </h3>
                <button onClick={() => setInterviewFor(null)} className="p-1.5 rounded-full bg-surface-muted hover:bg-slate-200 text-ink-muted">
                  <X size={16} />
                </button>
              </div>
              <p className="text-xs font-bold text-ink-muted leading-relaxed mb-3">
                {isAr
                  ? "المريض أعطى ٥ نجوم — أفضل لحظة تطلب فيها فيديو قصير. صوّر بالموبايل عمودياً، واسأل الأسئلة دي واحداً واحداً، وسيب المريض يرد بكلامه هو (ممنوع تلقينه):"
                  : "They gave 5 stars — the perfect moment to ask for a short video. Film vertical on a phone, ask these one by one, and let the patient answer in their own words (never script them):"}
              </p>
              <ol className="space-y-2 mb-4">
                {INTERVIEW_QUESTIONS.map((q, i) => (
                  <li key={i} className="flex gap-2 text-sm font-bold text-slate-700 bg-surface-subtle border border-slate-100 rounded-xl px-3.5 py-2.5">
                    <span className="font-black text-violet-500">{i + 1}.</span> {q}
                  </li>
                ))}
              </ol>
              <button
                onClick={() => copyText("interview", INTERVIEW_QUESTIONS.map((q, i) => `${i + 1}. ${q}`).join("\n"))}
                className="w-full flex items-center justify-center gap-2 py-3 rounded-2xl bg-slate-900 hover:bg-violet-600 text-white font-black text-sm transition-colors"
              >
                {copiedKey === "interview" ? <Check size={15} /> : <Copy size={15} />}
                {isAr ? "نسخ الأسئلة (ابعتها لمن سيصوّر)" : "Copy questions (send to whoever films)"}
              </button>
            </div>
          </div>,
          portalTarget
        )}
    </PermissionGuard>
  );
}
