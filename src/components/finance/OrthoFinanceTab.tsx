"use client";

/**
 * The Finance page's "Ortho" tab: the owner's view of instalment money. Three figures for the month
 * (due, collected, still to come over every case) and the list of patients who are late, largest
 * first, each with Call and WhatsApp the way the Recover Payments screen has them. WhatsApp only
 * opens the chat with a reminder typed in; the staff member decides whether to send it.
 *
 * The figures come from `orthoFinanceSummary`, worked out on the page (the page also needs them for
 * its "Ortho late" line). Phones are read here, once, for the late patients only.
 *
 * Numbers and dates use 0-9 in Arabic too, like every ortho screen (month names stay Arabic).
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Loader2, MessageCircle, Phone, PhoneOff } from "lucide-react";
import { getDocs, query, where, documentId } from "firebase/firestore";
import { useLanguage } from "@/context/LanguageContext";
import { useClinic } from "@/context/ClinicContext";
import { getClinicCollection } from "@/lib/db-utils";
import { pickPatientPhone } from "@/lib/patientPhone";
import { openWhatsAppWithText } from "@/lib/whatsappManual";
import { currencyUnit } from "@/lib/currencyUnit";
import type { OrthoFinanceSummary, OrthoLateLine } from "@/lib/ortho/financeSummary";

type Contact = { phone: string; whatsappOptOut: boolean };

export default function OrthoFinanceTab({
  summary,
  monthStart,
  isLoading,
}: {
  summary: OrthoFinanceSummary;
  /** The month the figures are for, yyyy-mm-01. */
  monthStart: string;
  isLoading: boolean;
}) {
  const { language } = useLanguage();
  const { clinic } = useClinic();
  const ar = language === "ar";
  const unit = currencyUnit("EGP", ar);
  const fmt = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const money = (v: number) => `${fmt(v)} ${unit}`;
  const [y, m] = monthStart.split("-").map(Number);
  const monthName = new Date(y, m - 1, 1).toLocaleDateString(ar ? "ar-EG-u-nu-latn" : "en-GB", { month: "long", year: "numeric" });

  // Phones for the late patients, read in chunks of 30 (Firestore's "in" limit).
  const lateIds = Array.from(new Set(summary.late.map((l) => l.patientId))).sort().join(",");
  const [contacts, setContacts] = useState<Record<string, Contact>>({});
  const [phonesFailed, setPhonesFailed] = useState(false);
  useEffect(() => {
    if (!lateIds) return;
    let cancelled = false;
    const ids = lateIds.split(",");
    (async () => {
      const found: Record<string, Contact> = {};
      for (let i = 0; i < ids.length; i += 30) {
        const snap = await getDocs(query(getClinicCollection("patients"), where(documentId(), "in", ids.slice(i, i + 30))));
        for (const d of snap.docs) {
          const data = d.data() as Record<string, unknown>;
          found[d.id] = { phone: pickPatientPhone(data), whatsappOptOut: Boolean(data.whatsappOptOut) };
        }
      }
      if (cancelled) return;
      setContacts(found);
      setPhonesFailed(false);
    })().catch((err) => {
      console.error("Ortho late list: phones could not be read", err);
      if (!cancelled) setPhonesFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [lateIds]);

  const clinicName = clinic?.name || (ar ? "العيادة" : "our clinic");
  const reminder = (l: OrthoLateLine) =>
    ar
      ? `أهلاً ${l.patientName}، حابين نفكّر حضرتك إن فيه ${Math.round(l.amount)} جنيه من أقساط التقويم مستحقين في ${clinicName}. ياريت تكلّمنا عشان نرتّب الدفع. شكراً لحضرتك.`
      : `Hello ${l.patientName}, a friendly reminder that ${Math.round(l.amount)} EGP of your orthodontic instalments is due at ${clinicName}. Please get in touch to arrange payment. Thank you.`;

  const figures = [
    { label: ar ? "مستحق الشهر ده" : "Due this month", value: summary.dueThisMonth, tone: "text-white" },
    { label: ar ? "اتحصّل الشهر ده" : "Collected this month", value: summary.collectedThisMonth, tone: "text-emerald-300" },
    { label: ar ? "باقي على كل الحالات" : "Still to come, all cases", value: summary.stillToCome, tone: "text-white" },
  ];

  return (
    <div className="flex flex-col gap-4 xl:gap-6 flex-1">
      <div className="rounded-2xl xl:rounded-3xl bg-ink-slab text-white p-5 xl:p-7 shadow-xl shadow-slate-900/20">
        <p className="text-xs font-bold uppercase tracking-widest text-white/50">{ar ? "التقويم" : "Ortho"}</p>
        <p className="mt-1 text-sm font-medium text-white/60">
          {ar ? `أقساط التقويم في ${monthName}. المرتجعات لا تُخصم من المحصّل.` : `Ortho instalments for ${monthName}. Refunds are not taken off collected.`}
        </p>
        <dl className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-4">
          {figures.map((f) => (
            <div key={f.label} className="min-w-0">
              <dt className="text-sm font-bold text-white/60">{f.label}</dt>
              <dd className={`mt-1 font-figure text-2xl xl:text-3xl font-black ${f.tone}`}>
                {isLoading ? "—" : fmt(f.value)} <span className="text-sm font-bold text-white/50">{unit}</span>
              </dd>
            </div>
          ))}
        </dl>
        {!isLoading && summary.skipped > 0 && (
          <p className="mt-4 border-t border-white/10 pt-4 text-xs font-semibold text-amber-200">
            {ar
              ? `${fmt(summary.skipped)} ${summary.skipped === 1 ? "حالة تقويم مش مقروءة ومتسابة" : "حالات تقويم مش مقروءة ومتسابة"} برّه المستحق والمتأخر والباقي.`
              : `${summary.skipped} ortho case${summary.skipped === 1 ? "" : "s"} could not be read and ${summary.skipped === 1 ? "is" : "are"} left out of due / late / still to come.`}
          </p>
        )}
      </div>

      <div className="bg-surface rounded-2xl xl:rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden flex flex-col flex-1 min-h-[240px] ring-1 ring-slate-100">
        <div className="px-5 py-4 border-b border-slate-100">
          <h2 className="font-black text-ink">{ar ? "متأخرين في الأقساط" : "Late on instalments"}</h2>
          <p className="text-sm font-semibold text-ink-muted mt-0.5">{ar ? "الأكبر مبلغاً أولاً." : "Largest amount first."}</p>
          {phonesFailed && (
            <p className="text-xs font-bold text-rose-600 mt-1">
              {ar ? "مقدرناش نقرأ أرقام التليفونات. افتح ملف المريض للاتصال." : "Phone numbers could not be loaded. Open the patient's file to call."}
            </p>
          )}
        </div>
        {isLoading ? (
          <div className="flex-1 flex flex-col items-center justify-center text-slate-400 min-h-[200px]">
            <Loader2 size={28} className="animate-spin mb-3 text-accent-soft" />
            <p className="font-bold text-xs text-ink-muted uppercase tracking-widest">{ar ? "جاري التحميل..." : "Loading..."}</p>
          </div>
        ) : summary.late.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-16">
            <p className="font-bold text-ink-body">{ar ? "مفيش حد متأخر." : "Nobody is late."}</p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {summary.late.map((l) => {
              const c = contacts[l.patientId];
              const phone = c?.phone || "";
              return (
                <li key={l.caseId} className="p-4 md:p-5 flex flex-wrap items-center gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="font-black text-ink truncate"><bdi>{l.patientName}</bdi></p>
                    <p className="text-sm font-semibold text-ink-muted mt-1">
                      {l.doctorName ? <><bdi>{l.doctorName}</bdi> · </> : null}
                      {ar ? `${fmt(l.count)} ${l.count === 1 ? "قسط" : "أقساط"} متأخرة` : `${l.count} instalment${l.count === 1 ? "" : "s"} late`}
                    </p>
                    {c && !phone ? (
                      <p className="text-sm font-bold text-rose-500 inline-flex items-center gap-1.5 mt-1">
                        <PhoneOff size={16} /> {ar ? "لا يوجد رقم هاتف في الملف" : "No phone number on file"}
                      </p>
                    ) : null}
                  </div>
                  <p className="basis-full sm:basis-auto text-xl font-black text-ink font-figure">{money(l.amount)}</p>
                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={phone ? `tel:${phone}` : undefined}
                      aria-disabled={!phone}
                      className={`inline-flex items-center gap-1.5 px-4 py-2 min-h-11 rounded-xl text-sm font-black border transition-colors ${
                        phone ? "bg-teal-50 text-teal-700 border-teal-200 hover:bg-teal-100" : "bg-surface-subtle text-slate-300 border-line cursor-not-allowed pointer-events-none"
                      }`}
                    >
                      <Phone size={16} /> {ar ? "اتصال" : "Call"}
                    </a>
                    <button
                      type="button"
                      onClick={() => phone && openWhatsAppWithText(phone, reminder(l))}
                      disabled={!phone || c?.whatsappOptOut}
                      title={c?.whatsappOptOut ? (ar ? "طلب عدم المراسلة" : "Opted out of messages") : "WhatsApp"}
                      className="inline-flex items-center gap-1.5 px-4 py-2 min-h-11 rounded-xl text-sm font-black border bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 disabled:bg-surface-subtle disabled:text-slate-300 disabled:border-line disabled:cursor-not-allowed transition-colors"
                    >
                      <MessageCircle size={16} /> {ar ? "واتساب" : "WhatsApp"}
                    </button>
                    <Link
                      href={`/patients/${l.patientId}?tab=ortho`}
                      className="inline-flex items-center gap-1.5 px-4 py-2 min-h-11 rounded-xl text-sm font-black border bg-surface-subtle text-ink-body border-line hover:bg-surface-muted transition-colors"
                    >
                      {ar ? "الملف" : "File"} <ArrowUpRight size={16} />
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
