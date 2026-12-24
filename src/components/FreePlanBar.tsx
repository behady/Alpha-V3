"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { onSnapshot } from "firebase/firestore";
import { Gift } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useClinic } from "@/context/ClinicContext";
import { useLanguage } from "@/context/LanguageContext";
import { getClinicDoc } from "@/lib/db-utils";
import { SUPPORT_WHATSAPP } from "@/lib/featureCatalog";
import { FREE_USAGE_DOC, isFreePlan, sampleLeft, whatsappSample, type FreeSample, type FreeUsage } from "@/lib/freePlan";
import { isFullAccessRole } from "@/lib/permissions";
import { getAiCreditLimit } from "@/lib/subscriptions";

const GIFTS: { sample: FreeSample; en: string; ar: string }[] = [
  { sample: "saraCredits", en: "Sara credits", ar: "رصيد سارة" },
  { sample: "reminders", en: "Reminders", ar: "تذكيرات" },
  { sample: "botReplies", en: "WhatsApp AI replies", ar: "ردود واتساب" },
  { sample: "insuranceReads", en: "Insurance readings", ar: "قراءات تأمين" },
];

/** What is left of the Free plan's one-time gifts: one line on the home page, for the owner and admins. */
export default function FreePlanBar() {
  const { clinic, clinicId } = useClinic();
  const { user } = useAuth();
  const { language } = useLanguage();
  const pathname = usePathname();
  const isAr = language === "ar";
  const role = clinicId ? user?.clinicRoles?.[clinicId] : undefined;
  const show = isFreePlan(clinic) && pathname === "/" && isFullAccessRole(role);

  const [usage, setUsage] = useState<FreeUsage | null>(null);
  useEffect(() => {
    if (!show || !clinicId) return;
    return onSnapshot(getClinicDoc("ai_usage", FREE_USAGE_DOC), (snap) => setUsage((snap.data() as FreeUsage) || {}), () => setUsage(null));
  }, [show, clinicId]);

  if (!show || !usage) return null;

  const whatsapp = whatsappSample(usage);
  const link =
    whatsapp.state === "on"
      ? isAr ? `ربط الواتساب: فاضل ${whatsapp.daysLeft} يوم` : `WhatsApp link: ${whatsapp.daysLeft} days left`
      : whatsapp.state === "ended"
        ? isAr ? "ربط الواتساب خلص" : "WhatsApp link ended"
        : "";
  const message = isAr ? "أهلاً، عايز أرقّي باقة عيادتي على ألفا." : "Hi, I would like to upgrade my clinic's plan on Alpha.";

  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-line bg-surface px-4 py-2" dir={isAr ? "rtl" : "ltr"} data-free-plan-bar>
      <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-x-4 overflow-x-auto whitespace-nowrap text-[13px] font-semibold text-ink-muted">
        <span className="inline-flex items-center gap-1.5 font-black text-ink">
          <Gift size={15} />
          {isAr ? "الباقة المجانية" : "Free plan"}
        </span>
        {GIFTS.map((g) => {
          const left = g.sample === "saraCredits" ? sampleLeft(usage, g.sample, getAiCreditLimit(clinic)) : sampleLeft(usage, g.sample);
          return (
            <span key={g.sample}>
              {isAr ? g.ar : g.en} <b className={`font-figure ${left === 0 ? "text-danger" : "text-ink"}`}>{left}</b>
            </span>
          );
        })}
        {link && <span>{link}</span>}
      </div>
      <a
        href={`https://wa.me/${SUPPORT_WHATSAPP.replace(/\D/g, "")}?text=${encodeURIComponent(message)}`}
        target="_blank"
        rel="noopener noreferrer"
        className="shrink-0 rounded-lg bg-accent px-3 py-1.5 text-[13px] font-black text-ink-on-accent hover:bg-accent-strong"
      >
        {isAr ? "كلّمنا للترقية" : "Contact us"}
      </a>
    </div>
  );
}
