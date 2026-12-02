"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { MessageCircle, Newspaper, UserCheck } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import PageHeader from "@/components/dashboard/PageHeader";
import { useClinic } from "@/context/ClinicContext";
import PermissionGuard from "@/components/PermissionGuard";
import BriefPanel from "@/components/ai/BriefPanel";
import MessageQueuePanel from "@/components/ai/MessageQueuePanel";
import NoShowPanel from "@/components/ai/NoShowPanel";

/**
 * One page for everything the system worked out on its own.
 *
 * These were three separate rail icons — the brief, the WhatsApp send queue and patient no-shows —
 * which is three clicks to answer one question ("what needs me today?") and three entries in a
 * rail that had already grown past what anyone could scan. They are one page with three tabs now,
 * and the rail carries a single icon for it, at the bottom.
 *
 * The old URLs still work: /ai/briefing, /messages and /ai/attendance redirect here with the
 * matching tab already open, so bookmarks, the assistant's navigate tool and anything that linked
 * to them land where they used to.
 *
 * Tabs are filtered by permission rather than shown-and-blocked, because a tab that only ever
 * produces an access-denied screen is worse than no tab. The permissions are the same ones the
 * three pages guarded on before.
 */

type TabKey = "brief" | "messages" | "noshows";

/** Query values the old routes redirect with. Kept short — these end up in people's bookmarks. */
const TAB_FROM_QUERY: Record<string, TabKey> = {
  brief: "brief",
  briefing: "brief",
  messages: "messages",
  noshows: "noshows",
  attendance: "noshows",
};

export default function IntelligencePage() {
  // useSearchParams needs a Suspense boundary above it or the build refuses to prerender the route.
  return (
    <Suspense fallback={null}>
      <IntelligenceHub />
    </Suspense>
  );
}

function IntelligenceHub() {
  const { language, isRTL } = useLanguage();
  const isAr = language === "ar";
  const { isAdmin } = useClinic();
  const router = useRouter();
  const searchParams = useSearchParams();

  /**
   * Owner/Admin only since 2026-12-01 (owner decision). Staff get no tab at all, so one who
   * follows an old link lands on the access-denied screen below. Each tab's `permission` is kept
   * for the day this opens up to staff again: put back `isAdmin || user.permissions.includes(...)`.
   */
  const can = () => isAdmin;

  // The chat screen lived here as a tab for one day; links from that day still point at it.
  const wantsChats = searchParams.get("tab") === "chats";
  const chatParam = searchParams.get("chat") || "";
  useEffect(() => {
    if (wantsChats) router.replace(chatParam ? `/chats?chat=${encodeURIComponent(chatParam)}` : "/chats");
  }, [wantsChats, chatParam, router]);

  // "The Bot" — what the WhatsApp assistant could not answer — was a tab here until 2026-09-29.
  // It is a tab of the WhatsApp page now, beside the Bot settings where the fix gets written.
  const wantsBotMisses = searchParams.get("tab") === "bot";
  useEffect(() => {
    if (wantsBotMisses) router.replace("/chats/misses");
  }, [wantsBotMisses, router]);

  // Rebuilt every render rather than memoized: it is three objects, and hand-memoizing it only
  // gives the React Compiler a dependency list to disagree with.
  const tabs = [
    {
      key: "brief" as const,
      permission: "dashboard.view",
      icon: Newspaper,
      label: isAr ? "الملخص" : "The Brief",
      heading: isAr ? "الملخص" : "The Brief",
      blurb: isAr
        ? "الأرقام والأسماء التي تحتاجها لإدارة اليوم: الحسابات، الإنتاج، فريق العمل، وما سيضيع إن لم يتحرك أحد. كل رقم مقروء من سجلاتك، وليس تقديراً."
        : "The numbers and names it takes to run the place: money, production, the floor, and what slips if nobody acts. Every figure is read from your records — nothing is estimated.",
    },
    {
      key: "messages" as const,
      permission: "access.patients",
      icon: MessageCircle,
      label: isAr ? "الرسايل" : "Messages",
      heading: isAr ? "رسائل للإرسال" : "Messages to send",
      blurb: isAr
        ? "الرسايل اللي النظام كتبها ومستنية حد يبعتها. اضغط على أي واحدة يفتح واتساب والكلام مكتوب."
        : "Messages the system wrote, waiting for a person to send. Click one and WhatsApp opens with the words already typed.",
    },
    {
      key: "noshows" as const,
      permission: "dashboard.view",
      icon: UserCheck,
      label: isAr ? "غياب المرضى" : "No-Shows",
      heading: isAr ? "غياب المرضى" : "Patient No-Shows",
      blurb: isAr
        ? "أغلق المواعيد السابقة التي لم يُسجَّل ما حدث فيها. هذا وحده ما يجعل أرقام الغياب ذات معنى."
        : "Close out past appointments nobody answered for. That is the only thing that makes attendance figures mean anything.",
    },
  ].filter(() => can());

  /**
   * The URL decides which tab is open until somebody clicks one, and only then does state take
   * over. Seeding state from the query instead would lose the deep link: `tabs` is empty on the
   * first render, while the user's permissions are still loading, so arriving at ?tab=messages
   * would seed "no valid tab" and settle on the brief a moment later.
   */
  const requested = TAB_FROM_QUERY[searchParams.get("tab") || ""];
  const [clicked, setClicked] = useState<TabKey | null>(null);
  const current = tabs.find((t) => t.key === (clicked ?? requested)) ?? tabs[0];

  // No tab this person may open. Rather than an empty page, hand them the same access-denied
  // screen every other guarded page shows. adminOnly, or staff holding dashboard.view would pass
  // the guard and get a blank page.
  if (!current) {
    return (
      <PermissionGuard permission="dashboard.view" adminOnly>
        <div />
      </PermissionGuard>
    );
  }

  const selectTab = (key: TabKey) => {
    setClicked(key);
    // Reflected in the URL so the tab survives a reload and can be shared, but with replace so
    // the back button still leaves the page instead of walking the tabs.
    router.replace(`/ai?tab=${key}`, { scroll: false });
  };

  return (
    <div className="min-h-full pb-24 lg:pb-10 text-slate-800" dir={isRTL ? "rtl" : "ltr"}>
      <div className="max-w-[1100px] mx-auto p-4 md:p-6 space-y-5">
        <PageHeader
          eyebrow={isAr ? "ذكاء ألفا" : "Alpha Intelligence"}
          title={current.heading}
          subtitle={current.blurb}
        />

        {/* One tab is not a choice — hide the strip rather than show a single dead pill. */}
        {tabs.length > 1 && (
          <div data-tour="ai-tabs" className="inline-flex items-center gap-1 rounded-full bg-surface border border-slate-200/60 p-1 shadow-sm">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = current.key === tab.key;
              return (
                <button
                  key={tab.key}
                  onClick={() => selectTab(tab.key)}
                  className={`inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs font-bold transition-colors ${
                    isActive ? "bg-ink-slab text-white" : "text-slate-500 hover:text-slate-900"
                  }`}
                >
                  <Icon size={14} />
                  {tab.label}
                </button>
              );
            })}
          </div>
        )}

        {current.key === "brief" && <BriefPanel />}
        {current.key === "messages" && <MessageQueuePanel />}
        {current.key === "noshows" && <NoShowPanel />}
      </div>
    </div>
  );
}
