"use client";

import React from "react";
import { Lock, MessageCircle } from "lucide-react";
import { useClinic } from "@/context/ClinicContext";
import { useLanguage } from "@/context/LanguageContext";
import { featureInfo, isAnyUnlocked, SUPPORT_WHATSAPP, type FeatureKey } from "@/lib/featureCatalog";
import { FREE_FILMS, isFreePlan } from "@/lib/freePlan";
import { paidPlan } from "@/lib/plans";

/** The website's lesson film, in the reader's screen size. Loaded only when they press play. */
function LockedFilm({ film, isAr }: { film: string; isAr: boolean }) {
  const base = `https://home.alphadental.app/media/lessons/${film}`;
  const lang = isAr ? "ar" : "en";
  return (
    <>
      <video className="hidden aspect-video max-h-[44vh] w-full bg-black lg:block" controls playsInline preload="none" poster={`${base}-pc-${lang}.jpg`} src={`${base}-pc.mp4`} />
      <video className="mx-auto max-h-[46vh] w-full bg-black lg:hidden" controls playsInline preload="none" poster={`${base}-phone-${lang}.jpg`} src={`${base}-phone.mp4`} />
    </>
  );
}

type Words = { en: string; ar: string };

/**
 * What a clinic sees when it opens something its subscription does not include.
 *
 * Not an upgrade form and not a price list: the platform sells by conversation, so the one
 * action on the screen is a WhatsApp button to the person who switches add-ons on. The screen
 * names the add-on so the message the clinic writes already says what they want.
 *
 * On the Free plan it also plays the film of what is behind the lock (owner, 2026-12-24). `ended`
 * is for a trial that was open and is over: it says so instead of "not in the Free plan".
 */
export function LockedScreen({ name, desc, film, ended }: { name: Words; desc?: Words; film?: string; ended?: Words }) {
  const { language } = useLanguage();
  const { clinic } = useClinic();
  const isAr = language === "ar";
  const free = isFreePlan(clinic);
  const description = desc ? (isAr ? desc.ar : desc.en) : "";

  const message = isAr
    ? `أهلاً، عايز أفعّل "${name.ar}" في عيادتي على ألفا.`
    : `Hi, I would like to activate "${name.en}" for my clinic on Alpha.`;
  const href = `https://wa.me/${SUPPORT_WHATSAPP.replace(/\D/g, "")}?text=${encodeURIComponent(message)}`;

  return (
    <div className="flex min-h-[60vh] items-center justify-center p-4 md:p-8" dir={isAr ? "rtl" : "ltr"}>
      <div className={`w-full overflow-hidden rounded-3xl border border-line bg-surface shadow-sm ${free && film ? "max-w-3xl" : "max-w-xl"}`}>
        <div className={`bg-ink-slab px-6 text-white md:px-8 ${free ? "py-6" : "py-9"}`}>
          {!free && (
            <div className="mb-5 grid size-12 place-items-center rounded-2xl border border-white/15 bg-white/5">
              <Lock size={22} />
            </div>
          )}
          <p className="mb-2 flex items-center gap-1.5 text-[11px] font-black uppercase tracking-[0.18em] text-white/50">
            {free && <Lock size={12} />}
            {ended ? (isAr ? "التجربة المجانية خلصت" : "Free trial used") : free ? (isAr ? "مش في الباقة المجانية" : "Not in the Free plan") : isAr ? "غير مفعّل في اشتراكك" : "Not in your subscription"}
          </p>
          <h2 className="font-display text-3xl font-black tracking-tight">{isAr ? name.ar : name.en}</h2>
          {description && <p className="mt-3 text-[15px] leading-relaxed text-white/70">{description}</p>}
        </div>

        {free && film && <LockedFilm film={film} isAr={isAr} />}

        <div className="space-y-5 px-6 py-7 md:px-8">
          <p className="text-[15px] leading-relaxed text-ink-body">
            {ended
              ? isAr ? ended.ar : ended.en
              : free
              ? film
                ? isAr ? "اتفرّج على الفيديو وشوف بتشتغل إزاي. لو عجبتك، كلّمنا ونفتحها لعيادتك." : "Watch the film to see how it works. If you like it, contact us and we open it for your clinic."
                : isAr ? "دي موجودة في الباقات المدفوعة. كلّمنا ونفتحها لعيادتك." : "This comes with the paid plans. Contact us and we open it for your clinic."
              : paidPlan(clinic)
                ? isAr ? "دي مش في باقتك لسه. كلّمنا ونفتحها لعيادتك." : "This is not in your plan yet. Contact us and we open it for your clinic."
              : isAr
                ? "الخاصية دي إضافة بتتفعّل لكل عيادة على حدة. كلّم فريق ألفا وهنفعّلها لك في نفس اليوم."
                : "This is an add-on switched on per clinic. Write to the Alpha team and it is activated the same day."}
          </p>
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2.5 rounded-xl bg-accent px-6 py-3.5 text-[15px] font-black text-ink-on-accent transition-colors hover:bg-accent-strong"
          >
            <MessageCircle size={18} />
            {free ? (isAr ? "كلّمنا للترقية" : "Contact us to upgrade") : isAr ? "كلّمنا على واتساب" : "Contact us on WhatsApp"}
          </a>
          <p className="font-display text-sm font-bold tracking-wide text-ink-muted" dir="ltr">
            {SUPPORT_WHATSAPP}
          </p>
        </div>
      </div>
    </div>
  );
}

export function FeatureLocked({ feature }: { feature: FeatureKey }) {
  const info = featureInfo(feature);
  const film = (FREE_FILMS as Partial<Record<FeatureKey, string>>)[feature];
  return <LockedScreen name={{ en: info.labelEn, ar: info.labelAr }} desc={{ en: info.descEn, ar: info.descAr }} film={film} />;
}

/**
 * Wraps a page (or a panel) in a subscription check.
 *
 * Renders nothing until the clinic document has arrived — `hasFeature(null, …)` is false, and a
 * locked screen that flashes for a moment on every cold load teaches people the switch is
 * flaky. Put it OUTSIDE a component's hooks (around the page's JSX, or as the page's parent),
 * never as an early return between hooks; see the note in attendance/page.tsx for the crash
 * that ordering caused.
 */
export default function FeatureGate({ feature, children }: { feature: FeatureKey | FeatureKey[]; children: React.ReactNode }) {
  const { clinic } = useClinic();
  if (!clinic) return null;
  // A list means any-of: the WhatsApp inbox belongs to both WhatsApp add-ons. The locked screen
  // then names the first one, which is the one the list is ordered to lead with.
  if (!isAnyUnlocked(clinic, feature)) return <FeatureLocked feature={Array.isArray(feature) ? feature[0] : feature} />;
  return <>{children}</>;
}
