"use client";

import { useEffect, useState } from "react";
import { getCountFromServer, onSnapshot } from "firebase/firestore";
import { BadgeCheck, MessageCircle } from "lucide-react";
import { useClinic } from "@/context/ClinicContext";
import { useLanguage } from "@/context/LanguageContext";
import { countedNoun } from "@/lib/arabicCount";
import { LOCATIONS_DOC, parseClinicBranches } from "@/lib/clinicLocations";
import { expiryDate } from "@/lib/clinicStatus";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { SUPPORT_WHATSAPP } from "@/lib/featureCatalog";
import { botReplyMeter, creditPeriodKey, FREE_LIMITS, FREE_SAMPLES, isFreePlan, sampleUsed, type FreeUsage } from "@/lib/freePlan";
import { PAID_PLANS, planName, planSize, WHATSAPP_ADDON, whatsappAddon, whatsappEnd, type PaidPlan } from "@/lib/plans";
import { accountLimit, getAiCreditLimit } from "@/lib/subscriptions";
import { useSettingsText } from "@/lib/useSettingsText";

const n = (v: number) => v.toLocaleString("en-US");

const contactHref = (message: string) => `https://wa.me/${SUPPORT_WHATSAPP.replace(/\D/g, "")}?text=${encodeURIComponent(message)}`;

type Row = { label: string; used: number; limit: number; /** Runs out, so nearly full is a warning. A full set of chairs is not. */ spent?: boolean };

/** One line of what the plan holds: how much is used, and a bar when there is a limit. */
function Usage({ label, used, limit, spent, noLimit, of }: Row & { noLimit: string; of: string }) {
  const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
  return (
    <li className="space-y-2 py-3.5">
      <div className="flex items-baseline justify-between gap-4 text-sm">
        <span className="font-semibold text-ink-body">{label}</span>
        <span className="shrink-0 font-bold text-ink">
          <span className="font-figure">{n(used)}</span>
          <span className="font-semibold text-ink-muted">
            {limit > 0 ? <> {of} <span className="font-figure">{n(limit)}</span></> : ` · ${noLimit}`}
          </span>
        </span>
      </div>
      {limit > 0 && (
        <div className="h-1.5 overflow-hidden rounded-full bg-surface-muted" aria-hidden>
          <div className={`h-full rounded-full ${spent && pct >= 90 ? "bg-danger" : "bg-ink-slab"}`} style={{ width: `${pct}%` }} />
        </div>
      )}
    </li>
  );
}

/**
 * The clinic's own plan: until when, how much of it is used, and what the other plans give.
 *
 * A VIP clinic, one from before the plans we sell now, sees its own card and nothing else: its terms
 * were agreed with it, and a price list beside them would only raise questions.
 */
export default function PlanSettings() {
  const { clinic } = useClinic();
  const { language, isRTL } = useLanguage();
  const txt = useSettingsText("plan");
  const isAr = language === "ar";
  const free = isFreePlan(clinic);
  const vip = clinic?.subscriptionTier === "Premium";
  const period = creditPeriodKey(clinic);

  const [usage, setUsage] = useState<FreeUsage>({});
  const [accounts, setAccounts] = useState(0);
  const [places, setPlaces] = useState({ branches: 1, rooms: 0 });
  const [patients, setPatients] = useState(0);
  const [openedAt] = useState(() => Date.now());

  const clinicId = clinic?.id;
  useEffect(() => {
    if (!clinicId) return;
    return onSnapshot(getClinicDoc("ai_usage", period), (snap) => setUsage((snap.data() as FreeUsage) || {}), () => setUsage({}));
  }, [clinicId, period]);
  useEffect(() => {
    if (!clinicId || vip) return;
    const stops = [
      // A team card with no login is not an account.
      onSnapshot(getClinicCollection("staff"), (snap) => setAccounts(snap.docs.filter((d) => d.data().uid).length), () => {}),
      onSnapshot(getClinicDoc("settings", LOCATIONS_DOC), (snap) => {
        const branches = parseClinicBranches(snap.exists() ? snap.data() : null);
        setPlaces({ branches: Math.max(1, branches.length), rooms: branches.reduce((sum, b) => sum + b.rooms.length, 0) });
      }, () => {}),
    ];
    return () => stops.forEach((stop) => stop());
  }, [clinicId, vip]);
  useEffect(() => {
    if (!clinicId || !free) return;
    getCountFromServer(getClinicCollection("patients")).then((c) => setPatients(c.data().count)).catch(() => {});
  }, [clinicId, free]);

  if (!clinic) return null;

  const date = (d: Date) => d.toLocaleDateString(isAr ? "ar-EG-u-nu-latn" : "en-GB", { day: "numeric", month: "long", year: "numeric" });
  const end = expiryDate(clinic.expiresAt);
  const endText = end ? (end.getTime() > openedAt ? txt.ends : txt.ended).replace("{date}", date(end)) : txt.noEnd;
  const addon = whatsappAddon(clinic);
  const addonEnd = addon ? whatsappEnd(clinic) : null;
  const addonOver = !!addonEnd && addonEnd.getTime() <= openedAt;
  const size = planSize(clinic);
  const credits = getAiCreditLimit(clinic);

  const rows: Row[] = free
    ? [
        { label: txt.patients, used: patients, limit: FREE_LIMITS.patients },
        { label: txt.accounts, used: accounts, limit: accountLimit(clinic) },
        { label: txt.rooms, used: places.rooms, limit: FREE_LIMITS.rooms },
        { label: txt.saraCredits, used: sampleUsed(usage, "saraCredits"), limit: credits, spent: true },
        { label: txt.reminders, used: sampleUsed(usage, "reminders"), limit: FREE_SAMPLES.reminders, spent: true },
        { label: txt.freeReplies, used: sampleUsed(usage, "botReplies"), limit: FREE_SAMPLES.botReplies, spent: true },
        { label: txt.insuranceReads, used: sampleUsed(usage, "insuranceReads"), limit: FREE_SAMPLES.insuranceReads, spent: true },
      ]
    : [
        ...(size
          ? [
              { label: txt.accounts, used: accounts, limit: size.accounts },
              { label: txt.rooms, used: places.rooms, limit: size.rooms },
              { label: txt.branches, used: places.branches, limit: size.branches },
            ]
          : []),
        // No credits here means no AI at all, not credits without a limit.
        ...(credits > 0 ? [{ label: txt.credits, used: sampleUsed(usage, "saraCredits"), limit: credits, spent: true }] : []),
        ...(addon && !addonOver ? [{ label: txt.replies, used: sampleUsed(usage, "botReplies"), limit: botReplyMeter(clinic, 1, 0).limit, spent: true }] : []),
      ];

  const points = (p: PaidPlan): string[] => [
    p.branches === 1
      ? isAr ? "فرع واحد" : "1 branch"
      : isAr ? `لحد ${p.branches} فروع` : `Up to ${p.branches} branches`,
    p.rooms ? countedNoun(p.rooms, isAr, isAr ? { one: "كرسي واحد", two: "كرسيين", few: "كراسي", many: "كرسي" } : { one: "chair", two: "chairs", few: "chairs", many: "chairs" }) : txt.unlimitedRooms,
    p.accounts ? countedNoun(p.accounts, isAr, isAr ? { one: "حساب واحد", two: "حسابين", few: "حسابات", many: "حساب" } : { one: "account", two: "accounts", few: "accounts", many: "accounts" }) : txt.unlimitedAccounts,
    isAr ? `${n(p.credits)} رصيد ذكاء اصطناعي كل شهر` : `${n(p.credits)} AI credits a month`,
    ...p.points.map((x) => (isAr ? x.ar : x.en)),
  ];

  const contact = (message: string) => (
    <a
      href={contactHref(message)}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-accent px-5 text-sm font-black text-ink-on-accent transition-colors hover:bg-accent-strong"
    >
      <MessageCircle size={16} aria-hidden />
      {txt.choose}
    </a>
  );

  return (
    <div className="w-full space-y-8 pb-4" dir={isRTL ? "rtl" : "ltr"} data-plan-page>
      <div className="flex flex-col gap-5 rounded-[1.75rem] bg-ink-slab px-6 py-6 text-white shadow-lg shadow-ink-slab/15 sm:flex-row sm:items-center sm:justify-between sm:px-8">
        <div className="min-w-0 space-y-2">
          <p className="flex items-center gap-2 text-xs font-bold text-white/60">
            <BadgeCheck size={14} aria-hidden />
            {txt.yourPlan}
          </p>
          <p className="font-display text-3xl font-black tracking-tight">{planName(clinic.subscriptionTier || "Free Trial", isAr)}</p>
          <p className="text-sm font-semibold text-white/70">{endText}</p>
          {addonEnd && <p className="text-sm font-semibold text-white/70">{(addonOver ? txt.whatsappEnded : txt.whatsappEnds).replace("{date}", date(addonEnd))}</p>}
          {vip && <p className="max-w-md text-sm leading-relaxed text-white/70">{txt.vipNote}</p>}
        </div>
        {vip && contact(isAr ? "أهلاً، عندي سؤال عن باقة عيادتي على ألفا." : "Hi, I have a question about my clinic's plan on Alpha.")}
      </div>

      {rows.length > 0 && <section className="space-y-2">
        <h2 className="font-display text-base font-black text-ink">{txt.used}</h2>
        <ul className="divide-y divide-line rounded-2xl border border-line bg-surface px-5">
          {rows.map((row) => (
            <Usage key={row.label} {...row} noLimit={txt.noLimit} of={txt.of} />
          ))}
        </ul>
      </section>}

      {!vip && (
        <>
          <section className="space-y-3">
            <h2 className="font-display text-base font-black text-ink">{txt.plans}</h2>
            <div className="grid gap-4 lg:grid-cols-3">
              {PAID_PLANS.map((p) => {
                const here = p.id === clinic.subscriptionTier;
                return (
                  <article key={p.id} className={`flex flex-col gap-4 rounded-2xl border bg-surface p-5 ${here ? "border-ink" : "border-line"}`}>
                    <div className="space-y-1">
                      <h3 className="font-display text-lg font-black text-ink">{isAr ? p.ar : p.en}</h3>
                      <p className="text-sm font-semibold text-ink-muted">
                        <span className="font-figure text-2xl font-bold text-ink">{n(p.month)}</span> {txt.month}
                      </p>
                      <p className="text-xs font-semibold text-ink-muted">{txt.year.replace("{n}", n(p.year))}</p>
                    </div>
                    <ul className="flex-1 space-y-1.5 text-sm leading-relaxed text-ink-body">
                      {points(p).map((point) => <li key={point}>{point}</li>)}
                    </ul>
                    {here ? (
                      <span className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-surface-muted px-5 text-sm font-bold text-ink">{txt.current}</span>
                    ) : (
                      contact(isAr ? `أهلاً، عايز أنقل عيادتي على باقة ${p.ar} على ألفا.` : `Hi, I would like to move my clinic to the ${p.en} plan on Alpha.`)
                    )}
                  </article>
                );
              })}
            </div>
          </section>

          <section className="space-y-4 rounded-2xl border border-line bg-surface p-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <h2 className="font-display text-base font-black text-ink">{txt.addonTitle}</h2>
                <p className="text-sm leading-relaxed text-ink-body">{txt.addonNote}</p>
              </div>
              <div className="shrink-0">{contact(isAr ? "أهلاً، عايز أسأل عن إضافة الواتساب لعيادتي على ألفا." : "Hi, I would like to ask about the WhatsApp add-on for my clinic on Alpha.")}</div>
            </div>
            <ul className="divide-y divide-line border-t border-line">
              {WHATSAPP_ADDON.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-4 pt-3 text-sm [&:not(:last-child)]:pb-3">
                  <span className="font-semibold text-ink-body">
                    {txt.addonReplies.replace("{n}", n(a.replies))}
                    {a.id === addon?.id && !addonOver && <span className="ms-2 rounded-md bg-surface-muted px-2 py-0.5 text-xs font-bold text-ink">{txt.current}</span>}
                  </span>
                  <span className="shrink-0 font-semibold text-ink-muted">
                    <span className="font-figure font-bold text-ink">{n(a.month)}</span> {txt.month}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
