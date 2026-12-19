"use client";

import PageHeader from "@/components/dashboard/PageHeader";
import FeatureGate from "@/components/FeatureGate";
import WeeklyReport from "@/components/whatsapp/reports/WeeklyReport";
import { useClinic } from "@/context/ClinicContext";
import { useLanguage } from "@/context/LanguageContext";

/**
 * WhatsApp → Reports: last week's chats in one screen — how many wrote, booked, were answered or
 * left without an answer, which ads brought them, and what the AI read in the chats. Admins only.
 * Built by /api/automation/whatsapp-report (Saturday) or "Make it now"; see lib/whatsappReport.
 */
export default function WhatsAppReportsPage() {
  const { language } = useLanguage();
  const isAr = language === "ar";
  const { isAdmin, clinicId } = useClinic();
  return (
    <FeatureGate feature="whatsappIntegration">
      <div className="mx-auto max-w-7xl px-3 pb-24 pt-5 sm:px-6 sm:pt-6 lg:pb-10 xl:px-10">
        <PageHeader
          title={isAr ? "تقرير واتساب" : "WhatsApp report"}
          subtitle={
            isAr
              ? "أسبوع أو شهر واتساب في شاشة واحدة: مين كتب، مين حجز، مين محدش رد عليه، والناس سألت عن إيه وقلقانة من إيه."
              : "The WhatsApp week or month in one screen: who wrote, who booked, who got no answer, and what people asked about and worried about."
          }
        />
        {isAdmin ? (
          <WeeklyReport key={clinicId || "none"} />
        ) : (
          <p className="rounded-2xl border border-line bg-surface p-6 text-sm text-ink-muted">
            {isAr ? "الصفحة دي لمدير العيادة بس." : "Only the clinic's admins can see this report."}
          </p>
        )}
      </div>
    </FeatureGate>
  );
}
